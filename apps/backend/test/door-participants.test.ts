import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EventStatus } from "../src/api-types.js";
import { bearer, createTestContext, insertClub, insertUser, TestClock, type TestContext, type TestUser } from "./helpers.js";

/** Adding participants at the door (spec 2026-12-08 section 3.5c, plan 2026-12-21 phase 5 decision 6). */
describe("door participants", () => {
  let ctx: TestContext;
  let clock: TestClock;
  let admin: TestUser;
  let desk: TestUser;
  let gear: TestUser;
  let coordinator: TestUser;
  let referee: TestUser;
  let director: TestUser;
  let eventId: string;
  let longswordId: string;
  let sabreId: string;

  beforeEach(async () => {
    clock = new TestClock();
    ctx = await createTestContext({ now: () => clock.now() });
    admin = await insertUser(ctx.database, { id: "admin", role: "COMPETITION_ADMIN", name: "Ada Admin" });
    desk = await insertUser(ctx.database, { id: "desk", role: "USER", name: "Dee Desk" });
    gear = await insertUser(ctx.database, { id: "gear", role: "USER", name: "Gus Gear" });
    coordinator = await insertUser(ctx.database, { id: "coordinator", role: "USER", name: "Cora Coordinator" });
    referee = await insertUser(ctx.database, { id: "referee", role: "USER", name: "Rex Referee" });
    director = await insertUser(ctx.database, { id: "director", role: "USER", name: "Dirk Director" });
    await insertClub(ctx.database, { id: "club", name: "Sword Club" });

    eventId = (await ok("POST", "/api/v1/events", { eventName: "Spring Open", date: "2026-10-16", venueName: "Hall", address: "Main street 1" })).id;
    longswordId = (await ok("POST", "/api/v1/tournaments", { eventId, name: "Longsword" })).id;
    sabreId = (await ok("POST", "/api/v1/tournaments", { eventId, name: "Sabre" })).id;
    const roles: Array<[TestUser, string, string?]> = [
      [desk, "CHECK_IN_DESK"],
      [gear, "GEAR_CHECKER"],
      [coordinator, "VOLUNTEER_COORDINATOR"],
      [referee, "HEAD_REFEREE", sabreId],
      [director, "DIRECTOR"],
    ];
    for (const [user, role, tournamentId] of roles) {
      await ok("POST", `/api/v1/events/${eventId}/participants`, { userId: user.id, isVolunteer: true });
      await ok("POST", `/api/v1/events/${eventId}/roles`, { userId: user.id, role, ...(tournamentId ? { tournamentId } : {}) });
    }
    await ok("PATCH", `/api/v1/events/${eventId}`, { doorAddsAllowed: true });
    await ok("PATCH", `/api/v1/tournaments/${longswordId}`, { doorAddsAllowed: true });
    await setStatus("CHECK_IN");
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  async function call(method: "GET" | "POST" | "PATCH", url: string, payload?: object, as: TestUser = admin) {
    const response = await ctx.app.inject({ method, url, headers: bearer(as), ...(payload ? { payload } : {}) });
    return { status: response.statusCode, body: response.body ? (response.json() as any) : null };
  }
  async function ok(method: "GET" | "POST" | "PATCH", url: string, payload?: object, as: TestUser = admin) {
    const response = await call(method, url, payload, as);
    expect(response.status, `${method} ${url}: ${JSON.stringify(response.body)}`).toBeLessThan(300);
    return response.body;
  }
  async function setStatus(status: EventStatus) {
    await ctx.database.updateTable("Event").set({ status }).where("id", "=", eventId).execute();
  }
  const addAtDoor = (payload: object, as: TestUser = desk) => call("POST", `/api/v1/events/${eventId}/door-participants`, payload, as);

  it("creates the person, entries and volunteer flag, checks them in and returns the linking code", async () => {
    const added = await addAtDoor({ name: "Ann Smith", clubId: "club", tournamentIds: [longswordId], isVolunteer: true });
    expect(added.status).toBe(200);
    const { participant, linkCode } = added.body;
    expect(participant).toMatchObject({
      name: "Ann Smith",
      username: "Ann Smith",
      club: { id: "club", name: "Sword Club" },
      status: "CONFIRMED",
      isVolunteer: true,
      checkedInAt: "2026-10-15T20:00:00.000Z",
      checkedInBy: { id: desk.id, name: "Dee Desk" },
      tournaments: [{ id: longswordId, name: "Longsword" }],
    });
    const row = await ctx.database.selectFrom("EventParticipant").select(["linkCode", "linkedAt"]).where("id", "=", participant.id).executeTakeFirstOrThrow();
    expect(linkCode).toBe(row.linkCode);
    expect(row.linkedAt).toBeNull();
    const user = await ctx.database.selectFrom("User").select(["passwordHash", "clubId"]).where("id", "=", participant.userId).executeTakeFirstOrThrow();
    expect(user).toEqual({ passwordHash: null, clubId: "club" });
    // The link works for the new person.
    expect((await call("GET", `/api/v1/participant-links/${linkCode}`)).body).toMatchObject({ eventId, name: "Ann Smith", used: false, hasAccount: false });

    // The same name again gets a numbered username.
    const second = await addAtDoor({ name: "Ann Smith", tournamentIds: [longswordId], isVolunteer: false });
    expect(second.body.participant).toMatchObject({ name: "Ann Smith", username: "Ann Smith 2", isVolunteer: false, club: null });
    expect((await addAtDoor({ name: "Ann Smith", tournamentIds: [], isVolunteer: true })).body.participant.username).toBe("Ann Smith 3");
    // Without a choice, the Event's "all fighters are volunteers" default applies.
    expect((await addAtDoor({ name: "Default", tournamentIds: [longswordId] })).body.participant.isVolunteer).toBe(false);
    await ok("PATCH", `/api/v1/events/${eventId}`, { allFightersAreVolunteers: true });
    expect((await addAtDoor({ name: "Default", tournamentIds: [longswordId] })).body.participant.isVolunteer).toBe(true);
  });

  it("adds an existing person who is not in the Event yet", async () => {
    const person = await insertUser(ctx.database, { id: "person", role: "USER", name: "Pat Person" });
    const added = await addAtDoor({ userId: person.id, tournamentIds: [longswordId], isVolunteer: false });
    expect(added.status).toBe(200);
    expect(added.body.participant).toMatchObject({ userId: person.id, name: "Pat Person", username: person.id, checkedInBy: { id: desk.id } });
    const again = await addAtDoor({ userId: person.id, tournamentIds: [longswordId], isVolunteer: false });
    expect(again.status).toBe(409);
    expect(again.body.reason).toBe("PARTICIPANT_EXISTS");
    expect((await addAtDoor({ userId: "nobody", tournamentIds: [longswordId] })).status).toBe(404);
  });

  it("needs the Event switch and each tournament's switch", async () => {
    const closedTournament = await addAtDoor({ name: "Sam", tournamentIds: [longswordId, sabreId] });
    expect(closedTournament.status).toBe(409);
    expect(closedTournament.body.reason).toBe("TOURNAMENT_CLOSED_FOR_DOOR");
    expect(await ctx.database.selectFrom("User").select("id").where("name", "=", "Sam").execute()).toEqual([]);
    expect((await ok("GET", `/api/v1/events/${eventId}/desk`, undefined, desk)).doorTournaments).toEqual([{ id: longswordId, name: "Longsword" }]);

    await ok("PATCH", `/api/v1/events/${eventId}`, { doorAddsAllowed: false });
    const closedEvent = await addAtDoor({ name: "Sam", tournamentIds: [longswordId] });
    expect(closedEvent.status).toBe(409);
    expect(closedEvent.body.reason).toBe("DOOR_ADDS_CLOSED");
    // The Event switch also covers volunteers.
    expect((await addAtDoor({ name: "Sam", tournamentIds: [], isVolunteer: true })).body.reason).toBe("DOOR_ADDS_CLOSED");
    expect((await ok("GET", `/api/v1/events/${eventId}/desk`, undefined, desk)).doorTournaments).toEqual([]);
  });

  it("closes a tournament once its pool stage has started", async () => {
    await ctx.database.insertInto("Stage").values({
      id: "pools", tournamentId: longswordId, type: "POOL", name: null, rulesetId: null, minPoolSize: null, maxPoolSize: null,
      preferredPoolSize: null, eliminationParticipantCount: null, timeBetweenMatchesMinutes: 0,
    }).execute();
    await ctx.database.insertInto("Round").values({ id: "round", stageId: "pools", roundNumber: 1 }).execute();
    await ctx.database.insertInto("Match").values({
      id: "match", roundId: "round", arenaId: null, entryAId: null, entryBId: null, winnerEntryId: null, scoreA: null, scoreB: null, rulesetId: null,
    }).execute();
    // A match that has not been fought keeps the door open.
    expect((await addAtDoor({ name: "Early", tournamentIds: [longswordId] })).status).toBe(200);

    await ctx.database.updateTable("Match").set({ scoreA: 2, scoreB: 1 }).where("id", "=", "match").execute();
    const refused = await addAtDoor({ name: "Late", tournamentIds: [longswordId] });
    expect(refused.status).toBe(409);
    expect(refused.body.reason).toBe("TOURNAMENT_CLOSED_FOR_DOOR");
    expect((await ok("GET", `/api/v1/events/${eventId}/desk`)).doorTournaments).toEqual([]);
    // Volunteers can still be added.
    expect((await addAtDoor({ name: "Late", tournamentIds: [], isVolunteer: true })).status).toBe(200);
  });

  it("is for Event admins, head referees, the coordinator and the check-in desk, while checking in or live", async () => {
    for (const as of [admin, desk, coordinator, referee]) {
      expect((await addAtDoor({ name: `By ${as.id}`, tournamentIds: [longswordId] }, as)).status, as.id).toBe(200);
    }
    for (const as of [gear, director]) {
      const refused = await addAtDoor({ name: `By ${as.id}`, tournamentIds: [longswordId] }, as);
      expect(refused.status, as.id).toBe(403);
      expect(refused.body.reason).toBe("NO_DESK_ACCESS");
    }
    await setStatus("PLANNED");
    expect((await addAtDoor({ name: "Too early", tournamentIds: [longswordId] })).body.reason).toBe("CHECK_IN_CLOSED");
    await setStatus("LIVE");
    expect((await addAtDoor({ name: "Live", tournamentIds: [longswordId] })).status).toBe(200);
  });

  it("validates the input", async () => {
    expect((await addAtDoor({ name: "Nobody", tournamentIds: [] })).status).toBe(400);
    expect((await addAtDoor({ name: "", tournamentIds: [longswordId] })).status).toBe(400);
    expect((await addAtDoor({ name: "No list" })).status).toBe(400);
    expect((await addAtDoor({ name: "Bad club", clubId: "missing", tournamentIds: [longswordId] })).status).toBe(400);
    expect((await addAtDoor({ name: "Other event", tournamentIds: ["elsewhere"] })).status).toBe(400);
  });
});
