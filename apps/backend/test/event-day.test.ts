import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bearer, createTestContext, insertEventAdmin, insertUser, type TestContext, type TestUser } from "./helpers.js";

/**
 * `GET /api/v1/me/event-day` (plan 2026-12-20 decision 7): the Events in PLANNED, CHECK_IN or LIVE in which the signed-in
 * person takes part (not withdrawn), holds an Event role or is an Event admin, with what they do there.
 */
describe("my event day", () => {
  let ctx: TestContext;
  let admin: TestUser;
  let person: TestUser;

  beforeEach(async () => {
    ctx = await createTestContext();
    admin = await insertUser(ctx.database, { id: "admin", role: "COMPETITION_ADMIN" });
    person = await insertUser(ctx.database, { id: "person", role: "USER" });
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  async function ok(method: "GET" | "POST", url: string, payload?: object, as: TestUser = admin) {
    const response = await ctx.app.inject({ method, url, headers: bearer(as), ...(payload ? { payload } : {}) });
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBeLessThan(300);
    return response.json() as any;
  }

  type Status = "DRAFT" | "PLANNED" | "CHECK_IN" | "LIVE" | "FINISHED" | "ARCHIVED";
  async function createEvent(name: string, status: Status, date: string | null = "2026-12-21"): Promise<{ eventId: string; tournamentId: string }> {
    const event = await ok("POST", "/api/v1/events", { eventName: name });
    const tournament = await ok("POST", "/api/v1/tournaments", { eventId: event.id, name: `${name} longsword` });
    await ctx.database.updateTable("Event").set({ status, date, venueName: "Hall", startTimeMinutes: 570 }).where("id", "=", event.id).execute();
    return { eventId: event.id, tournamentId: tournament.id };
  }
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const eventDay = async (as: TestUser) => (await ok("GET", "/api/v1/me/event-day", undefined, as)).events as any[];

  it("lists the Events a fighter, volunteer, role holder or Event admin is part of", async () => {
    const fighting = await createEvent("Fighting", "LIVE");
    const volunteering = await createEvent("Volunteering", "CHECK_IN", "2026-12-22");
    const role = await createEvent("Role", "PLANNED", "2026-12-23");
    const adminOnly = await createEvent("Admin", "PLANNED", "2026-12-24");
    await createEvent("Unrelated", "LIVE");

    // Fighting: the tournament entry creates the event participant.
    await ok("POST", "/api/v1/entries", { tournamentId: fighting.tournamentId, userId: person.id });
    const volunteer = await ok("POST", `/api/v1/events/${volunteering.eventId}/participants`, { userId: person.id, isVolunteer: true });
    await ctx.database.insertInto("EventRole").values([
      { id: "r1", eventId: role.eventId, userId: person.id, role: "HEAD_REFEREE", tournamentId: role.tournamentId, addedByUserId: admin.id, createdAt: "2026-12-20T10:00:00.000Z" },
      { id: "r2", eventId: role.eventId, userId: person.id, role: "CHECK_IN_DESK", tournamentId: null, addedByUserId: admin.id, createdAt: "2026-12-20T10:00:00.000Z" },
    ]).execute();
    await insertEventAdmin(ctx.database, { eventId: adminOnly.eventId, userId: person.id });

    const events = await eventDay(person);
    expect(events.map((event) => event.name)).toEqual(["Fighting", "Volunteering", "Role", "Admin"]);
    const fightingParticipant = await ctx.database.selectFrom("EventParticipant").select("id").where("eventId", "=", fighting.eventId).executeTakeFirstOrThrow();
    expect(events[0]).toEqual({
      id: fighting.eventId,
      name: "Fighting",
      date: "2026-12-21",
      startTime: "09:30",
      status: "LIVE",
      venueName: "Hall",
      participantId: fightingParticipant.id,
      fights: true,
      volunteers: false,
      isEventAdmin: false,
      roles: [],
      ringmaster: false,
    });
    expect(events[1]).toMatchObject({ participantId: volunteer.id, fights: false, volunteers: true, isEventAdmin: false, roles: [] });
    expect(events[2]).toMatchObject({
      participantId: null,
      fights: false,
      volunteers: false,
      isEventAdmin: false,
      roles: [
        { role: "HEAD_REFEREE", tournamentId: role.tournamentId, tournamentName: "Role longsword" },
        { role: "CHECK_IN_DESK", tournamentId: null, tournamentName: null },
      ],
    });
    expect(events[3]).toMatchObject({ participantId: null, isEventAdmin: true, roles: [] });
  });

  it("leaves out draft, long finished and archived Events and withdrawn participants", async () => {
    for (const status of ["DRAFT", "FINISHED", "ARCHIVED"] as const) {
      const { eventId } = await createEvent(status, status, status === "FINISHED" ? daysAgo(16) : daysAgo(0));
      await insertEventAdmin(ctx.database, { eventId, userId: person.id });
    }
    const withdrawn = await createEvent("Withdrawn", "LIVE");
    await ok("POST", `/api/v1/events/${withdrawn.eventId}/participants`, { userId: person.id });
    await ctx.database.updateTable("EventParticipant").set({ status: "WITHDRAWN" }).where("eventId", "=", withdrawn.eventId).execute();
    expect(await eventDay(person)).toEqual([]);
  });

  it("keeps a finished Event for two weeks, after the Events to come", async () => {
    for (const [name, status, date] of [["Done", "FINISHED", daysAgo(13)], ["Coming", "PLANNED", daysAgo(-30)]] as const) {
      const { eventId } = await createEvent(name, status, date);
      await insertEventAdmin(ctx.database, { eventId, userId: person.id });
    }
    expect((await eventDay(person)).map((event) => [event.name, event.status])).toEqual([["Coming", "PLANNED"], ["Done", "FINISHED"]]);
  });

  it("does not show a system admin every Event", async () => {
    await createEvent("Somewhere", "LIVE");
    const system = await insertUser(ctx.database, { id: "system", role: "SYSTEM_ADMIN" });
    expect(await eventDay(system)).toEqual([]);
  });

  it("needs a signed-in user", async () => {
    const response = await ctx.app.inject({ method: "GET", url: "/api/v1/me/event-day" });
    expect(response.statusCode).toBe(401);
  });
});
