import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hasEventRole, loadEventRoles } from "../src/events/event-roles.js";
import { bearer, createTestContext, insertUser, type TestContext, type TestUser } from "./helpers.js";

/**
 * Per-Event roles on the day (spec 2026-12-08 section 3.5, plan 2026-12-20 decisions 1 and 2): only Event admins add
 * and remove them; candidates are the Event's participants (not withdrawn) and its Event admins.
 */
describe("event roles", () => {
  let ctx: TestContext;
  let admin: TestUser;
  let person: TestUser;
  let outsider: TestUser;
  let eventId: string;
  let tournamentIds: string[];

  beforeEach(async () => {
    ctx = await createTestContext();
    admin = await insertUser(ctx.database, { id: "admin", role: "COMPETITION_ADMIN", name: "Ada Admin" });
    person = await insertUser(ctx.database, { id: "person", role: "USER", name: "Pat Person" });
    outsider = await insertUser(ctx.database, { id: "outsider", role: "USER" });
    const event = await ok("POST", "/api/v1/events", { eventName: "Spring Open" });
    eventId = event.id;
    const first = await ok("POST", "/api/v1/tournaments", { eventId, name: "Longsword" });
    const second = await ok("POST", "/api/v1/tournaments", { eventId, name: "Sabre" });
    tournamentIds = [first.id, second.id];
    await ok("POST", `/api/v1/events/${eventId}/participants`, { userId: person.id });
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  async function call(method: "GET" | "POST" | "DELETE", url: string, payload?: object, as: TestUser = admin) {
    const response = await ctx.app.inject({ method, url, headers: bearer(as), ...(payload ? { payload } : {}) });
    return { status: response.statusCode, body: response.body ? (response.json() as any) : null };
  }
  async function ok(method: "GET" | "POST" | "DELETE", url: string, payload?: object, as: TestUser = admin) {
    const response = await call(method, url, payload, as);
    expect(response.status, `${method} ${url}: ${JSON.stringify(response.body)}`).toBeLessThan(300);
    return response.body;
  }

  it("adds, lists and removes roles with names for display", async () => {
    const desk = await ok("POST", `/api/v1/events/${eventId}/roles`, { userId: person.id, role: "CHECK_IN_DESK" });
    expect(desk).toMatchObject({
      eventId,
      role: "CHECK_IN_DESK",
      user: { id: person.id, name: "Pat Person", username: person.id },
      tournament: null,
      addedBy: { id: admin.id, name: "Ada Admin" },
    });
    const referee = await ok("POST", `/api/v1/events/${eventId}/roles`, { userId: person.id, role: "HEAD_REFEREE", tournamentId: tournamentIds[1] });
    expect(referee.tournament).toEqual({ id: tournamentIds[1], name: "Sabre" });
    // An Event admin may hold a role too.
    await ok("POST", `/api/v1/events/${eventId}/roles`, { userId: admin.id, role: "DIRECTOR" });

    const { roles } = await ok("GET", `/api/v1/events/${eventId}/roles`);
    expect(roles.map((role: any) => [role.role, role.user.id, role.tournament?.name ?? null])).toEqual([
      ["HEAD_REFEREE", person.id, "Sabre"],
      ["DIRECTOR", admin.id, null],
      ["CHECK_IN_DESK", person.id, null],
    ]);

    const removed = await call("DELETE", `/api/v1/event-roles/${desk.id}`);
    expect(removed.status).toBe(204);
    expect((await ok("GET", `/api/v1/events/${eventId}/roles`)).roles).toHaveLength(2);
    expect((await call("DELETE", `/api/v1/event-roles/${desk.id}`)).status).toBe(404);
  });

  it("is for Event admins only", async () => {
    expect((await call("GET", `/api/v1/events/${eventId}/roles`, undefined, person)).status).toBe(403);
    expect((await call("POST", `/api/v1/events/${eventId}/roles`, { userId: person.id, role: "DIRECTOR" }, person)).status).toBe(403);
    const role = await ok("POST", `/api/v1/events/${eventId}/roles`, { userId: person.id, role: "DIRECTOR" });
    expect((await call("DELETE", `/api/v1/event-roles/${role.id}`, undefined, person)).status).toBe(403);
    expect((await call("GET", `/api/v1/events/unknown/roles`)).status).toBe(404);
  });

  it("validates the role, the tournament and the person", async () => {
    const add = (payload: object) => call("POST", `/api/v1/events/${eventId}/roles`, payload);
    expect((await add({ userId: person.id, role: "PRESIDENT" })).status).toBe(400);
    expect((await add({ userId: person.id, role: "DIRECTOR", tournamentId: tournamentIds[0] })).status).toBe(400);

    const otherEvent = await ok("POST", "/api/v1/events", { eventName: "Autumn Open" });
    const foreign = await ok("POST", "/api/v1/tournaments", { eventId: otherEvent.id, name: "Rapier" });
    expect((await add({ userId: person.id, role: "HEAD_REFEREE", tournamentId: foreign.id })).status).toBe(400);

    const notInEvent = await add({ userId: outsider.id, role: "DIRECTOR" });
    expect(notInEvent.status).toBe(409);
    expect(notInEvent.body.reason).toBe("NOT_IN_EVENT");

    await ctx.database.updateTable("EventParticipant").set({ status: "WITHDRAWN" }).where("userId", "=", person.id).execute();
    expect((await add({ userId: person.id, role: "DIRECTOR" })).body.reason).toBe("NOT_IN_EVENT");
  });

  it("refuses a duplicate role with 409 ROLE_EXISTS", async () => {
    await ok("POST", `/api/v1/events/${eventId}/roles`, { userId: person.id, role: "HEAD_REFEREE" });
    const again = await call("POST", `/api/v1/events/${eventId}/roles`, { userId: person.id, role: "HEAD_REFEREE" });
    expect(again.status).toBe(409);
    expect(again.body.reason).toBe("ROLE_EXISTS");
    await ok("POST", `/api/v1/events/${eventId}/roles`, { userId: person.id, role: "HEAD_REFEREE", tournamentId: tournamentIds[0] });
    const sameTournament = await call("POST", `/api/v1/events/${eventId}/roles`, { userId: person.id, role: "HEAD_REFEREE", tournamentId: tournamentIds[0] });
    expect(sameTournament.body.reason).toBe("ROLE_EXISTS");
  });

  it("refuses changes on a finished Event", async () => {
    await ctx.database.updateTable("Event").set({ status: "FINISHED" }).where("id", "=", eventId).execute();
    const refused = await call("POST", `/api/v1/events/${eventId}/roles`, { userId: person.id, role: "DIRECTOR" });
    expect(refused.status).toBe(409);
    expect(refused.body.reason).toBe("EVENT_READ_ONLY");
  });

  it("helpers load a person's roles and check them; a whole-Event head referee covers every tournament", async () => {
    await ok("POST", `/api/v1/events/${eventId}/roles`, { userId: person.id, role: "HEAD_REFEREE", tournamentId: tournamentIds[0] });
    await ok("POST", `/api/v1/events/${eventId}/roles`, { userId: person.id, role: "GEAR_CHECKER" });

    const roles = await loadEventRoles(ctx.database, eventId, person.id);
    expect(roles.map((role) => [role.role, role.tournamentId])).toEqual([
      ["HEAD_REFEREE", tournamentIds[0]],
      ["GEAR_CHECKER", null],
    ]);
    expect(await hasEventRole(ctx.database, eventId, person.id, ["GEAR_CHECKER"])).toBe(true);
    expect(await hasEventRole(ctx.database, eventId, person.id, ["CHECK_IN_DESK"])).toBe(false);
    expect(await hasEventRole(ctx.database, eventId, person.id, ["HEAD_REFEREE"], tournamentIds[0])).toBe(true);
    expect(await hasEventRole(ctx.database, eventId, person.id, ["HEAD_REFEREE"], tournamentIds[1])).toBe(false);

    await ok("POST", `/api/v1/events/${eventId}/roles`, { userId: person.id, role: "HEAD_REFEREE" });
    expect(await hasEventRole(ctx.database, eventId, person.id, ["HEAD_REFEREE"], tournamentIds[1])).toBe(true);
  });
});
