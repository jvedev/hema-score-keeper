import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiEventResults } from "../src/events/event-results.js";
import type { ApiExportBout, ApiPublicEvent } from "../src/events/event-results-routes.js";
import { insertDefaultEventColors } from "../src/events/event-colors.js";
import { bearer, createTestContext, insertEntry, insertUser, TestClock, type TestContext, type TestUser } from "./helpers.js";

/**
 * Results, the public page and the export (plan 2026-12-23 phase 10). Two pools of three after each other on the one
 * arena: a > b > c and x > y > z, then a bracket of four with a bronze match.
 */
const EVENT = "event";

describe("event results", () => {
  let ctx: TestContext;
  let clock: TestClock;
  let admin: TestUser;
  let outsider: TestUser;

  beforeEach(async () => {
    clock = new TestClock();
    ctx = await createTestContext({ now: () => clock.now() });
    const db = ctx.database;
    admin = await insertUser(db, { id: "admin", role: "USER" });
    outsider = await insertUser(db, { id: "outsider", role: "USER" });
    await db.insertInto("Club").values({ id: "club", name: "Zwaard & Co", slug: "zwaard" }).execute();
    await db.insertInto("Event").values({
      id: EVENT, eventName: "Open", rulesetId: null, allFightersAreVolunteers: 0, isPublic: 1, status: "PLANNED",
      date: "2026-12-21", venueName: "Sporthal", address: "Dorpsstraat 1, Utrecht", startTimeMinutes: 540, endTimeMinutes: 1020,
    }).execute();
    await insertDefaultEventColors(db, EVENT);
    await db.insertInto("EventAdmin").values({ eventId: EVENT, userId: admin.id, addedByUserId: admin.id, createdAt: "2026-12-01T10:00:00.000Z" }).execute();
    await db.insertInto("Ruleset").values({ id: "rules", eventId: EVENT, name: "Longsword rules", definition: "{}" }).execute();
    await db.insertInto("Tournament").values({ id: "t", eventId: EVENT, createdByUserId: admin.id, name: "Longsword", rulesetId: "rules", currentStageId: null, order: 0, color: "#5B8CFF" }).execute();
    await db.insertInto("Stage").values([
      { id: "pools", tournamentId: "t", type: "POOL", name: "Pools", rulesetId: null, minPoolSize: 3, maxPoolSize: 3, preferredPoolSize: 3, eliminationParticipantCount: null, timeBetweenMatchesMinutes: 2 },
      { id: "bracket", tournamentId: "t", type: "ELIMINATION", name: "Bracket", rulesetId: null, minPoolSize: null, maxPoolSize: null, preferredPoolSize: null, eliminationParticipantCount: 4, timeBetweenMatchesMinutes: 2, bronzeMatch: 1, separateFinalStages: 0 },
    ]).execute();
    await db.insertInto("Arena").values({ id: "ring", eventId: EVENT, name: "Ring 1", order: 1, leftColor: "#d62828", rightColor: "#2f7dfa" }).execute();
    await db.insertInto("EventSchedule").values({ id: "schedule", eventId: EVENT, currentTimeSlotId: null }).execute();
    await db.insertInto("ScheduleTimeSlot").values([
      { id: "slot-1", scheduleId: "schedule", order: 1, durationMinutes: 60, label: "Morning", color: null, isBreak: 0, isCheckIn: 0 },
      { id: "slot-2", scheduleId: "schedule", order: 2, durationMinutes: 60, label: "Noon", color: null, isBreak: 0, isCheckIn: 0 },
    ]).execute();
    await db.insertInto("ScheduledPhase").values([
      { id: "pool-1", stageId: "pools", arenaId: "ring", timeSlotId: "slot-1" },
      { id: "pool-2", stageId: "pools", arenaId: "ring", timeSlotId: "slot-2" },
    ]).execute();
    for (const [pool, names] of [["a", "b", "c"], ["x", "y", "z"]].entries()) {
      await db.insertInto("Round").values({ id: `round-${pool + 1}`, stageId: "pools", roundNumber: pool + 1 }).execute();
      for (const [index, name] of names.entries()) {
        await insertUser(db, { id: `user-${name}`, role: "USER", name: `Fighter ${name.toUpperCase()}` });
        await insertEntry(db, { id: name, tournamentId: "t", userId: `user-${name}`, seed: pool * 3 + index + 1 });
      }
    }
    await db.updateTable("User").set({ clubId: "club" }).where("id", "=", "user-a").execute();
    const match = (roundId: string, entryAId: string, entryBId: string, scoreA: number | null, scoreB: number | null) => ({
      id: `${entryAId}${entryBId}`, roundId, arenaId: "ring", entryAId, entryBId, scoreA, scoreB, rulesetId: null,
      winnerEntryId: scoreA === null || scoreB === null ? null : scoreA > scoreB ? entryAId : entryBId,
    });
    await db.insertInto("Match").values([
      match("round-1", "a", "b", 5, 1), match("round-1", "a", "c", 5, 0), match("round-1", "b", "c", 3, 1),
      match("round-2", "x", "y", 2, 1), match("round-2", "x", "z", 2, 1), match("round-2", "y", "z", 2, 1),
    ]).execute();
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  const page = () => ctx.app.inject({ method: "GET", url: `/api/v1/public/events/${EVENT}` });
  async function results(user = admin): Promise<ApiEventResults["tournaments"][number]> {
    const response = await ctx.app.inject({ method: "GET", url: `/api/v1/events/${EVENT}/day/results`, headers: bearer(user) });
    expect(response.statusCode, response.body).toBe(200);
    return response.json().tournaments[0];
  }
  const places = (tournament: { ranking: { rows: Array<{ place: number; name: string }> } }) => tournament.ranking.rows.map((row) => `${row.place}${row.name.at(-1)}`).join(" ");
  const setEvent = (changes: object) => ctx.database.updateTable("Event").set(changes).where("id", "=", EVENT).execute();
  async function fill(): Promise<void> {
    const response = await ctx.app.inject({ method: "POST", url: "/api/v1/stages/bracket/bracket", headers: bearer(admin) });
    expect(response.statusCode, response.body).toBe(200);
  }
  const bracket = () => ctx.database.selectFrom("Match").selectAll().where("bracketKind", "is not", null).orderBy("bracketRound").orderBy("bracketKind", "desc").orderBy("bracketPosition").execute();
  async function win(round: number, kind: "MAIN" | "BRONZE", winner: string): Promise<void> {
    const match = (await bracket()).find((row) => row.bracketRound === round && row.bracketKind === kind && (row.entryAId === winner || row.entryBId === winner))!;
    const [scoreA, scoreB] = match.entryAId === winner ? [3, 1] : [1, 3];
    const response = await ctx.app.inject({
      method: "POST", url: `/api/v1/matches/${match.id}/complete`, headers: bearer(admin),
      payload: { winnerEntryId: winner, scoreA, scoreB, exchanges: [{ scoreA, scoreB, details: null }] },
    });
    expect(response.statusCode, response.body).toBe(200);
  }

  it("seeds the bracket from both pools on the arena, and ranks as places become certain", async () => {
    expect(await results()).toMatchObject({ ranking: { complete: false, rows: [] }, pools: [{ arena: "Ring 1", slot: "Morning" }, { slot: "Noon" }] });
    await fill();
    // Both pool winners are seeded 1 and 2, so they can only meet in the final.
    expect((await bracket()).slice(0, 2).map((row) => [row.entryAId, row.entryBId].sort().join(""))).toEqual(["ay", "bx"]);
    expect(places(await results())).toBe("5Z 6C");
    await win(0, "MAIN", "a");
    await win(0, "MAIN", "x");
    await win(1, "BRONZE", "b");
    expect(places(await results())).toBe("3B 4Y 5Z 6C");
    await win(1, "MAIN", "x");
    const final = await results();
    expect(final.ranking.complete).toBe(true);
    expect(places(final)).toBe("1X 2A 3B 4Y 5Z 6C");
    expect(final.ranking.rows[1]).toEqual({ place: 2, name: "Fighter A", club: "Zwaard & Co" });
  });

  it("gives no place to a disqualified fighter or to one who left without fighting, and does not say so", async () => {
    await insertUser(ctx.database, { id: "user-n", role: "USER", name: "Fighter N" });
    await insertEntry(ctx.database, { id: "n", tournamentId: "t", userId: "user-n", seed: 9 });
    await ctx.database.insertInto("Match").values({ id: "an", roundId: "round-1", arenaId: "ring", entryAId: "a", entryBId: "n", scoreA: null, scoreB: null, winnerEntryId: null, withdrawnEntryId: "n", rulesetId: null }).execute();
    await ctx.database.updateTable("EventParticipant").set({ status: "WITHDRAWN" }).where("userId", "in", ["user-n", "user-z"]).execute();
    await ctx.database.updateTable("Entry").set({ disqualifiedAt: "2026-12-21T10:00:00.000Z" }).where("id", "=", "c").execute();
    await fill();
    expect(places(await results())).toBe("5Z");
    const body = (await page()).body;
    expect(body).not.toContain("DISQUALIFIED");
    expect(body).not.toContain("user-");
    expect((JSON.parse(body) as ApiPublicEvent).tournaments[0]!.pools[0]!.matches.every((match) => match.withdrawnEntryId === null)).toBe(true);
  });

  it("shows a public Event to everyone, and nothing of a draft or a private one", async () => {
    const response = await page();
    expect(response.statusCode, response.body).toBe(200);
    const data = response.json() as ApiPublicEvent;
    expect(data).toMatchObject({
      name: "Open", status: "PLANNED", date: "2026-12-21", startTime: "09:00", endTime: "17:00", venueName: "Sporthal", address: "Dorpsstraat 1, Utrecht",
      arenas: [{ name: "Ring 1", running: null }], programme: [{ label: "Morning", startTime: "09:00", phases: [{ tournament: "Longsword", arena: "Ring 1", fought: 3 }] }, { label: "Noon" }],
      tournaments: [{ name: "Longsword" }],
    });
    expect(data.tournaments[0]!.pools[0]!.standings[0]).toMatchObject({ rank: 1, name: "Fighter A", club: "Zwaard & Co", wins: 2 });
    // Switched off: at once, whatever is still kept.
    await setEvent({ isPublic: 0 });
    expect((await page()).statusCode).toBe(404);
    await setEvent({ isPublic: 1, status: "DRAFT" });
    expect((await page()).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: "GET", url: "/api/v1/public/events/none" })).statusCode).toBe(404);
  });

  it("keeps the public answer for five seconds", async () => {
    await page();
    await ctx.database.updateTable("User").set({ name: "Renamed" }).where("id", "=", "user-a").execute();
    expect((await page()).body).not.toContain("Renamed");
    clock.advance(5_000);
    expect((await page()).body).toContain("Renamed");
  });

  it("gives the results only to people with a place in the Event", async () => {
    expect((await ctx.app.inject({ method: "GET", url: `/api/v1/events/${EVENT}/day/results` })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: "GET", url: `/api/v1/events/${EVENT}/day/results`, headers: bearer(outsider) })).statusCode).toBe(403);
  });

  it("exports the fought bouts of a finished Event for its admins", async () => {
    const get = (user: TestUser) => ctx.app.inject({ method: "GET", url: `/api/v1/events/${EVENT}/bout-export`, headers: bearer(user) });
    expect((await get(outsider)).statusCode).toBe(403);
    const early = await get(admin);
    expect(early.statusCode).toBe(409);
    expect(early.json()).toMatchObject({ reason: "EVENT_NOT_FINISHED" });
    // One void, one a draw, one decided by a disqualification.
    await ctx.database.updateTable("Match").set({ scoreA: null, scoreB: null, winnerEntryId: null, withdrawnEntryId: "z" }).where("id", "=", "yz").execute();
    await ctx.database.updateTable("Match").set({ scoreA: 2, scoreB: 2, winnerEntryId: null }).where("id", "=", "xz").execute();
    await ctx.database.updateTable("Match").set({ winnerEntryId: "c", disqualifiedEntryId: "b" }).where("id", "=", "bc").execute();
    await setEvent({ status: "FINISHED" });
    const bouts = ((await get(admin)).json() as { bouts: ApiExportBout[] }).bouts;
    expect(bouts.map((bout) => `${bout.fighterA.at(-1)}${bout.fighterB.at(-1)} ${bout.scoreA}-${bout.scoreB} ${bout.result} ${bout.decidedBy}`)).toEqual([
      "AB 5-1 A SCORE", "AC 5-0 A SCORE", "BC 3-1 B DISQUALIFICATION", "XY 2-1 A SCORE", "XZ 2-2 DRAW SCORE",
    ]);
    expect(bouts[0]).toEqual({
      date: "2026-12-21", event: "Open", tournament: "Longsword", stage: "Pools", ruleset: "Longsword rules",
      fighterAId: "user-a", fighterA: "Fighter A", clubA: "Zwaard & Co", fighterBId: "user-b", fighterB: "Fighter B", clubB: null,
      scoreA: 5, scoreB: 1, result: "A", decidedBy: "SCORE", finishedAt: null,
    });
  });
});
