import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bearer, createTestContext, insertUser, type TestContext, type TestUser } from "./helpers.js";

/** Spec 2026-12-08 sections 3.1–3.5: Event fields, status and lifecycle. */
describe("event fields and status", () => {
  let ctx: TestContext;
  let admin: TestUser;
  let other: TestUser;

  beforeEach(async () => {
    ctx = await createTestContext();
    admin = await insertUser(ctx.database, { id: "admin", role: "USER" });
    other = await insertUser(ctx.database, { id: "other", role: "USER" });
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  const call = (method: "GET" | "POST" | "PATCH", url: string, payload?: unknown, user: TestUser | null = admin) =>
    ctx.app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as object }), headers: user ? bearer(user) : {} });

  const createEvent = async (payload: Record<string, unknown> = {}) => {
    const response = await call("POST", "/api/v1/events", { eventName: "Spring Open", ...payload });
    expect(response.statusCode).toBe(200);
    return response.json() as Record<string, any>;
  };

  const setStatus = (id: string, status: string) => ctx.database.updateTable("Event").set({ status } as never).where("id", "=", id).execute();

  it("creates an event as DRAFT with optional date and venue", async () => {
    const event = await createEvent({ date: "2027-04-10", venueName: "Sporthal De Brug", address: "Brugweg 12, Utrecht" });
    expect(event).toMatchObject({ status: "DRAFT", date: "2027-04-10", venueName: "Sporthal De Brug", address: "Brugweg 12, Utrecht" });
    const bare = await createEvent();
    expect(bare).toMatchObject({ status: "DRAFT", date: null, venueName: null, address: null });
  });

  it("rejects a malformed date", async () => {
    expect((await call("POST", "/api/v1/events", { eventName: "X", date: "10-04-2027" })).statusCode).toBe(400);
    expect((await call("POST", "/api/v1/events", { eventName: "X", date: "2027-02-30" })).statusCode).toBe(400);
  });

  it("refuses to clear date, venue or address once PLANNED", async () => {
    const event = await createEvent({ date: "2027-04-10", venueName: "Hall", address: "Street 1" });
    await setStatus(event.id, "PLANNED");
    for (const payload of [{ date: null }, { venueName: null }, { address: "" }]) {
      const response = await call("PATCH", `/api/v1/events/${event.id}`, payload);
      expect(response.statusCode, JSON.stringify(payload)).toBe(409);
      expect(response.json().reason).toBe("PLACE_AND_DATE_REQUIRED");
    }
    expect((await call("PATCH", `/api/v1/events/${event.id}`, { venueName: "Other hall" })).statusCode).toBe(200);
  });

  it("stores minimum officials per role", async () => {
    const event = await createEvent();
    expect(event.minimumOfficials).toEqual({ JUDGE: 1, JURY: 1, TABLE: 1, FACILITATOR: 0 });
    const patched = await call("PATCH", `/api/v1/events/${event.id}`, { minimumOfficials: { JURY: 2 } });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().minimumOfficials).toEqual({ JUDGE: 1, JURY: 2, TABLE: 1, FACILITATOR: 0 });
    expect((await call("PATCH", `/api/v1/events/${event.id}`, { minimumOfficials: { TABLE: -1 } })).statusCode).toBe(400);
    expect((await call("PATCH", `/api/v1/events/${event.id}`, { minimumOfficials: { SCRIBE: 1 } })).statusCode).toBe(400);
  });

  it("refuses status in PATCH", async () => {
    const event = await createEvent();
    expect((await call("PATCH", `/api/v1/events/${event.id}`, { status: "LIVE" })).statusCode).toBe(400);
  });

  it("hides DRAFT events from non-admins and ARCHIVED ones unless asked for", async () => {
    const draft = await createEvent({ eventName: "Draft" });
    const planned = await createEvent({ eventName: "Planned" });
    const archived = await createEvent({ eventName: "Archived" });
    const publicDraft = await createEvent({ eventName: "Public draft" });
    const publicArchived = await createEvent({ eventName: "Public archived" });
    await setStatus(planned.id, "PLANNED");
    await setStatus(archived.id, "ARCHIVED");
    await setStatus(publicArchived.id, "ARCHIVED");
    await ctx.database.updateTable("Event").set({ isPublic: 1 }).where("id", "in", [publicDraft.id, publicArchived.id]).execute();
    const names = async (url: string, user: TestUser | null) =>
      ((await call("GET", url, undefined, user)).json() as Array<{ eventName: string }>).map((event) => event.eventName).sort();
    expect(await names("/api/v1/events", null)).toEqual(["Planned"]);
    expect(await names("/api/v1/events", other)).toEqual(["Planned"]);
    expect(await names("/api/v1/events", admin)).toEqual(["Draft", "Planned", "Public draft"]);
    expect(await names("/api/v1/events?includeArchived=true", admin)).toEqual(["Archived", "Draft", "Planned", "Public archived", "Public draft"]);
    expect(await names("/api/v1/events?includeArchived=true", null)).toEqual(["Archived", "Planned", "Public archived"]);
    expect(draft.id).toBeTruthy();
  });
});

/** Plan decisions 7 and 8: the Event's start time is the planner's start; every schedule opens with a check-in slot. */
describe("event start and end time, check-in slot", () => {
  let ctx: TestContext;
  let admin: TestUser;
  let eventId: string;

  beforeEach(async () => {
    ctx = await createTestContext();
    admin = await insertUser(ctx.database, { id: "admin", role: "USER" });
    eventId = (await ctx.app.inject({ method: "POST", url: "/api/v1/events", headers: bearer(admin), payload: { eventName: "Day" } })).json().id;
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  const call = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
    ctx.app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as object }), headers: bearer(admin) });
  const schedule = async () => (await call("GET", `/api/v1/events/${eventId}`)).json().schedule;
  const addSlot = async (label: string, extra: Record<string, unknown> = {}) => {
    const response = await call("POST", `/api/v1/events/${eventId}/schedule/slots`, { label, durationMinutes: 60, ...extra });
    expect(response.statusCode).toBe(200);
    return response.json();
  };

  it("stores the start and end time on the event and starts the planning there", async () => {
    const patched = await call("PATCH", `/api/v1/events/${eventId}`, { startTimeMinutes: 510, endTimeMinutes: 1080 });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({ startTimeMinutes: 510, endTimeMinutes: 1080 });
    await addSlot("Pools");
    expect((await schedule()).startTimeMinutes).toBe(510);
    // The planner's start time field edits the Event.
    await call("PATCH", `/api/v1/events/${eventId}/schedule`, { startTimeMinutes: 480 });
    expect((await call("GET", `/api/v1/events/${eventId}`)).json().startTimeMinutes).toBe(480);
  });

  it("defaults to 09:00 with an open end and refuses an end before the start", async () => {
    const event = (await call("GET", `/api/v1/events/${eventId}`)).json();
    expect(event).toMatchObject({ startTimeMinutes: 540, endTimeMinutes: null });
    expect((await call("PATCH", `/api/v1/events/${eventId}`, { endTimeMinutes: 500 })).statusCode).toBe(400);
    expect((await call("PATCH", `/api/v1/events/${eventId}`, { startTimeMinutes: 1500 })).statusCode).toBe(400);
  });

  it("opens every schedule with a check-in slot that fighting comes after", async () => {
    await addSlot("Pools", { order: 0 });
    const slots = (await schedule()).timeSlots;
    expect(slots.map((slot: any) => [slot.order, slot.label, slot.isCheckIn, slot.durationMinutes])).toEqual([
      [0, "Check-in", true, 30],
      [1, "Pools", false, 60],
    ]);
  });

  it("keeps the check-in slot first and free of phases", async () => {
    const pools = await addSlot("Pools");
    const checkIn = (await schedule()).timeSlots.find((slot: any) => slot.isCheckIn);
    const refusals = [
      await call("DELETE", `/api/v1/schedule-time-slots/${checkIn.id}`),
      await call("PATCH", `/api/v1/schedule-time-slots/${checkIn.id}`, { order: 1 }),
      await call("PATCH", `/api/v1/schedule-time-slots/${checkIn.id}`, { isBreak: true }),
      await call("PATCH", `/api/v1/schedule-time-slots/${pools.id}`, { order: 0 }),
    ];
    for (const response of refusals) {
      expect(response.statusCode).toBe(409);
      expect(response.json().reason).toBe("CHECK_IN_SLOT");
    }
    const renamed = await call("PATCH", `/api/v1/schedule-time-slots/${checkIn.id}`, { label: "Doors open", durationMinutes: 45 });
    expect(renamed.statusCode).toBe(200);

    const tournament = (await call("POST", "/api/v1/tournaments", { eventId, name: "Open" })).json();
    const arena = (await call("POST", "/api/v1/arenas", { eventId, name: "Red", order: 1 })).json();
    const phase = await call("POST", "/api/v1/scheduled-phases", { stageId: tournament.stages[0].id, arenaId: arena.id, timeSlotId: checkIn.id });
    expect(phase.statusCode).toBe(409);
    expect(phase.json().reason).toBe("CHECK_IN_SLOT");
  });
});


/** Spec 2026-12-08 sections 3.2–3.4: lifecycle transitions; the Event is the only live switch. */
describe("event lifecycle transitions", () => {
  let ctx: TestContext;
  let admin: TestUser;

  beforeEach(async () => {
    ctx = await createTestContext();
    admin = await insertUser(ctx.database, { id: "admin", role: "USER" });
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  const call = (method: "GET" | "POST" | "PATCH", url: string, payload?: unknown, user: TestUser | null = admin) =>
    ctx.app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as object }), headers: user ? bearer(user) : {} });
  const transition = (eventId: string, action: string, extra: Record<string, unknown> = {}, user: TestUser = admin) =>
    call("POST", `/api/v1/events/${eventId}/transitions`, { action, ...extra }, user);
  const statusOf = async (eventId: string) =>
    (await ctx.database.selectFrom("Event").select("status").where("id", "=", eventId).executeTakeFirstOrThrow()).status;

  /** An Event in CHECK_IN: T1 has a scheduled POOL phase with one pool match, T2 has nothing planned. */
  async function seedEvent(options: { schedule?: boolean } = {}) {
    const event = (await call("POST", "/api/v1/events", { eventName: "Spring Open", date: "2027-04-10", venueName: "Hall", address: "Street 1" })).json() as { id: string };
    const create = async (name: string) => {
      const response = await call("POST", "/api/v1/tournaments", { eventId: event.id, name, structure: "POOLS_ELIMINATION" });
      expect(response.statusCode, response.body).toBe(200);
      return (response.json() as { id: string }).id;
    };
    const t1 = await create("Longsword");
    const t2 = await create("Sabre");
    const stages = await ctx.database.selectFrom("Stage").select(["id", "type"]).where("tournamentId", "=", t1).execute();
    const poolStageId = stages.find((stage) => stage.type === "POOL")!.id;
    const eliminationStageId = stages.find((stage) => stage.type === "ELIMINATION")!.id;
    const arena = (await call("POST", "/api/v1/arenas", { eventId: event.id, name: "Ring 1", order: 1 })).json() as { id: string };
    let phaseId: string | null = null;
    if (options.schedule !== false) {
      const slot = (await call("POST", `/api/v1/events/${event.id}/schedule/slots`, { durationMinutes: 60, label: "Pools" })).json() as { id: string };
      const phase = await call("POST", "/api/v1/scheduled-phases", { stageId: poolStageId, arenaId: arena.id, timeSlotId: slot.id });
      expect(phase.statusCode, phase.body).toBe(200);
      phaseId = (phase.json() as { id: string }).id;
      for (const id of ["f1", "f2"]) {
        await insertUser(ctx.database, { id, role: "USER" });
        await ctx.database.insertInto("Entry").values({ id: `entry-${id}`, tournamentId: t1, userId: id, kind: "FIGHTER", seed: null }).execute();
      }
      await ctx.database.insertInto("Round").values({ id: "round-1", stageId: poolStageId, roundNumber: 1 }).execute();
      await ctx.database.insertInto("Match").values({
        id: "match-1", roundId: "round-1", arenaId: arena.id, entryAId: "entry-f1", entryBId: "entry-f2",
        winnerEntryId: null, scoreA: null, scoreB: null, rulesetId: null,
      }).execute();
      await ctx.database.insertInto("ScheduledMatch").values({ matchId: "match-1", scheduledPhaseId: phaseId, order: 1 }).execute();
    }
    await ctx.database.updateTable("Event").set({ status: "CHECK_IN" }).where("id", "=", event.id).execute();
    return { eventId: event.id, t1, t2, poolStageId, eliminationStageId, arenaId: arena.id, phaseId };
  }

  const liveOf = async (tournamentId: string) => (await call("GET", `/api/v1/tournaments/${tournamentId}/live`)).json() as { active: boolean; bouts: number };
  const liveBouts = (eventId: string) => ctx.database.selectFrom("LiveBout")
    .innerJoin("LiveTournament", "LiveTournament.id", "LiveBout.tournamentId")
    .innerJoin("Tournament", "Tournament.id", "LiveTournament.sourceTournamentId")
    .select(["LiveBout.id"]).where("Tournament.eventId", "=", eventId).execute();

  it("goes live: activates every tournament, including unplanned ones", async () => {
    const seeded = await seedEvent();
    const response = await transition(seeded.eventId, "GO_LIVE");
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().status).toBe("LIVE");
    expect(await liveOf(seeded.t1)).toMatchObject({ active: true, bouts: 1 });
    expect(await liveOf(seeded.t2)).toMatchObject({ active: true, bouts: 0 });
  });

  it("refuses GO_LIVE without any scheduled phase", async () => {
    const seeded = await seedEvent({ schedule: false });
    const response = await transition(seeded.eventId, "GO_LIVE");
    expect(response.statusCode).toBe(409);
    expect(response.json().reason).toBe("NO_SCHEDULED_PHASE");
    expect(await statusOf(seeded.eventId)).toBe("CHECK_IN");
  });

  it("checklist lists tournaments without fighters, unscheduled stages and understaffed phases", async () => {
    const seeded = await seedEvent();
    for (const [id, role] of [["judge", "JUDGE"], ["jury", "JURY"]] as const) {
      await insertUser(ctx.database, { id, role: "USER" });
      await ctx.database.insertInto("ScheduledAssignment").values({ id: `assignment-${id}`, scheduledPhaseId: seeded.phaseId!, userId: id, role }).execute();
    }
    const response = await call("GET", `/api/v1/events/${seeded.eventId}/go-live-checklist`);
    expect(response.statusCode, response.body).toBe(200);
    const checklist = response.json();
    expect(checklist.tournamentsWithoutFighters).toEqual([{ id: seeded.t2, name: "Sabre" }]);
    const t1Unscheduled = checklist.unscheduledStages.filter((stage: { tournamentId: string }) => stage.tournamentId === seeded.t1);
    expect(t1Unscheduled.map((stage: { stageId: string }) => stage.stageId)).toEqual([seeded.eliminationStageId]);
    expect(checklist.understaffedPhases).toEqual([expect.objectContaining({
      scheduledPhaseId: seeded.phaseId, tournamentName: "Longsword", arenaName: "Ring 1", startTime: "09:30", role: "TABLE", assigned: 0, required: 1,
    })]);
    expect(checklist.scheduleOverrunsEnd).toBe(false);
    expect(checklist.scheduledPhaseCount).toBe(1);

    expect((await call("PATCH", `/api/v1/events/${seeded.eventId}`, { minimumOfficials: { TABLE: 0 } })).statusCode).toBe(200);
    expect((await call("GET", `/api/v1/events/${seeded.eventId}/go-live-checklist`)).json().understaffedPhases).toEqual([]);
    expect((await call("PATCH", `/api/v1/events/${seeded.eventId}`, { endTimeMinutes: 600 })).statusCode).toBe(200);
    expect((await call("GET", `/api/v1/events/${seeded.eventId}/go-live-checklist`)).json().scheduleOverrunsEnd).toBe(true);
  });

  it("back to check-in removes live scoring when nothing was fought and keeps the ring links", async () => {
    const seeded = await seedEvent();
    const before = (await call("GET", `/api/v1/events/${seeded.eventId}/arena-rings`)).json().rings;
    expect((await transition(seeded.eventId, "GO_LIVE")).statusCode).toBe(200);
    const back = await transition(seeded.eventId, "BACK_TO_CHECK_IN");
    expect(back.statusCode, back.body).toBe(200);
    expect(back.json().status).toBe("CHECK_IN");
    expect((await liveOf(seeded.t1)).active).toBe(false);
    const after = (await call("GET", `/api/v1/events/${seeded.eventId}/arena-rings`)).json().rings;
    expect(after.map((ring: { keeperToken: string }) => ring.keeperToken)).toEqual(before.map((ring: { keeperToken: string }) => ring.keeperToken));
    expect((await transition(seeded.eventId, "GO_LIVE")).statusCode).toBe(200);
  });

  it("back to check-in is refused once a bout has started (RUNNING, no exchanges)", async () => {
    const seeded = await seedEvent();
    await transition(seeded.eventId, "GO_LIVE");
    const [bout] = await liveBouts(seeded.eventId);
    await ctx.database.updateTable("LiveBout").set({ status: "RUNNING" }).where("id", "=", bout!.id).execute();
    const response = await transition(seeded.eventId, "BACK_TO_CHECK_IN");
    expect(response.statusCode).toBe(409);
    expect(response.json().reason).toBe("BOUTS_STARTED");
  });

  it("finish is refused while a bout is running", async () => {
    const seeded = await seedEvent();
    await transition(seeded.eventId, "GO_LIVE");
    const [bout] = await liveBouts(seeded.eventId);
    await ctx.database.updateTable("LiveBout").set({ status: "RUNNING" }).where("id", "=", bout!.id).execute();
    const response = await transition(seeded.eventId, "FINISH");
    expect(response.statusCode).toBe(409);
    expect(response.json().reason).toBe("BOUT_RUNNING");
    await ctx.database.updateTable("LiveBout").set({ status: "DONE" }).where("id", "=", bout!.id).execute();
    expect((await transition(seeded.eventId, "FINISH")).json().status).toBe("FINISHED");
  });

  it("reopen requires a reason and records who and why", async () => {
    const seeded = await seedEvent();
    await transition(seeded.eventId, "GO_LIVE");
    await transition(seeded.eventId, "FINISH");
    expect((await transition(seeded.eventId, "REOPEN")).statusCode).toBe(400);
    expect((await transition(seeded.eventId, "REOPEN", { reason: "" })).statusCode).toBe(400);
    expect((await transition(seeded.eventId, "REOPEN", { reason: "   " })).statusCode).toBe(400);
    const reopened = await transition(seeded.eventId, "REOPEN", { reason: "Wrong score in the final" });
    expect(reopened.statusCode, reopened.body).toBe(200);
    expect(reopened.json().status).toBe("LIVE");
    const row = await ctx.database.selectFrom("Event").select(["reopenedAt", "reopenedByUserId", "reopenReason"]).where("id", "=", seeded.eventId).executeTakeFirstOrThrow();
    expect(row).toMatchObject({ reopenedByUserId: admin.id, reopenReason: "Wrong score in the final" });
    expect(row.reopenedAt).not.toBeNull();
  });

  it("concurrent GO_LIVE: exactly one wins and every tournament has one live tournament", async () => {
    const seeded = await seedEvent();
    const responses = await Promise.all([transition(seeded.eventId, "GO_LIVE"), transition(seeded.eventId, "GO_LIVE")]);
    expect(responses.map((response) => response.statusCode).sort()).toEqual([200, 409]);
    expect(responses.find((response) => response.statusCode === 409)!.json().reason).toBe("TRANSITION_NOT_ALLOWED");
    const live = await ctx.database.selectFrom("LiveTournament").select("sourceTournamentId").execute();
    expect(live.map((row) => row.sourceTournamentId).sort()).toEqual([seeded.t1, seeded.t2].sort());
  });

  it("a tournament created while LIVE is live at once", async () => {
    const seeded = await seedEvent();
    await transition(seeded.eventId, "GO_LIVE");
    const created = await call("POST", "/api/v1/tournaments", { eventId: seeded.eventId, name: "Rapier" });
    expect(created.statusCode, created.body).toBe(200);
    expect((await liveOf(created.json().id)).active).toBe(true);
  });

  it("the per-tournament activation route is gone", async () => {
    const seeded = await seedEvent();
    expect((await call("POST", `/api/v1/tournaments/${seeded.t1}/live`)).statusCode).toBe(404);
  });

  it("only event admins may transition, and the detail lists the allowed actions", async () => {
    const seeded = await seedEvent();
    const tournamentAdmin = await insertUser(ctx.database, { id: "tournament-admin", role: "USER" });
    await ctx.database.insertInto("TournamentAdmin").values({ tournamentId: seeded.t1, userId: tournamentAdmin.id, addedByUserId: admin.id, createdAt: "2026-12-09T10:00:00.000Z" }).execute();
    expect((await transition(seeded.eventId, "GO_LIVE", {}, tournamentAdmin)).statusCode).toBe(403);
    expect((await call("GET", `/api/v1/events/${seeded.eventId}/go-live-checklist`, undefined, tournamentAdmin)).statusCode).toBe(403);
    expect((await call("GET", `/api/v1/events/${seeded.eventId}`)).json().allowedActions).toEqual(["CLOSE_CHECK_IN", "GO_LIVE"]);
    expect((await transition(seeded.eventId, "FLY")).statusCode).toBe(400);
  });
});
