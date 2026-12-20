import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bearer, createTestContext, insertUser, type TestContext, type TestUser } from "./helpers.js";

/** Spec 2026-12-08 section 3.5a: a tournament is created with the stages of its chosen structure. */
describe("tournament structure at creation", () => {
  let ctx: TestContext;
  let admin: TestUser;

  beforeEach(async () => {
    ctx = await createTestContext();
    admin = await insertUser(ctx.database, { id: "admin", role: "USER" });
    await ctx.database.insertInto("Event").values({ id: "ev", eventName: "Day", rulesetId: null, allFightersAreVolunteers: 0 }).execute();
    await ctx.database.insertInto("EventAdmin").values({ eventId: "ev", userId: admin.id, addedByUserId: admin.id, createdAt: "2026-12-08T10:00:00.000Z" }).execute();
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  const create = (payload: Record<string, unknown> = {}) =>
    ctx.app.inject({ method: "POST", url: "/api/v1/tournaments", headers: bearer(admin), payload: { eventId: "ev", name: "Open", ...payload } });

  type Stage = { id: string; type: string; eliminationParticipantCount: number | null; seeding: string | null; pairing: string | null; bronzeMatch: boolean | null; separateFinalStages: boolean | null };
  type Tournament = { id: string; currentStageId: string; stages: Stage[] };

  const types = (tournament: Tournament) => tournament.stages.map((stage) => stage.type);
  const elimination = (tournament: Tournament) => tournament.stages.find((stage) => stage.type === "ELIMINATION")!;

  it("uses pools, elimination and separate finals by default", async () => {
    const response = await create();
    expect(response.statusCode).toBe(200);
    const tournament = response.json() as Tournament;
    expect(types(tournament)).toEqual(["POOL", "ELIMINATION", "BRONZE_FINAL", "FINAL"]);
    expect(elimination(tournament)).toMatchObject({
      eliminationParticipantCount: 16,
      seeding: "by-pool-place",
      pairing: "standard-pools-apart",
      bronzeMatch: true,
      separateFinalStages: true,
    });
    expect(tournament.currentStageId).toBe(tournament.stages[0]!.id);
  });

  it("keeps the finals inside the elimination stage for pools then elimination", async () => {
    const tournament = (await create({ structure: "POOLS_ELIMINATION" })).json() as Tournament;
    expect(types(tournament)).toEqual(["POOL", "ELIMINATION"]);
    expect(elimination(tournament).separateFinalStages).toBe(false);
  });

  it("creates pools, semi-finals and the finals for pools then semi-finals then bronze then gold", async () => {
    const tournament = (await create({ structure: "POOLS_SEMI_FINALS" })).json() as Tournament;
    expect(types(tournament)).toEqual(["POOL", "SEMI_FINAL", "BRONZE_FINAL", "FINAL"]);
    const semiFinal = tournament.stages.find((stage) => stage.type === "SEMI_FINAL")!;
    expect(semiFinal).toMatchObject({
      eliminationParticipantCount: 4,
      seeding: "by-pool-place",
      pairing: "standard-pools-apart",
      bronzeMatch: true,
      separateFinalStages: true,
    });
    expect(tournament.currentStageId).toBe(tournament.stages.find((stage) => stage.type === "POOL")!.id);

    const withoutBronze = (await create({ structure: "POOLS_SEMI_FINALS", bronzeMatch: false })).json() as Tournament;
    expect(types(withoutBronze)).toEqual(["POOL", "SEMI_FINAL", "FINAL"]);
    expect(withoutBronze.stages.find((stage) => stage.type === "SEMI_FINAL")!.bronzeMatch).toBe(false);
  });

  it("creates pools followed directly by the bronze and gold finals", async () => {
    const tournament = (await create({ structure: "POOLS_FINALS" })).json() as Tournament;
    expect(types(tournament)).toEqual(["POOL", "BRONZE_FINAL", "FINAL"]);
    expect(tournament.stages.find((stage) => stage.type === "FINAL")).toMatchObject({
      eliminationParticipantCount: 4,
      seeding: "by-pool-place",
      pairing: "standard-pools-apart",
      bronzeMatch: true,
      separateFinalStages: true,
    });
    expect(tournament.currentStageId).toBe(tournament.stages.find((stage) => stage.type === "POOL")!.id);

    const withoutBronze = (await create({ structure: "POOLS_FINALS", bronzeMatch: false, separateFinalStages: false })).json() as Tournament;
    expect(types(withoutBronze)).toEqual(["POOL", "FINAL"]);
    expect(withoutBronze.stages.find((stage) => stage.type === "FINAL")).toMatchObject({
      eliminationParticipantCount: 2,
      bronzeMatch: false,
      separateFinalStages: true,
    });
  });

  it("creates only a pool stage for pools only", async () => {
    const tournament = (await create({ structure: "POOLS_ONLY" })).json() as Tournament;
    expect(types(tournament)).toEqual(["POOL"]);
  });

  it("seeds by entry seed for elimination only and starts there", async () => {
    const tournament = (await create({ structure: "ELIMINATION_ONLY" })).json() as Tournament;
    expect(types(tournament)).toEqual(["ELIMINATION", "BRONZE_FINAL", "FINAL"]);
    expect(elimination(tournament)).toMatchObject({ seeding: "by-entry-seed", pairing: "standard" });
    expect(tournament.currentStageId).toBe(elimination(tournament).id);
  });

  it("stores the chosen count and bronze match", async () => {
    const tournament = (await create({ structure: "POOLS_ELIMINATION", bronzeMatch: false, eliminationParticipantCount: null })).json() as Tournament;
    expect(elimination(tournament)).toMatchObject({ bronzeMatch: false, eliminationParticipantCount: null });
  });

  it("refuses a count below two and an unknown structure", async () => {
    expect((await create({ eliminationParticipantCount: 1 })).statusCode).toBe(400);
    expect((await create({ structure: "SWISS" })).statusCode).toBe(400);
    expect(await ctx.database.selectFrom("Tournament").select("id").execute()).toEqual([]);
  });
});
