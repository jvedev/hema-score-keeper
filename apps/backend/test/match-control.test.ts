import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { insertDefaultEventColors } from "../src/events/event-colors.js";
import { ensureEventParticipant } from "../src/events/event-participants.js";
import { bearer, createTestContext, goLive, insertEntry, insertUser, TestClock, type TestContext, type TestUser } from "./helpers.js";

/**
 * Match control on the day (plan 2026-12-23 phase 7). Two tournaments: `t` with a pool on Ring 1 (Anna, Bob, Carl) and
 * one on Ring 2 (Dirk, Eva); `k` with only a bracket of four with a bronze match on Ring 1.
 */
const EVENT = "event";
const local = (time: string) => {
  const [hours, minutes] = time.split(":").map(Number);
  return new Date(2026, 11, 21, hours!, minutes!).toISOString();
};
const NAMES = ["anna", "bob", "carl", "dirk", "eva"] as const;
type Name = (typeof NAMES)[number];

describe("match control", () => {
  let ctx: TestContext;
  let clock: TestClock;
  let admin: TestUser;
  let referee: TestUser;
  let coordinator: TestUser;
  let judge: TestUser;
  let spare: TestUser;
  let people: Record<Name, TestUser>;

  beforeEach(async () => {
    clock = new TestClock();
    clock.set(local("09:00"));
    ctx = await createTestContext({ now: () => clock.now() });
    const db = ctx.database;
    admin = await insertUser(db, { id: "organizer", role: "USER", name: "Organizer" });
    referee = await insertUser(db, { id: "referee", role: "USER", name: "Referee" });
    coordinator = await insertUser(db, { id: "coordinator", role: "USER", name: "Coordinator" });
    judge = await insertUser(db, { id: "judge", role: "USER", name: "Judge" });
    spare = await insertUser(db, { id: "spare", role: "USER", name: "Spare" });
    people = {} as Record<Name, TestUser>;
    for (const name of NAMES) people[name] = await insertUser(db, { id: name, role: "USER", name: name[0]!.toUpperCase() + name.slice(1) });

    await db.insertInto("Event").values({
      id: EVENT, eventName: "Day", rulesetId: null, allFightersAreVolunteers: 0, status: "PLANNED", date: "2026-12-21", startTimeMinutes: 540,
    }).execute();
    await insertDefaultEventColors(db, EVENT);
    const createdAt = "2026-12-01T10:00:00.000Z";
    await db.insertInto("EventAdmin").values({ eventId: EVENT, userId: admin.id, addedByUserId: admin.id, createdAt }).execute();
    await db.insertInto("Tournament").values([
      { id: "t", eventId: EVENT, createdByUserId: admin.id, name: "Longsword", rulesetId: null, currentStageId: null, order: 0, color: "#5B8CFF" },
      { id: "k", eventId: EVENT, createdByUserId: admin.id, name: "Sabre", rulesetId: null, currentStageId: null, order: 1, color: "#5B8CFF" },
    ]).execute();
    await db.insertInto("EventRole").values([
      { id: "role-hr", eventId: EVENT, userId: referee.id, role: "HEAD_REFEREE", tournamentId: "t", addedByUserId: admin.id, createdAt },
      { id: "role-vc", eventId: EVENT, userId: coordinator.id, role: "VOLUNTEER_COORDINATOR", tournamentId: null, addedByUserId: admin.id, createdAt },
    ]).execute();
    await db.insertInto("Stage").values([
      { id: "pools", tournamentId: "t", type: "POOL", name: "Pools", rulesetId: null, minPoolSize: 2, maxPoolSize: 4, preferredPoolSize: 3, eliminationParticipantCount: null, timeBetweenMatchesMinutes: 2 },
      { id: "bracket", tournamentId: "k", type: "ELIMINATION", name: "Bracket", rulesetId: null, minPoolSize: null, maxPoolSize: null, preferredPoolSize: null, eliminationParticipantCount: 4, timeBetweenMatchesMinutes: 2, seeding: "by-entry-seed" },
    ]).execute();
    await db.insertInto("Arena").values(["ring-1", "ring-2", "ring-3"].map((id, index) => (
      { id, eventId: EVENT, name: `Ring ${index + 1}`, order: index + 1, leftColor: "#d62828", rightColor: "#2f7dfa" }))).execute();
    await db.insertInto("EventSchedule").values({ id: "schedule", eventId: EVENT, currentTimeSlotId: null }).execute();
    await db.insertInto("ScheduleTimeSlot").values([
      { id: "check-in", scheduleId: "schedule", order: 0, durationMinutes: 30, label: "Check-in", color: null, isBreak: 0, isCheckIn: 1 },
      { id: "slot-1", scheduleId: "schedule", order: 1, durationMinutes: 60, label: "Morning", color: null, isBreak: 0, isCheckIn: 0 },
      { id: "slot-2", scheduleId: "schedule", order: 2, durationMinutes: 60, label: "Finals", color: null, isBreak: 0, isCheckIn: 0 },
      { id: "slot-3", scheduleId: "schedule", order: 3, durationMinutes: 60, label: "Party", color: null, isBreak: 1, isCheckIn: 0 },
    ]).execute();
    await db.insertInto("ScheduledPhase").values([
      { id: "pool-1", stageId: "pools", arenaId: "ring-1", timeSlotId: "slot-1" },
      { id: "pool-2", stageId: "pools", arenaId: "ring-2", timeSlotId: "slot-1" },
      { id: "bracket-1", stageId: "bracket", arenaId: "ring-1", timeSlotId: "slot-2" },
    ]).execute();
    for (const [index, name] of NAMES.entries()) {
      await insertEntry(db, { id: `t-${name}`, tournamentId: "t", userId: name, seed: index + 1 });
      await insertEntry(db, { id: `k-${name}`, tournamentId: "k", userId: name, seed: index + 1 });
    }
    // Pool places, so that a regeneration of the pools gives the same matches.
    await db.insertInto("ScheduledAssignment").values([
      ...(["anna", "bob", "carl"] as const).map((userId) => ({ id: `f-${userId}`, scheduledPhaseId: "pool-1", userId, role: "FIGHTER" as const })),
      ...(["dirk", "eva"] as const).map((userId) => ({ id: `f-${userId}`, scheduledPhaseId: "pool-2", userId, role: "FIGHTER" as const })),
      { id: "duty", scheduledPhaseId: "pool-1", userId: judge.id, role: "JUDGE" as const },
    ]).execute();
    for (const volunteer of [judge, spare]) {
      const participant = await ensureEventParticipant(db, EVENT, volunteer.id, createdAt);
      await db.updateTable("EventParticipant").set({ isVolunteer: 1 }).where("id", "=", participant.id).execute();
    }
    await db.insertInto("Round").values([
      { id: "pool-round", stageId: "pools", roundNumber: 1 },
      { id: "bracket-round", stageId: "bracket", roundNumber: 1 },
    ]).execute();
    const match = (id: string, roundId: string, arenaId: string | null, a: string | null, b: string | null, bracket?: { round: number; position: number; kind?: "BRONZE" }) => ({
      id, roundId, arenaId, entryAId: a, entryBId: b, winnerEntryId: null, scoreA: null, scoreB: null, rulesetId: null,
      bracketRound: bracket?.round ?? null, bracketPosition: bracket?.position ?? null, bracketKind: bracket ? (bracket.kind ?? ("MAIN" as const)) : null,
    });
    await db.insertInto("Match").values([
      match("p1", "pool-round", "ring-1", "t-anna", "t-bob"),
      match("p2", "pool-round", "ring-1", "t-anna", "t-carl"),
      match("p3", "pool-round", "ring-1", "t-bob", "t-carl"),
      match("p4", "pool-round", "ring-2", "t-dirk", "t-eva"),
      match("semi-1", "bracket-round", null, "k-anna", "k-dirk", { round: 0, position: 0 }),
      match("semi-2", "bracket-round", null, "k-bob", "k-carl", { round: 0, position: 1 }),
      match("final", "bracket-round", null, null, null, { round: 1, position: 0 }),
      match("bronze", "bracket-round", null, null, null, { round: 1, position: 0, kind: "BRONZE" }),
    ]).execute();
    const live = await goLive(ctx, EVENT, admin);
    expect(live.statusCode, live.body).toBe(200);
    clock.set(local("09:30"));
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  const inject = (method: "GET" | "POST", url: string, as: TestUser, payload?: object) =>
    ctx.app.inject({ method, url: `/api/v1/events/${EVENT}${url}`, headers: bearer(as), ...(payload ? { payload } : {}) });
  async function ok(method: "GET" | "POST", url: string, as: TestUser, payload?: object) {
    const response = await inject(method, url, as, payload);
    expect(response.statusCode, `${url}: ${response.body}`).toBe(200);
    return response.json() as any;
  }
  async function refused(url: string, as: TestUser, payload: object, status: number, reason: string) {
    const response = await inject("POST", url, as, payload);
    expect(response.statusCode, `${url}: ${response.body}`).toBe(status);
    expect(response.json()).toMatchObject({ reason });
  }
  const change = (matchId: string, action: string, payload: object = {}, as: TestUser = admin) =>
    ok("POST", `/day/matches/${matchId}/${action}`, as, { reason: "Seen from the side", ...payload });
  const matchRow = (id: string) => ctx.database.selectFrom("Match").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
  const boutRow = (id: string) => ctx.database.selectFrom("LiveBout").selectAll().where("sourceMatchId", "=", id).executeTakeFirstOrThrow();
  const hit = (clientExchangeId: string, leftPoints: number, rightPoints: number) => ({ clientExchangeId, kind: "EXCHANGE", leftPoints, rightPoints });

  /** Starts the match at its table with one hit (`left`–`right`); finishes it unless `running`. */
  async function fight(matchId: string, left: number, right: number, running = false) {
    const bout = await boutRow(matchId);
    const { keeperToken } = await ctx.database.selectFrom("LiveRing").select("keeperToken").where("id", "=", bout.ringId).executeTakeFirstOrThrow();
    const deviceId = `device-${bout.ringId}`;
    const claim = await ctx.app.inject({ method: "POST", url: `/api/v1/live-rings/by-token/${keeperToken}/claim`, headers: bearer(admin), payload: { deviceId } });
    expect(claim.statusCode, claim.body).toBe(200);
    const headers = { ...bearer(admin), "x-ring-token": keeperToken, "x-device-id": deviceId };
    const post = (action: string, payload?: object) => ctx.app.inject({ method: "POST", url: `/api/v1/live-bouts/${bout.id}/${action}`, headers, ...(payload ? { payload } : {}) });
    for (const [action, payload] of [["start"], ["exchanges", hit(`${matchId}-1`, left, right)], ...(running ? [] : [["finish"]])] as Array<[string, object?]>) {
      const response = await post(action, payload);
      expect(response.statusCode, `${matchId} ${action}: ${response.body}`).toBe(200);
    }
    return post;
  }

  describe("who and when", () => {
    it("is for admins and head referees within their scope, with a reason, while the Event is live", async () => {
      await fight("p1", 1, 0);
      const body = { reason: "x", exchanges: [], warningsLeft: 0, warningsRight: 0 };
      await refused("/day/matches/p1/correction", people.anna, body, 403, "NO_MATCH_CONTROL");
      await refused("/day/matches/semi-1/reset", referee, body, 403, "NO_MATCH_CONTROL");
      await refused("/day/matches/p1/correction", referee, { ...body, reason: " " }, 400, "REASON_REQUIRED");
      expect((await ok("GET", "/day/matches/p1", people.anna)).control).toBeNull();
      expect((await ok("GET", "/day/matches/p1", referee)).control).toMatchObject({ moves: "POOL", rounds: 1, arenas: [], fighters: [], dependents: [] });
      expect((await ok("GET", "/day/matches/semi-1", referee)).control).toBeNull();
      await ctx.database.updateTable("Event").set({ status: "FINISHED" }).where("id", "=", EVENT).execute();
      await refused("/day/matches/p1/correction", referee, body, 409, "EVENT_NOT_LIVE");
      expect((await ok("GET", "/day/matches/p1", referee)).control).toBeNull();
    });
  });

  describe("correcting", () => {
    it("replaces the hits and warnings, keeps the old version and logs who and why", async () => {
      await fight("p1", 1, 0);
      const before = await ctx.database.selectFrom("LiveExchange").selectAll().where("clientExchangeId", "=", "p1-1").executeTakeFirstOrThrow();
      clock.set(local("10:00"));
      const detail = await change("p1", "correction", { exchanges: [hit("p1-1", 1, 0), hit("new", 0, 3)], warningsLeft: 2, warningsRight: 0 }, referee);
      expect(detail.match).toMatchObject({ status: "DONE", scoreA: 1, scoreB: 3, winnerEntryId: "t-bob" });
      expect(detail.full).toMatchObject({
        warningsA: 2,
        corrections: [{ revision: 1, oldScoreA: 1, oldScoreB: 0, byName: "Referee" }],
        changes: [{ kind: "RESULT_CORRECTED", reason: "Seen from the side", byName: "Referee", time: "10:00", details: { oldScoreA: 1, oldScoreB: 0, scoreA: 1, scoreB: 3 } }],
      });
      // The hit that stayed keeps its time.
      expect(detail.full.exchanges.map((exchange: any) => [exchange.clientExchangeId, exchange.at === before.createdAt])).toEqual([["p1-1", true], ["new", false]]);
    });

    it("gives a match its result that was never fought live, and refuses a running one", async () => {
      const detail = await change("p4", "correction", { exchanges: [hit("a", 0, 2)], warningsLeft: 0, warningsRight: 0 });
      expect(detail.match).toMatchObject({ status: "DONE", scoreB: 2, winnerEntryId: "t-eva" });
      await fight("p1", 1, 0, true);
      await refused("/day/matches/p1/correction", admin, { reason: "x", exchanges: [], warningsLeft: 0, warningsRight: 0 }, 409, "BOUT_RUNNING");
    });

    it("replaces a result entered in the Event admin", async () => {
      await ctx.database.updateTable("Match").set({ scoreA: 5, scoreB: 1, winnerEntryId: "t-dirk" }).where("id", "=", "p4").execute();
      await ctx.database.insertInto("Exchange").values({ id: "by-hand", matchId: "p4", scoreA: 5, scoreB: 1, details: null }).execute();
      const detail = await change("p4", "correction", { exchanges: [hit("a", 0, 1)], warningsLeft: 0, warningsRight: 0 });
      expect(detail.match).toMatchObject({ scoreA: 0, scoreB: 1, winnerEntryId: "t-eva" });
    });

    it("moves the new winner on, but leaves a next match that has started and says so", async () => {
      await fight("semi-1", 1, 0);
      const flipped = await change("semi-1", "correction", { exchanges: [hit("semi-1-1", 0, 1)], warningsLeft: 0, warningsRight: 0 });
      expect(flipped.control.dependents).toEqual([]);
      expect(await matchRow("final")).toMatchObject({ entryAId: "k-dirk" });
      expect(await matchRow("bronze")).toMatchObject({ entryAId: "k-anna" });

      await fight("semi-2", 1, 0);
      await fight("final", 1, 0, true);
      const late = await change("semi-1", "correction", { exchanges: [hit("semi-1-1", 1, 0)], warningsLeft: 0, warningsRight: 0 });
      expect(late.match.winnerEntryId).toBe("k-anna");
      expect(late.control.dependents).toEqual([{ kind: "NEXT_MATCH_STARTED", matchId: "final", names: "Dirk – Bob", differs: true }]);
      expect(await matchRow("final")).toMatchObject({ entryAId: "k-dirk" });
      expect(await matchRow("bronze")).toMatchObject({ entryAId: "k-dirk" });
    });
  });

  describe("fighting again", () => {
    it("clears the result, takes the fighter out of the next match and offers the match again", async () => {
      await refused("/day/matches/semi-1/reset", admin, { reason: "x" }, 409, "NOT_FOUGHT");
      await fight("semi-1", 1, 0);
      const detail = await change("semi-1", "reset");
      expect(detail.match).toMatchObject({ status: "UPCOMING", scoreA: null, winnerEntryId: null });
      expect(await matchRow("final")).toMatchObject({ entryAId: null });
      expect(await boutRow("semi-1")).toMatchObject({ status: "PENDING", startedAt: null });
      const post = await fight("semi-1", 0, 2);
      expect((await post("finish")).statusCode).toBe(200);
      expect(await matchRow("semi-1")).toMatchObject({ scoreB: 2, winnerEntryId: "k-dirk" });
      expect(await matchRow("final")).toMatchObject({ entryAId: "k-dirk" });
    });
  });

  describe("disqualifying", () => {
    it("for the match: ends a running one, the score stays, and it can be undone", async () => {
      const post = await fight("p1", 1, 0, true);
      const detail = await change("p1", "disqualify", { entryId: "t-anna", scope: "MATCH" }, referee);
      expect(detail.match).toMatchObject({ status: "DONE", scoreA: 1, scoreB: 0, winnerEntryId: "t-bob", disqualifiedEntryId: "t-anna" });
      expect(detail.control.disqualified).toEqual({ A: "MATCH", B: null });
      expect((await post("exchanges", hit("late", 1, 0))).statusCode).toBe(409);
      await refused("/day/matches/p1/disqualify", admin, { reason: "x", entryId: "t-anna", scope: "MATCH" }, 409, "ALREADY_DISQUALIFIED");
      await refused("/day/matches/p1/disqualify", admin, { reason: "x", entryId: "t-bob", scope: "MATCH" }, 409, "OPPONENT_DISQUALIFIED");

      const undone = await change("p1", "undo-disqualification", { entryId: "t-anna" });
      expect(undone.match).toMatchObject({ status: "DONE", winnerEntryId: "t-anna", disqualifiedEntryId: null });
    });

    it("before the match was fought: the opponent moves on, and undoing lets it be fought", async () => {
      const detail = await change("semi-1", "disqualify", { entryId: "k-anna", scope: "MATCH" });
      expect(detail.match).toMatchObject({ status: "DONE", scoreA: null, winnerEntryId: "k-dirk" });
      expect(await matchRow("final")).toMatchObject({ entryAId: "k-dirk" });
      const undone = await change("semi-1", "undo-disqualification", { entryId: "k-anna" });
      expect(undone.match).toMatchObject({ status: "UPCOMING", winnerEntryId: null });
      expect(await matchRow("final")).toMatchObject({ entryAId: null });
    });

    it("keeps a result entered in the Event admin, also after undoing", async () => {
      await ctx.database.updateTable("Match").set({ scoreA: 5, scoreB: 1, winnerEntryId: "t-dirk" }).where("id", "=", "p4").execute();
      expect((await change("p4", "disqualify", { entryId: "t-dirk", scope: "MATCH" })).match).toMatchObject({ scoreA: 5, scoreB: 1, winnerEntryId: "t-eva" });
      expect((await change("p4", "undo-disqualification", { entryId: "t-dirk" })).match).toMatchObject({ scoreA: 5, scoreB: 1, winnerEntryId: "t-dirk" });
    });

    it("for the tournament in the pools: unfought matches are void, other tournaments go on, and it can be undone", async () => {
      await fight("p1", 1, 0);
      const detail = await change("p1", "disqualify", { entryId: "t-anna", scope: "TOURNAMENT" }, referee);
      expect(detail.match).toMatchObject({ winnerEntryId: "t-bob", scoreA: 1 });
      expect(detail.control.disqualified).toEqual({ A: "TOURNAMENT", B: null });
      expect((await ok("GET", "/day/matches/p2", admin)).match).toMatchObject({ status: "VOID" });
      expect(await matchRow("p3")).toMatchObject({ withdrawnEntryId: null });
      expect(await matchRow("semi-1")).toMatchObject({ entryAId: "k-anna", winnerEntryId: null, withdrawnEntryId: null });
      expect((await ctx.database.selectFrom("EventParticipant").select("status").where("userId", "=", "anna").executeTakeFirstOrThrow()).status).not.toBe("WITHDRAWN");
      await refused("/day/matches/p2/correction", admin, { reason: "x", exchanges: [], warningsLeft: 0, warningsRight: 0 }, 409, "FIGHTER_WITHDRAWN");

      const undone = await change("p1", "undo-disqualification", { entryId: "t-anna" });
      expect(undone.match).toMatchObject({ winnerEntryId: "t-anna" });
      expect((await ok("GET", "/day/matches/p2", admin)).match).toMatchObject({ status: "UPCOMING" });
      expect(await boutRow("p2")).toMatchObject({ withdrawnSide: null });
    });

    it("for the tournament in the bracket: replaced in the bronze final, after which it can no longer be undone", async () => {
      await fight("semi-1", 1, 0);
      await change("semi-1", "disqualify", { entryId: "k-anna", scope: "TOURNAMENT" });
      expect(await matchRow("final")).toMatchObject({ entryAId: "k-dirk" });
      expect(await matchRow("bronze")).toMatchObject({ entryAId: "k-anna", withdrawnEntryId: "k-anna" });
      await refused("/day/matches/semi-1/undo-disqualification", admin, { reason: "x", entryId: "k-anna" }, 409, "DISQUALIFICATION_APPLIED");
      await fight("semi-2", 1, 0);
      expect(await matchRow("bronze")).toMatchObject({ winnerEntryId: "k-carl" });
    });

    it("is refused for the tournament while another match of the fighter runs", async () => {
      await fight("p1", 1, 0);
      await fight("p2", 1, 0, true);
      await refused("/day/matches/p1/disqualify", admin, { reason: "x", entryId: "t-anna", scope: "TOURNAMENT" }, 409, "BOUT_RUNNING");
      expect(await matchRow("p1")).toMatchObject({ winnerEntryId: "t-anna", disqualifiedEntryId: null });
    });
  });

  describe("another fighter or arena", () => {
    it("puts another fighter in a bracket match, which then has to be fought again", async () => {
      await fight("semi-1", 1, 0);
      const detail = await change("semi-1", "fighter", { side: "A", entryId: "k-eva" });
      expect(detail.match).toMatchObject({ status: "UPCOMING", fighterA: { name: "Eva" }, fighterB: { name: "Dirk" } });
      expect(await matchRow("final")).toMatchObject({ entryAId: null });
      expect(await boutRow("semi-1")).toMatchObject({ fighterLeft: "Eva", status: "PENDING" });
      await fight("semi-1", 1, 0);
      expect(await matchRow("final")).toMatchObject({ entryAId: "k-eva" });
      await refused("/day/matches/p1/fighter", admin, { reason: "x", side: "A", entryId: "t-eva" }, 409, "POOL_MATCH");
      await refused("/day/matches/semi-2/fighter", admin, { reason: "x", side: "A", entryId: "k-carl" }, 409, "ALREADY_IN_MATCH");
    });

    it("moves one bracket match to another arena, making its phase there", async () => {
      const detail = await change("semi-2", "move", { arenaId: "ring-3" });
      expect(detail.arena).toEqual({ id: "ring-3", name: "Ring 3" });
      const ring = await ctx.database.selectFrom("LiveRing").select("sourceArenaId").where("id", "=", (await boutRow("semi-2")).ringId).executeTakeFirstOrThrow();
      expect(ring.sourceArenaId).toBe("ring-3");
      await fight("semi-2", 1, 0);
      await refused("/day/matches/semi-2/move", admin, { reason: "x", arenaId: "ring-1" }, 409, "ALREADY_FOUGHT");
    });

    it("a ring shared by two tournaments belongs to the one that fights there first", async () => {
      const owner = async (arenaId: string) =>
        (await ctx.database.selectFrom("LiveRing").innerJoin("LiveTournament", "LiveTournament.id", "LiveRing.tournamentId")
          .select("LiveTournament.sourceTournamentId as id").where("sourceArenaId", "=", arenaId).executeTakeFirst())?.id;
      // The bracket (slot 2) is projected last, but the pool (slot 1) comes first.
      expect(await owner("ring-1")).toBe("t");
      for (const id of ["p1", "p2", "p3"]) await fight(id, 1, 0);
      expect(await owner("ring-1")).toBe("k");
      // Back to be fought again: its officials get the ring back.
      await change("p1", "reset", {});
      expect(await owner("ring-1")).toBe("t");
    });

    it("moves a pool as a whole, keeping its matches, until it has started", async () => {
      await refused("/day/matches/p2/move", admin, { reason: "x", arenaId: "ring-2" }, 409, "ARENA_TAKEN");
      expect((await ok("GET", "/day/matches/p2", admin)).control).toMatchObject({ moves: "POOL", arenas: [{ id: "ring-3", name: "Ring 3" }] });
      const detail = await change("p2", "move", { arenaId: "ring-3" });
      expect(detail.arena.id).toBe("ring-3");
      const arena = await ok("GET", "/day/arenas/ring-3", admin);
      expect(arena.phases.map((phase: any) => [phase.id, phase.matches.map((match: any) => match.id)])).toEqual([["pool-1", ["p1", "p2", "p3"]]]);
      await fight("p1", 1, 0);
      await refused("/day/matches/p2/move", admin, { reason: "x", arenaId: "ring-1" }, 409, "POOL_STARTED");
    });
  });

  describe("time slots", () => {
    const starts = async () => (await ok("GET", "/day/timeline", admin)).slots.map((slot: any) => slot.plannedStartTime);

    it("goes to the next slot, and lets a coming one start later or earlier with the rest following", async () => {
      expect(await starts()).toEqual(["09:00", "09:30", "10:30", "11:30"]);
      expect((await inject("POST", "/day/slots/slot-1/current", referee, {})).statusCode).toBe(403);
      await ok("POST", "/day/slots/slot-1/current", admin, {});
      expect((await ok("GET", "/day/timeline", admin)).currentSlotId).toBe("slot-1");
      expect(await starts()).toEqual(["09:00", "09:30", "10:30", "11:30"]);

      clock.set(local("10:05"));
      expect(await ok("POST", "/day/slots/slot-2/shift", admin, { startInMinutes: 15 })).toEqual({ slotId: "slot-2", shiftMinutes: -10 });
      expect(await starts()).toEqual(["09:00", "09:30", "10:20", "11:20"]);
      // Again: counted from the plan, not from the last shift.
      expect(await ok("POST", "/day/slots/slot-2/shift", admin, { startInMinutes: 40 })).toMatchObject({ shiftMinutes: 15 });
      expect(await starts()).toEqual(["09:00", "09:30", "10:45", "11:45"]);
      const schedule = await ok("GET", "/schedule", admin);
      expect((schedule.schedule.timeSlots ?? []).find((slot: any) => slot.id === "slot-2")?.shiftMinutes).toBe(15);
      await ok("POST", "/day/slots/slot-2/shift", admin, { startInMinutes: null });
      expect(await starts()).toEqual(["09:00", "09:30", "10:30", "11:30"]);
      await refused("/day/slots/slot-1/shift", admin, { startInMinutes: 5 }, 409, "SLOT_STARTED");
      clock.set("2026-12-10T10:00:00.000Z");
      await refused("/day/slots/slot-2/shift", admin, { startInMinutes: 5 }, 409, "NOT_EVENT_DAY");
    });
  });

  describe("officials", () => {
    it("replaces an official with a volunteer who is free, also while the phase runs", async () => {
      await fight("p1", 1, 0);
      expect((await ok("GET", "/day/arenas/ring-1", people.anna)).phases[0].officials).toBeNull();
      expect((await ok("GET", "/day/arenas/ring-1", coordinator)).phases[0].officials).toMatchObject([{ id: "duty", role: "JUDGE", userId: "judge", name: "Judge" }]);
      expect((await inject("GET", "/day/duties/duty/candidates", referee)).statusCode).toBe(403);
      expect((await ok("GET", "/day/duties/duty/candidates", coordinator)).candidates).toEqual([{ userId: "spare", name: "Spare", checkedIn: false, prefers: false, duties: 0 }]);
      await refused("/day/duties/duty/replace", coordinator, { userId: "anna" }, 409, "NOT_AVAILABLE");
      expect(await ok("POST", "/day/duties/duty/replace", coordinator, { userId: "spare" })).toMatchObject({ id: "duty", role: "JUDGE", userId: "spare", name: "Spare" });
      expect((await ok("GET", "/day/arenas/ring-1", admin)).phases[0].officials[0].name).toBe("Spare");
    });
  });

  describe("no-shows", () => {
    it("may be withdrawn by a head referee whose scope covers all their tournaments", async () => {
      const participant = await ctx.database.selectFrom("EventParticipant").select("id").where("userId", "=", "carl").executeTakeFirstOrThrow();
      const url = `/day/participants/${participant.id}`;
      const deskOf = async (as: TestUser) => (await ok("GET", "/desk", as)).participants.find((row: any) => row.userId === "carl").mayWithdraw;
      expect(await deskOf(referee)).toBe(false);
      await refused(`${url}/withdraw`, referee, {}, 403, "NO_WITHDRAW_RIGHT");
      await ctx.database.updateTable("EventRole").set({ tournamentId: null }).where("id", "=", "role-hr").execute();
      expect(await deskOf(referee)).toBe(true);
      expect(await deskOf(coordinator)).toBe(false);
      expect(await ok("POST", `${url}/withdraw`, referee, {})).toEqual({ id: participant.id, status: "WITHDRAWN" });
    });
  });
});
