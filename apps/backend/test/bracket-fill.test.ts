import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { goLive, insertEntry, bearer, createTestContext, insertUser, type TestContext, type TestUser } from "./helpers.js";

/**
 * Two pools of four (pool A on arena a1, pool B on a2); in each pool the lower-numbered fighter wins every
 * match, pool A by bigger margins, so seeding by pool place gives f1, f5, f2, f6, f3, f7, f4, f8.
 */
describe("filling an elimination bracket", () => {
  let ctx: TestContext;
  let admin: TestUser;
  let outsider: TestUser;

  // The bracket settings live on the elimination stage (spec 2026-12-08 section 3.5a).
  const bracketColumns = (bracket: Record<string, unknown> = {}) => ({
    seeding: bracket.seeding ?? null,
    pairing: bracket.pairing ?? null,
    bronzeMatch: bracket.bronzeMatch === undefined ? null : bracket.bronzeMatch ? 1 : 0,
    separateFinalStages: bracket.separateFinalStages === undefined ? null : bracket.separateFinalStages ? 1 : 0,
  });

  async function setup(options: {
    bracketCount?: number | null;
    poolsFinished?: boolean;
    bracket?: Record<string, unknown>;
    finalStages?: boolean;
    root?: "ELIMINATION" | "SEMI_FINAL" | "FINAL";
  } = {}) {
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
    await db.insertInto("TournamentAdmin").values({ tournamentId: "t", userId: admin.id, addedByUserId: admin.id, createdAt: "2026-11-20T10:00:00.000Z" }).execute();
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
    const root = options.root ?? "ELIMINATION";
    const bronzeMatch = options.bracket?.bronzeMatch === undefined ? true : Boolean(options.bracket.bronzeMatch);
    const rootStageId = root === "ELIMINATION" ? "bracket" : root === "SEMI_FINAL" ? "semis" : "final";
    const rootCount = root === "ELIMINATION"
      ? options.bracketCount === undefined ? 8 : options.bracketCount
      : root === "SEMI_FINAL" ? 4 : bronzeMatch ? 4 : 2;
    const rootBracket = root === "ELIMINATION"
      ? bracketColumns(options.bracket)
      : bracketColumns({ seeding: "by-pool-place", pairing: "standard-pools-apart", separateFinalStages: true, ...options.bracket });
    const finals = root === "ELIMINATION"
      ? options.finalStages ? [stage("bronze", "BRONZE_FINAL"), stage("final", "FINAL")] : []
      : root === "SEMI_FINAL"
        ? [...(bronzeMatch ? [stage("bronze", "BRONZE_FINAL")] : []), stage("final", "FINAL")]
        : bronzeMatch ? [stage("bronze", "BRONZE_FINAL")] : [];
    await db
      .insertInto("Stage")
      .values([
        stage("pools", "POOL"),
        { ...stage(rootStageId, root, rootCount), ...rootBracket },
        ...finals,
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
          const finished = options.poolsFinished !== false || matchNumber > 1;
          await db
            .insertInto("Match")
            .values({
              id: `pm${matchNumber}`,
              roundId: "pool-round",
              arenaId,
              entryAId: fighters[i]!,
              entryBId: fighters[j]!,
              winnerEntryId: finished ? fighters[i]! : null,
              scoreA: finished ? margin : null,
              scoreB: finished ? 0 : null,
              rulesetId: null,
            })
            .execute();
        }
      }
    }
  }

  const fill = (stageId = "bracket", user: TestUser = admin) =>
    ctx.app.inject({ method: "POST", url: `/api/v1/stages/${stageId}/bracket`, headers: bearer(user) });
  const completeMatch = (matchId: string, winner: string) =>
    ctx.app.inject({
      method: "POST",
      url: `/api/v1/matches/${matchId}/complete`,
      headers: bearer(admin),
      payload: { winnerEntryId: winner, scoreA: 3, scoreB: 1, exchanges: [{ scoreA: 3, scoreB: 1, details: null }] },
    });

  async function bracketMatches(stageIds: string[] = ["bracket"]) {
    return ctx.database
      .selectFrom("Match")
      .innerJoin("Round", "Round.id", "Match.roundId")
      .select(["Match.id", "Round.stageId", "Round.roundNumber", "Match.bracketRound", "Match.bracketPosition", "Match.bracketKind", "Match.entryAId", "Match.entryBId"])
      .where("Round.stageId", "in", stageIds)
      .orderBy("Match.bracketRound")
      .orderBy("Match.bracketKind", "desc")
      .orderBy("Match.bracketPosition")
      .execute();
  }

  beforeEach(async () => {
    ctx = await createTestContext();
    admin = await insertUser(ctx.database, { id: "admin", role: "USER" });
    outsider = await insertUser(ctx.database, { id: "outsider", role: "USER" });
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  it("seeds eight fighters from two pools and lays out the whole bracket with a bronze match", async () => {
    await setup();
    const response = await fill();
    expect(response.statusCode).toBe(200);
    expect(response.json().rounds.map((round: { roundNumber: number }) => round.roundNumber)).toEqual([0, 1, 2]);
    const matches = await bracketMatches();
    expect(matches.map((m) => [m.bracketRound, m.bracketPosition, m.bracketKind, m.entryAId, m.entryBId])).toEqual([
      [0, 0, "MAIN", "f1", "f8"],
      [0, 1, "MAIN", "f6", "f3"],
      [0, 2, "MAIN", "f5", "f4"],
      [0, 3, "MAIN", "f2", "f7"],
      [1, 0, "MAIN", null, null],
      [1, 1, "MAIN", null, null],
      [2, 0, "MAIN", null, null],
      [2, 0, "BRONZE", null, null],
    ]);
  });

  it("gives the top seeds a bye straight into the second round", async () => {
    await setup({ bracketCount: 6 });
    expect((await fill()).statusCode).toBe(200);
    const matches = await bracketMatches();
    expect(matches.filter((m) => m.bracketRound === 0).map((m) => [m.bracketPosition, m.entryAId, m.entryBId])).toEqual([
      [1, "f6", "f3"],
      [3, "f2", "f7"],
    ]);
    // Seeds 1 (f1) and 2 (f5) have the byes.
    expect(matches.filter((m) => m.bracketRound === 1).map((m) => [m.bracketPosition, m.entryAId, m.entryBId])).toEqual([
      [0, "f1", null],
      [1, "f5", null],
    ]);
  });

  it("refuses while the pools are not finished", async () => {
    await setup({ poolsFinished: false });
    const response = await fill();
    expect(response.statusCode).toBe(409);
    expect(response.json().error).toContain("11 of 12 matches fought");
    expect(await bracketMatches()).toEqual([]);
  });

  it("refuses a stage that is not an elimination stage, and people who do not manage the tournament", async () => {
    await setup();
    expect((await fill("pools")).statusCode).toBe(409);
    expect((await fill("bracket", outsider)).statusCode).toBe(403);
  });

  it("fills again while nothing was fought, and refuses once a bracket match has a result", async () => {
    await setup();
    await fill();
    const first = (await bracketMatches()).map((m) => m.id);
    expect((await fill()).statusCode).toBe(200);
    const second = await bracketMatches();
    expect(second).toHaveLength(first.length);
    expect(second.some((m) => first.includes(m.id))).toBe(false);

    await ctx.database.updateTable("Match").set({ scoreA: 3, scoreB: 1, winnerEntryId: "f1" }).where("id", "=", second[0]!.id).execute();
    const refused = await fill();
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toContain("has started");
  });

  it("leaves out the bronze match when the stage says so", async () => {
    await setup({ bracket: { bronzeMatch: false } });
    await fill();
    expect((await bracketMatches()).some((m) => m.bracketKind === "BRONZE")).toBe(false);
  });

  it("fills pools -> semi-finals -> bronze -> gold and advances winners to gold and losers to bronze", async () => {
    await setup({ root: "SEMI_FINAL" });
    expect((await fill("semis")).statusCode).toBe(200);
    const matches = await bracketMatches(["semis", "final", "bronze"]);
    expect(matches.filter((m) => m.stageId === "semis").map((m) => [m.bracketRound, m.bracketPosition, m.bracketKind, m.entryAId, m.entryBId])).toEqual([
      [0, 0, "MAIN", "f1", "f6"],
      [0, 1, "MAIN", "f5", "f2"],
    ]);
    expect(matches.filter((m) => m.stageId === "final").map((m) => [m.roundNumber, m.bracketRound, m.bracketKind, m.entryAId, m.entryBId])).toEqual([
      [0, 1, "MAIN", null, null],
    ]);
    expect(matches.filter((m) => m.stageId === "bronze").map((m) => [m.roundNumber, m.bracketRound, m.bracketKind, m.entryAId, m.entryBId])).toEqual([
      [0, 1, "BRONZE", null, null],
    ]);

    const semis = matches.filter((m) => m.stageId === "semis");
    expect((await completeMatch(semis[0]!.id, "f1")).statusCode).toBe(200);
    expect((await completeMatch(semis[1]!.id, "f5")).statusCode).toBe(200);
    const advanced = await bracketMatches(["semis", "final", "bronze"]);
    expect(advanced.find((m) => m.stageId === "final")).toMatchObject({ entryAId: "f1", entryBId: "f5" });
    expect(advanced.find((m) => m.stageId === "bronze")).toMatchObject({ entryAId: "f6", entryBId: "f2" });
  });

  it("fills pools -> bronze -> gold directly from the top four pool places", async () => {
    await setup({ root: "FINAL" });
    expect((await fill("final")).statusCode).toBe(200);
    const matches = await bracketMatches(["final", "bronze"]);
    expect(matches.filter((m) => m.stageId === "final").map((m) => [m.roundNumber, m.bracketRound, m.bracketKind, m.entryAId, m.entryBId])).toEqual([
      [0, 0, "MAIN", "f1", "f5"],
    ]);
    expect(matches.filter((m) => m.stageId === "bronze").map((m) => [m.roundNumber, m.bracketRound, m.bracketKind, m.entryAId, m.entryBId])).toEqual([
      [0, 0, "BRONZE", "f2", "f6"],
    ]);
  });

  it("leaves out the bronze final when pools -> finals has no bronze match", async () => {
    await setup({ root: "FINAL", bracket: { bronzeMatch: false } });
    expect((await fill("final")).statusCode).toBe(200);
    const matches = await bracketMatches(["final"]);
    expect(matches.map((m) => [m.bracketRound, m.bracketPosition, m.bracketKind, m.entryAId, m.entryBId])).toEqual([
      [0, 0, "MAIN", "f1", "f5"],
    ]);
    expect(await ctx.database.selectFrom("Stage").select("id").where("type", "=", "BRONZE_FINAL").execute()).toEqual([]);
  });

  it("puts the final and the bronze match in their own stages when the stage asks for it", async () => {
    await setup({ bracket: { separateFinalStages: true }, finalStages: true });
    expect((await fill()).statusCode).toBe(200);
    const matches = await bracketMatches(["bracket", "bronze", "final"]);
    expect(matches.filter((m) => m.stageId === "bracket").map((m) => m.bracketRound)).toEqual([0, 0, 0, 0, 1, 1]);
    expect(matches.filter((m) => m.stageId === "final").map((m) => [m.roundNumber, m.bracketRound, m.bracketKind])).toEqual([[0, 2, "MAIN"]]);
    expect(matches.filter((m) => m.stageId === "bronze").map((m) => [m.roundNumber, m.bracketRound, m.bracketKind])).toEqual([[0, 2, "BRONZE"]]);
  });

  it("creates the Final and Bronze final stages when the stage wants them separate and they are missing", async () => {
    await setup({ bracket: { separateFinalStages: true } });
    expect((await fill()).statusCode).toBe(200);
    const stages = await ctx.database.selectFrom("Stage").select(["id", "type", "name"]).where("tournamentId", "=", "t").execute();
    const final = stages.find((item) => item.type === "FINAL")!;
    const bronze = stages.find((item) => item.type === "BRONZE_FINAL")!;
    expect([final.name, bronze.name]).toEqual(["Final", "Bronze final"]);
    const matches = await bracketMatches(["bracket", final.id, bronze.id]);
    expect(matches.filter((m) => m.stageId === final.id).map((m) => m.bracketKind)).toEqual(["MAIN"]);
    expect(matches.filter((m) => m.stageId === bronze.id).map((m) => m.bracketKind)).toEqual(["BRONZE"]);
    // Filling again reuses them instead of adding more.
    expect((await fill()).statusCode).toBe(200);
    expect(await ctx.database.selectFrom("Stage").select("id").where("tournamentId", "=", "t").execute()).toHaveLength(4);

    // Switched off again: the final and bronze move back into the bracket stage, nothing is left behind.
    await ctx.database.updateTable("Stage").set({ separateFinalStages: 0 }).where("id", "=", "bracket").execute();
    expect((await fill()).statusCode).toBe(200);
    expect(await bracketMatches([final.id, bronze.id])).toEqual([]);
    expect((await bracketMatches()).filter((m) => m.bracketRound === 2).map((m) => m.bracketKind).sort()).toEqual(["BRONZE", "MAIN"]);
  });

  it("refuses an unknown rule name on the elimination stage", async () => {
    await setup();
    const response = await ctx.app.inject({ method: "PATCH", url: "/api/v1/stages/bracket", headers: bearer(admin), payload: { pairing: "random" } });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toContain('Unknown pairing rule "random"');
  });

  describe("advancing winners", () => {
    const complete = (matchId: string, winner: string, scoreA = 3, scoreB = 1) =>
      ctx.app.inject({
        method: "POST",
        url: `/api/v1/matches/${matchId}/complete`,
        headers: bearer(admin),
        payload: { winnerEntryId: winner, scoreA, scoreB, exchanges: [{ scoreA, scoreB, details: null }] },
      });
    const at = async (round: number, position: number, kind = "MAIN") =>
      (await bracketMatches()).find((m) => m.bracketRound === round && m.bracketPosition === position && m.bracketKind === kind)!;

    it("moves winners to the next round and semi-final losers to the bronze match", async () => {
      await setup();
      await fill();
      // Quarter-finals: f1-f8, f6-f3, f5-f4, f2-f7.
      for (const [position, winner] of [[0, "f1"], [1, "f3"], [2, "f5"], [3, "f2"]] as const) {
        expect((await complete((await at(0, position)).id, winner)).statusCode).toBe(200);
      }
      expect(await at(1, 0)).toMatchObject({ entryAId: "f1", entryBId: "f3" });
      expect(await at(1, 1)).toMatchObject({ entryAId: "f5", entryBId: "f2" });

      await complete((await at(1, 0)).id, "f3");
      await complete((await at(1, 1)).id, "f5");
      expect(await at(2, 0)).toMatchObject({ entryAId: "f3", entryBId: "f5" });
      expect(await at(2, 0, "BRONZE")).toMatchObject({ entryAId: "f1", entryBId: "f2" });
    });

    it("moves a fighter with a bye on when the second-round opponent is decided", async () => {
      await setup({ bracketCount: 6 });
      await fill();
      // Round 1 position 1 was f6-f3; its winner joins f1 (bye) in round 2 position 0, side B.
      await complete((await at(0, 1)).id, "f3");
      expect(await at(1, 0)).toMatchObject({ entryAId: "f1", entryBId: "f3" });
    });

    it("refuses a result that would change who plays in a match that has already started", async () => {
      await setup();
      await fill();
      for (const [position, winner] of [[0, "f1"], [1, "f3"]] as const) await complete((await at(0, position)).id, winner);
      const semi = await at(1, 0);
      await complete(semi.id, "f1");
      // Correcting the quarter-final to f6 would change the semi-final that is already fought: refused, nothing changes.
      await ctx.database.updateTable("Match").set({ scoreA: null, scoreB: null, winnerEntryId: null }).where("id", "=", (await at(0, 1)).id).execute();
      await ctx.database.deleteFrom("Exchange").where("matchId", "=", (await at(0, 1)).id).execute();
      const refused = await complete((await at(0, 1)).id, "f6");
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error).toContain("already started");
      expect((await at(1, 0)).entryBId).toBe("f3");
      const quarter = await ctx.database.selectFrom("Match").select("winnerEntryId").where("id", "=", (await at(0, 1)).id).executeTakeFirstOrThrow();
      expect(quarter.winnerEntryId).toBeNull();
    });

    it("shows the advanced fighter on a waiting live bout of the next match", async () => {
      await setup({ bracketCount: 4 });
      await fill();
      const db = ctx.database;
      // Pools are done; keep them out of live scoring so only the bracket's bouts are projected.
      await db.updateTable("Match").set({ arenaId: null }).where("roundId", "=", "pool-round").execute();
      await db.insertInto("EventSchedule").values({ id: "sch", eventId: "ev", currentTimeSlotId: null } as never).execute();
      await db.insertInto("ScheduleTimeSlot").values({ id: "slot", scheduleId: "sch", order: 0, durationMinutes: 60, label: "Finals", color: null, isBreak: 0 } as never).execute();
      await db.insertInto("ScheduledPhase").values({ id: "phase", stageId: "bracket", arenaId: "a1", timeSlotId: "slot" }).execute();
      const final = await at(1, 0);
      const scheduled = await ctx.app.inject({ method: "PUT", url: `/api/v1/matches/${final.id}/schedule`, headers: bearer(admin), payload: { scheduledPhaseId: "phase", order: 1 } });
      expect(scheduled.statusCode).toBe(200);
      expect((await goLive(ctx, "ev", admin)).statusCode).toBe(200);
      const liveBefore = await db.selectFrom("LiveBout").select(["fighterLeft", "fighterRight", "sourceScheduleSignature"]).where("sourceMatchId", "=", final.id).executeTakeFirstOrThrow();
      expect(liveBefore).toMatchObject({ fighterLeft: "", fighterRight: "" });

      // The semi-finals are placed on the ring automatically (section 11.1), so semi 1 is fought
      // through live scoring; Event-admin completion would refuse while it is on a ring.
      const semi = await at(0, 0);
      const semiBout = await db.selectFrom("LiveBout").selectAll().where("sourceMatchId", "=", semi.id).executeTakeFirstOrThrow();
      const ring = await db.selectFrom("LiveRing").select("keeperToken").where("id", "=", semiBout.ringId).executeTakeFirstOrThrow();
      const ringHeaders = { ...bearer(admin), "x-ring-token": ring.keeperToken, "x-device-id": "device-semi" };
      const claim = await ctx.app.inject({ method: "POST", url: `/api/v1/live-rings/by-token/${ring.keeperToken}/claim`, headers: bearer(admin), payload: { deviceId: "device-semi" } });
      expect(claim.statusCode).toBe(200);
      const exchange = await ctx.app.inject({
        method: "POST",
        url: `/api/v1/live-bouts/${semiBout.id}/exchanges`,
        headers: ringHeaders,
        payload: { clientExchangeId: "x1", leftPoints: 3, rightPoints: 0, kind: "EXCHANGE" },
      });
      expect(exchange.statusCode).toBe(200);
      expect((await ctx.app.inject({ method: "POST", url: `/api/v1/live-bouts/${semiBout.id}/finish`, headers: ringHeaders })).statusCode).toBe(200);
      const liveAfter = await db.selectFrom("LiveBout").select(["fighterLeft", "fighterLeftId", "sourceScheduleSignature"]).where("sourceMatchId", "=", final.id).executeTakeFirstOrThrow();
      expect(liveAfter.fighterLeft).toBe("Fighter 1");
      expect(liveAfter.fighterLeftId).not.toBeNull();
      expect(liveAfter.sourceScheduleSignature).not.toBe(liveBefore.sourceScheduleSignature);
      // A later full projection sees nothing to change.
      const live = await db.selectFrom("LiveTournament").select("id").executeTakeFirstOrThrow();
      expect((await ctx.app.inject({ method: "POST", url: `/api/v1/live-tournaments/${live.id}/project`, headers: bearer(admin) })).statusCode).toBe(200);
      const liveProjected = await db.selectFrom("LiveBout").select(["sourceScheduleSignature"]).where("sourceMatchId", "=", final.id).executeTakeFirstOrThrow();
      expect(liveProjected.sourceScheduleSignature).toBe(liveAfter.sourceScheduleSignature);
    });

    it("leaves pool matches alone", async () => {
      await setup({ poolsFinished: false });
      expect((await complete("pm1", "f1")).statusCode).toBe(200);
      expect(await bracketMatches()).toEqual([]);
    });
  });

  describe("elimination only (spec 2026-12-08 section 3.5a)", () => {
    async function setupEliminationOnly(fighters: Array<{ id: string; seed: number | null }>, count: number | null = 16) {
      const db = ctx.database;
      await db.insertInto("Event").values({ id: "ev", eventName: "Day", rulesetId: null, allFightersAreVolunteers: 0 }).execute();
      await db.insertInto("Arena").values({ id: "a1", eventId: "ev", name: "Red", order: 1 } as never).execute();
      await db
        .insertInto("Tournament")
        .values({ id: "t", eventId: "ev", createdByUserId: admin.id, name: "Open", rulesetId: null, currentStageId: null, order: 0, color: "#000000" })
        .execute();
      await db.insertInto("TournamentAdmin").values({ tournamentId: "t", userId: admin.id, addedByUserId: admin.id, createdAt: "2026-12-08T10:00:00.000Z" }).execute();
      await db
        .insertInto("Stage")
        .values({
          id: "bracket",
          tournamentId: "t",
          type: "ELIMINATION",
          name: "bracket",
          rulesetId: null,
          minPoolSize: null,
          maxPoolSize: null,
          preferredPoolSize: null,
          eliminationParticipantCount: count,
          timeBetweenMatchesMinutes: 2,
          seeding: "by-entry-seed",
          pairing: "standard",
          bronzeMatch: 1,
          separateFinalStages: 0,
        } as never)
        .execute();
      for (const fighter of fighters) await addFighter(fighter.id, fighter.seed);
    }

    async function addFighter(id: string, seed: number | null) {
      await insertUser(ctx.database, { id: `u-${id}`, role: "USER", name: `Fighter ${id}` });
      await insertEntry(ctx.database, { id, tournamentId: "t", userId: `u-${id}`, seed });
    }

    const storedDraw = async () =>
      JSON.parse((await ctx.database.selectFrom("Stage").select("drawOrderJson").where("id", "=", "bracket").executeTakeFirstOrThrow()).drawOrderJson ?? "[]") as string[];

    it("seeds by entry seed and gives the top seeds the byes when fighters are fewer than the count", async () => {
      const fighters = Array.from({ length: 11 }, (_, index) => ({ id: `e${index + 1}`, seed: index < 3 ? index + 1 : null }));
      await setupEliminationOnly(fighters);
      const response = await fill();
      expect(response.statusCode).toBe(200);
      const matches = await bracketMatches();
      const firstRound = matches.filter((m) => m.bracketRound === 0);
      expect(firstRound).toHaveLength(3);
      const firstRoundFighters = firstRound.flatMap((m) => [m.entryAId, m.entryBId]);
      for (const seeded of ["e1", "e2", "e3"]) expect(firstRoundFighters).not.toContain(seeded);
      const secondRound = matches.filter((m) => m.bracketRound === 1).flatMap((m) => [m.entryAId, m.entryBId]);
      for (const seeded of ["e1", "e2", "e3"]) expect(secondRound).toContain(seeded);
    });

    it("draws the unseeded fighters once and refills to the identical bracket", async () => {
      await setupEliminationOnly(Array.from({ length: 6 }, (_, index) => ({ id: `e${index + 1}`, seed: null })));
      expect((await fill()).statusCode).toBe(200);
      const pairs = async () => (await bracketMatches()).map((m) => [m.bracketRound, m.bracketPosition, m.entryAId, m.entryBId]);
      const first = await pairs();
      const draw = await storedDraw();
      expect([...draw].sort()).toEqual(["e1", "e2", "e3", "e4", "e5", "e6"]);
      expect((await fill()).statusCode).toBe(200);
      expect(await pairs()).toEqual(first);
      expect(await storedDraw()).toEqual(draw);
    });

    it("keeps the draw order of the remaining fighters when entries change", async () => {
      await setupEliminationOnly(Array.from({ length: 6 }, (_, index) => ({ id: `e${index + 1}`, seed: null })));
      expect((await fill()).statusCode).toBe(200);
      const before = await storedDraw();
      await ctx.database.deleteFrom("Entry").where("id", "=", before[2]!).execute();
      await addFighter("e7", null);
      await addFighter("e8", null);
      expect((await fill()).statusCode).toBe(200);
      const after = await storedDraw();
      const remaining = before.filter((id) => id !== before[2]);
      expect(after.slice(0, remaining.length)).toEqual(remaining);
      expect([...after.slice(remaining.length)].sort()).toEqual(["e7", "e8"]);
    });

    it("still needs two fighters", async () => {
      await setupEliminationOnly([{ id: "e1", seed: null }]);
      expect((await fill()).statusCode).toBe(409);
    });
  });
});
