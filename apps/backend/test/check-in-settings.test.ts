import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bearer, createTestContext, insertUser, type TestContext, type TestUser } from "./helpers.js";

/** The Event admin's check-in settings and weapon lists (plan 2026-12-21 phase 5 decision 1). */
describe("check-in settings and weapons", () => {
  let ctx: TestContext;
  let admin: TestUser;
  let tournamentAdmin: TestUser;
  let outsider: TestUser;
  let eventId: string;
  let tournamentId: string;

  beforeEach(async () => {
    ctx = await createTestContext();
    admin = await insertUser(ctx.database, { id: "admin", role: "COMPETITION_ADMIN" });
    tournamentAdmin = await insertUser(ctx.database, { id: "tournament-admin", role: "USER" });
    outsider = await insertUser(ctx.database, { id: "outsider", role: "USER" });
    eventId = (await ok("POST", "/api/v1/events", { eventName: "Spring Open" })).id;
    tournamentId = (await ok("POST", "/api/v1/tournaments", { eventId, name: "Longsword" })).id;
    await ctx.database.insertInto("TournamentAdmin").values({ tournamentId, userId: tournamentAdmin.id, addedByUserId: admin.id, createdAt: "2026-11-08T10:00:00.000Z" }).execute();
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  async function tournament() {
    const event = await ok("GET", `/api/v1/events/${eventId}`);
    return event.tournaments.find((item: any) => item.id === tournamentId);
  }
  async function call(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object, as: TestUser = admin) {
    const response = await ctx.app.inject({ method, url, headers: bearer(as), ...(payload ? { payload } : {}) });
    return { status: response.statusCode, body: response.body ? (response.json() as any) : null };
  }
  async function ok(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object, as: TestUser = admin) {
    const response = await call(method, url, payload, as);
    expect(response.status, `${method} ${url}: ${JSON.stringify(response.body)}`).toBeLessThan(300);
    return response.body;
  }

  it("keeps the Event's door switch and protection mode", async () => {
    const event = await ok("GET", `/api/v1/events/${eventId}`);
    expect(event).toMatchObject({ doorAddsAllowed: false, protectionCheckMode: "NONE" });
    const changed = await ok("PATCH", `/api/v1/events/${eventId}`, { doorAddsAllowed: true, protectionCheckMode: "PER_TOURNAMENT" });
    expect(changed).toMatchObject({ doorAddsAllowed: true, protectionCheckMode: "PER_TOURNAMENT" });
    expect(await ok("GET", `/api/v1/events/${eventId}`)).toMatchObject({ doorAddsAllowed: true, protectionCheckMode: "PER_TOURNAMENT" });
    expect((await call("PATCH", `/api/v1/events/${eventId}`, { protectionCheckMode: "ALWAYS" })).status).toBe(400);
    expect((await call("PATCH", `/api/v1/events/${eventId}`, { doorAddsAllowed: "yes" })).status).toBe(400);
    expect((await call("PATCH", `/api/v1/events/${eventId}`, { doorAddsAllowed: false }, outsider)).status).toBe(403);
  });

  it("keeps the tournament's door and protection switches", async () => {
    expect(await tournament()).toMatchObject({ doorAddsAllowed: false, protectionCheck: false, weapons: [] });
    const changed = await ok("PATCH", `/api/v1/tournaments/${tournamentId}`, { doorAddsAllowed: true, protectionCheck: true }, tournamentAdmin);
    expect(changed).toMatchObject({ doorAddsAllowed: true, protectionCheck: true });
    expect((await call("PATCH", `/api/v1/tournaments/${tournamentId}`, { protectionCheck: 1 })).status).toBe(400);
    expect((await call("PATCH", `/api/v1/tournaments/${tournamentId}`, { doorAddsAllowed: false }, outsider)).status).toBe(403);
  });

  it("adds, renames, orders and removes weapons", async () => {
    const longsword = await ok("POST", `/api/v1/tournaments/${tournamentId}/weapons`, { name: "Longsword" });
    expect(longsword).toMatchObject({ tournamentId, name: "Longsword", order: 0 });
    const buckler = await ok("POST", `/api/v1/tournaments/${tournamentId}/weapons`, { name: " Buckler " }, tournamentAdmin);
    expect(buckler).toMatchObject({ name: "Buckler", order: 1 });
    const duplicate = await call("POST", `/api/v1/tournaments/${tournamentId}/weapons`, { name: "Buckler" });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.reason).toBe("WEAPON_EXISTS");
    expect((await call("POST", `/api/v1/tournaments/${tournamentId}/weapons`, { name: "" })).status).toBe(400);
    expect((await call("POST", `/api/v1/tournaments/${tournamentId}/weapons`, { name: "Dagger" }, outsider)).status).toBe(403);
    expect((await call("POST", "/api/v1/tournaments/unknown/weapons", { name: "Dagger" })).status).toBe(404);

    expect(await ok("PATCH", `/api/v1/tournament-weapons/${buckler.id}`, { name: "Small buckler", order: 0 })).toMatchObject({ name: "Small buckler", order: 0 });
    await ok("PATCH", `/api/v1/tournament-weapons/${longsword.id}`, { order: 1 });
    expect((await call("PATCH", `/api/v1/tournament-weapons/${longsword.id}`, { name: "Small buckler" })).body.reason).toBe("WEAPON_EXISTS");
    expect((await call("PATCH", `/api/v1/tournament-weapons/${longsword.id}`, { name: "X" }, outsider)).status).toBe(403);
    expect((await tournament()).weapons.map((weapon: any) => weapon.name)).toEqual(["Small buckler", "Longsword"]);

    expect((await call("DELETE", `/api/v1/tournament-weapons/${buckler.id}`, undefined, outsider)).status).toBe(403);
    expect((await call("DELETE", `/api/v1/tournament-weapons/${buckler.id}`)).status).toBe(204);
    expect((await call("DELETE", `/api/v1/tournament-weapons/${buckler.id}`)).status).toBe(404);
    expect((await tournament()).weapons.map((weapon: any) => weapon.name)).toEqual(["Longsword"]);
  });

  it("refuses weapon changes on a finished Event", async () => {
    const weapon = await ok("POST", `/api/v1/tournaments/${tournamentId}/weapons`, { name: "Longsword" });
    await ctx.database.updateTable("Event").set({ status: "FINISHED" }).where("id", "=", eventId).execute();
    expect((await call("POST", `/api/v1/tournaments/${tournamentId}/weapons`, { name: "Dagger" })).body.reason).toBe("EVENT_READ_ONLY");
    expect((await call("DELETE", `/api/v1/tournament-weapons/${weapon.id}`)).body.reason).toBe("EVENT_READ_ONLY");
  });
});
