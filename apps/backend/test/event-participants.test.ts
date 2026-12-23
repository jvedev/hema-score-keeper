import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bearer, createTestContext, insertUser, type TestContext, type TestUser } from "./helpers.js";

/**
 * Event participants (spec 2026-12-08 section 3.6): a person takes part in an Event once; their tournament entries
 * hang under that event participant, and volunteering is decided per Event, not per entry.
 */
describe("event participants", () => {
  let ctx: TestContext;
  let admin: TestUser;
  let fighter: TestUser;
  let other: TestUser;

  beforeEach(async () => {
    ctx = await createTestContext();
    admin = await insertUser(ctx.database, { id: "admin", role: "COMPETITION_ADMIN" });
    fighter = await insertUser(ctx.database, { id: "fighter", role: "USER" });
    other = await insertUser(ctx.database, { id: "other", role: "USER" });
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  const call = async (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) => {
    const response = await ctx.app.inject({ method, url, headers: bearer(admin), ...(payload ? { payload } : {}) });
    return { status: response.statusCode, body: response.body ? (response.json() as any) : null };
  };
  const ok = async (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) => {
    const response = await call(method, url, payload);
    expect(response.status, `${method} ${url}: ${JSON.stringify(response.body)}`).toBeLessThan(300);
    return response.body;
  };

  async function createEvent(allFightersAreVolunteers = false): Promise<{ eventId: string; tournamentIds: string[] }> {
    const event = await ok("POST", "/api/v1/events", { eventName: "Spring Open", allFightersAreVolunteers });
    const first = await ok("POST", "/api/v1/tournaments", { eventId: event.id, name: "Longsword" });
    const second = await ok("POST", "/api/v1/tournaments", { eventId: event.id, name: "Sabre" });
    return { eventId: event.id, tournamentIds: [first.id, second.id] };
  }

  async function participantRow(id: string) {
    return ctx.database.selectFrom("EventParticipant").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
  }

  it("adding a fighter creates the event participant once", async () => {
    await ctx.database.updateTable("User").set({ judgeVolunteer: 1, tableVolunteer: 1 }).where("id", "=", fighter.id).execute();
    const { eventId, tournamentIds } = await createEvent();
    const first = await ok("POST", "/api/v1/entries", { tournamentId: tournamentIds[0], userId: fighter.id });
    const second = await ok("POST", "/api/v1/entries", { tournamentId: tournamentIds[1], userId: fighter.id });

    expect(first.eventParticipantId).toEqual(expect.any(String));
    expect(second.eventParticipantId).toBe(first.eventParticipantId);
    expect(first.participantStatus).toBe("CONFIRMED");
    const participants = await ctx.database.selectFrom("EventParticipant").selectAll().where("eventId", "=", eventId).execute();
    expect(participants).toHaveLength(1);
    expect(participants[0]).toMatchObject({
      id: first.eventParticipantId,
      userId: fighter.id,
      status: "CONFIRMED",
      judgeVolunteer: 1,
      juryVolunteer: 0,
      tableVolunteer: 1,
      otherVolunteer: 0,
    });
  });

  it("allFightersAreVolunteers makes a new participant a volunteer", async () => {
    const volunteering = await createEvent(true);
    const volunteer = await ok("POST", "/api/v1/entries", { tournamentId: volunteering.tournamentIds[0], userId: fighter.id });
    expect(volunteer.isVolunteer).toBe(true);
    expect((await participantRow(volunteer.eventParticipantId)).isVolunteer).toBe(1);

    const plain = await createEvent(false);
    const plainEntry = await ok("POST", "/api/v1/entries", { tournamentId: plain.tournamentIds[0], userId: fighter.id });
    expect(plainEntry.isVolunteer).toBe(false);
    expect(plainEntry.eventParticipantId).not.toBe(volunteer.eventParticipantId);
  });

  it("entry user always matches its participant", async () => {
    const { tournamentIds } = await createEvent();
    const entry = await ok("POST", "/api/v1/entries", { tournamentId: tournamentIds[0], userId: fighter.id });
    const moved = await ok("PATCH", `/api/v1/entries/${entry.id}`, { userId: other.id });

    expect(moved.userId).toBe(other.id);
    expect(moved.eventParticipantId).not.toBe(entry.eventParticipantId);
    const row = await ctx.database
      .selectFrom("Entry")
      .innerJoin("EventParticipant", "EventParticipant.id", "Entry.eventParticipantId")
      .select(["Entry.userId as entryUserId", "EventParticipant.userId as participantUserId", "EventParticipant.id as participantId"])
      .where("Entry.id", "=", entry.id)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ entryUserId: other.id, participantUserId: other.id, participantId: moved.eventParticipantId });
  });

  it("refuses a fighter whose participant is withdrawn", async () => {
    const { tournamentIds } = await createEvent();
    const entry = await ok("POST", "/api/v1/entries", { tournamentId: tournamentIds[0], userId: fighter.id });
    await ctx.database.updateTable("EventParticipant").set({ status: "WITHDRAWN" }).where("id", "=", entry.eventParticipantId).execute();

    const before = await ctx.database.selectFrom("Entry").select("id").execute();
    const refused = await call("POST", "/api/v1/entries", { tournamentId: tournamentIds[1], userId: fighter.id });
    expect(refused.status).toBe(409);
    expect(refused.body.reason).toBe("PARTICIPANT_WITHDRAWN");
    expect(await ctx.database.selectFrom("Entry").select("id").execute()).toHaveLength(before.length);
  });

  it("official assignment needs an Event volunteer", async () => {
    const { eventId, tournamentIds } = await createEvent();
    const tournamentId = tournamentIds[0]!;
    const fighterEntry = await ok("POST", "/api/v1/entries", { tournamentId, userId: fighter.id });
    const otherEntry = await ok("POST", "/api/v1/entries", { tournamentId, userId: other.id });

    const stage = await ctx.database.selectFrom("Stage").select("id").where("tournamentId", "=", tournamentId).where("type", "=", "POOL").executeTakeFirstOrThrow();
    await ctx.database.insertInto("Arena").values({ id: "arena", eventId, name: "Red", order: 0, leftColor: "#d62828", rightColor: "#2f7dfa" }).execute();
    await ctx.database.insertInto("EventSchedule").values({ id: "schedule", eventId, currentTimeSlotId: null }).onConflict((oc) => oc.doNothing()).execute();
    const schedule = await ctx.database.selectFrom("EventSchedule").select("id").where("eventId", "=", eventId).executeTakeFirstOrThrow();
    await ctx.database.insertInto("ScheduleTimeSlot").values({ id: "slot", scheduleId: schedule.id, order: 50, durationMinutes: 60, label: "Pools", color: null, isBreak: 0 }).execute();
    await ctx.database.insertInto("ScheduledPhase").values({ id: "phase", stageId: stage.id, arenaId: "arena", timeSlotId: "slot" }).execute();

    const assign = (userId: string) => call("POST", "/api/v1/scheduled-phases/phase/assignments", { userId, role: "JUDGE" });
    expect((await assign(fighter.id)).status).toBe(400);
    await ctx.database.updateTable("EventParticipant").set({ isVolunteer: 1 }).where("id", "=", fighterEntry.eventParticipantId).execute();
    const assigned = await assign(fighter.id);
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);

    await ctx.database.updateTable("EventParticipant").set({ isVolunteer: 1, status: "WITHDRAWN" }).where("id", "=", otherEntry.eventParticipantId).execute();
    expect((await assign(other.id)).status).toBe(400);
  });

  it("rejects kind on entries", async () => {
    const { tournamentIds } = await createEvent();
    const refused = await call("POST", "/api/v1/entries", { tournamentId: tournamentIds[0], userId: fighter.id, kind: "VOLUNTEER" });
    expect(refused.status).toBe(400);
    expect(await ctx.database.selectFrom("Entry").select("id").execute()).toHaveLength(0);
  });
  describe("participant routes", () => {
    const callAs = async (user: TestUser | null, method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) => {
      const response = await ctx.app.inject({ method, url, ...(user ? { headers: bearer(user) } : {}), ...(payload ? { payload } : {}) });
      return { status: response.statusCode, body: response.body && response.statusCode !== 204 ? (response.json() as any) : null, text: response.body };
    };

    it("lists participants with entries and preferences", async () => {
      const { eventId, tournamentIds } = await createEvent();
      await ok("POST", "/api/v1/entries", { tournamentId: tournamentIds[0], userId: fighter.id, seed: 2 });
      await ok("POST", "/api/v1/entries", { tournamentId: tournamentIds[0], userId: other.id });
      const helper = await insertUser(ctx.database, { id: "helper", role: "USER", name: "A Helper" });
      await ok("POST", `/api/v1/events/${eventId}/participants`, { userId: helper.id, isVolunteer: true });

      const list = await ok("GET", `/api/v1/events/${eventId}/participants`);
      expect(list).toHaveLength(3);
      expect(list.map((row: any) => row.user.name)).toEqual(["A Helper", "fighter", "other"]);
      const volunteer = list[0];
      expect(volunteer).toMatchObject({
        eventId,
        userId: helper.id,
        status: "CONFIRMED",
        isVolunteer: true,
        entries: [],
        preferences: { JUDGE: false, JURY: false, TABLE: false, OTHER: false },
        skills: { JUDGE: { self: null }, JURY: { self: null } },
        withdrawnAt: null,
        withdrawnBy: null,
      });
      expect(list[1].entries).toEqual([{ id: expect.any(String), tournamentId: tournamentIds[0], seed: 2 }]);
    });

    it("adds a volunteer-only participant", async () => {
      const { eventId } = await createEvent();
      const added = await ok("POST", `/api/v1/events/${eventId}/participants`, { userId: fighter.id, isVolunteer: true });
      expect(added.entries).toEqual([]);
      expect(added.isVolunteer).toBe(true);
      const again = await call("POST", `/api/v1/events/${eventId}/participants`, { userId: fighter.id });
      expect(again.status).toBe(409);
      expect(again.body.reason).toBe("PARTICIPANT_EXISTS");
    });

    it("adds a participant with tournaments", async () => {
      const { eventId, tournamentIds } = await createEvent();
      const added = await ok("POST", `/api/v1/events/${eventId}/participants`, { userId: fighter.id, tournamentIds });
      expect(added.entries.map((entry: any) => entry.tournamentId).sort()).toEqual([...tournamentIds].sort());

      const foreign = await createEvent();
      const refused = await call("POST", `/api/v1/events/${eventId}/participants`, { userId: other.id, tournamentIds: [foreign.tournamentIds[0]] });
      expect(refused.status).toBe(400);
      expect(await ctx.database.selectFrom("EventParticipant").select("id").where("userId", "=", other.id).execute()).toHaveLength(0);
    });

    it("adds a participant with role preferences and assessed skills in one request", async () => {
      const { eventId, tournamentIds } = await createEvent();
      await ctx.database.updateTable("User").set({ juryVolunteer: 1 }).where("id", "=", fighter.id).execute();
      const added = await ok("POST", `/api/v1/events/${eventId}/participants`, {
        userId: fighter.id,
        tournamentIds,
        preferences: { JUDGE: true, TABLE: true },
        assessedSkills: [{ skillName: "JUDGE", skillLevel: 4 }, { skillName: "JURY", skillLevel: 2 }],
      });
      // Listed roles override the person's defaults; the unticked JURY keeps the user's own juryVolunteer default.
      expect(added.preferences).toEqual({ JUDGE: true, JURY: true, TABLE: true, OTHER: false });
      expect(added.skills.JUDGE.assessed).toMatchObject({ level: 4, by: { id: admin.id } });
      expect(added.skills.JURY.assessed).toMatchObject({ level: 2, by: { id: admin.id } });
      expect(added.entries).toHaveLength(2);

      const refused = await call("POST", `/api/v1/events/${eventId}/participants`, {
        userId: other.id,
        assessedSkills: [{ skillName: "JUDGE", skillLevel: 0 }],
      });
      expect(refused.status).toBe(400);
      expect(await ctx.database.selectFrom("EventParticipant").select("id").where("userId", "=", other.id).execute()).toHaveLength(0);
    });

    it("tournament admin edits preferences but not status", async () => {
      const { eventId, tournamentIds } = await createEvent();
      const tournamentAdmin = await insertUser(ctx.database, { id: "tadmin", role: "USER" });
      await ctx.database.insertInto("TournamentAdmin").values({
        tournamentId: tournamentIds[0]!,
        userId: tournamentAdmin.id,
        addedByUserId: admin.id,
        createdAt: "2026-11-19T10:00:00.000Z",
      }).execute();
      const inA = await ok("POST", `/api/v1/events/${eventId}/participants`, { userId: fighter.id, tournamentIds });
      const notInA = await ok("POST", `/api/v1/events/${eventId}/participants`, { userId: other.id, tournamentIds: [tournamentIds[1]] });

      const prefs = await callAs(tournamentAdmin, "PATCH", `/api/v1/event-participants/${inA.id}`, { preferences: { TABLE: true } });
      expect(prefs.status, prefs.text).toBe(200);
      expect(prefs.body.preferences.TABLE).toBe(true);
      expect((await callAs(tournamentAdmin, "PATCH", `/api/v1/event-participants/${inA.id}`, { status: "REGISTERED" })).status).toBe(403);
      expect((await callAs(tournamentAdmin, "PATCH", `/api/v1/event-participants/${notInA.id}`, { preferences: { TABLE: true } })).status).toBe(403);
      expect((await callAs(tournamentAdmin, "DELETE", `/api/v1/event-participants/${inA.id}`)).status).toBe(403);
      expect((await callAs(fighter, "PATCH", `/api/v1/event-participants/${inA.id}`, { preferences: { TABLE: false } })).status).toBe(403);
    });

    it("renames the person: Event admin and a tournament admin of their tournament, not other tournament admins", async () => {
      const { eventId, tournamentIds } = await createEvent();
      const tournamentAdmin = await insertUser(ctx.database, { id: "tadmin", role: "USER" });
      await ctx.database.insertInto("TournamentAdmin").values({
        tournamentId: tournamentIds[0]!,
        userId: tournamentAdmin.id,
        addedByUserId: admin.id,
        createdAt: "2026-11-19T10:00:00.000Z",
      }).execute();
      const inA = await ok("POST", `/api/v1/events/${eventId}/participants`, { userId: fighter.id, tournamentIds: [tournamentIds[0]] });
      const notInA = await ok("POST", `/api/v1/events/${eventId}/participants`, { userId: other.id, tournamentIds: [tournamentIds[1]] });
      const person = async (userId: string) =>
        ctx.database.selectFrom("User").select(["name", "username"]).where("id", "=", userId).executeTakeFirstOrThrow();

      const byEventAdmin = await ok("PATCH", `/api/v1/event-participants/${inA.id}`, { name: "  Renamed Fighter  " });
      expect(byEventAdmin.user).toMatchObject({ name: "Renamed Fighter", username: "Renamed Fighter" });

      const byTournamentAdmin = await callAs(tournamentAdmin, "PATCH", `/api/v1/event-participants/${inA.id}`, { name: "Fighter Again" });
      expect(byTournamentAdmin.status, byTournamentAdmin.text).toBe(200);
      expect(await person(fighter.id)).toEqual({ name: "Fighter Again", username: "Fighter Again" });

      const untouched = await person(other.id);
      expect((await callAs(tournamentAdmin, "PATCH", `/api/v1/event-participants/${notInA.id}`, { name: "Nope" })).status).toBe(403);
      expect(await person(other.id)).toEqual(untouched);
      expect((await call("PATCH", `/api/v1/event-participants/${inA.id}`, { name: "   " })).status).toBe(400);

      // Two people may share a name; only the username has to be unique.
      await ok("PATCH", `/api/v1/event-participants/${inA.id}`, { name: untouched.username });
      expect(await person(fighter.id)).toEqual({ name: untouched.username, username: `${untouched.username} 2` });
    });

    it("keeps the username of somebody with an account when they are renamed", async () => {
      const { eventId } = await createEvent();
      const participant = await ok("POST", `/api/v1/events/${eventId}/participants`, { userId: fighter.id, tournamentIds: [] });
      await ctx.database.updateTable("User").set({ username: "iris", passwordHash: "hash" }).where("id", "=", fighter.id).execute();

      const renamed = await ok("PATCH", `/api/v1/event-participants/${participant.id}`, { name: "Iris de Vries" });
      expect(renamed.user).toMatchObject({ name: "Iris de Vries", username: "iris" });
    });

    it("event admin changes status and volunteering, and can withdraw a participant", async () => {
      const { eventId } = await createEvent();
      const added = await ok("POST", `/api/v1/events/${eventId}/participants`, { userId: fighter.id });
      const patched = await ok("PATCH", `/api/v1/event-participants/${added.id}`, { status: "REGISTERED", isVolunteer: true });
      expect(patched).toMatchObject({ status: "REGISTERED", isVolunteer: true });
      expect((await call("PATCH", `/api/v1/event-participants/${added.id}`, { status: "BOGUS" })).status).toBe(400);
      const withdrawn = await ok("PATCH", `/api/v1/event-participants/${added.id}`, { status: "WITHDRAWN" });
      expect(withdrawn).toMatchObject({ status: "WITHDRAWN", withdrawnBy: { id: admin.id }, withdrawnAt: expect.any(String) });
    });

    it("editing preferences does not change the person's default", async () => {
      const { eventId } = await createEvent();
      await ctx.database.updateTable("User").set({ judgeVolunteer: 1 }).where("id", "=", fighter.id).execute();
      const added = await ok("POST", `/api/v1/events/${eventId}/participants`, { userId: fighter.id });
      expect(added.preferences.JUDGE).toBe(true);
      const patched = await ok("PATCH", `/api/v1/event-participants/${added.id}`, { preferences: { JUDGE: false } });
      expect(patched.preferences.JUDGE).toBe(false);
      const user = await ctx.database.selectFrom("User").select("judgeVolunteer").where("id", "=", fighter.id).executeTakeFirstOrThrow();
      expect(user.judgeVolunteer).toBe(1);
    });

    it("public event payload has no skills", async () => {
      const { eventId, tournamentIds } = await createEvent();
      await ok("POST", `/api/v1/events/${eventId}/participants`, { userId: fighter.id, tournamentIds: [tournamentIds[0]] });
      await ctx.database.insertInto("Skill").values({ id: "skill-1", userId: fighter.id, skillName: "JUDGE", skillLevel: 3 }).execute();
      await ctx.database.updateTable("Event").set({ isPublic: 1, status: "PLANNED" }).where("id", "=", eventId).execute();

      const response = await callAs(null, "GET", `/api/v1/events/${eventId}`);
      expect(response.status, response.text).toBe(200);
      expect(response.text).toContain("fighter");
      expect(response.text).not.toContain('"skills"');
      expect(response.text).not.toContain('"skillLevel"');
    });

    it("read-only Event refuses participant changes", async () => {
      const { eventId } = await createEvent();
      const added = await ok("POST", `/api/v1/events/${eventId}/participants`, { userId: fighter.id });
      await ctx.database.updateTable("Event").set({ status: "FINISHED" }).where("id", "=", eventId).execute();
      for (const response of [
        await call("POST", `/api/v1/events/${eventId}/participants`, { userId: other.id }),
        await call("PATCH", `/api/v1/event-participants/${added.id}`, { isVolunteer: true }),
        await call("DELETE", `/api/v1/event-participants/${added.id}`),
      ]) {
        expect(response.status).toBe(409);
        expect(response.body.reason).toBe("EVENT_READ_ONLY");
      }
    });

    it("delete refuses after fighting", async () => {
      const { eventId, tournamentIds } = await createEvent();
      const fought = await ok("POST", `/api/v1/events/${eventId}/participants`, { userId: fighter.id, tournamentIds });
      const idle = await ok("POST", `/api/v1/events/${eventId}/participants`, { userId: other.id, tournamentIds });
      const entryId = fought.entries[0].id;
      const stage = await ctx.database.selectFrom("Stage").select("id").where("tournamentId", "=", tournamentIds[0]!).where("type", "=", "POOL").executeTakeFirstOrThrow();
      await ctx.database.insertInto("Round").values({ id: "round", stageId: stage.id, roundNumber: 1 }).execute();
      await ctx.database.insertInto("Match").values({ id: "match", roundId: "round", entryAId: entryId, entryBId: null, scoreA: 3, scoreB: 1 }).execute();

      const refused = await call("DELETE", `/api/v1/event-participants/${fought.id}`);
      expect(refused.status).toBe(409);
      expect(refused.body.reason).toBe("ALREADY_FOUGHT");
      expect(await ctx.database.selectFrom("Entry").select("id").where("eventParticipantId", "=", fought.id).execute()).toHaveLength(2);

      expect((await call("DELETE", `/api/v1/event-participants/${idle.id}`)).status).toBe(204);
      expect(await ctx.database.selectFrom("Entry").select("id").where("eventParticipantId", "=", idle.id).execute()).toHaveLength(0);
      expect(await ctx.database.selectFrom("EventParticipant").select("id").where("id", "=", idle.id).execute()).toHaveLength(0);
    });
  });
});
