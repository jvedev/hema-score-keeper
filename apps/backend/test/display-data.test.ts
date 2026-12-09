import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { TIMEOUT_SWITCH_AFTER_MS, type DisplayData } from "@hema/display-domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { displayProviders } from "../src/displays/display-data.js";
import { bearer, createTestContext, insertEventAdmin, insertUser, TestClock, type TestContext, type TestUser } from "./helpers.js";
import { createLiveTournament, type LiveFixture } from "./live-fixtures.js";

const EVENT_ID = "fixture-event";
const ARENA_ID = "arena-one";
const RING_TOKEN = "ring-token-D";
const DEVICE_ID = "device-d";
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16, 1)]);

interface Screen {
  id: string;
  token: string;
  rules: Record<string, { type: string; id: string }>;
}

describe("display data", () => {
  let ctx: TestContext;
  let clock: TestClock;
  let admin: TestUser;
  let scorer: TestUser;
  let live: LiveFixture;
  let dataDir: string;

  beforeEach(async () => {
    clock = new TestClock();
    // Logo uploads go to a temporary folder, never to the real data folder.
    dataDir = mkdtempSync(path.join(tmpdir(), "hema-display-data-"));
    ctx = await createTestContext({ now: () => clock.now(), dataDir });
    admin = await insertUser(ctx.database, { id: "organizer", role: "USER" });
    scorer = await insertUser(ctx.database, { id: "scorer", role: "USER" });
    const anna = await insertUser(ctx.database, { id: "anna", role: "USER", name: "Anna" });
    const bram = await insertUser(ctx.database, { id: "bram", role: "USER", name: "Bram" });
    const carla = await insertUser(ctx.database, { id: "carla", role: "USER", name: "Carla" });
    live = await createLiveTournament(ctx, {
      admin,
      name: "Longsword",
      rings: [{ key: "one", name: "Ring 1", keeperToken: RING_TOKEN }],
      bouts: [
        { key: "first", ring: "one", left: anna, right: bram },
        { key: "second", ring: "one", left: bram, right: carla },
        { key: "third", ring: "one", left: carla, right: anna },
      ],
      scorers: [scorer],
    });
    // createLiveTournament already made the admin an Event admin (it takes the Event live).
    const claimed = await ctx.app.inject({ method: "POST", url: `/api/v1/live-rings/by-token/${RING_TOKEN}/claim`, payload: { deviceId: DEVICE_ID }, headers: bearer(scorer) });
    expect(claimed.statusCode).toBe(200);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await ctx.app.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  function keeperPost(url: string, payload: object = {}) {
    return ctx.app.inject({ method: "POST", url, payload, headers: { ...bearer(scorer), "x-ring-token": RING_TOKEN, "x-device-id": DEVICE_ID } });
  }

  async function createScreen(kind: "HALL" | "OVERLAY" = "HALL", arenaId: string | null = ARENA_ID, name = `${kind} screen`): Promise<Screen> {
    const response = await ctx.app.inject({ method: "POST", url: `/api/v1/events/${EVENT_ID}/display-screens`, headers: bearer(admin), payload: { name, kind, arenaId } });
    expect(response.statusCode, response.body).toBe(201);
    return response.json() as Screen;
  }

  async function read(token: string): Promise<DisplayData> {
    const response = await ctx.app.inject({ method: "GET", url: `/api/v1/display/${token}` });
    expect(response.statusCode, response.body).toBe(200);
    return response.json() as DisplayData;
  }

  const viewKeyOf = async (id: string) => (await ctx.database.selectFrom("DisplayView").select("templateKey").where("id", "=", id).executeTakeFirst())?.templateKey;

  it("idle when the arena has no live ring", async () => {
    await ctx.database.insertInto("Arena").values({ id: "arena-empty", eventId: EVENT_ID, name: "Ring 9", order: 9, leftColor: "#d62828", rightColor: "#2f7dfa" }).execute();
    const screen = await createScreen("HALL", "arena-empty");
    const data = await read(screen.token);
    expect(data.state).toBe("IDLE");
    expect(data.screen.arenaName).toBe("Ring 9");
    expect(data.content.type).toBe("VIEW");
    if (data.content.type === "VIEW") expect(await viewKeyOf(data.content.view.id)).toBe("idle");
    expect(data.values.current).toBeNull();
    expect(data.values.event.name).toBe("Fixture event");
  });

  it("an Event without tournaments is idle too", async () => {
    await ctx.database.insertInto("Event").values({ id: "bare", eventName: "Bare", rulesetId: null, allFightersAreVolunteers: 0 }).execute();
    await insertEventAdmin(ctx.database, { eventId: "bare", userId: admin.id });
    const response = await ctx.app.inject({ method: "POST", url: "/api/v1/events/bare/display-screens", headers: bearer(admin), payload: { name: "Free", kind: "HALL", arenaId: null } });
    const data = await read((response.json() as Screen).token);
    expect(data.state).toBe("IDLE");
    expect(data.values.onCall).toEqual([]);
  });

  it("between matches with pending bouts, on call in order", async () => {
    const data = await read((await createScreen()).token);
    expect(data.state).toBe("BETWEEN");
    expect(data.content.type).toBe("COLLECTION");
    expect(data.values.onCall.map((bout) => `${bout.fighterLeft}-${bout.fighterRight}`)).toEqual(["Anna-Bram", "Bram-Carla"]);
    expect(data.values.ring).toEqual({ leftColor: "#d62828", rightColor: "#2f7dfa" });
  });

  it("running bout shows score, warnings and on call", async () => {
    const boutId = live.boutId("first");
    await keeperPost(`/api/v1/live-bouts/${boutId}/start`);
    await keeperPost(`/api/v1/live-bouts/${boutId}/clock`, { seconds: 30, running: false, round: 1, period: "REGULAR", extension: 0, warningsLeft: 1, warningsRight: 0 });
    await keeperPost(`/api/v1/live-bouts/${boutId}/exchanges`, { clientExchangeId: "e1", kind: "EXCHANGE", leftPoints: 2, rightPoints: 0 });
    const screen = await createScreen();
    const data = await read(screen.token);
    expect(data.state).toBe("RUNNING");
    expect(data.content.type).toBe("VIEW");
    if (data.content.type === "VIEW") expect(await viewKeyOf(data.content.view.id)).toBe("scoreboard");
    expect(data.values.current).toMatchObject({ fighterLeft: "Anna", fighterRight: "Bram", timeout: false, phaseKind: "BRACKET" });
    expect(data.values.current!.display.score).toEqual({ left: 2, right: 0 });
    expect(data.values.current!.display.warnings).toEqual({ left: 1, right: 0 });
    expect(data.values.current!.display.remainingSeconds).toBe(150);
    expect(data.values.onCall.map((bout) => bout.fighterLeft)).toEqual(["Bram", "Carla"]);
    // Every view the screen may switch to is ready, each once.
    const ids = data.ready.map((view) => view.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(Object.values(screen.rules).filter((rule) => rule.type === "VIEW").map((rule) => rule.id)));
  });

  it("two running bouts: the latest started is current", async () => {
    await keeperPost(`/api/v1/live-bouts/${live.boutId("first")}/start`);
    // A second tournament on the same arena, started a minute later.
    await ctx.database.insertInto("Tournament").values({ id: "t2", eventId: EVENT_ID, createdByUserId: admin.id, name: "Sabre", rulesetId: null, currentStageId: null, order: 1, color: "#5B8CFF" }).execute();
    await ctx.database.insertInto("Stage").values({ id: "s2", tournamentId: "t2", type: "POOL", name: "Pools", rulesetId: null, minPoolSize: null, maxPoolSize: null, preferredPoolSize: null, eliminationParticipantCount: null, timeBetweenMatchesMinutes: 2 }).execute();
    await ctx.database.insertInto("Round").values({ id: "r2", stageId: "s2", roundNumber: 1 }).execute();
    await ctx.database.insertInto("Match").values({ id: "m2", roundId: "r2", arenaId: ARENA_ID, entryAId: null, entryBId: null, winnerEntryId: null, scoreA: null, scoreB: null, rulesetId: null }).execute();
    await ctx.database.insertInto("LiveTournament").values({ id: "lt2", name: "Sabre", sourceTournamentId: "t2", createdByUserId: admin.id, createdAt: clock.now().toISOString(), ruleset: null }).execute();
    await ctx.database.insertInto("LiveRing").values({ id: "ring-2", tournamentId: "lt2", sourceArenaId: ARENA_ID, name: "Ring 1", order: 1, keeperToken: "k2", scoreboardToken: "sb2" }).execute();
    clock.advance(60_000);
    await ctx.database.insertInto("LiveBout").values({
      id: "sabre-bout", tournamentId: "lt2", sourceMatchId: "m2", ringId: "ring-2", order: 1, label: "Sabre 1", fighterLeft: "Dirk", fighterRight: "Eva",
      status: "RUNNING", startedAt: clock.now().toISOString(), finishedAt: null, clockUpdatedAt: null, periodStartedAt: null,
    }).execute();
    const data = await read((await createScreen()).token);
    expect(data.values.current).toMatchObject({ label: "Sabre 1", fighterLeft: "Dirk", phaseKind: "POOL" });
  });

  it("a timeout shows on the clock at once and switches the screen after 5 s", async () => {
    const boutId = live.boutId("first");
    await keeperPost(`/api/v1/live-bouts/${boutId}/start`);
    await keeperPost(`/api/v1/live-bouts/${boutId}/timeout`, { active: true });
    const screen = await createScreen();
    let data = await read(screen.token);
    expect(data.state).toBe("RUNNING");
    expect(data.values.current!.timeout).toBe(true);
    clock.advance(TIMEOUT_SWITCH_AFTER_MS);
    data = await read(screen.token);
    expect(data.state).toBe("RUNNING");
    clock.advance(1000);
    data = await read(screen.token);
    expect(data.state).toBe("TIMEOUT");
    expect(data.values.current!.timeout).toBe(true);
  });

  it("ended for 15 s then between", async () => {
    const boutId = live.boutId("first");
    await keeperPost(`/api/v1/live-bouts/${boutId}/start`);
    await keeperPost(`/api/v1/live-bouts/${boutId}/exchanges`, { clientExchangeId: "e1", kind: "EXCHANGE", leftPoints: 0, rightPoints: 3 });
    await keeperPost(`/api/v1/live-bouts/${boutId}/finish`);
    const screen = await createScreen();
    let data = await read(screen.token);
    expect(data.state).toBe("ENDED");
    expect(data.values.lastResult).toEqual({ fighterLeft: "Anna", fighterRight: "Bram", score: { left: 0, right: 3 } });
    if (data.content.type === "VIEW") expect(await viewKeyOf(data.content.view.id)).toBe("result");
    clock.advance(14_000);
    expect((await read(screen.token)).state).toBe("ENDED");
    clock.advance(2_000);
    data = await read(screen.token);
    expect(data.state).toBe("BETWEEN");
    expect(data.values.lastResult).not.toBeNull();
  });

  it("rules of the screen decide the content", async () => {
    const screen = await createScreen();
    const idleId = (await ctx.database.selectFrom("DisplayView").select("id").where("eventId", "=", EVENT_ID).where("templateKey", "=", "idle").executeTakeFirstOrThrow()).id;
    const patched = await ctx.app.inject({ method: "PATCH", url: `/api/v1/display-screens/${screen.id}`, headers: bearer(admin), payload: { rules: { BETWEEN: { type: "VIEW", id: idleId } } } });
    expect(patched.statusCode).toBe(200);
    const data = await read(screen.token);
    expect(data.state).toBe("BETWEEN");
    expect(data.content).toMatchObject({ type: "VIEW", view: { id: idleId } });
    // A rule whose stored view is gone falls back to the default for the state.
    await ctx.database.deleteFrom("DisplayScreenRule").where("screenId", "=", screen.id).execute();
    expect((await read(screen.token)).content.type).toBe("COLLECTION");
  });

  it("banner skips a deleted logo", async () => {
    const upload = async () => {
      const response = await ctx.app.inject({ method: "POST", url: `/api/v1/events/${EVENT_ID}/logos`, headers: { ...bearer(admin), "content-type": "image/png" }, payload: PNG });
      expect(response.statusCode).toBe(201);
      return (response.json() as { id: string }).id;
    };
    const kept = await upload();
    const gone = await upload();
    expect((await ctx.app.inject({ method: "DELETE", url: `/api/v1/logos/${gone}`, headers: bearer(admin) })).statusCode).toBe(204);
    const data = await read((await createScreen()).token);
    expect(data.values.event.logos).toEqual([{ id: kept, url: `/api/v1/logos/${kept}` }]);
  });

  it("schedule provider only runs when needed", async () => {
    const schedule = vi.spyOn(displayProviders, "schedule");
    const overlay = await read((await createScreen("OVERLAY")).token);
    expect(overlay.values.schedule).toBeNull();
    expect(schedule).not.toHaveBeenCalled();
    const hall = await read((await createScreen("HALL")).token);
    expect(schedule).toHaveBeenCalledTimes(1);
    // The schedule opens with 30 minutes of check-in, so the first fighting slot starts at 09:30.
    expect(hall.values.schedule).toEqual([{ time: "09:30", label: "Longsword · Bracket", arenaName: "Ring 1" }]);
  });

  it("a free screen is between matches while the Event has pending bouts", async () => {
    const data = await read((await createScreen("HALL", null, "Hall")).token);
    expect(data.state).toBe("BETWEEN");
    expect(data.screen.arenaName).toBeNull();
    expect(data.values.current).toBeNull();
  });

  it("records when the screen was last seen, at most every 30 s", async () => {
    const screen = await createScreen();
    const seen = async () => (await ctx.database.selectFrom("DisplayScreen").select("lastSeenAt").where("id", "=", screen.id).executeTakeFirstOrThrow()).lastSeenAt;
    await read(screen.token);
    const first = await seen();
    expect(first).toBe(clock.now().toISOString());
    clock.advance(10_000);
    await read(screen.token);
    expect(await seen()).toBe(first);
    clock.advance(25_000);
    await read(screen.token);
    expect(await seen()).toBe(clock.now().toISOString());
  });

  it("unknown token gives 404", async () => {
    const response = await ctx.app.inject({ method: "GET", url: "/api/v1/display/nope" });
    expect(response.statusCode).toBe(404);
    expect((response.json() as { error: string }).error).toBe("This screen link is no longer valid.");
  });
});
