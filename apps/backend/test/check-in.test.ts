import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EventStatus } from "../src/api-types.js";
import { bearer, createTestContext, insertUser, TestClock, type TestContext, type TestUser } from "./helpers.js";

/**
 * Check-in and checks at the desk (spec 2026-12-08 sections 3.5c and 3.8, plan 2026-12-21 phase 5 decisions 2–5, 7,
 * 9 and 10).
 */
describe("check-in and checks", () => {
  let ctx: TestContext;
  let clock: TestClock;
  let admin: TestUser;
  let desk: TestUser;
  let gear: TestUser;
  let coordinator: TestUser;
  let referee: TestUser;
  let refereeAll: TestUser;
  let director: TestUser;
  let fighter: TestUser;
  let twoTournaments: TestUser;
  let outsider: TestUser;
  let eventId: string;
  let longswordId: string;
  let sabreId: string;
  /** Event participant id per user id. */
  const participantOf = new Map<string, string>();

  beforeEach(async () => {
    clock = new TestClock();
    ctx = await createTestContext({ now: () => clock.now() });
    admin = await insertUser(ctx.database, { id: "admin", role: "COMPETITION_ADMIN", name: "Ada Admin" });
    desk = await insertUser(ctx.database, { id: "desk", role: "USER", name: "Dee Desk" });
    gear = await insertUser(ctx.database, { id: "gear", role: "USER", name: "Gus Gear" });
    coordinator = await insertUser(ctx.database, { id: "coordinator", role: "USER", name: "Cora Coordinator" });
    referee = await insertUser(ctx.database, { id: "referee", role: "USER", name: "Rex Sabre Referee" });
    refereeAll = await insertUser(ctx.database, { id: "referee-all", role: "USER", name: "Ria Referee" });
    director = await insertUser(ctx.database, { id: "director", role: "USER", name: "Dirk Director" });
    fighter = await insertUser(ctx.database, { id: "fighter", role: "USER", name: "Fay Fighter" });
    twoTournaments = await insertUser(ctx.database, { id: "both", role: "USER", name: "Bo Both" });
    outsider = await insertUser(ctx.database, { id: "outsider", role: "USER" });

    eventId = (await ok("POST", "/api/v1/events", { eventName: "Spring Open", date: "2026-10-16", venueName: "Hall", address: "Main street 1" })).id;
    longswordId = (await ok("POST", "/api/v1/tournaments", { eventId, name: "Longsword" })).id;
    sabreId = (await ok("POST", "/api/v1/tournaments", { eventId, name: "Sabre" })).id;
    participantOf.clear();
    const add = async (user: TestUser, tournamentIds: string[], isVolunteer = false) => {
      const participant = await ok("POST", `/api/v1/events/${eventId}/participants`, { userId: user.id, tournamentIds, isVolunteer });
      participantOf.set(user.id, participant.id);
    };
    for (const volunteer of [desk, gear, coordinator, referee, refereeAll, director]) await add(volunteer, [], true);
    await add(fighter, [longswordId]);
    await add(twoTournaments, [longswordId, sabreId]);
    await ok("POST", `/api/v1/events/${eventId}/roles`, { userId: desk.id, role: "CHECK_IN_DESK" });
    await ok("POST", `/api/v1/events/${eventId}/roles`, { userId: gear.id, role: "GEAR_CHECKER" });
    await ok("POST", `/api/v1/events/${eventId}/roles`, { userId: coordinator.id, role: "VOLUNTEER_COORDINATOR" });
    await ok("POST", `/api/v1/events/${eventId}/roles`, { userId: referee.id, role: "HEAD_REFEREE", tournamentId: sabreId });
    await ok("POST", `/api/v1/events/${eventId}/roles`, { userId: refereeAll.id, role: "HEAD_REFEREE" });
    await ok("POST", `/api/v1/events/${eventId}/roles`, { userId: director.id, role: "DIRECTOR" });
    await setStatus("CHECK_IN");
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  async function call(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: object, as: TestUser = admin) {
    const response = await ctx.app.inject({ method, url, headers: bearer(as), ...(payload ? { payload } : {}) });
    return { status: response.statusCode, body: response.body ? (response.json() as any) : null };
  }
  async function ok(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: object, as: TestUser = admin) {
    const response = await call(method, url, payload, as);
    expect(response.status, `${method} ${url}: ${JSON.stringify(response.body)}`).toBeLessThan(300);
    return response.body;
  }
  async function setStatus(status: EventStatus) {
    await ctx.database.updateTable("Event").set({ status }).where("id", "=", eventId).execute();
  }
  const checkIn = (user: TestUser, as: TestUser) => call("POST", `/api/v1/event-participants/${participantOf.get(user.id)}/check-in`, undefined, as);
  const undoCheckIn = (user: TestUser, as: TestUser) => call("DELETE", `/api/v1/event-participants/${participantOf.get(user.id)}/check-in`, undefined, as);
  const setCheck = (user: TestUser, payload: object, as: TestUser = admin) => call("PUT", `/api/v1/event-participants/${participantOf.get(user.id)}/checks`, payload, as);
  const clearCheck = (user: TestUser, payload: object, as: TestUser = admin) => call("DELETE", `/api/v1/event-participants/${participantOf.get(user.id)}/checks`, payload, as);

  describe("check-in", () => {
    it("is allowed for Event admins, head referees (any scope), the coordinator and the check-in desk", async () => {
      const allowed = [admin, desk, coordinator, referee, refereeAll];
      for (const as of allowed) {
        expect((await checkIn(fighter, as)).status, as.id).toBe(200);
        expect((await undoCheckIn(fighter, as)).status, as.id).toBe(200);
      }
      for (const as of [gear, director, fighter, outsider]) {
        const refused = await checkIn(fighter, as);
        expect(refused.status, as.id).toBe(403);
        expect(refused.body.reason).toBe("NO_DESK_ACCESS");
        expect((await undoCheckIn(fighter, as)).status, as.id).toBe(403);
      }
      expect((await call("POST", "/api/v1/event-participants/unknown/check-in")).status).toBe(404);
    });

    it("records who and when, keeps the first check-in and can be undone", async () => {
      const first = await checkIn(fighter, desk);
      expect(first.body).toMatchObject({ id: participantOf.get(fighter.id), checkedInAt: "2026-10-15T20:00:00.000Z", checkedInBy: { id: desk.id, name: "Dee Desk" } });
      clock.advance(60_000);
      const again = await checkIn(fighter, coordinator);
      expect(again.body.checkedInAt).toBe("2026-10-15T20:00:00.000Z");
      expect(again.body.checkedInBy.id).toBe(desk.id);

      const participants = await ok("GET", `/api/v1/events/${eventId}/participants`);
      expect(participants.find((participant: any) => participant.userId === fighter.id).checkedInAt).toBe("2026-10-15T20:00:00.000Z");
      expect(participants.find((participant: any) => participant.userId === twoTournaments.id).checkedInAt).toBeNull();
      // The planner sees who checked in on the entries.
      const { event } = await ok("GET", `/api/v1/events/${eventId}/schedule`);
      const longsword = event.tournaments.find((tournament: any) => tournament.id === longswordId);
      expect(Object.fromEntries(longsword.entries.map((entry: any) => [entry.userId, entry.checkedIn]))).toEqual({ fighter: true, both: false });

      const undone = await undoCheckIn(fighter, desk);
      expect(undone.body).toMatchObject({ checkedInAt: null, checkedInBy: null });
      const row = await ctx.database.selectFrom("EventParticipant").select(["checkedInAt", "checkedInByUserId"]).where("id", "=", participantOf.get(fighter.id)!).executeTakeFirstOrThrow();
      expect(row).toEqual({ checkedInAt: null, checkedInByUserId: null });
    });

    it("is open only while the Event is checking in or live", async () => {
      for (const status of ["DRAFT", "PLANNED", "FINISHED", "ARCHIVED"] as const) {
        await setStatus(status);
        const refused = await checkIn(fighter, desk);
        expect(refused.status, status).toBe(409);
        expect(refused.body.reason).toBe("CHECK_IN_CLOSED");
        expect((await undoCheckIn(fighter, desk)).status, status).toBe(409);
      }
      await setStatus("LIVE");
      expect((await checkIn(fighter, desk)).status).toBe(200);
    });

    it("refuses a withdrawn participant", async () => {
      await ctx.database.updateTable("EventParticipant").set({ status: "WITHDRAWN" }).where("id", "=", participantOf.get(fighter.id)!).execute();
      const refused = await checkIn(fighter, desk);
      expect(refused.status).toBe(409);
      expect(refused.body.reason).toBe("PARTICIPANT_WITHDRAWN");
    });
  });

  describe("checks", () => {
    let longswordWeaponId: string;
    let bucklerId: string;
    let sabreWeaponId: string;

    beforeEach(async () => {
      await ok("PATCH", `/api/v1/events/${eventId}`, { protectionCheckMode: "EVENT" });
      longswordWeaponId = (await ok("POST", `/api/v1/tournaments/${longswordId}/weapons`, { name: "Longsword" })).id;
      bucklerId = (await ok("POST", `/api/v1/tournaments/${longswordId}/weapons`, { name: "Buckler" })).id;
      sabreWeaponId = (await ok("POST", `/api/v1/tournaments/${sabreId}/weapons`, { name: "Sabre" })).id;
    });

    const gearTile = { kind: "PROTECTION" };
    const tileStates = (participant: any) => participant.tiles.map((tile: any) => `${tile.kind}:${tile.weaponName ?? ""}=${tile.state}`);

    it("cycles a tile through passed, failed with a note and back to not checked, recording who and when", async () => {
      const passed = await setCheck(fighter, { ...gearTile, result: "PASSED" }, gear);
      expect(passed.status).toBe(200);
      expect(tileStates(passed.body)).toEqual(["PROTECTION:=PASSED", "WEAPON:Longsword=NONE", "WEAPON:Buckler=NONE"]);
      expect(passed.body.tiles[0]).toMatchObject({ checkedAt: "2026-10-15T20:00:00.000Z", checkedBy: { id: gear.id, name: "Gus Gear" }, note: null, editable: true });

      clock.advance(60_000);
      const failed = await setCheck(fighter, { kind: "WEAPON", weaponId: bucklerId, result: "FAILED", note: "Cracked rim" }, refereeAll);
      expect(failed.status).toBe(200);
      const buckler = failed.body.tiles.find((tile: any) => tile.weaponId === bucklerId);
      expect(buckler).toMatchObject({ tournamentId: longswordId, tournamentName: null, state: "FAILED", note: "Cracked rim", checkedBy: { id: refereeAll.id } });
      // Re-checking overwrites with the new who and when.
      clock.advance(60_000);
      const rechecked = await setCheck(fighter, { kind: "WEAPON", weaponId: bucklerId, result: "PASSED" }, gear);
      expect(rechecked.body.tiles.find((tile: any) => tile.weaponId === bucklerId)).toMatchObject({ state: "PASSED", note: null, checkedAt: "2026-10-15T20:02:00.000Z", checkedBy: { id: gear.id } });
      expect(await ctx.database.selectFrom("ParticipantCheck").select("id").execute()).toHaveLength(2);

      const cleared = await clearCheck(fighter, { kind: "WEAPON", weaponId: bucklerId }, gear);
      expect(cleared.status).toBe(200);
      expect(tileStates(cleared.body)).toEqual(["PROTECTION:=PASSED", "WEAPON:Longsword=NONE", "WEAPON:Buckler=NONE"]);
      // Clearing a grey tile changes nothing; the key may come in the query string too.
      const viaQuery = await ctx.app.inject({ method: "DELETE", url: `/api/v1/event-participants/${participantOf.get(fighter.id)}/checks?kind=PROTECTION`, headers: bearer(gear) });
      expect(viaQuery.statusCode).toBe(200);
      expect(tileStates(viaQuery.json())[0]).toBe("PROTECTION:=NONE");
    });

    it("is allowed for Event admins, gear checkers and head referees within their tournaments", async () => {
      for (const as of [admin, gear, refereeAll]) {
        expect((await setCheck(fighter, { ...gearTile, result: "PASSED" }, as)).status, as.id).toBe(200);
      }
      for (const as of [desk, coordinator, director, fighter, outsider]) {
        const refused = await setCheck(fighter, { ...gearTile, result: "PASSED" }, as);
        expect(refused.status, as.id).toBe(403);
        expect((await clearCheck(fighter, gearTile, as)).status, as.id).toBe(403);
      }
      // A head referee of the sabre tournament: not for someone who fights only longsword, nor for longsword weapons.
      expect((await setCheck(fighter, { ...gearTile, result: "PASSED" }, referee)).status).toBe(403);
      expect((await setCheck(twoTournaments, { ...gearTile, result: "PASSED" }, referee)).status).toBe(200);
      expect((await setCheck(twoTournaments, { kind: "WEAPON", weaponId: sabreWeaponId, result: "PASSED" }, referee)).status).toBe(200);
      expect((await setCheck(twoTournaments, { kind: "WEAPON", weaponId: longswordWeaponId, result: "PASSED" }, referee)).status).toBe(403);
      const desk_ = await ok("GET", `/api/v1/events/${eventId}/desk`, undefined, referee);
      const both = desk_.participants.find((participant: any) => participant.userId === twoTournaments.id);
      expect(both.tiles.map((tile: any) => [tile.kind, tile.tournamentName, tile.weaponName, tile.editable])).toEqual([
        ["PROTECTION", null, null, true],
        ["WEAPON", "Longsword", "Longsword", false],
        ["WEAPON", "Longsword", "Buckler", false],
        ["WEAPON", "Sabre", "Sabre", true],
      ]);
    });

    it("refuses tiles that do not apply, closed Events and withdrawn participants", async () => {
      const notApplicable = await setCheck(fighter, { kind: "WEAPON", weaponId: sabreWeaponId, result: "PASSED" });
      expect(notApplicable.status).toBe(409);
      expect(notApplicable.body.reason).toBe("CHECK_NOT_APPLICABLE");
      expect((await setCheck(fighter, { kind: "PROTECTION", tournamentId: longswordId, result: "PASSED" })).body.reason).toBe("CHECK_NOT_APPLICABLE");
      expect((await setCheck(desk, { ...gearTile, result: "PASSED" })).body.reason).toBe("CHECK_NOT_APPLICABLE");
      expect((await setCheck(fighter, { ...gearTile, result: "MAYBE" })).status).toBe(400);
      expect((await setCheck(fighter, { kind: "HELMET", result: "PASSED" })).status).toBe(400);

      await setStatus("PLANNED");
      expect((await setCheck(fighter, { ...gearTile, result: "PASSED" })).body.reason).toBe("CHECK_IN_CLOSED");
      expect((await clearCheck(fighter, gearTile)).body.reason).toBe("CHECK_IN_CLOSED");
      await setStatus("LIVE");
      await ctx.database.updateTable("EventParticipant").set({ status: "WITHDRAWN" }).where("id", "=", participantOf.get(fighter.id)!).execute();
      expect((await setCheck(fighter, { ...gearTile, result: "PASSED" })).body.reason).toBe("PARTICIPANT_WITHDRAWN");
    });

    it("follows the protection mode per tournament", async () => {
      await ok("PATCH", `/api/v1/events/${eventId}`, { protectionCheckMode: "PER_TOURNAMENT" });
      await ok("PATCH", `/api/v1/tournaments/${sabreId}`, { protectionCheck: true });
      const { participants } = await ok("GET", `/api/v1/events/${eventId}/desk`);
      const both = participants.find((participant: any) => participant.userId === twoTournaments.id);
      expect(both.tiles.map((tile: any) => [tile.kind, tile.tournamentName, tile.weaponName])).toEqual([
        ["WEAPON", "Longsword", "Longsword"],
        ["WEAPON", "Longsword", "Buckler"],
        ["PROTECTION", "Sabre", null],
        ["WEAPON", "Sabre", "Sabre"],
      ]);
      expect((await setCheck(twoTournaments, { kind: "PROTECTION", tournamentId: sabreId, result: "FAILED" })).status).toBe(200);
      expect((await setCheck(twoTournaments, { kind: "PROTECTION", result: "FAILED" })).body.reason).toBe("CHECK_NOT_APPLICABLE");
    });

    it("removes a weapon's results with the weapon", async () => {
      await setCheck(fighter, { kind: "WEAPON", weaponId: bucklerId, result: "PASSED" });
      expect((await call("DELETE", `/api/v1/tournament-weapons/${bucklerId}`)).status).toBe(204);
      expect(await ctx.database.selectFrom("ParticipantCheck").select("id").execute()).toEqual([]);
    });
  });

  describe("desk", () => {
    it("is open to every desk role with their rights, and to nobody else", async () => {
      const rightsOf = async (as: TestUser) => (await ok("GET", `/api/v1/events/${eventId}/desk`, undefined, as)).rights;
      expect(await rightsOf(admin)).toEqual({ checkIn: true, checks: true, addAtDoor: true });
      expect(await rightsOf(desk)).toEqual({ checkIn: true, checks: false, addAtDoor: true });
      expect(await rightsOf(coordinator)).toEqual({ checkIn: true, checks: false, addAtDoor: true });
      expect(await rightsOf(gear)).toEqual({ checkIn: false, checks: true, addAtDoor: false });
      expect(await rightsOf(referee)).toEqual({ checkIn: true, checks: true, addAtDoor: true });
      for (const as of [director, fighter, outsider]) {
        const refused = await call("GET", `/api/v1/events/${eventId}/desk`, undefined, as);
        expect(refused.status, as.id).toBe(403);
        expect(refused.body.reason).toBe("NO_DESK_ACCESS");
      }
      expect((await call("GET", "/api/v1/events/unknown/desk")).status).toBe(404);
    });

    it("lists participants with tournaments and counts, also before check-in opens", async () => {
      await ok("PATCH", `/api/v1/events/${eventId}`, { protectionCheckMode: "EVENT" });
      await checkIn(fighter, desk);
      await setCheck(fighter, { kind: "PROTECTION", result: "PASSED" });
      await ctx.database.updateTable("EventParticipant").set({ status: "WITHDRAWN" }).where("id", "=", participantOf.get(director.id)!).execute();
      const deskView = await ok("GET", `/api/v1/events/${eventId}/desk`, undefined, desk);
      expect(deskView.event).toEqual({ id: eventId, name: "Spring Open", status: "CHECK_IN", doorAddsAllowed: false, protectionCheckMode: "EVENT" });
      expect(deskView.open).toBe(true);
      // 8 participants, one withdrawn; only "both" has an open (grey) tile.
      expect(deskView.counts).toEqual({ checkedIn: 1, total: 7, checksOpen: 1 });
      expect(deskView.doorTournaments).toEqual([]);
      expect(deskView.participants.map((participant: any) => participant.name)).toEqual([
        "Bo Both", "Cora Coordinator", "Dee Desk", "Dirk Director", "Fay Fighter", "Gus Gear", "Rex Sabre Referee", "Ria Referee",
      ]);
      const both = deskView.participants.find((participant: any) => participant.userId === twoTournaments.id);
      expect(both).toMatchObject({ isVolunteer: false, status: "CONFIRMED", tournaments: [{ id: longswordId, name: "Longsword" }, { id: sabreId, name: "Sabre" }], club: null });
      // The desk cannot record checks, so no tile is editable for it.
      expect(both.tiles.every((tile: any) => tile.editable === false)).toBe(true);

      await setStatus("PLANNED");
      expect((await ok("GET", `/api/v1/events/${eventId}/desk`, undefined, desk)).open).toBe(false);
    });
  });

  it("warns in the go-live checklist about participants who have not checked in", async () => {
    await checkIn(fighter, desk);
    await ctx.database.updateTable("EventParticipant").set({ status: "WITHDRAWN" }).where("id", "=", participantOf.get(director.id)!).execute();
    const checklist = await ok("GET", `/api/v1/events/${eventId}/go-live-checklist`);
    expect(checklist.notCheckedIn.map((person: any) => person.name)).toEqual([
      "Bo Both", "Cora Coordinator", "Dee Desk", "Gus Gear", "Rex Sabre Referee", "Ria Referee",
    ]);
    expect(checklist.notCheckedIn[0]).toEqual({ participantId: participantOf.get(twoTournaments.id), userId: twoTournaments.id, name: "Bo Both" });
  });

  describe("pool notices", () => {
    let stageId: string;
    let phaseId: string;

    beforeEach(async () => {
      stageId = "pool-stage";
      await ctx.database.insertInto("Stage").values({
        id: stageId, tournamentId: longswordId, type: "POOL", name: null, rulesetId: null, minPoolSize: null, maxPoolSize: null,
        preferredPoolSize: null, eliminationParticipantCount: null, timeBetweenMatchesMinutes: 0,
      }).execute();
      await ctx.database.insertInto("Arena").values({ id: "arena", eventId, name: "Arena 1", order: 0 }).execute();
      let schedule = await ctx.database.selectFrom("EventSchedule").select("id").where("eventId", "=", eventId).executeTakeFirst();
      if (!schedule) {
        await ctx.database.insertInto("EventSchedule").values({ id: "schedule", eventId, currentTimeSlotId: null }).execute();
        schedule = { id: "schedule" };
      }
      await ctx.database.insertInto("ScheduleTimeSlot").values({ id: "slot", scheduleId: schedule.id, order: 99, durationMinutes: 60, label: "Pools", color: null, isBreak: 0 }).execute();
      phaseId = "phase";
      await ctx.database.insertInto("ScheduledPhase").values({ id: phaseId, stageId, arenaId: "arena", timeSlotId: "slot" }).execute();
    });

    const notices = () => ok("GET", `/api/v1/events/${eventId}/pool-notices`);

    it("names checked-in fighters who are in no pool of a tournament whose pools are assigned", async () => {
      await checkIn(fighter, desk);
      await checkIn(twoTournaments, desk);
      // No pools assigned yet: nothing to re-assign.
      expect(await notices()).toEqual({ tournaments: [] });

      await ctx.database.insertInto("ScheduledAssignment").values({ id: "a1", scheduledPhaseId: phaseId, userId: fighter.id, role: "FIGHTER" }).execute();
      expect(await notices()).toEqual({
        tournaments: [{
          tournamentId: longswordId,
          tournamentName: "Longsword",
          fighters: [{ participantId: participantOf.get(twoTournaments.id), userId: twoTournaments.id, name: "Bo Both" }],
        }],
      });
      // Not checked in, or withdrawn: no notice.
      await undoCheckIn(twoTournaments, desk);
      expect(await notices()).toEqual({ tournaments: [] });
      await checkIn(twoTournaments, desk);
      await ctx.database.updateTable("EventParticipant").set({ status: "WITHDRAWN" }).where("id", "=", participantOf.get(twoTournaments.id)!).execute();
      expect(await notices()).toEqual({ tournaments: [] });
    });

    it("leaves out tournaments whose pools have started and is for Event admins only", async () => {
      await checkIn(twoTournaments, desk);
      await ctx.database.insertInto("ScheduledAssignment").values({ id: "a1", scheduledPhaseId: phaseId, userId: fighter.id, role: "FIGHTER" }).execute();
      expect((await notices()).tournaments).toHaveLength(1);
      await ctx.database.insertInto("Round").values({ id: "round", stageId, roundNumber: 1 }).execute();
      await ctx.database.insertInto("Match").values({
        id: "match", roundId: "round", arenaId: "arena", entryAId: null, entryBId: null, winnerEntryId: null, scoreA: 1, scoreB: 0, rulesetId: null,
      }).execute();
      expect(await notices()).toEqual({ tournaments: [] });
      expect((await call("GET", `/api/v1/events/${eventId}/pool-notices`, undefined, desk)).status).toBe(403);
    });
  });
});
