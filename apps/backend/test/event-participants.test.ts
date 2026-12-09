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
});
