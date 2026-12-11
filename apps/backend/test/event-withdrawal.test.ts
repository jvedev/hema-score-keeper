import { poolStandings, type PoolMatchInput } from "@hema/ranking";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { syncStageArtifacts } from "../src/read-model.js";
import { bearer, createTestContext, goLive, insertEntry, insertEventAdmin, insertUser, type TestContext, type TestUser } from "./helpers.js";

/**
 * Withdrawal from an Event (plan 2026-12-09 decisions 1–5): `PATCH /api/v1/event-participants/:id {status:"WITHDRAWN"}`
 * removes the person's places in phases that have not started, voids their unfought pool bouts, re-seeds a bracket
 * that has not started, gives walkovers in a running elimination and replaces a withdrawn finalist.
 */
describe("withdrawing from an event", () => {
  let ctx: TestContext;
  let admin: TestUser;

  beforeEach(async () => {
    ctx = await createTestContext();
    admin = await insertUser(ctx.database, { id: "admin", role: "USER", name: "Admin" });
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  const db = () => ctx.database;

  async function baseEvent(): Promise<void> {
    await db().insertInto("Event").values({ id: "ev", eventName: "Day", rulesetId: null, allFightersAreVolunteers: 0 }).execute();
    await insertEventAdmin(db(), { eventId: "ev", userId: admin.id });
    await db().insertInto("Arena").values([
      { id: "a1", eventId: "ev", name: "Red", order: 1 },
      { id: "a2", eventId: "ev", name: "Blue", order: 2 },
    ] as never).execute();
    await db()
      .insertInto("Tournament")
      .values({ id: "t", eventId: "ev", createdByUserId: admin.id, name: "Open", rulesetId: null, currentStageId: null, order: 0, color: "#000000" })
      .execute();
    await db().insertInto("TournamentAdmin").values({ tournamentId: "t", userId: admin.id, addedByUserId: admin.id, createdAt: "2026-12-09T10:00:00.000Z" }).execute();
  }

  const stageRow = (id: string, type: string, extra: Record<string, unknown> = {}) => ({
    id,
    tournamentId: "t",
    type,
    name: id,
    rulesetId: null,
    minPoolSize: type === "POOL" ? 2 : null,
    maxPoolSize: type === "POOL" ? 20 : null,
    preferredPoolSize: type === "POOL" ? 4 : null,
    eliminationParticipantCount: null,
    timeBetweenMatchesMinutes: 2,
    ...extra,
  });

  async function addFighters(count: number, seeded = false): Promise<void> {
    for (let index = 1; index <= count; index += 1) {
      await insertUser(db(), { id: `u${index}`, role: "USER", name: `Fighter ${index}` });
      await insertEntry(db(), { id: `f${index}`, tournamentId: "t", userId: `u${index}`, seed: seeded ? index : null });
    }
  }

  /** Round-robin pool matches on `arenaId` where the lower-numbered fighter always wins by `margin`. */
  async function insertFoughtPool(arenaId: string, fighters: readonly string[], margin: number, prefix: string): Promise<void> {
    const existing = await db().selectFrom("Round").select("id").where("id", "=", "pool-round").executeTakeFirst();
    if (!existing) await db().insertInto("Round").values({ id: "pool-round", stageId: "pools", roundNumber: 0 }).execute();
    let number = 0;
    for (let i = 0; i < fighters.length; i += 1) {
      for (let j = i + 1; j < fighters.length; j += 1) {
        number += 1;
        await db()
          .insertInto("Match")
          .values({
            id: `${prefix}${number}`,
            roundId: "pool-round",
            arenaId,
            entryAId: fighters[i]!,
            entryBId: fighters[j]!,
            winnerEntryId: fighters[i]!,
            scoreA: margin,
            scoreB: 0,
            rulesetId: null,
          })
          .execute();
      }
    }
  }

  const call = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) =>
    ctx.app.inject({ method, url, headers: bearer(admin), ...(payload ? { payload } : {}) });

  async function participantIdOf(userId: string): Promise<string> {
    return (await db().selectFrom("EventParticipant").select("id").where("eventId", "=", "ev").where("userId", "=", userId).executeTakeFirstOrThrow()).id;
  }

  async function withdraw(userId: string) {
    return call("PATCH", `/api/v1/event-participants/${await participantIdOf(userId)}`, { status: "WITHDRAWN" });
  }

  async function withdrawOk(userId: string): Promise<void> {
    const response = await withdraw(userId);
    expect(response.statusCode, response.body).toBe(200);
  }

  /** Marks a participant withdrawn without the side effects (an earlier withdrawal, for the edge cases). */
  async function markWithdrawn(userId: string): Promise<void> {
    await db().updateTable("EventParticipant").set({ status: "WITHDRAWN" }).where("eventId", "=", "ev").where("userId", "=", userId).execute();
  }

  async function complete(matchId: string, winnerEntryId: string): Promise<void> {
    const response = await call("POST", `/api/v1/matches/${matchId}/complete`, { scoreA: 3, scoreB: 1, winnerEntryId, exchanges: [] });
    expect(response.statusCode, response.body).toBe(200);
  }

  async function fill(stageId = "bracket"): Promise<void> {
    const response = await call("POST", `/api/v1/stages/${stageId}/bracket`);
    expect(response.statusCode, response.body).toBe(200);
  }

  async function matchRow(id: string) {
    return db().selectFrom("Match").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
  }

  async function bracket() {
    const rows = await db()
      .selectFrom("Match")
      .innerJoin("Round", "Round.id", "Match.roundId")
      .selectAll("Match")
      .where("Round.stageId", "=", "bracket")
      .where("Match.bracketKind", "is not", null)
      .execute();
    const at = (round: number, position: number, kind: "MAIN" | "BRONZE" = "MAIN") => {
      const found = rows.find((row) => row.bracketRound === round && row.bracketPosition === position && row.bracketKind === kind);
      if (!found) throw new Error(`No ${kind} match at ${round}:${position}`);
      return found;
    };
    return { rows, at };
  }

  /** Plays every decided-by-seed match of a bracket round: the entry with the lower fighter number wins. */
  async function playRound(round: number): Promise<void> {
    const { rows } = await bracket();
    for (const match of rows.filter((row) => row.bracketKind === "MAIN" && row.bracketRound === round)) {
      const [a, b] = [match.entryAId!, match.entryBId!];
      await complete(match.id, Number(a.slice(1)) < Number(b.slice(1)) ? a : b);
    }
  }

  describe("pools", () => {
    /** One pool of five on a1 generated from FIGHTER assignments; u5 is also JUDGE in the bracket phase. */
    async function poolWorld(): Promise<void> {
      await baseEvent();
      await db().insertInto("Stage").values([stageRow("pools", "POOL"), stageRow("bracket", "ELIMINATION", { pairing: "standard" })] as never).execute();
      await addFighters(5, true);
      await db().insertInto("EventSchedule").values({ id: "schedule", eventId: "ev", currentTimeSlotId: null }).execute();
      await db().insertInto("ScheduleTimeSlot").values([
        { id: "slot-pools", scheduleId: "schedule", order: 1, durationMinutes: 60, label: "Pools", color: null, isBreak: 0 },
        { id: "slot-bracket", scheduleId: "schedule", order: 2, durationMinutes: 60, label: "Bracket", color: null, isBreak: 0 },
      ]).execute();
      await db().insertInto("ScheduledPhase").values([
        { id: "pool-phase", stageId: "pools", arenaId: "a1", timeSlotId: "slot-pools" },
        { id: "bracket-phase", stageId: "bracket", arenaId: "a1", timeSlotId: "slot-bracket" },
      ]).execute();
      for (let index = 1; index <= 5; index += 1) {
        await db().insertInto("ScheduledAssignment").values({ id: `fighter-${index}`, scheduledPhaseId: "pool-phase", userId: `u${index}`, role: "FIGHTER" }).execute();
      }
      await db().insertInto("ScheduledAssignment").values({ id: "judge-5", scheduledPhaseId: "bracket-phase", userId: "u5", role: "JUDGE" }).execute();
      await syncStageArtifacts(db(), ["pools"]);
    }

    it("deleting a participant removes their pool place and official duty and regenerates the pool", async () => {
      await poolWorld();
      expect(await poolMatches()).toHaveLength(10);

      const response = await call("DELETE", `/api/v1/event-participants/${await participantIdOf("u5")}`);
      expect(response.statusCode, response.body).toBe(204);

      expect(await db().selectFrom("ScheduledAssignment").select("id").where("userId", "=", "u5").execute()).toEqual([]);
      const matches = await poolMatches();
      expect(matches).toHaveLength(6);
      expect(matches.some((match) => match.entryAId === null || match.entryBId === null)).toBe(false);
    });

    async function poolMatches() {
      return db().selectFrom("Match").innerJoin("Round", "Round.id", "Match.roundId").selectAll("Match").where("Round.stageId", "=", "pools").execute();
    }

    const between = (matches: Awaited<ReturnType<typeof poolMatches>>, a: string, b: string) =>
      matches.find((match) => [match.entryAId, match.entryBId].sort().join() === [a, b].sort().join())!;

    it("withdrawing before the pool starts removes pool and official places", async () => {
      await poolWorld();
      expect(await poolMatches()).toHaveLength(10);

      await withdrawOk("u5");

      const assignments = await db().selectFrom("ScheduledAssignment").select("id").where("userId", "=", "u5").execute();
      expect(assignments).toEqual([]);
      const matches = await poolMatches();
      expect(matches).toHaveLength(6);
      expect(matches.some((match) => match.entryAId === "f5" || match.entryBId === "f5")).toBe(false);
      expect(await db().selectFrom("Entry").select("id").where("id", "=", "f5").executeTakeFirst()).toBeDefined();
      const participant = await db().selectFrom("EventParticipant").selectAll().where("userId", "=", "u5").executeTakeFirstOrThrow();
      expect(participant).toMatchObject({ status: "WITHDRAWN", withdrawnAt: expect.any(String), withdrawnByUserId: admin.id });
    });

    /** The pool with every match but f3–f5 and f4–f5 fought, then taken live. */
    async function halfwayWorld(): Promise<void> {
      await poolWorld();
      for (const match of await poolMatches()) {
        const pair = [match.entryAId, match.entryBId].sort().join();
        if (pair === "f3,f5" || pair === "f4,f5") continue;
        const winner = [match.entryAId!, match.entryBId!].sort()[0]!;
        await complete(match.id, winner);
      }
      const live = await goLive(ctx, "ev", admin);
      expect(live.statusCode, live.body).toBe(200);
    }

    it("halfway through the pool voids the unfought bouts", async () => {
      await halfwayWorld();
      await withdrawOk("u5");

      const matches = await poolMatches();
      expect(between(matches, "f1", "f5")).toMatchObject({ winnerEntryId: "f1", scoreA: 3, scoreB: 1, withdrawnEntryId: null });
      expect(between(matches, "f2", "f5")).toMatchObject({ winnerEntryId: "f2", scoreA: 3, scoreB: 1, withdrawnEntryId: null });
      for (const voided of [between(matches, "f3", "f5"), between(matches, "f4", "f5")]) {
        expect(voided).toMatchObject({ winnerEntryId: null, scoreA: null, scoreB: null, withdrawnEntryId: "f5" });
        const bout = await db().selectFrom("LiveBout").select(["withdrawnSide", "status"]).where("sourceMatchId", "=", voided.id).executeTakeFirstOrThrow();
        expect(bout).toEqual({ withdrawnSide: voided.entryAId === "f5" ? "LEFT" : "RIGHT", status: "PENDING" });
      }
      // The fighter keeps their place in the started pool phase; the judge duty in the bracket phase is gone.
      const assignments = await db().selectFrom("ScheduledAssignment").select("id").where("userId", "=", "u5").execute();
      expect(assignments.map((row) => row.id)).toEqual(["fighter-5"]);

      // The pool standings (as the pool results screen computes them from the event payload) rank the rest as if
      // the void bouts did not exist.
      const event = (await call("GET", "/api/v1/events/ev")).json() as {
        tournaments: Array<{ stages: Array<{ id: string; rounds: Array<{ matches: Array<PoolMatchInput & { withdrawnEntryId: string | null }> }> }> }>;
      };
      const apiMatches = event.tournaments[0]!.stages.find((stage) => stage.id === "pools")!.rounds.flatMap((round) => round.matches);
      expect(apiMatches.filter((match) => match.withdrawnEntryId === "f5")).toHaveLength(2);
      const fighters = ["f1", "f2", "f3", "f4", "f5"].map((entryId, index) => ({ entryId, seed: index + 1 }));
      const withMarks = poolStandings(fighters, apiMatches.map((match) => ({ ...match, withdrawn: match.withdrawnEntryId !== null })));
      const without = poolStandings(fighters, apiMatches.filter((match) => match.withdrawnEntryId === null));
      expect(withMarks).toEqual(without);

      // The pool counts as finished: the bracket fills, without the withdrawn fighter.
      await fill();
      const { rows } = await bracket();
      const inBracket = new Set(rows.flatMap((row) => [row.entryAId, row.entryBId]).filter((id) => id !== null));
      expect([...inBracket].sort()).toEqual(["f1", "f2", "f3", "f4"]);
    });

    it("running bout blocks withdrawal", async () => {
      await halfwayWorld();
      const matches = await poolMatches();
      await db().updateTable("LiveBout").set({ status: "RUNNING" }).where("sourceMatchId", "=", between(matches, "f3", "f5").id).execute();

      const response = await withdraw("u5");
      expect(response.statusCode).toBe(409);
      expect(response.json().reason).toBe("BOUT_RUNNING");
      expect((await db().selectFrom("EventParticipant").select("status").where("userId", "=", "u5").executeTakeFirstOrThrow()).status).toBe("CONFIRMED");
      expect((await poolMatches()).some((match) => match.withdrawnEntryId !== null)).toBe(false);
      expect(await db().selectFrom("ScheduledAssignment").select("id").where("userId", "=", "u5").execute()).toHaveLength(2);
    });

    it("live scoring refuses a withdrawn bout", async () => {
      await halfwayWorld();
      await withdrawOk("u5");
      const bout = await db()
        .selectFrom("LiveBout")
        .select("id")
        .where("sourceMatchId", "=", between(await poolMatches(), "f4", "f5").id)
        .executeTakeFirstOrThrow();
      const start = await call("POST", `/api/v1/live-bouts/${bout.id}/start`);
      expect(start.statusCode).toBe(409);
      expect(start.json().reason).toBe("FIGHTER_WITHDRAWN");
      const exchange = await call("POST", `/api/v1/live-bouts/${bout.id}/exchanges`, {
        clientExchangeId: "x1", kind: "EXCHANGE", leftPoints: 1, rightPoints: 0, round: 1,
      });
      expect(exchange.statusCode).toBe(409);
      expect(exchange.json().reason).toBe("FIGHTER_WITHDRAWN");
    });

    it("completing a void pool match is refused", async () => {
      await poolWorld();
      // The pool has started (f1–f2 is fought), so the fighter keeps the place and the unfought bouts become void.
      await complete(between(await poolMatches(), "f1", "f2").id, "f1");
      await withdrawOk("u5");
      const voided = between(await poolMatches(), "f1", "f5");
      expect(voided.withdrawnEntryId).toBe("f5");

      const refused = await call("POST", `/api/v1/matches/${voided.id}/complete`, { scoreA: 3, scoreB: 1, winnerEntryId: "f1", exchanges: [] });
      expect(refused.statusCode).toBe(409);
      expect(refused.json().reason).toBe("FIGHTER_WITHDRAWN");
      expect(await matchRow(voided.id)).toMatchObject({ winnerEntryId: null, scoreA: null });
    });

    it("undo only before any mark", async () => {
      await poolWorld();
      await withdrawOk("u5");
      const undone = await call("PATCH", `/api/v1/event-participants/${await participantIdOf("u5")}`, { status: "CONFIRMED" });
      expect(undone.statusCode, undone.body).toBe(200);
      expect(undone.json()).toMatchObject({ status: "CONFIRMED", withdrawnAt: null, withdrawnBy: null });
    });

    it("undo is refused once a match carries the withdrawal mark", async () => {
      await halfwayWorld();
      await withdrawOk("u5");
      const refused = await call("PATCH", `/api/v1/event-participants/${await participantIdOf("u5")}`, { status: "CONFIRMED" });
      expect(refused.statusCode).toBe(409);
      expect(refused.json().reason).toBe("WITHDRAWAL_APPLIED");
    });

    it("a withdrawn person's entry cannot move to another tournament of the Event", async () => {
      await poolWorld();
      await db()
        .insertInto("Tournament")
        .values({ id: "t2", eventId: "ev", createdByUserId: admin.id, name: "Sabre", rulesetId: null, currentStageId: null, order: 1, color: "#000000" })
        .execute();
      await withdrawOk("u5");
      const moved = await call("PATCH", "/api/v1/entries/f5", { tournamentId: "t2" });
      expect(moved.statusCode).toBe(409);
      expect(moved.json().reason).toBe("PARTICIPANT_WITHDRAWN");
    });
  });

  describe("after the pools", () => {
    it("the bracket is re-seeded without the withdrawn fighter", async () => {
      await baseEvent();
      await db().insertInto("Stage").values([
        stageRow("pools", "POOL"),
        stageRow("bracket", "ELIMINATION", { eliminationParticipantCount: 16, pairing: "standard" }),
      ] as never).execute();
      await addFighters(17);
      await insertFoughtPool("a1", Array.from({ length: 17 }, (_, index) => `f${index + 1}`), 5, "pm");
      await fill();
      expect((await bracket()).at(0, 0)).toMatchObject({ entryAId: "f1", entryBId: "f16" });

      await withdrawOk("u3");

      const { rows, at } = await bracket();
      const inBracket = rows.flatMap((row) => [row.entryAId, row.entryBId]);
      expect(inBracket).not.toContain("f3");
      expect(inBracket).toContain("f17");
      // f17 is the 16th seed now: it meets seed 1 in the first match.
      expect(at(0, 0)).toMatchObject({ entryAId: "f1", entryBId: "f17" });
      expect(rows.every((row) => row.withdrawnEntryId === null && row.winnerEntryId === null)).toBe(true);
    });

    it("while LIVE, the re-seeded bracket gets new live bouts with ring places and none for the withdrawn fighter", async () => {
      await baseEvent();
      await db().insertInto("Stage").values([
        stageRow("pools", "POOL"),
        stageRow("bracket", "ELIMINATION", { eliminationParticipantCount: 16, pairing: "standard" }),
      ] as never).execute();
      await db().insertInto("EventSchedule").values({ id: "schedule", eventId: "ev", currentTimeSlotId: null }).execute();
      await db().insertInto("ScheduleTimeSlot").values({ id: "slot-bracket", scheduleId: "schedule", order: 1, durationMinutes: 60, label: "Bracket", color: null, isBreak: 0 }).execute();
      await db().insertInto("ScheduledPhase").values([
        { id: "phase-a1", stageId: "bracket", arenaId: "a1", timeSlotId: "slot-bracket" },
        { id: "phase-a2", stageId: "bracket", arenaId: "a2", timeSlotId: "slot-bracket" },
      ]).execute();
      await addFighters(17);
      // Fought by hand without a ring, so going live leaves the pool alone.
      await insertFoughtPool(null as never, Array.from({ length: 17 }, (_, index) => `f${index + 1}`), 5, "pm");
      await fill();
      const live = await goLive(ctx, "ev", admin);
      expect(live.statusCode, live.body).toBe(200);

      const liveBouts = async () =>
        db()
          .selectFrom("LiveBout")
          .innerJoin("Match", "Match.id", "LiveBout.sourceMatchId")
          .innerJoin("Round", "Round.id", "Match.roundId")
          .select(["LiveBout.id as id", "LiveBout.sourceMatchId as matchId", "LiveBout.ringId as ringId", "LiveBout.scheduledPhaseId as phaseId", "LiveBout.status as status", "LiveBout.fighterLeft as left", "LiveBout.fighterRight as right", "LiveBout.withdrawnSide as withdrawnSide"])
          .where("Round.stageId", "=", "bracket")
          .execute();
      const before = await liveBouts();
      expect(before.length).toBeGreaterThanOrEqual(8);
      expect(before.some((bout) => bout.left === "Fighter 3" || bout.right === "Fighter 3")).toBe(true);

      await withdrawOk("u3");

      const { rows, at } = await bracket();
      expect(rows.flatMap((row) => [row.entryAId, row.entryBId])).not.toContain("f3");
      expect(at(0, 0)).toMatchObject({ entryAId: "f1", entryBId: "f17" });
      const after = await liveBouts();
      expect(after.some((bout) => bout.left === "Fighter 3" || bout.right === "Fighter 3")).toBe(false);
      // Every first-round match has a waiting live bout on a ring, with its fighters as they are now.
      const names = new Map((await db().selectFrom("Entry").innerJoin("User", "User.id", "Entry.userId").select(["Entry.id as id", "User.name as name"]).execute()).map((row) => [row.id, row.name]));
      for (const match of rows.filter((row) => row.bracketKind === "MAIN" && row.bracketRound === 0)) {
        const place = await db().selectFrom("ScheduledMatch").select("scheduledPhaseId").where("matchId", "=", match.id).executeTakeFirst();
        expect(place, `ring place of ${match.entryAId}–${match.entryBId}`).toBeDefined();
        const bout = after.find((item) => item.matchId === match.id);
        expect(bout, `live bout of ${match.entryAId}–${match.entryBId}`).toBeDefined();
        expect(bout).toMatchObject({ status: "PENDING", withdrawnSide: null });
        expect(bout!.phaseId).toBe(place!.scheduledPhaseId);
        expect([bout!.left, bout!.right].sort()).toEqual([names.get(match.entryAId!), names.get(match.entryBId!)].sort());
      }
      // No live bout points at a match of the old bracket.
      expect(after.every((bout) => rows.some((row) => row.id === bout.matchId))).toBe(true);
    });
  });

  describe("elimination with pools (8 fighters, seeds f1 f5 f2 f6 f3 f7 f4 f8)", () => {
    async function pooledBracket(bracketSettings: Record<string, unknown> = {}): Promise<void> {
      await baseEvent();
      await db().insertInto("Stage").values([
        stageRow("pools", "POOL"),
        stageRow("bracket", "ELIMINATION", { eliminationParticipantCount: 8, ...bracketSettings }),
      ] as never).execute();
      await addFighters(8);
      await insertFoughtPool("a1", ["f1", "f2", "f3", "f4"], 5, "pa");
      await insertFoughtPool("a2", ["f5", "f6", "f7", "f8"], 3, "pb");
      await fill();
    }

    it("elimination walkover advances the opponent", async () => {
      await pooledBracket();
      const before = await bracket();
      expect(before.at(0, 0)).toMatchObject({ entryAId: "f1", entryBId: "f8" });
      // Another quarter-final has been fought, so the elimination is running.
      await complete(before.at(0, 1).id, before.at(0, 1).entryAId!);

      await withdrawOk("u8");

      const { at } = await bracket();
      expect(at(0, 0)).toMatchObject({ winnerEntryId: "f1", scoreA: null, scoreB: null, withdrawnEntryId: "f8" });
      expect(at(1, 0).entryAId).toBe("f1");
    });

    it("gold finalist withdraws without a bronze match while the other semi-final is open: the choice waits for it", async () => {
      await pooledBracket({ bronzeMatch: 0 });
      const quarter = await bracket();
      await complete(quarter.at(0, 0).id, "f1");
      await complete(quarter.at(0, 1).id, "f6");
      await complete(quarter.at(0, 2).id, "f5");
      await complete(quarter.at(0, 3).id, "f2");
      // Only the first semi-final is decided: f1 beats f6 (seed 4).
      await complete((await bracket()).at(1, 0).id, "f1");

      await withdrawOk("u1");

      // f6 is the only semi-final loser so far; nobody takes the place until f5–f2 is decided.
      expect((await bracket()).at(2, 0)).toMatchObject({ entryAId: "f1", winnerEntryId: null, withdrawnEntryId: "f1" });

      await complete((await bracket()).at(1, 1).id, "f5");

      // f2 (seed 3) ranks above f6 (seed 4).
      expect((await bracket()).at(2, 0)).toMatchObject({ entryAId: "f2", entryBId: "f5", winnerEntryId: null, withdrawnEntryId: "f1" });
    });

    it("gold finalist withdraws without a bronze match: the best-ranked semi-final loser takes the place", async () => {
      await pooledBracket({ bronzeMatch: 0 });
      // Quarter-finals: f1 beats f8, f6 beats f3, f5 beats f4, f2 beats f7.
      const quarter = await bracket();
      await complete(quarter.at(0, 0).id, "f1");
      await complete(quarter.at(0, 1).id, "f6");
      await complete(quarter.at(0, 2).id, "f5");
      await complete(quarter.at(0, 3).id, "f2");
      // Semi-finals: f1 beats f6 (seed 4), f5 beats f2 (seed 3).
      const semi = await bracket();
      expect(semi.at(1, 0)).toMatchObject({ entryAId: "f1", entryBId: "f6" });
      expect(semi.at(1, 1)).toMatchObject({ entryAId: "f5", entryBId: "f2" });
      await complete(semi.at(1, 0).id, "f1");
      await complete(semi.at(1, 1).id, "f5");

      await withdrawOk("u1");

      const final = (await bracket()).at(2, 0);
      expect(final).toMatchObject({ entryAId: "f2", entryBId: "f5", winnerEntryId: null, withdrawnEntryId: "f1" });
    });
  });

  describe("elimination by entry seed (16 fighters; the lower number is the better seed)", () => {
    /**
     * Fills and plays the bracket up to the finals: the better seed always wins, so the quarter-final losers are
     * f5–f8, the semi-final losers f4 (bronze side A) and f3 (side B), and the final is f1 against f2.
     */
    async function seededBracket(options: { bronzeMatch?: boolean; playSemis?: boolean; ringPhases?: boolean } = {}): Promise<void> {
      await baseEvent();
      await db().insertInto("Stage").values([
        stageRow("bracket", "ELIMINATION", { seeding: "by-entry-seed", pairing: "standard", bronzeMatch: options.bronzeMatch === false ? 0 : 1 }),
      ] as never).execute();
      if (options.ringPhases) {
        // One bracket phase per ring, so the bracket's matches get ring places and become live bouts on going live.
        await db().insertInto("EventSchedule").values({ id: "schedule", eventId: "ev", currentTimeSlotId: null }).execute();
        await db().insertInto("ScheduleTimeSlot").values({ id: "slot-bracket", scheduleId: "schedule", order: 1, durationMinutes: 60, label: "Bracket", color: null, isBreak: 0 }).execute();
        await db().insertInto("ScheduledPhase").values([
          { id: "phase-a1", stageId: "bracket", arenaId: "a1", timeSlotId: "slot-bracket" },
          { id: "phase-a2", stageId: "bracket", arenaId: "a2", timeSlotId: "slot-bracket" },
        ]).execute();
      }
      await addFighters(16, true);
      await fill();
      if (options.playSemis === false) return;
      await playRound(0);
      await playRound(1);
      await playRound(2);
      const { at } = await bracket();
      expect(at(3, 0)).toMatchObject({ entryAId: "f1", entryBId: "f2" });
      if (options.bronzeMatch !== false) expect(at(3, 0, "BRONZE")).toMatchObject({ entryAId: "f4", entryBId: "f3" });
    }

    it("gold finalist withdraws before the bronze final: the bronze winner takes the place", async () => {
      await seededBracket();
      await withdrawOk("u1");

      let { at } = await bracket();
      expect(at(3, 0)).toMatchObject({ entryAId: "f1", winnerEntryId: null, awaitsBronzeWinner: 1, withdrawnEntryId: "f1" });

      await complete(at(3, 0, "BRONZE").id, "f3");

      ({ at } = await bracket());
      expect(at(3, 0)).toMatchObject({ entryAId: "f3", entryBId: "f2", winnerEntryId: null, awaitsBronzeWinner: 0 });
    });

    it("gold finalist withdraws after the bronze final: the bronze winner moves up at once", async () => {
      await seededBracket();
      await complete((await bracket()).at(3, 0, "BRONZE").id, "f3");

      await withdrawOk("u1");

      expect((await bracket()).at(3, 0)).toMatchObject({ entryAId: "f3", entryBId: "f2", winnerEntryId: null, awaitsBronzeWinner: 0, withdrawnEntryId: "f1" });
    });

    it("completing a gold final that waits for the bronze winner is refused; the bronze result still moves up", async () => {
      await seededBracket();
      await withdrawOk("u1");
      const final = (await bracket()).at(3, 0);
      const refused = await call("POST", `/api/v1/matches/${final.id}/complete`, { scoreA: 3, scoreB: 1, winnerEntryId: "f2", exchanges: [] });
      expect(refused.statusCode).toBe(409);
      expect(refused.json().reason).toBe("FIGHTER_WITHDRAWN");

      await complete((await bracket()).at(3, 0, "BRONZE").id, "f3");
      expect((await bracket()).at(3, 0)).toMatchObject({ entryAId: "f3", entryBId: "f2", winnerEntryId: null });
    });

    it("a gold final that received a replacement can be completed by hand", async () => {
      await seededBracket();
      await complete((await bracket()).at(3, 0, "BRONZE").id, "f3");
      await withdrawOk("u1");
      const final = (await bracket()).at(3, 0);
      expect(final).toMatchObject({ entryAId: "f3", entryBId: "f2", withdrawnEntryId: "f1" });
      const done = await call("POST", `/api/v1/matches/${final.id}/complete`, { scoreA: 3, scoreB: 1, winnerEntryId: "f3", exchanges: [] });
      expect(done.statusCode).toBe(200);
    });

    it("a bronze match that received a replacement can be completed by hand", async () => {
      await seededBracket();
      await withdrawOk("u4");
      const bronze = (await bracket()).at(3, 0, "BRONZE");
      expect(bronze).toMatchObject({ entryAId: "f5", entryBId: "f3", withdrawnEntryId: "f4" });
      const done = await call("POST", `/api/v1/matches/${bronze.id}/complete`, { scoreA: 3, scoreB: 1, winnerEntryId: "f5", exchanges: [] });
      expect(done.statusCode).toBe(200);
    });

    it("completing a match with a withdrawn fighter is refused even without a mark", async () => {
      await seededBracket();
      await markWithdrawn("u2");
      const final = (await bracket()).at(3, 0);
      const refused = await call("POST", `/api/v1/matches/${final.id}/complete`, { scoreA: 3, scoreB: 1, winnerEntryId: "f1", exchanges: [] });
      expect(refused.statusCode).toBe(409);
      expect(refused.json().reason).toBe("FIGHTER_WITHDRAWN");
    });

    it("bronze finalist withdraws: the best quarter-final loser takes the place", async () => {
      await seededBracket();
      await withdrawOk("u4");
      expect((await bracket()).at(3, 0, "BRONZE")).toMatchObject({ entryAId: "f5", entryBId: "f3", winnerEntryId: null, withdrawnEntryId: "f4" });
    });

    it("bronze finalist withdraws with every quarter-final loser gone: the best round-of-16 loser takes the place", async () => {
      await seededBracket();
      for (const userId of ["u5", "u6", "u7", "u8"]) await markWithdrawn(userId);
      await withdrawOk("u4");
      expect((await bracket()).at(3, 0, "BRONZE")).toMatchObject({ entryAId: "f9", entryBId: "f3" });
    });

    it("bronze finalist withdraws with no loser left: walkover for the other bronze finalist", async () => {
      await seededBracket();
      for (let index = 5; index <= 16; index += 1) await markWithdrawn(`u${index}`);
      await withdrawOk("u4");
      expect((await bracket()).at(3, 0, "BRONZE")).toMatchObject({ entryAId: "f4", entryBId: "f3", winnerEntryId: "f3", scoreA: null, withdrawnEntryId: "f4" });
    });

    it("bronze finalist withdraws while a quarter-final in the other half is open: the choice waits for it", async () => {
      await seededBracket({ playSemis: false });
      await playRound(0);
      // Quarter-finals in the top half: f1 beats f8, f4 beats f5; semi-final f1 beats f4, who goes to the bronze match.
      let { at } = await bracket();
      await complete(at(1, 0).id, "f1");
      await complete(at(1, 1).id, "f4");
      await complete((await bracket()).at(2, 0).id, "f1");
      expect((await bracket()).at(3, 0, "BRONZE").entryAId).toBe("f4");

      await withdrawOk("u4");

      ({ at } = await bracket());
      expect(at(3, 0, "BRONZE")).toMatchObject({ entryAId: "f4", winnerEntryId: null, withdrawnEntryId: "f4" });
      // Bottom half (quarter-finals f2–f7 and f3–f6): f6 upsets f3 (seed 3, now the best quarter-final loser), but
      // f2–f7 is still open: still waiting.
      expect(at(1, 3)).toMatchObject({ entryAId: "f3", entryBId: "f6" });
      await complete(at(1, 3).id, "f6");
      ({ at } = await bracket());
      expect(at(3, 0, "BRONZE").entryAId).toBe("f4");

      expect(at(1, 2)).toMatchObject({ entryAId: "f2", entryBId: "f7" });
      await complete(at(1, 2).id, "f2");

      expect((await bracket()).at(3, 0, "BRONZE")).toMatchObject({ entryAId: "f3", winnerEntryId: null, withdrawnEntryId: "f4" });
    });

    /** Takes the Event live and checks that no bout of the final can be started and nobody is in it twice. */
    async function expectFinalBlocked(): Promise<void> {
      const final = (await bracket()).at(3, 0);
      expect(final.entryAId).not.toBe(final.entryBId);
      expect(final.winnerEntryId).toBeNull();
      const live = await goLive(ctx, "ev", admin);
      expect(live.statusCode, live.body).toBe(200);
      const bout = await db().selectFrom("LiveBout").select(["id", "withdrawnSide"]).where("sourceMatchId", "=", final.id).executeTakeFirstOrThrow();
      expect(bout.withdrawnSide).not.toBeNull();
      const start = await call("POST", `/api/v1/live-bouts/${bout.id}/start`);
      expect(start.statusCode).toBe(409);
      expect(start.json().reason).toBe("FIGHTER_WITHDRAWN");
    }

    async function undo(userId: string) {
      return call("PATCH", `/api/v1/event-participants/${await participantIdOf(userId)}`, { status: "CONFIRMED" });
    }

    async function expectUndoRefused(userId: string): Promise<void> {
      const refused = await undo(userId);
      expect(refused.statusCode, refused.body).toBe(409);
      expect(refused.json().reason).toBe("WITHDRAWAL_APPLIED");
    }

    it("semi-finalist withdraws while the other quarter-final is open: they are replaced in the bronze match", async () => {
      await seededBracket({ playSemis: false });
      await playRound(0);
      // Quarter-final f1–f8 is fought; f4–f5 (the other quarter-final feeding f1's semi-final) is still open.
      await complete((await bracket()).at(1, 0).id, "f1");

      await withdrawOk("u1");

      let { at } = await bracket();
      expect(at(2, 0)).toMatchObject({ entryAId: "f1", entryBId: null, winnerEntryId: null, withdrawnEntryId: "f1" });

      // f4 wins the quarter-final and the semi-final by walkover; f1 lands in the bronze match and must be marked there.
      await complete(at(1, 1).id, "f4");
      ({ at } = await bracket());
      expect(at(2, 0)).toMatchObject({ winnerEntryId: "f4", withdrawnEntryId: "f1" });
      expect(at(3, 0, "BRONZE")).toMatchObject({ entryAId: "f1", winnerEntryId: null, withdrawnEntryId: "f1" });

      // The bottom-half quarter-finals decide who is the best quarter-final loser: f5 (seed 5).
      await complete(at(1, 2).id, "f2");
      await complete(at(1, 3).id, "f3");
      ({ at } = await bracket());
      expect(at(3, 0, "BRONZE")).toMatchObject({ entryAId: "f5", winnerEntryId: null, withdrawnEntryId: "f1" });
      await complete(at(2, 1).id, "f2");
      expect((await bracket()).at(3, 0, "BRONZE")).toMatchObject({ entryAId: "f5", entryBId: "f3", winnerEntryId: null });
      await expectUndoRefused("u1");
    });

    it("second gold finalist withdraws after the bronze winner moved up: the bronze loser takes the place", async () => {
      await seededBracket({ ringPhases: true });
      await complete((await bracket()).at(3, 0, "BRONZE").id, "f3");
      await withdrawOk("u1");
      expect((await bracket()).at(3, 0)).toMatchObject({ entryAId: "f3", entryBId: "f2" });

      await withdrawOk("u2");

      expect((await bracket()).at(3, 0)).toMatchObject({ entryAId: "f3", entryBId: "f4", winnerEntryId: null, withdrawnEntryId: "f2" });
      // f1's place was taken even though the mark moved on: the undo stays refused.
      await expectUndoRefused("u1");
      await expectUndoRefused("u2");
      const live = await goLive(ctx, "ev", admin);
      expect(live.statusCode, live.body).toBe(200);
      const bout = await db().selectFrom("LiveBout").select("withdrawnSide").where("sourceMatchId", "=", (await bracket()).at(3, 0).id).executeTakeFirstOrThrow();
      expect(bout.withdrawnSide).toBeNull();
    });

    it("gold replacement withdraws: the next in line takes the place, then the opponent wins by walkover", async () => {
      await seededBracket();
      await complete((await bracket()).at(3, 0, "BRONZE").id, "f3");
      await withdrawOk("u1");
      expect((await bracket()).at(3, 0)).toMatchObject({ entryAId: "f3", entryBId: "f2", withdrawnEntryId: "f1" });

      // The bronze winner who moved up withdraws: the bronze loser is next in line.
      await withdrawOk("u3");
      expect((await bracket()).at(3, 0)).toMatchObject({ entryAId: "f4", entryBId: "f2", winnerEntryId: null, withdrawnEntryId: "f3" });
      await expectUndoRefused("u1");
      await expectUndoRefused("u3");

      // Nobody is left: f2 wins by walkover.
      await withdrawOk("u4");
      expect((await bracket()).at(3, 0)).toMatchObject({ entryAId: "f4", entryBId: "f2", winnerEntryId: "f2", scoreA: null, withdrawnEntryId: "f4" });
    });

    it("gold replacement withdraws without a bronze match: the next semi-final loser takes the place", async () => {
      await seededBracket({ bronzeMatch: false });
      // Without a bronze match the semi-final losers are f4 (seed 4) and f3 (seed 3): f3 takes f1's place.
      await withdrawOk("u1");
      expect((await bracket()).at(3, 0)).toMatchObject({ entryAId: "f3", entryBId: "f2", withdrawnEntryId: "f1" });

      await withdrawOk("u3");

      expect((await bracket()).at(3, 0)).toMatchObject({ entryAId: "f4", entryBId: "f2", winnerEntryId: null, withdrawnEntryId: "f3" });
    });

    it("both gold finalists withdraw before the bronze final: nobody advances", async () => {
      await seededBracket({ ringPhases: true });
      await withdrawOk("u1");
      await withdrawOk("u2");

      expect((await bracket()).at(3, 0)).toMatchObject({ entryAId: "f1", entryBId: "f2", winnerEntryId: null, awaitsBronzeWinner: 0, withdrawnEntryId: "f1" });
      // Deciding the bronze final no longer moves its winner into the final.
      await complete((await bracket()).at(3, 0, "BRONZE").id, "f3");
      expect((await bracket()).at(3, 0)).toMatchObject({ entryAId: "f1", entryBId: "f2", winnerEntryId: null });
      await expectFinalBlocked();
    });

    it("the other bronze finalist withdraws after a replacement: the next quarter-final loser takes that place", async () => {
      await seededBracket();
      await withdrawOk("u4");
      expect((await bracket()).at(3, 0, "BRONZE")).toMatchObject({ entryAId: "f5", entryBId: "f3" });

      await withdrawOk("u3");

      const bronze = (await bracket()).at(3, 0, "BRONZE");
      expect(bronze).toMatchObject({ entryAId: "f5", entryBId: "f6", winnerEntryId: null, withdrawnEntryId: "f3" });
      await expectUndoRefused("u4");
    });

    it("bronze replacement withdraws: the next quarter-final loser takes the place", async () => {
      await seededBracket();
      await withdrawOk("u4");
      expect((await bracket()).at(3, 0, "BRONZE")).toMatchObject({ entryAId: "f5", entryBId: "f3", withdrawnEntryId: "f4" });

      await withdrawOk("u5");

      expect((await bracket()).at(3, 0, "BRONZE")).toMatchObject({ entryAId: "f6", entryBId: "f3", winnerEntryId: null, withdrawnEntryId: "f5" });
      await expectUndoRefused("u4");
      await expectUndoRefused("u5");
    });

    it("both current bronze finalists withdraw: nobody advances in the bronze final", async () => {
      await seededBracket();
      await withdrawOk("u4");
      await withdrawOk("u3");
      await markWithdrawn("u6");
      await markWithdrawn("u7");
      await markWithdrawn("u8");
      for (let index = 9; index <= 16; index += 1) await markWithdrawn(`u${index}`);
      // The bronze match is f5 against f6, and f6 is withdrawn now: when f5 withdraws too, both fighters currently in
      // the match have withdrawn, so nobody advances (no replacement, no walkover).
      await withdrawOk("u5");
      const bronze = (await bracket()).at(3, 0, "BRONZE");
      expect(bronze).toMatchObject({ entryAId: "f5", entryBId: "f6", winnerEntryId: null });
      expect(bronze.withdrawnEntryId).not.toBeNull();
    });

    it("both sides withdrawn in elimination: nobody advances", async () => {
      await seededBracket({ playSemis: false });
      const first = (await bracket()).at(0, 0);
      expect(first).toMatchObject({ entryAId: "f1", entryBId: "f16" });
      // The elimination is running: another first-round match has been fought.
      await complete((await bracket()).at(0, 1).id, "f8");
      await markWithdrawn("u16");

      await withdrawOk("u1");

      const { at } = await bracket();
      expect(at(0, 0)).toMatchObject({ winnerEntryId: null, withdrawnEntryId: "f1" });
      expect(at(1, 0).entryAId).toBeNull();
      expect(at(1, 0).entryBId).toBe("f8");
    });
  });
});
