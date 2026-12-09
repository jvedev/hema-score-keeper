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

