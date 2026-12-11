import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { liveTournamentIdOf, goLive, insertEntry, bearer, createTestContext, insertUser, type TestContext, type TestUser } from "./helpers.js";

/**
 * Spec 2026-10-25 section 11.1: bracket matches with both fighters known get a ring placement
 * automatically (bracket generation, advancement, live-projection catch-up), round-robin over their
 * stage's scheduled phases in bracket order; manual placements always win; a bracket match with an
 * unknown fighter is never projected. The Final and Bronze final stages exist before the bracket so
 * their time slots can be planned in advance.
 */
describe("bracket auto ring placement", () => {
  let ctx: TestContext;
  let admin: TestUser;

  async function setup(options: { bracket?: Record<string, unknown>; bracketPhases?: boolean } = {}) {
    const db = ctx.database;
    await db.insertInto("Event").values({ id: "ev", eventName: "Day", rulesetId: null, allFightersAreVolunteers: 0 }).execute();
    await db.insertInto("Arena").values([
      { id: "a2", eventId: "ev", name: "Blue", order: 2 },
      { id: "a1", eventId: "ev", name: "Red", order: 1 },
    ] as never).execute();
    await db
      .insertInto("Ruleset")
      .values({ id: "rs", eventId: "ev", name: "Rules", version: 1, definition: null })
      .execute();
    await db
      .insertInto("Tournament")
      .values({ id: "t", eventId: "ev", createdByUserId: admin.id, name: "Open", rulesetId: "rs", currentStageId: null, order: 0, color: "#000000" })
      .execute();
    await db.insertInto("TournamentAdmin").values({ tournamentId: "t", userId: admin.id, addedByUserId: admin.id, createdAt: "2026-12-05T10:00:00.000Z" }).execute();
    const stage = (id: string, type: string, eliminationParticipantCount: number | null = null) => ({
      id,
      tournamentId: "t",
      type,
      name: id,
      rulesetId: null,
      minPoolSize: type === "POOL" ? 4 : null,
      maxPoolSize: type === "POOL" ? 4 : null,
      preferredPoolSize: type === "POOL" ? 4 : null,
      eliminationParticipantCount,
      timeBetweenMatchesMinutes: 2,
    });
    await db
      .insertInto("Stage")
      .values([
        stage("pools", "POOL"),
        {
          ...stage("bracket", "ELIMINATION", 8),
          separateFinalStages: options.bracket?.separateFinalStages === undefined ? null : options.bracket.separateFinalStages ? 1 : 0,
        },
      ] as never)
      .execute();
    for (let index = 1; index <= 8; index += 1) {
      await insertUser(db, { id: `u${index}`, role: "USER", name: `Fighter ${index}` });
      await insertEntry(db, { id: `f${index}`, tournamentId: "t", userId: `u${index}` });
    }
    await db.insertInto("Round").values({ id: "pool-round", stageId: "pools", roundNumber: 0 }).execute();
    let matchNumber = 0;
    for (const [arenaId, fighters, margin] of [
      ["a1", ["f1", "f2", "f3", "f4"], 5],
      ["a2", ["f5", "f6", "f7", "f8"], 3],
    ] as const) {
      for (let i = 0; i < fighters.length; i += 1) {
        for (let j = i + 1; j < fighters.length; j += 1) {
          matchNumber += 1;
          await db
            .insertInto("Match")
            .values({
              id: `pm${matchNumber}`,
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
    await db.insertInto("EventSchedule").values({ id: "schedule", eventId: "ev", currentTimeSlotId: null }).execute();
    await db.insertInto("ScheduleTimeSlot").values([
      { id: "slot-pools", scheduleId: "schedule", order: 0, durationMinutes: 60, label: "Pools", color: null, isBreak: 0 },
      { id: "slot-bracket", scheduleId: "schedule", order: 1, durationMinutes: 60, label: "Bracket", color: null, isBreak: 0 },
    ]).execute();
    await db.insertInto("ScheduledPhase").values([
      { id: "pool-phase-a", stageId: "pools", arenaId: "a1", timeSlotId: "slot-pools" },
      { id: "pool-phase-b", stageId: "pools", arenaId: "a2", timeSlotId: "slot-pools" },
      ...(options.bracketPhases === false
        ? []
        : [
            { id: "phase-a", stageId: "bracket", arenaId: "a1", timeSlotId: "slot-bracket" },
            { id: "phase-b", stageId: "bracket", arenaId: "a2", timeSlotId: "slot-bracket" },
          ]),
    ] as never).execute();
  }

  const fill = () => ctx.app.inject({ method: "POST", url: "/api/v1/stages/bracket/bracket", headers: bearer(admin) });

  async function bracketMatches(stageIds: string[] = ["bracket"]) {
    return ctx.database
      .selectFrom("Match")
      .innerJoin("Round", "Round.id", "Match.roundId")
      .select(["Match.id", "Round.stageId", "Match.bracketRound", "Match.bracketPosition", "Match.bracketKind", "Match.entryAId", "Match.entryBId"])
      .where("Round.stageId", "in", stageIds)
      .orderBy("Match.bracketRound")
      .orderBy("Match.bracketKind", "desc")
      .orderBy("Match.bracketPosition")
      .execute();
  }

  async function scheduledRows() {
    return ctx.database
      .selectFrom("ScheduledMatch")
      .innerJoin("Match", "Match.id", "ScheduledMatch.matchId")
      .innerJoin("Round", "Round.id", "Match.roundId")
      .where("Round.stageId", "!=", "pools")
      .select(["ScheduledMatch.matchId", "ScheduledMatch.scheduledPhaseId", "ScheduledMatch.order", "Match.bracketRound", "Match.bracketPosition", "Match.bracketKind"])
      .orderBy("Match.bracketRound")
      .orderBy("Match.bracketPosition")
      .execute();
  }

  const complete = (matchId: string, winnerEntryId: string) =>
    ctx.app.inject({
      method: "POST",
      url: `/api/v1/matches/${matchId}/complete`,
      headers: bearer(admin),
      payload: { scoreA: 3, scoreB: 1, winnerEntryId, exchanges: [] },
    });

  async function activate() {
    const response = await goLive(ctx, "ev", admin);
    expect(response.statusCode, response.body).toBe(200);
    return liveTournamentIdOf(ctx, "t");
  }

  beforeEach(async () => {
    ctx = await createTestContext();
    admin = await insertUser(ctx.database, { id: "admin", role: "USER" });
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  it("places the first round round-robin over the stage's phases and leaves empty matches unplaced", async () => {
    await setup();
    expect((await fill()).statusCode).toBe(200);
    // Bracket order: round 0 positions 0..3, then the empty later rounds. Two phases -> alternating.
    expect(await scheduledRows()).toEqual([
      { matchId: expect.any(String), scheduledPhaseId: "phase-a", order: 1, bracketRound: 0, bracketPosition: 0, bracketKind: "MAIN" },
      { matchId: expect.any(String), scheduledPhaseId: "phase-b", order: 1, bracketRound: 0, bracketPosition: 1, bracketKind: "MAIN" },
      { matchId: expect.any(String), scheduledPhaseId: "phase-a", order: 2, bracketRound: 0, bracketPosition: 2, bracketKind: "MAIN" },
      { matchId: expect.any(String), scheduledPhaseId: "phase-b", order: 2, bracketRound: 0, bracketPosition: 3, bracketKind: "MAIN" },
    ]);
  });

  it("gives a manually planned bracket match priority and never moves it", async () => {
    await setup();
    await fill();
    const first = (await bracketMatches()).find((m) => m.bracketRound === 0 && m.bracketPosition === 0)!;
    const moved = await ctx.app.inject({
      method: "PUT",
      url: `/api/v1/matches/${first.id}/schedule`,
      headers: bearer(admin),
      payload: { scheduledPhaseId: "phase-b", order: 5 },
    });
    expect(moved.statusCode).toBe(200);
    await activate();
    const rows = await scheduledRows();
    expect(rows.find((row) => row.matchId === first.id)).toMatchObject({ scheduledPhaseId: "phase-b", order: 5 });
    // The other first-round matches keep their automatic placement.
    expect(rows.filter((row) => row.bracketRound === 0)).toHaveLength(4);
  });

  it("auto-places a later-round match when advancement gives it both fighters, and never an unknown one", async () => {
    await setup();
    await fill();
    const firstRound = (await bracketMatches()).filter((m) => m.bracketRound === 0);
    await complete(firstRound[0]!.id, "f1");
    await complete(firstRound[1]!.id, "f6");
    const semiFinal = (await bracketMatches()).find((m) => m.bracketRound === 1 && m.bracketPosition === 0)!;
    // Bracket rank 4 (after the four first-round matches) -> phase-a, after the two orders already used there.
    expect(await scheduledRows()).toContainEqual(
      expect.objectContaining({ matchId: semiFinal.id, scheduledPhaseId: "phase-a", order: 3 }),
    );

    // A second bracket with an unknown fighter: completing only one match leaves its semi-final half
    // empty, so that semi-final gets no placement and is never projected onto a ring.
    const otherSemi = (await bracketMatches()).find((m) => m.bracketRound === 1 && m.bracketPosition === 1)!;
    expect(await scheduledRows()).not.toContainEqual(expect.objectContaining({ matchId: otherSemi.id }));
    const liveTournamentId = await activate();
    const bouts = await ctx.database.selectFrom("LiveBout").select(["sourceMatchId", "status"]).where("tournamentId", "=", liveTournamentId).execute();
    expect(bouts.find((bout) => bout.sourceMatchId === otherSemi.id)).toBeUndefined();
  });

  it("catches up bracket matches that were never placed when the live projection runs", async () => {
    await setup();
    await fill();
    await ctx.database.deleteFrom("ScheduledMatch").execute();
    const liveTournamentId = await activate();
    const rows = await scheduledRows();
    expect(rows.filter((row) => row.bracketRound === 0)).toHaveLength(4);
    const bouts = await ctx.database.selectFrom("LiveBout").select("sourceMatchId").where("tournamentId", "=", liveTournamentId).execute();
    for (const row of rows.filter((row) => row.bracketRound === 0)) {
      expect(bouts.map((bout) => bout.sourceMatchId)).toContain(row.matchId);
    }
  });

  it("does nothing when the bracket stage has no scheduled phases", async () => {
    await setup({ bracketPhases: false });
    expect((await fill()).statusCode).toBe(200);
    expect(await scheduledRows()).toEqual([]);
    const liveTournamentId = await activate();
    const bouts = await ctx.database
      .selectFrom("LiveBout")
      .innerJoin("Match", "Match.id", "LiveBout.sourceMatchId")
      .innerJoin("Round", "Round.id", "Match.roundId")
      .where("LiveBout.tournamentId", "=", liveTournamentId)
      .where("Round.stageId", "!=", "pools")
      .select("LiveBout.id")
      .execute();
    expect(bouts).toEqual([]);
  });

  it("places the final and bronze match in their own stages' phases with separate final stages", async () => {
    await setup({ bracket: { separateFinalStages: true } });
    await fill();
    const stages = await ctx.database.selectFrom("Stage").select(["id", "type"]).where("tournamentId", "=", "t").execute();
    const finalStage = stages.find((item) => item.type === "FINAL")!;
    const bronzeStage = stages.find((item) => item.type === "BRONZE_FINAL")!;
    await ctx.database.insertInto("ScheduledPhase").values([
      { id: "phase-final", stageId: finalStage.id, arenaId: "a1", timeSlotId: "slot-bracket" },
      { id: "phase-bronze", stageId: bronzeStage.id, arenaId: "a1", timeSlotId: "slot-bracket" },
    ] as never).execute();
    const firstRound = (await bracketMatches()).filter((m) => m.bracketRound === 0);
    for (const match of firstRound) {
      await complete(match.id, match.entryAId!);
    }
    const [semi1, semi2] = (await bracketMatches()).filter((m) => m.bracketRound === 1);
    await complete(semi1!.id, semi1!.entryAId!);
    await complete(semi2!.id, semi2!.entryAId!);
    const finalMatch = (await bracketMatches(["bracket", finalStage.id, bronzeStage.id])).find((m) => m.bracketKind === "MAIN" && m.bracketRound === 2)!;
    const bronzeMatch = (await bracketMatches(["bracket", finalStage.id, bronzeStage.id])).find((m) => m.bracketKind === "BRONZE")!;
    const rows = await scheduledRows();
    expect(rows.find((row) => row.matchId === finalMatch.id)).toMatchObject({ scheduledPhaseId: "phase-final", order: 1 });
    expect(rows.find((row) => row.matchId === bronzeMatch.id)).toMatchObject({ scheduledPhaseId: "phase-bronze", order: 1 });
  });

  async function fightOnRing(liveTournamentId: string, matchId: string) {
    const bout = await ctx.database.selectFrom("LiveBout").select(["id", "ringId"])
      .where("tournamentId", "=", liveTournamentId).where("sourceMatchId", "=", matchId).executeTakeFirstOrThrow();
    const ring = await ctx.database.selectFrom("LiveRing").select("keeperToken").where("id", "=", bout.ringId).executeTakeFirstOrThrow();
    const deviceId = `device-${bout.ringId}`;
    const claim = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/live-rings/by-token/${ring.keeperToken}/claim`,
      headers: bearer(admin),
      payload: { deviceId },
    });
    expect(claim.statusCode, claim.body).toBe(200);
    const headers = { ...bearer(admin), "x-ring-token": ring.keeperToken, "x-device-id": deviceId };
    const exchange = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/live-bouts/${bout.id}/exchanges`,
      headers,
      payload: { clientExchangeId: `x-${bout.id}`, kind: "EXCHANGE", leftPoints: 2, rightPoints: 0 },
    });
    expect(exchange.statusCode, exchange.body).toBe(200);
    const finish = await ctx.app.inject({ method: "POST", url: `/api/v1/live-bouts/${bout.id}/finish`, headers });
    expect(finish.statusCode, finish.body).toBe(200);
  }

  it("while live, the next bracket bout is on its ring as soon as both fighters are known", async () => {
    await setup();
    await fill();
    const liveTournamentId = await activate();
    const firstRound = (await bracketMatches()).filter((m) => m.bracketRound === 0);
    await fightOnRing(liveTournamentId, firstRound[0]!.id);
    await fightOnRing(liveTournamentId, firstRound[1]!.id);

    const semiFinal = (await bracketMatches()).find((m) => m.bracketRound === 1 && m.bracketPosition === 0)!;
    const bout = await ctx.database.selectFrom("LiveBout").select(["status", "fighterLeft", "fighterRight", "ringId"])
      .where("tournamentId", "=", liveTournamentId).where("sourceMatchId", "=", semiFinal.id).executeTakeFirst();
    expect(bout).toMatchObject({ status: "PENDING", fighterLeft: "Fighter 1", fighterRight: "Fighter 6" });
    expect(bout!.ringId).not.toBeNull();
  });

  it("while live, a bracket match planned by hand is on its ring at once", async () => {
    await setup();
    await fill();
    const liveTournamentId = await activate();
    const firstRound = (await bracketMatches()).filter((m) => m.bracketRound === 0);
    // Take one first-round match off the rings, then plan it again by hand.
    const target = firstRound[0]!;
    const removed = await ctx.app.inject({ method: "DELETE", url: `/api/v1/matches/${target.id}/schedule`, headers: bearer(admin) });
    expect(removed.statusCode, removed.body).toBe(204);
    await ctx.database.deleteFrom("LiveBout").where("sourceMatchId", "=", target.id).execute();
    const planned = await ctx.app.inject({
      method: "PUT",
      url: `/api/v1/matches/${target.id}/schedule`,
      headers: bearer(admin),
      payload: { scheduledPhaseId: "phase-b", order: 9 },
    });
    expect(planned.statusCode, planned.body).toBe(200);
    const bout = await ctx.database.selectFrom("LiveBout").select(["status", "order"])
      .where("tournamentId", "=", liveTournamentId).where("sourceMatchId", "=", target.id).executeTakeFirst();
    expect(bout).toMatchObject({ status: "PENDING", order: 9 });
  });
});

describe("pre-created Final and Bronze final stages", () => {
  let ctx: TestContext;
  let admin: TestUser;

  beforeEach(async () => {
    ctx = await createTestContext();
    admin = await insertUser(ctx.database, { id: "admin", role: "USER" });
    await ctx.database.insertInto("Event").values({ id: "ev", eventName: "Day", rulesetId: null, allFightersAreVolunteers: 0 }).execute();
    await ctx.database.insertInto("EventAdmin").values({ eventId: "ev", userId: admin.id, addedByUserId: admin.id, createdAt: "2026-12-05T10:00:00.000Z" }).execute();
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  const createTournament = () =>
    ctx.app.inject({ method: "POST", url: "/api/v1/tournaments", headers: bearer(admin), payload: { eventId: "ev", name: "Open" } });

  const stageTypes = async () =>
    (await ctx.database.selectFrom("Stage").select(["type", "name"]).where("tournamentId", "=", (await ctx.database.selectFrom("Tournament").selectAll().executeTakeFirstOrThrow()).id).execute()).map(
      (stage) => [stage.type, stage.name],
    );

  it("creates them with the tournament (separate final stages are the default)", async () => {
    const response = await createTournament();
    expect(response.statusCode).toBe(200);
    expect(await stageTypes()).toEqual([
      ["POOL", null],
      ["ELIMINATION", null],
      ["FINAL", null],
      ["BRONZE_FINAL", null],
    ]);
  });

  it("removes them when the elimination stage no longer wants separate final stages", async () => {
    const tournament = (await createTournament()).json() as { stages: Array<{ id: string; type: string }> };
    const elimination = tournament.stages.find((stage) => stage.type === "ELIMINATION")!;
    const response = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/stages/${elimination.id}`,
      headers: bearer(admin),
      payload: { separateFinalStages: false },
    });
    expect(response.statusCode).toBe(200);
    expect(await stageTypes()).toEqual([
      ["POOL", null],
      ["ELIMINATION", null],
    ]);
  });
});
