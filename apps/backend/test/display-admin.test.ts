import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULTS } from "@hema/display-domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bearer, createTestContext, insertEventAdmin, insertUser, type TestContext, type TestUser } from "./helpers.js";

const EVENT_ID = "event-d";
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

interface Screen {
  id: string;
  name: string;
  kind: "HALL" | "OVERLAY";
  arenaId: string | null;
  token: string;
  rules: Record<string, { type: "VIEW" | "COLLECTION"; id: string }>;
}
interface Displays {
  screens: Screen[];
  views: { id: string; templateKey: string | null; name: string; kind: string; layout: unknown }[];
  collections: { id: string; templateKey: string | null; name: string; items: { viewId: string; seconds: number }[] }[];
  logos: { id: string; url: string; contentType: string; bytes: number }[];
}

describe("display admin", () => {
  let ctx: TestContext;
  let admin: TestUser;
  let outsider: TestUser;
  let dataDir: string;

  beforeEach(async () => {
    dataDir = mkdtempSync(path.join(tmpdir(), "hema-display-"));
    ctx = await createTestContext({ dataDir });
    admin = await insertUser(ctx.database, { id: "admin", role: "USER" });
    outsider = await insertUser(ctx.database, { id: "outsider", role: "USER" });
    await ctx.database.insertInto("Event").values({ id: EVENT_ID, eventName: "Display cup", rulesetId: null, allFightersAreVolunteers: 0 }).execute();
    await insertEventAdmin(ctx.database, { eventId: EVENT_ID, userId: admin.id });
    await ctx.database.insertInto("Arena").values({ id: "arena-1", eventId: EVENT_ID, name: "Ring 1", order: 1, leftColor: "#d62828", rightColor: "#2f7dfa" }).execute();
  });

  afterEach(async () => {
    await ctx.app.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  function request(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, as: TestUser | null = admin, payload?: unknown) {
    return ctx.app.inject({ method, url, headers: as ? bearer(as) : {}, ...(payload === undefined ? {} : { payload: payload as object }) });
  }

  function upload(contentType: string, body: Buffer, as: TestUser = admin) {
    return ctx.app.inject({ method: "POST", url: `/api/v1/events/${EVENT_ID}/logos?fileName=logo.png`, headers: { ...bearer(as), "content-type": contentType }, payload: body });
  }

  async function createScreen(name = "Ring 1 board", kind: "HALL" | "OVERLAY" = "HALL", arenaId: string | null = "arena-1"): Promise<Screen> {
    const response = await request("POST", `/api/v1/events/${EVENT_ID}/display-screens`, admin, { name, kind, arenaId });
    expect(response.statusCode, response.body).toBe(201);
    return response.json() as Screen;
  }

  it("outsider gets 403 on every route", async () => {
    const screen = await createScreen();
    const logo = (await upload("image/png", PNG)).json() as { id: string };
    const calls = [
      request("GET", `/api/v1/events/${EVENT_ID}/displays`, outsider),
      request("POST", `/api/v1/events/${EVENT_ID}/display-screens`, outsider, { name: "x", kind: "HALL", arenaId: null }),
      request("PATCH", `/api/v1/display-screens/${screen.id}`, outsider, { name: "y" }),
      request("DELETE", `/api/v1/display-screens/${screen.id}`, outsider),
      request("POST", `/api/v1/display-screens/${screen.id}/rotate-token`, outsider),
      upload("image/png", PNG, outsider),
      request("DELETE", `/api/v1/logos/${logo.id}`, outsider),
    ];
    for (const response of await Promise.all(calls)) expect(response.statusCode, response.body).toBe(403);
    expect((await request("GET", `/api/v1/events/${EVENT_ID}/displays`, null)).statusCode).toBe(401);
  });

  it("first read seeds the default views", async () => {
    const first = (await request("GET", `/api/v1/events/${EVENT_ID}/displays`)).json() as Displays;
    expect(first.views.map((view) => view.templateKey).sort()).toEqual(Object.keys(DEFAULTS.views).sort());
    expect(first.collections.map((collection) => collection.templateKey)).toEqual(Object.keys(DEFAULTS.collections));
    const onCall = first.views.find((view) => view.templateKey === "on-call")!;
    expect(first.collections[0]!.items).toEqual([{ viewId: onCall.id, seconds: 20 }]);
    // A second read does not seed again.
    const second = (await request("GET", `/api/v1/events/${EVENT_ID}/displays`)).json() as Displays;
    expect(second.views).toHaveLength(first.views.length);
  });

  it("create screen seeds its rules", async () => {
    const screen = await createScreen();
    expect(screen.token).toEqual(expect.any(String));
    expect(screen.token.length).toBeGreaterThan(20);
    const { views, collections } = (await request("GET", `/api/v1/events/${EVENT_ID}/displays`)).json() as Displays;
    const viewKey = (id: string) => views.find((view) => view.id === id)?.templateKey;
    expect(viewKey(screen.rules.RUNNING!.id)).toBe("scoreboard");
    expect(screen.rules.BETWEEN!.type).toBe("COLLECTION");
    expect(collections.find((collection) => collection.id === screen.rules.BETWEEN!.id)?.templateKey).toBe("between");
    const overlay = await createScreen("OBS ring 1", "OVERLAY");
    expect(viewKey(overlay.rules.RUNNING!.id)).toBe("live-bars");
  });

  it("refuses an arena of another Event and an unknown kind", async () => {
    await ctx.database.insertInto("Event").values({ id: "other", eventName: "Other", rulesetId: null, allFightersAreVolunteers: 0 }).execute();
    await ctx.database.insertInto("Arena").values({ id: "arena-x", eventId: "other", name: "X", order: 1, leftColor: "#d62828", rightColor: "#2f7dfa" }).execute();
    expect((await request("POST", `/api/v1/events/${EVENT_ID}/display-screens`, admin, { name: "a", kind: "HALL", arenaId: "arena-x" })).statusCode).toBe(400);
    expect((await request("POST", `/api/v1/events/${EVENT_ID}/display-screens`, admin, { name: "b", kind: "TV", arenaId: null })).statusCode).toBe(400);
  });

  it("screen names are unique per Event", async () => {
    await createScreen("Main");
    expect((await request("POST", `/api/v1/events/${EVENT_ID}/display-screens`, admin, { name: "Main", kind: "HALL", arenaId: null })).statusCode).toBe(409);
    const other = await createScreen("Second");
    expect((await request("PATCH", `/api/v1/display-screens/${other.id}`, admin, { name: "Main" })).statusCode).toBe(409);
  });

  it("patch renames, frees the screen and changes a rule", async () => {
    const screen = await createScreen();
    const { views } = (await request("GET", `/api/v1/events/${EVENT_ID}/displays`)).json() as Displays;
    const idle = views.find((view) => view.templateKey === "idle")!;
    const response = await request("PATCH", `/api/v1/display-screens/${screen.id}`, admin, { name: "Hall", arenaId: null, rules: { RUNNING: { type: "VIEW", id: idle.id } } });
    expect(response.statusCode, response.body).toBe(200);
    const patched = response.json() as Screen;
    expect(patched).toMatchObject({ name: "Hall", arenaId: null });
    expect(patched.rules.RUNNING).toEqual({ type: "VIEW", id: idle.id });
    expect((await request("PATCH", `/api/v1/display-screens/${screen.id}`, admin, { rules: { RUNNING: { type: "VIEW", id: "nope" } } })).statusCode).toBe(400);
    expect((await request("PATCH", `/api/v1/display-screens/${screen.id}`, admin, { rules: { PARTY: { type: "VIEW", id: idle.id } } })).statusCode).toBe(400);
  });

  it("rotate-token invalidates the old token", async () => {
    const screen = await createScreen();
    const rotated = (await request("POST", `/api/v1/display-screens/${screen.id}/rotate-token`)).json() as Screen;
    expect(rotated.token).not.toBe(screen.token);
    const byToken = (token: string) => ctx.database.selectFrom("DisplayScreen").select("id").where("token", "=", token).executeTakeFirst();
    expect(await byToken(screen.token)).toBeUndefined();
    expect((await byToken(rotated.token))?.id).toBe(screen.id);
  });

  it("delete removes the screen", async () => {
    const screen = await createScreen();
    expect((await request("DELETE", `/api/v1/display-screens/${screen.id}`)).statusCode).toBe(204);
    expect(await ctx.database.selectFrom("DisplayScreen").select("id").where("id", "=", screen.id).executeTakeFirst()).toBeUndefined();
    expect((await request("DELETE", `/api/v1/display-screens/${screen.id}`)).statusCode).toBe(404);
  });

  it("rejects svg", async () => {
    const response = await upload("image/svg+xml", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"));
    expect(response.statusCode).toBe(415);
    // A PNG label on bytes that are not a PNG is refused too.
    expect((await upload("image/png", Buffer.from("<svg></svg>"))).statusCode).toBe(415);
  });

  it("rejects over 2 MB", async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024, 0)]);
    expect((await upload("image/png", big)).statusCode).toBe(413);
  });

  it("logo is served without sign-in", async () => {
    const response = await upload("image/png", PNG);
    expect(response.statusCode, response.body).toBe(201);
    const logo = response.json() as { id: string; url: string; bytes: number };
    expect(logo.bytes).toBe(PNG.length);
    const served = await ctx.app.inject({ method: "GET", url: logo.url });
    expect(served.statusCode).toBe(200);
    expect(served.headers["content-type"]).toBe("image/png");
    expect(served.headers["cache-control"]).toBe("public, max-age=3600");
    expect(served.rawPayload.equals(PNG)).toBe(true);
    const { logos } = (await request("GET", `/api/v1/events/${EVENT_ID}/displays`)).json() as Displays;
    expect(logos.map((entry) => entry.id)).toEqual([logo.id]);
    expect((await request("DELETE", `/api/v1/logos/${logo.id}`)).statusCode).toBe(204);
    expect((await ctx.app.inject({ method: "GET", url: logo.url })).statusCode).toBe(404);
    expect(existsSync(path.join(dataDir, "logos", logo.id))).toBe(false);
  });

  it("deleting the Event removes screens, views and logo files", async () => {
    const screen = await createScreen();
    const logo = (await upload("image/png", PNG)).json() as { id: string };
    expect(existsSync(path.join(dataDir, "logos", logo.id))).toBe(true);
    expect((await request("DELETE", `/api/v1/events/${EVENT_ID}`)).statusCode).toBe(204);
    expect(await ctx.database.selectFrom("DisplayScreen").select("id").where("id", "=", screen.id).executeTakeFirst()).toBeUndefined();
    expect(await ctx.database.selectFrom("DisplayView").select("id").where("eventId", "=", EVENT_ID).execute()).toEqual([]);
    expect(await ctx.database.selectFrom("EventLogo").select("id").execute()).toEqual([]);
    expect(existsSync(path.join(dataDir, "logos", logo.id))).toBe(false);
  });
});
