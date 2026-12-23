import type { DisplayData } from "@hema/display-domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiScreenControl, ApiScreenShowResult } from "../src/displays/screen-control-routes.js";
import { bearer, createTestContext, insertUser, TestClock, type TestContext, type TestUser } from "./helpers.js";
import { createLiveTournament, type LiveFixture } from "./live-fixtures.js";

const EVENT = "fixture-event";
const ARENA = "arena-one";
const RING_TOKEN = "ring-token-S";
const DEVICE = "device-s";

describe("screen control", () => {
  let ctx: TestContext;
  let clock: TestClock;
  let admin: TestUser;
  let director: TestUser;
  let scorer: TestUser;
  let live: LiveFixture;

  beforeEach(async () => {
    clock = new TestClock();
    ctx = await createTestContext({ now: () => clock.now() });
    admin = await insertUser(ctx.database, { id: "admin", role: "USER" });
    director = await insertUser(ctx.database, { id: "director", role: "USER", name: "Dora" });
    scorer = await insertUser(ctx.database, { id: "scorer", role: "USER" });
    const fighters: TestUser[] = [];
    for (const name of ["Anna", "Bram", "Carla", "Dirk"]) fighters.push(await insertUser(ctx.database, { id: name.toLowerCase(), role: "USER", name }));
    const [anna, bram, carla, dirk] = fighters as [TestUser, TestUser, TestUser, TestUser];
    live = await createLiveTournament(ctx, {
      admin,
      name: "Longsword",
      rings: [{ key: "one", name: "Ring 1", keeperToken: RING_TOKEN }],
      bouts: [
        { key: "first", ring: "one", left: anna, right: bram },
        { key: "second", ring: "one", left: carla, right: dirk },
        { key: "third", ring: "one", left: anna, right: carla },
      ],
      scorers: [scorer],
    });
    await ctx.database.insertInto("EventRole").values({ id: "role-d", eventId: EVENT, userId: director.id, role: "DIRECTOR", tournamentId: null, addedByUserId: admin.id, createdAt: clock.now().toISOString() }).execute();
    const claimed = await ctx.app.inject({ method: "POST", url: `/api/v1/live-rings/by-token/${RING_TOKEN}/claim`, payload: { deviceId: DEVICE }, headers: bearer(scorer) });
    expect(claimed.statusCode).toBe(200);
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  async function screen(kind: "HALL" | "OVERLAY", name: string, arenaId: string | null = ARENA): Promise<{ id: string; token: string }> {
    const response = await ctx.app.inject({ method: "POST", url: `/api/v1/events/${EVENT}/display-screens`, headers: bearer(admin), payload: { name, kind, arenaId } });
    expect(response.statusCode, response.body).toBe(201);
    return response.json();
  }
  const read = async (token: string): Promise<DisplayData> => (await ctx.app.inject({ method: "GET", url: `/api/v1/display/${token}` })).json();
  const panel = async (): Promise<ApiScreenControl> => {
    const response = await ctx.app.inject({ method: "GET", url: `/api/v1/events/${EVENT}/screens`, headers: bearer(director) });
    expect(response.statusCode, response.body).toBe(200);
    return response.json();
  };
  const show = (payload: object, user = director) => ctx.app.inject({ method: "POST", url: `/api/v1/events/${EVENT}/screens/show`, headers: bearer(user), payload });
  async function put(payload: object): Promise<ApiScreenShowResult> {
    const response = await show(payload);
    expect(response.statusCode, response.body).toBe(200);
    return response.json();
  }
  async function keeper(url: string, payload: object = {}): Promise<void> {
    const response = await ctx.app.inject({ method: "POST", url, payload, headers: { ...bearer(scorer), "x-ring-token": RING_TOKEN, "x-device-id": DEVICE } });
    expect(response.statusCode, response.body).toBeLessThan(300);
  }
  const start = (key: string) => keeper(`/api/v1/live-bouts/${live.boutId(key)}/start`);
  const shownName = (data: DisplayData) => (data.content.type === "VIEW" ? data.content.view.name : data.content.items[0]!.view.name);

  it("is for the director and Event admins, and shows no secret link", async () => {
    const hall = await screen("HALL", "Hall");
    expect((await ctx.app.inject({ method: "GET", url: `/api/v1/events/${EVENT}/screens` })).statusCode).toBe(401);
    const refused = await show({ screenIds: [hall.id], mode: "AUTOMATIC" }, scorer);
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ reason: "NO_SCREEN_CONTROL" });
    expect((await show({ screenIds: [hall.id], mode: "AUTOMATIC" }, admin)).statusCode).toBe(200);
    const control = await panel();
    expect(JSON.stringify(control)).not.toContain(hall.token);
    expect(control.screens[0]).toMatchObject({ name: "Hall", arena: { name: "Ring 1" }, connected: false, state: "BETWEEN", mode: "AUTOMATIC", chosen: null, canChoose: true });
    await read(hall.token);
    expect((await panel()).screens[0]!.connected).toBe(true);
    clock.advance(60_000);
    expect((await panel()).screens[0]!.connected).toBe(false);
  });

  it("an overlay keeps the choice through a match until it goes back to automatic", async () => {
    const obs = await screen("OVERLAY", "OBS");
    expect(shownName(await read(obs.token))).toBe("Next match and overview");
    let result = await put({ screenIds: [obs.id], mode: "OVERVIEW" });
    expect(result.screens[0]).toMatchObject({ mode: "OVERVIEW", chosen: { byName: "Dora" }, showing: { templateKey: "overlay-overview" } });
    clock.advance(1000);
    await start("first");
    expect((await read(obs.token)).state).toBe("RUNNING");
    expect(shownName(await read(obs.token))).toBe("Overlay overview");
    result = await put({ screenIds: [obs.id], mode: "LIVE" });
    expect(result.screens[0]!.mode).toBe("LIVE");
    expect(shownName(await read(obs.token))).toBe("Live bars");
    result = await put({ screenIds: [obs.id], mode: "AUTOMATIC" });
    expect(result.screens[0]).toMatchObject({ mode: "AUTOMATIC", chosen: null });
  });

  it("on a hall screen a match always wins", async () => {
    const hall = await screen("HALL", "Hall");
    await put({ screenIds: [hall.id], mode: "OVERVIEW" });
    expect(shownName(await read(hall.token))).toBe("Overview");
    clock.advance(1000);
    await start("first");
    expect(shownName(await read(hall.token))).toBe("Scoreboard");
    const refused = await put({ screenIds: [hall.id], mode: "OVERVIEW" });
    expect(refused.skipped).toEqual([{ id: hall.id, name: "Hall", reason: "BOUT_RUNNING" }]);
    expect(refused.screens[0]!.canChoose).toBe(false);
    await keeper(`/api/v1/live-bouts/${live.boutId("first")}/exchanges`, { clientExchangeId: "e1", kind: "EXCHANGE", leftPoints: 2, rightPoints: 0 });
    await keeper(`/api/v1/live-bouts/${live.boutId("first")}/finish`);
    clock.advance(60_000);
    // The choice from before the match does not come back.
    expect(shownName(await read(hall.token))).toBe("On call");
  });

  it("a match that ran while nobody looked ends the choice too", async () => {
    const hall = await screen("HALL", "Hall");
    await put({ screenIds: [hall.id], mode: "OVERVIEW" });
    clock.advance(1000);
    await start("first");
    await keeper(`/api/v1/live-bouts/${live.boutId("first")}/exchanges`, { clientExchangeId: "e1", kind: "EXCHANGE", leftPoints: 2, rightPoints: 0 });
    await keeper(`/api/v1/live-bouts/${live.boutId("first")}/finish`);
    clock.advance(60_000);
    expect((await panel()).screens[0]!.mode).toBe("AUTOMATIC");
  });

  it("changes several screens and names the ones that cannot", async () => {
    const hall = await screen("HALL", "Hall");
    const free = await screen("HALL", "Lobby", null);
    const obs = await screen("OVERLAY", "OBS");
    const idle = (await panel()).views.find((view) => view.templateKey === "idle")!;
    const result = await put({ screenIds: [hall.id, free.id, obs.id], mode: "VIEW", viewId: idle.id });
    expect(result.skipped).toEqual([{ id: obs.id, name: "OBS", reason: "OTHER_KIND" }]);
    // Screens of a ring first, free ones last.
    expect(result.screens.map((item) => [item.name, item.mode])).toEqual([["Hall", "VIEW"], ["OBS", "AUTOMATIC"], ["Lobby", "VIEW"]]);
    clock.advance(1000);
    await start("first");
    expect(shownName(await read(free.token))).toBe("Banner and schedule");
    // Deleting the layout brings the screen back to automatic.
    await ctx.database.deleteFrom("DisplayView").where("id", "=", idle.id).execute();
    expect((await panel()).screens.find((item) => item.name === "Lobby")!.mode).toBe("AUTOMATIC");
  });

  it("refuses unknown screens, layouts and modes, and a finished Event", async () => {
    const hall = await screen("HALL", "Hall");
    expect((await show({ screenIds: [hall.id, "gone"], mode: "AUTOMATIC" })).json()).toMatchObject({ reason: "SCREEN_GONE" });
    expect((await show({ screenIds: [hall.id], mode: "VIEW", viewId: "gone" })).statusCode).toBe(404);
    expect((await show({ screenIds: [hall.id], mode: "PARTY" })).statusCode).toBe(400);
    expect((await show({ screenIds: [], mode: "AUTOMATIC" })).statusCode).toBe(400);
    await ctx.database.updateTable("Event").set({ status: "FINISHED" }).where("id", "=", EVENT).execute();
    expect((await show({ screenIds: [hall.id], mode: "AUTOMATIC" })).json()).toMatchObject({ reason: "EVENT_READ_ONLY" });
  });

  it("tells the screen at once, and closes the line of an old link", async () => {
    const obs = await screen("OVERLAY", "OBS");
    const socket = await ctx.app.injectWS(`/ws/display/${obs.token}`);
    // The server looks the token up before it listens.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const next = new Promise<{ type: string; data: DisplayData }>((resolve) => socket.once("message", (raw) => resolve(JSON.parse(String(raw)))));
    await put({ screenIds: [obs.id], mode: "LIVE" });
    const message = await next;
    expect(message.type).toBe("data");
    expect(shownName(message.data)).toBe("Live bars");
    const closed = new Promise((resolve) => socket.once("close", resolve));
    await ctx.app.inject({ method: "POST", url: `/api/v1/display-screens/${obs.id}/rotate-token`, headers: bearer(admin), payload: {} });
    await closed;

    const stranger = await ctx.app.injectWS("/ws/display/unknown");
    if (stranger.readyState !== 3) await new Promise((resolve) => stranger.once("close", resolve));
  });

  describe("overview", () => {
    it("lists the rounds around the match of an elimination phase", async () => {
      for (const [key, bracketRound, bracketPosition] of [["first", 0, 0], ["second", 0, 1], ["third", 1, 0]] as const) {
        await ctx.database.updateTable("Match").set({ bracketRound, bracketPosition, bracketKind: "MAIN" }).where("id", "=", live.matchId(key)).execute();
      }
      await ctx.database.updateTable("Match").set({ scoreA: 5, scoreB: 2, winnerEntryId: "entry-anna" }).where("id", "=", live.matchId("first")).execute();
      const obs = await screen("OVERLAY", "OBS");
      const { overview } = (await read(obs.token)).values;
      expect(overview).toEqual({
        type: "MATCHES",
        title: "Longsword · Bracket",
        groups: [
          {
            phaseKind: "SEMI_FINAL",
            label: "Bracket · 1",
            matches: [
              { fighterLeft: "Anna", fighterRight: "Bram", score: { left: 5, right: 2 }, winner: "left", running: false },
              { fighterLeft: "Carla", fighterRight: "Dirk", score: null, winner: null, running: false },
            ],
          },
          { phaseKind: "FINAL", label: "Bracket · 2", matches: [{ fighterLeft: "Anna", fighterRight: "Carla", score: null, winner: null, running: false }] },
        ],
      });
    });

    it("ranks the pool the ring is in", async () => {
      await ctx.database.updateTable("Stage").set({ type: "POOL", name: "Pools" }).where("id", "=", "fixture-stage").execute();
      await ctx.database.updateTable("Match").set({ scoreA: 2, scoreB: 5, winnerEntryId: "entry-dirk" }).where("id", "=", live.matchId("second")).execute();
      const obs = await screen("OVERLAY", "OBS");
      const { overview } = (await read(obs.token)).values;
      if (overview?.type !== "STANDINGS") throw new Error("standings expected");
      expect(overview.title).toBe("Longsword · Pools · Slot 1");
      expect(overview.rows.map((row) => row.name)).toEqual(["Dirk", "Anna", "Bram", "Carla"]);
      expect(overview.rows[0]).toEqual({ rank: 1, name: "Dirk", wins: 1, ties: 0, losses: 0, netPoints: 3, matchPoints: 3 });
    });

    it("is only looked up when a block needs it", async () => {
      const hall = await screen("HALL", "Hall");
      expect((await read(hall.token)).values.overview).toBeNull();
    });
  });
});
