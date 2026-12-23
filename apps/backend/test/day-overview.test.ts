import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { insertDefaultEventColors } from "../src/events/event-colors.js";
import { ensureEventParticipant } from "../src/events/event-participants.js";
import { bearer, createTestContext, goLive, insertEntry, insertUser, TestClock, type TestContext, type TestUser } from "./helpers.js";

/**
 * Event-day overviews (plan 2026-12-21 phase 4, task 2): `/api/v1/events/:id/day/...`. One Event on 2026-12-21 from
 * 09:00: check-in (30 min), slot 1 at 09:30 (pools on Ring 1 and Ring 2), slot 2 at 10:30 (bracket on Ring 1).
 * No ruleset, so the planned pace is 3 + 2 = 5 minutes per match. Times are the server's local time.
 */
const EVENT = "event";
const local = (time: string) => {
  const [hours, minutes] = time.split(":").map(Number);
  return new Date(2026, 11, 21, hours!, minutes!).toISOString();
};

describe("event-day overviews", () => {
  let ctx: TestContext;
  let clock: TestClock;
  let admin: TestUser;
  let anna: TestUser;
  let bob: TestUser;
  let carl: TestUser;
  let dirk: TestUser;
  let eva: TestUser;
  let vic: TestUser;
  let outsider: TestUser;

  beforeEach(async () => {
    clock = new TestClock();
    clock.set(local("09:00"));
    ctx = await createTestContext({ now: () => clock.now() });
    const db = ctx.database;
    admin = await insertUser(db, { id: "organizer", role: "USER", name: "Organizer" });
    anna = await insertUser(db, { id: "anna", role: "USER", name: "Anna" });
    bob = await insertUser(db, { id: "bob", role: "USER", name: "Bob" });
    carl = await insertUser(db, { id: "carl", role: "USER", name: "Carl" });
    dirk = await insertUser(db, { id: "dirk", role: "USER", name: "Dirk" });
    eva = await insertUser(db, { id: "eva", role: "USER", name: "Eva" });
    vic = await insertUser(db, { id: "vic", role: "USER", name: "Vic" });
    outsider = await insertUser(db, { id: "outsider", role: "USER", name: "Outsider" });

    await db.insertInto("Event").values({
      id: EVENT, eventName: "Day", rulesetId: null, allFightersAreVolunteers: 0, status: "PLANNED", date: "2026-12-21", startTimeMinutes: 540,
    }).execute();
    await insertDefaultEventColors(db, EVENT);
    await db.insertInto("EventAdmin").values({ eventId: EVENT, userId: admin.id, addedByUserId: admin.id, createdAt: "2026-12-01T10:00:00.000Z" }).execute();
    await db.insertInto("Tournament").values({ id: "t", eventId: EVENT, createdByUserId: admin.id, name: "Longsword", rulesetId: null, currentStageId: null, order: 0, color: "#5B8CFF" }).execute();
    await db.insertInto("Stage").values([
      { id: "pools", tournamentId: "t", type: "POOL", name: "Pools", rulesetId: null, minPoolSize: 2, maxPoolSize: 4, preferredPoolSize: 3, eliminationParticipantCount: null, timeBetweenMatchesMinutes: 2 },
      { id: "bracket", tournamentId: "t", type: "ELIMINATION", name: "Bracket", rulesetId: null, minPoolSize: null, maxPoolSize: null, preferredPoolSize: null, eliminationParticipantCount: 4, timeBetweenMatchesMinutes: 2 },
    ]).execute();
    await db.insertInto("Arena").values([
      { id: "ring-1", eventId: EVENT, name: "Ring 1", order: 1, leftColor: "#d62828", rightColor: "#2f7dfa" },
      { id: "ring-2", eventId: EVENT, name: "Ring 2", order: 2, leftColor: "#d62828", rightColor: "#2f7dfa" },
    ]).execute();
    await db.insertInto("EventSchedule").values({ id: "schedule", eventId: EVENT, currentTimeSlotId: null }).execute();
    await db.insertInto("ScheduleTimeSlot").values([
      { id: "check-in", scheduleId: "schedule", order: 0, durationMinutes: 30, label: "Check-in", color: null, isBreak: 0, isCheckIn: 1 },
      { id: "slot-1", scheduleId: "schedule", order: 1, durationMinutes: 60, label: "Morning", color: null, isBreak: 0, isCheckIn: 0 },
      { id: "slot-2", scheduleId: "schedule", order: 2, durationMinutes: 60, label: "Finals", color: null, isBreak: 0, isCheckIn: 0 },
    ]).execute();
    await db.insertInto("ScheduledPhase").values([
      { id: "pool-1", stageId: "pools", arenaId: "ring-1", timeSlotId: "slot-1" },
      { id: "pool-2", stageId: "pools", arenaId: "ring-2", timeSlotId: "slot-1" },
      { id: "bracket-1", stageId: "bracket", arenaId: "ring-1", timeSlotId: "slot-2" },
    ]).execute();
    for (const [index, fighter] of [anna, bob, carl, dirk, eva].entries()) {
      await insertEntry(db, { id: `entry-${fighter.id}`, tournamentId: "t", userId: fighter.id, seed: index + 1 });
    }
    await db.insertInto("Round").values([
      { id: "pool-round", stageId: "pools", roundNumber: 1 },
      { id: "bracket-round", stageId: "bracket", roundNumber: 1 },
    ]).execute();
    const match = (id: string, roundId: string, arenaId: string | null, a: TestUser | null, b: TestUser | null, bracket?: { round: number; position: number }) => ({
      id, roundId, arenaId, entryAId: a ? `entry-${a.id}` : null, entryBId: b ? `entry-${b.id}` : null, winnerEntryId: null, scoreA: null, scoreB: null, rulesetId: null,
      bracketRound: bracket?.round ?? null, bracketPosition: bracket?.position ?? null, bracketKind: bracket ? ("MAIN" as const) : null,
    });
    // Inserted out of order: before going live the pool order comes from the seeds.
    await db.insertInto("Match").values([
      match("pm3", "pool-round", "ring-1", bob, carl),
      match("pm1", "pool-round", "ring-1", anna, bob),
      match("pm2", "pool-round", "ring-1", anna, carl),
      match("pm4", "pool-round", "ring-2", dirk, eva),
      match("semi-1", "bracket-round", null, anna, eva, { round: 0, position: 0 }),
      match("semi-2", "bracket-round", null, bob, dirk, { round: 0, position: 1 }),
      match("final", "bracket-round", null, null, null, { round: 1, position: 0 }),
    ]).execute();
    await db.insertInto("ScheduledMatch").values([
      { matchId: "semi-1", scheduledPhaseId: "bracket-1", order: 1 },
      { matchId: "semi-2", scheduledPhaseId: "bracket-1", order: 2 },
    ]).execute();

    const volunteer = await ensureEventParticipant(db, EVENT, vic.id, "2026-12-01T10:00:00.000Z");
    await db.updateTable("EventParticipant").set({ isVolunteer: 1 }).where("id", "=", volunteer.id).execute();
    await db.insertInto("ScheduledAssignment").values([
      { id: "duty-ringmaster", scheduledPhaseId: "pool-1", userId: vic.id, role: "FACILITATOR" },
      { id: "duty-judge", scheduledPhaseId: "bracket-1", userId: vic.id, role: "JUDGE" },
    ]).execute();
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  async function get(url: string, as: TestUser) {
    return ctx.app.inject({ method: "GET", url: `/api/v1/events/${EVENT}/day${url}`, headers: bearer(as) });
  }
  async function ok(url: string, as: TestUser) {
    const response = await get(url, as);
    expect(response.statusCode, `${url}: ${response.body}`).toBe(200);
    return response.json() as any;
  }

  async function keeperHeaders(matchId: string) {
    const bout = await ctx.database.selectFrom("LiveBout").select(["id", "ringId"]).where("sourceMatchId", "=", matchId).executeTakeFirstOrThrow();
    const ring = await ctx.database.selectFrom("LiveRing").select("keeperToken").where("id", "=", bout.ringId).executeTakeFirstOrThrow();
    const deviceId = `device-${bout.ringId}`;
    const claim = await ctx.app.inject({ method: "POST", url: `/api/v1/live-rings/by-token/${ring.keeperToken}/claim`, headers: bearer(admin), payload: { deviceId } });
    expect(claim.statusCode, claim.body).toBe(200);
    return { boutId: bout.id, headers: { ...bearer(admin), "x-ring-token": ring.keeperToken, "x-device-id": deviceId } };
  }
  async function post(url: string, headers: Record<string, string>, payload?: object) {
    const response = await ctx.app.inject({ method: "POST", url, headers, ...(payload ? { payload } : {}) });
    expect(response.statusCode, `${url}: ${response.body}`).toBe(200);
    return response.json() as any;
  }

  /** Live at 09:30; pm1 fought 09:30–09:36 (Anna 1–0), pm2 running since 09:37 (Anna 2–0); now 09:39. */
  async function playMorning() {
    clock.set(local("09:30"));
    const live = await goLive(ctx, EVENT, admin);
    expect(live.statusCode, live.body).toBe(200);
    const first = await keeperHeaders("pm1");
    await post(`/api/v1/live-bouts/${first.boutId}/start`, first.headers);
    clock.set(local("09:33"));
    await post(`/api/v1/live-bouts/${first.boutId}/exchanges`, first.headers, { clientExchangeId: "x1", kind: "EXCHANGE", leftPoints: 1, rightPoints: 0 });
    clock.set(local("09:36"));
    await post(`/api/v1/live-bouts/${first.boutId}/finish`, first.headers);
    clock.set(local("09:37"));
    const second = await keeperHeaders("pm2");
    await post(`/api/v1/live-bouts/${second.boutId}/start`, second.headers);
    clock.set(local("09:38"));
    await post(`/api/v1/live-bouts/${second.boutId}/exchanges`, second.headers, { clientExchangeId: "x2", kind: "EXCHANGE", leftPoints: 2, rightPoints: 0 });
    clock.set(local("09:39"));
    return first;
  }

  it("refuses people without a place in the Event, and an unknown Event", async () => {
    for (const url of ["/arenas", "/timeline", "/arenas/ring-1", "/tournaments/t/bracket", "/me", "/matches/pm1"]) {
      const response = await get(url, outsider);
      expect(response.statusCode, url).toBe(403);
      expect(response.json()).toMatchObject({ reason: "NOT_IN_EVENT" });
    }
    const unknown = await ctx.app.inject({ method: "GET", url: "/api/v1/events/nope/day/arenas", headers: bearer(admin) });
    expect(unknown.statusCode).toBe(404);
    // A withdrawn participant has no place any more.
    await ctx.database.updateTable("EventParticipant").set({ status: "WITHDRAWN" }).where("userId", "=", eva.id).execute();
    expect((await get("/arenas", eva)).statusCode).toBe(403);
    // A role holder without a participant record may look.
    await ctx.database.insertInto("EventRole").values({ id: "role", eventId: EVENT, userId: outsider.id, role: "DIRECTOR", tournamentId: null, addedByUserId: admin.id, createdAt: "2026-12-01T10:00:00.000Z" }).execute();
    expect((await get("/arenas", outsider)).statusCode).toBe(200);
  });

  describe("rings to open", () => {
    const rings = async (as: TestUser) => {
      const response = await ctx.app.inject({ method: "GET", url: `/api/v1/events/${EVENT}/rings`, headers: bearer(as) });
      expect(response.statusCode, response.body).toBe(200);
      return (response.json() as { rings: any[] }).rings;
    };
    const byToken = (token: string, as: TestUser) =>
      ctx.app.inject({ method: "GET", url: `/api/v1/live-rings/by-token/${token}`, headers: bearer(as) });
    const headReferee = (user: TestUser, tournamentId: string | null) =>
      ctx.database.insertInto("EventRole").values({ id: `hr-${user.id}`, eventId: EVENT, userId: user.id, role: "HEAD_REFEREE", tournamentId, addedByUserId: admin.id, createdAt: "2026-12-01T10:00:00.000Z" }).execute();

    it("lists nothing before the Event is live, and refuses people without a place in it", async () => {
      expect(await rings(admin)).toEqual([]);
      const refused = await ctx.app.inject({ method: "GET", url: `/api/v1/events/${EVENT}/rings`, headers: bearer(outsider) });
      expect(refused.statusCode).toBe(403);
    });

    it("gives assigned officials their own ring, and fighters and ringmasters none", async () => {
      await playMorning();
      const [own, ...others] = await rings(vic);
      expect(others).toEqual([]);
      // Vic is ringmaster of the pool but judges the bracket: that phase makes the ring theirs.
      expect(own).toMatchObject({ arena: { id: "ring-1", name: "Ring 1" }, tournament: { id: "t" }, assigned: true, phase: { id: "bracket-1", status: "NOT_STARTED" }, activeKeeper: { userName: "Organizer" } });
      expect((await byToken(own.keeperToken, vic)).statusCode).toBe(200);
      expect(await rings(anna)).toEqual([]);

      await ctx.database.deleteFrom("ScheduledAssignment").where("id", "=", "duty-judge").execute();
      expect(await rings(vic)).toEqual([]);
    });

    it("gives Event admins and head referees every ring, running ones first", async () => {
      await playMorning();
      await headReferee(outsider, null);
      for (const user of [admin, outsider]) {
        const list = await rings(user);
        expect(list.map((ring) => [ring.arena.id, ring.assigned, ring.phase.status])).toEqual([["ring-1", false, "RUNNING"], ["ring-2", false, "NOT_STARTED"]]);
        expect((await byToken(list[1].keeperToken, user)).statusCode).toBe(200);
      }
    });

    it("limits a head referee of one tournament to its rings", async () => {
      await playMorning();
      await ctx.database.insertInto("Tournament").values({ id: "other", eventId: EVENT, createdByUserId: admin.id, name: "Sabre", rulesetId: null, currentStageId: null, order: 1, color: "#5B8CFF" }).execute();
      await headReferee(outsider, "other");
      expect(await rings(outsider)).toEqual([]);
      const token = (await rings(admin))[0].keeperToken;
      expect((await byToken(token, outsider)).statusCode).toBe(403);
      await ctx.database.updateTable("EventRole").set({ tournamentId: "t" }).where("id", "=", "hr-outsider").execute();
      expect(await rings(outsider)).toHaveLength(2);
      expect((await byToken(token, outsider)).statusCode).toBe(200);
    });
  });

  it("shows the planned day before going live, and a phase that should have started as behind", async () => {
    const before = await ok("/arenas", anna);
    expect(before.currentSlot).toMatchObject({ id: "check-in", plannedStartTime: "09:00" });
    const [ring1, ring2] = before.arenas;
    expect(ring1).toMatchObject({
      id: "ring-1",
      name: "Ring 1",
      running: null,
      phase: {
        id: "pool-1",
        name: "Pools · Ring 1 · Morning",
        tournament: { id: "t", name: "Longsword" },
        status: "NOT_STARTED",
        fought: 0,
        toGo: 3,
        total: 3,
        plannedStartTime: "09:30",
        expectedStartTime: "09:30",
        expectedEndTime: "09:45",
        behindMinutes: 0,
        paceMinutes: 5,
        plannedPaceMinutes: 5,
      },
    });
    expect(ring1.phase.plannedStart).toBe(local("09:30"));
    // Seed order before going live: Anna–Bob, Anna–Carl.
    expect(ring1.next.map((match: any) => [match.id, match.expectedStartTime, match.mine])).toEqual([["pm1", "09:30", true], ["pm2", "09:35", true]]);
    expect(ring2.phase).toMatchObject({ id: "pool-2", total: 1, expectedEndTime: "09:35" });
    expect(ring2.next[0]).toMatchObject({ id: "pm4", fighterA: { entryId: "entry-dirk", name: "Dirk" }, fighterB: { entryId: "entry-eva", name: "Eva" }, status: "UPCOMING", mine: false });

    clock.set(local("09:40"));
    const late = await ok("/arenas", anna);
    expect(late.currentSlot.id).toBe("slot-1");
    expect(late.arenas[0].phase).toMatchObject({ status: "NOT_STARTED", behindMinutes: 10, expectedStartTime: "09:40", expectedEndTime: "09:55" });
  });

  it("measures a running pool: fought/to go, ahead/behind, ETA, running match and the next two", async () => {
    await playMorning();
    const { arenas } = await ok("/arenas", vic);
    const ring1 = arenas[0];
    expect(ring1.phase).toMatchObject({
      id: "pool-1",
      status: "RUNNING",
      fought: 1,
      toGo: 2,
      total: 3,
      expectedStartTime: "09:30",
      // 1 fought at the planned 5 minutes: planned at 09:35, now 09:39.
      behindMinutes: 4,
      // Pace 5 × 5/6 + 6 × 1/6 ≈ 5.17: 09:39 + (5.17 − 2) + 5.17 ≈ 09:47.
      expectedEndTime: "09:47",
      paceMinutes: 5,
    });
    expect(ring1.running).toMatchObject({ id: "pm2", status: "RUNNING", scoreA: 2, scoreB: 0, expectedStartTime: "09:37" });
    expect(ring1.next.map((match: any) => [match.id, match.status, match.expectedStartTime])).toEqual([
      ["pm3", "UPCOMING", "09:42"],
      ["semi-1", "UPCOMING", "10:30"],
    ]);
    expect(arenas[1].phase).toMatchObject({ id: "pool-2", status: "NOT_STARTED", behindMinutes: 9, expectedStartTime: "09:39" });
  });

  it("counts a pool match voided by a withdrawal as done", async () => {
    await ctx.database.updateTable("Match").set({ withdrawnEntryId: "entry-eva" }).where("id", "=", "pm4").execute();
    const arena = await ok("/arenas/ring-2", dirk);
    expect(arena.phases[0]).toMatchObject({ status: "DONE", fought: 1, toGo: 0, behindMinutes: null });
    expect(arena.phases[0].matches[0]).toMatchObject({ id: "pm4", status: "VOID", withdrawnEntryId: "entry-eva" });
    expect(arena.phases[0].standings.map((row: any) => row.matchesPlayed)).toEqual([0, 0]);
  });

  it("lists the timeline: slots with planned start and the phases per arena", async () => {
    await playMorning();
    const timeline = await ok("/timeline", anna);
    expect(timeline.currentSlotId).toBe("slot-1");
    expect(timeline.slots.map((slot: any) => [slot.id, slot.label, slot.plannedStartTime, slot.durationMinutes, slot.isCheckIn])).toEqual([
      ["check-in", "Check-in", "09:00", 30, true],
      ["slot-1", "Morning", "09:30", 60, false],
      ["slot-2", "Finals", "10:30", 60, false],
    ]);
    expect(timeline.slots[0].phases).toEqual([]);
    expect(timeline.slots[1].phases.map((phase: any) => [phase.id, phase.arena.name, phase.status, phase.fought, phase.total])).toEqual([
      ["pool-1", "Ring 1", "RUNNING", 1, 3],
      ["pool-2", "Ring 2", "NOT_STARTED", 0, 1],
    ]);
    expect(timeline.slots[2].phases[0]).toMatchObject({ id: "bracket-1", status: "NOT_STARTED", expectedStartTime: "10:30", expectedEndTime: "10:40" });
  });

  it("shows one arena's phases with matches and pool standings", async () => {
    await playMorning();
    const arena = await ok("/arenas/ring-1", carl);
    expect(arena.arena).toEqual({ id: "ring-1", name: "Ring 1" });
    expect(arena.phases.map((phase: any) => phase.id)).toEqual(["pool-1", "bracket-1"]);
    const pool = arena.phases[0];
    expect(pool.matches.map((match: any) => [match.id, match.order, match.status, match.scoreA, match.scoreB, match.mine])).toEqual([
      ["pm1", 1, "DONE", 1, 0, false],
      ["pm2", 2, "RUNNING", 2, 0, true],
      ["pm3", 3, "UPCOMING", null, null, true],
    ]);
    expect(pool.matches[0].winnerEntryId).toBe("entry-anna");
    expect(pool.standings.map((row: any) => [row.rank, row.name, row.matchesPlayed, row.matchPoints])).toEqual([
      [1, "Anna", 1, 3],
      [2, "Carl", 0, 0],
      [3, "Bob", 1, 0],
    ]);
    expect(arena.phases[1].standings).toBeNull();
    expect((await get("/arenas/nope", carl)).statusCode).toBe(404);
  });

  it("returns a tournament's bracket as rounds of matches", async () => {
    const bracket = await ok("/tournaments/t/bracket", dirk);
    expect(bracket.tournament).toEqual({ id: "t", name: "Longsword" });
    expect(bracket.stages).toHaveLength(1);
    expect(bracket.stages[0]).toMatchObject({ id: "bracket", name: "Bracket", type: "ELIMINATION" });
    expect(bracket.stages[0].rounds.map((round: any) => [round.round, round.matches.map((match: any) => [match.id, match.position, match.fighterA?.name ?? null, match.fighterB?.name ?? null, match.status])])).toEqual([
      [0, [["semi-1", 0, "Anna", "Eva", "UPCOMING"], ["semi-2", 1, "Bob", "Dirk", "UPCOMING"]]],
      [1, [["final", 0, null, null, "UPCOMING"]]],
    ]);
    expect(bracket.stages[0].rounds[0].matches[1]).toMatchObject({ mine: true, kind: "MAIN", expectedStartTime: "10:35" });
    expect((await get("/tournaments/nope/bracket", dirk)).statusCode).toBe(404);
  });

  it("gives a fighter their pools and matches, and a volunteer their duties", async () => {
    await playMorning();
    const me = await ok("/me", anna);
    expect(me.phases.map((phase: any) => phase.id)).toEqual(["pool-1", "bracket-1"]);
    expect(me.matches.map((match: any) => [match.id, match.side, match.opponent?.name, match.status, match.arena?.id, match.phaseId])).toEqual([
      ["pm1", "A", "Bob", "DONE", "ring-1", "pool-1"],
      ["pm2", "A", "Carl", "RUNNING", "ring-1", "pool-1"],
      ["semi-1", "A", "Eva", "UPCOMING", "ring-1", "bracket-1"],
    ]);
    expect(me.matches[2]).toMatchObject({ tournament: { id: "t", name: "Longsword" }, stage: { type: "ELIMINATION" }, expectedStartTime: "10:30" });
    expect(me.duties).toEqual([]);
    expect(me.ringmasterArenaId).toBeNull();

    const duties = await ok("/me", vic);
    expect(duties.matches).toEqual([]);
    expect(duties.duties.map((duty: any) => [duty.id, duty.role, duty.phase.id, duty.phase.arena.name, duty.phase.slot.label, duty.phase.plannedStartTime, duty.phase.expectedStartTime])).toEqual([
      ["duty-ringmaster", "FACILITATOR", "pool-1", "Ring 1", "Morning", "09:30", "09:30"],
      ["duty-judge", "JUDGE", "bracket-1", "Ring 1", "Finals", "10:30", "10:30"],
    ]);
    expect(duties.ringmasterArenaId).toBe("ring-1");

    const eventDay = await ctx.app.inject({ method: "GET", url: "/api/v1/me/event-day", headers: bearer(vic) });
    expect(eventDay.json().events[0]).toMatchObject({ id: EVENT, ringmaster: true, volunteers: true });
    const annaDay = await ctx.app.inject({ method: "GET", url: "/api/v1/me/event-day", headers: bearer(anna) });
    expect(annaDay.json().events[0]).toMatchObject({ ringmaster: false, fights: true });
  });

  it("shows an own match in full detail, another participant's as the result only, and lists corrections", async () => {
    const first = await playMorning();
    const own = await ok("/matches/pm1", anna);
    expect(own).toMatchObject({
      match: { id: "pm1", status: "DONE", scoreA: 1, scoreB: 0, fighterA: { name: "Anna" }, fighterB: { name: "Bob" } },
      tournament: { id: "t", name: "Longsword" },
      stage: { id: "pools", type: "POOL" },
      phaseId: "pool-1",
      phaseName: "Pools · Ring 1 · Morning",
      arena: { id: "ring-1", name: "Ring 1" },
      detail: "FULL",
      full: { startedAt: local("09:30"), finishedAt: local("09:36"), warningsA: 0, warningsB: 0, corrections: [] },
    });
    expect(own.full.exchanges).toEqual([
      { seq: 1, clientExchangeId: "x1", kind: "EXCHANGE", pointsA: 1, pointsB: 0, isDouble: false, firstScorer: null, round: 1, at: local("09:33"), time: "09:33:00", undone: false },
    ]);

    const other = await ok("/matches/pm1", carl);
    expect(other).toMatchObject({ detail: "RESULT", full: null, match: { scoreA: 1, scoreB: 0, mine: false } });
    // A head referee of the tournament sees every match in full.
    await ctx.database.insertInto("EventRole").values({ id: "head", eventId: EVENT, userId: dirk.id, role: "HEAD_REFEREE", tournamentId: "t", addedByUserId: admin.id, createdAt: "2026-12-01T10:00:00.000Z" }).execute();
    expect((await ok("/matches/pm1", dirk)).detail).toBe("FULL");

    clock.set(local("09:45"));
    await post(`/api/v1/live-bouts/${first.boutId}/correction`, bearer(admin), {
      exchanges: [{ clientExchangeId: "c1", kind: "EXCHANGE", leftPoints: 3, rightPoints: 0, round: 1 }],
    });
    const corrected = await ok("/matches/pm1", anna);
    expect(corrected.match).toMatchObject({ scoreA: 3, scoreB: 0 });
    expect(corrected.full.corrections).toEqual([{ revision: 1, at: local("09:45"), time: "09:45", byName: "Organizer", oldScoreA: 1, oldScoreB: 0 }]);
    expect(corrected.full.exchanges.map((exchange: any) => [exchange.pointsA, exchange.at])).toEqual([[3, local("09:45")]]);
    expect((await get("/matches/nope", anna)).statusCode).toBe(404);
  });
});
