import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bearer, createTestContext, insertUser, type TestContext, type TestUser } from "./helpers.js";

/**
 * Spec 2026-12-08 section 3.5a: the four bracket settings (seeding, pairing, bronze match, separate final
 * stages) live on the ELIMINATION stage, not in the ruleset. The final stages follow those settings, and the
 * settings are fixed once the stage has started.
 */
describe("stage structure", () => {
  let ctx: TestContext;
  let admin: TestUser;

  beforeEach(async () => {
    ctx = await createTestContext();
    admin = await insertUser(ctx.database, { id: "admin", role: "USER" });
    const db = ctx.database;
    await db.insertInto("Event").values({ id: "ev", eventName: "Day", rulesetId: null, allFightersAreVolunteers: 0 }).execute();
    await db.insertInto("EventAdmin").values({ eventId: "ev", userId: admin.id, addedByUserId: admin.id, createdAt: "2026-12-08T10:00:00.000Z" }).execute();
    await db.insertInto("Arena").values({ id: "a1", eventId: "ev", name: "Red", order: 1 } as never).execute();
    await db
      .insertInto("Tournament")
      .values({ id: "t", eventId: "ev", createdByUserId: admin.id, name: "Open", rulesetId: null, currentStageId: null, order: 0, color: "#000000" })
      .execute();
    await db.insertInto("TournamentAdmin").values({ tournamentId: "t", userId: admin.id, addedByUserId: admin.id, createdAt: "2026-12-08T10:00:00.000Z" }).execute();
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  const createStage = (payload: Record<string, unknown>) =>
    ctx.app.inject({ method: "POST", url: "/api/v1/stages", headers: bearer(admin), payload: { tournamentId: "t", ...payload } });
  const patchStage = (id: string, payload: Record<string, unknown>) =>
    ctx.app.inject({ method: "PATCH", url: `/api/v1/stages/${id}`, headers: bearer(admin), payload });
  const stageTypes = async () =>
    (await ctx.database.selectFrom("Stage").select("type").where("tournamentId", "=", "t").execute()).map((stage) => stage.type).sort();

  async function poolAndElimination(elimination: Record<string, unknown> = {}) {
    const pool = await createStage({ type: "POOL" }); 
    expect(pool.statusCode).toBe(200);
    const response = await createStage({ type: "ELIMINATION", ...elimination });
    expect(response.statusCode).toBe(200);
    return response.json() as { id: string; [key: string]: unknown };
  }

  async function fightOneMatch(stageId: string) {
    await ctx.database.insertInto("Entry").values([
      { id: "e1", tournamentId: "t", userId: admin.id, kind: "FIGHTER", seed: null },
    ] as never).execute();
    await ctx.database.insertInto("Round").values({ id: "r", stageId, roundNumber: 0 }).execute();
    await ctx.database
      .insertInto("Match")
      .values({ id: "m", roundId: "r", arenaId: null, entryAId: "e1", entryBId: null, winnerEntryId: "e1", scoreA: 5, scoreB: 3, rulesetId: null } as never)
      .execute();
  }

  it("gives a new elimination stage the default settings and everyone as the count", async () => {
    const stage = await poolAndElimination();
    expect(stage).toMatchObject({
      eliminationParticipantCount: null,
      seeding: "by-pool-place",
      pairing: "standard-pools-apart",
      bronzeMatch: true,
      separateFinalStages: true,
    });
    expect(await stageTypes()).toEqual(["BRONZE_FINAL", "ELIMINATION", "FINAL", "POOL"]);
  });

  it("stores a changed pairing", async () => {
    const stage = await poolAndElimination();
    const response = await patchStage(stage.id, { pairing: "standard" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ pairing: "standard" });
  });

  it("refuses seeding by pool result without a pool stage before it", async () => {
    const response = await createStage({ type: "ELIMINATION", seeding: "by-entry-seed", pairing: "standard" });
    expect(response.statusCode).toBe(200);
    const refused = await patchStage(response.json().id, { seeding: "by-pool-place", pairing: "standard-pools-apart" });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ reason: "NO_POOL_STAGE" });
  });

  it("refuses invalid settings and settings on other stage types", async () => {
    const stage = await poolAndElimination();
    expect((await patchStage(stage.id, { seeding: "by-entry-seed", pairing: "standard-pools-apart" })).statusCode).toBe(400);
    expect((await patchStage(stage.id, { seeding: "x" })).statusCode).toBe(400);
    const pool = (await ctx.database.selectFrom("Stage").select("id").where("type", "=", "POOL").executeTakeFirstOrThrow()).id;
    expect((await patchStage(pool, { bronzeMatch: false })).statusCode).toBe(400);
  });

  it("removes the final stages and their planning when separate finals are switched off", async () => {
    const stage = await poolAndElimination();
    const final = (await ctx.database.selectFrom("Stage").select("id").where("type", "=", "FINAL").executeTakeFirstOrThrow()).id;
    await ctx.database.insertInto("EventSchedule").values({ id: "sch", eventId: "ev", startTimeMinutes: 540, currentTimeSlotId: null }).execute();
    await ctx.database.insertInto("ScheduleTimeSlot").values({ id: "ts", scheduleId: "sch", order: 0, durationMinutes: 30, label: "1", color: null, isBreak: 0 }).execute();
    await ctx.database.insertInto("ScheduledPhase").values({ id: "sp", stageId: final, arenaId: "a1", timeSlotId: "ts" }).execute();

    const response = await patchStage(stage.id, { separateFinalStages: false });
    expect(response.statusCode).toBe(200);
    expect(await stageTypes()).toEqual(["ELIMINATION", "POOL"]);
    expect(await ctx.database.selectFrom("ScheduledPhase").select("id").execute()).toEqual([]);
  });

  it("removes only the bronze final when the bronze match is switched off", async () => {
    const stage = await poolAndElimination();
    expect((await patchStage(stage.id, { bronzeMatch: false })).statusCode).toBe(200);
    expect(await stageTypes()).toEqual(["ELIMINATION", "FINAL", "POOL"]);
  });

  it("fixes the structure once the stage has started, but keeps the name editable", async () => {
    const stage = await poolAndElimination();
    await fightOneMatch(stage.id);
    const refused = await patchStage(stage.id, { pairing: "standard" });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ reason: "STAGE_STARTED" });
    expect((await patchStage(stage.id, { eliminationParticipantCount: 8 })).statusCode).toBe(409);
    expect((await patchStage(stage.id, { name: "Top 16" })).statusCode).toBe(200);
  });
});
