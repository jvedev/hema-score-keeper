import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bearer, createTestContext, insertUser, type TestContext, type TestUser } from "./helpers.js";
import { createLiveTournament, type LiveFixture } from "./live-fixtures.js";

const EVENT_ID = "fixture-event";

/** Spec 2026-12-08 section 3.2: a FINISHED or ARCHIVED Event is read-only. */
describe.each(["FINISHED", "ARCHIVED"] as const)("a %s event is read-only", (status) => {
  let ctx: TestContext;
  let admin: TestUser;
  let other: TestUser;
  let live: LiveFixture;
  let rulesetId: string;

  beforeEach(async () => {
    ctx = await createTestContext();
    admin = await insertUser(ctx.database, { id: "admin", role: "USER" });
    other = await insertUser(ctx.database, { id: "other", role: "USER" });
    const left = await insertUser(ctx.database, { id: "left", role: "USER" });
    const right = await insertUser(ctx.database, { id: "right", role: "USER" });
    live = await createLiveTournament(ctx, { admin, rings: [{ key: "a", name: "Ring A" }], bouts: [{ key: "b1", ring: "a", left, right }] });
    const ruleset = await ctx.app.inject({ method: "POST", url: `/api/v1/events/${EVENT_ID}/rulesets`, headers: bearer(admin), payload: { name: "Rules" } });
    expect(ruleset.statusCode, ruleset.body).toBe(200);
    rulesetId = ruleset.json().id;
    await ctx.database.updateTable("Event").set({ status, date: "2027-04-10", venueName: "Hall", address: "Street 1" }).where("id", "=", EVENT_ID).execute();
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  const requests: Array<[string, () => { method: "POST" | "PATCH" | "PUT"; url: string; payload: object }]> = [
    ["PATCH event name", () => ({ method: "PATCH", url: `/api/v1/events/${EVENT_ID}`, payload: { eventName: "Renamed" } })],
    ["add event admin", () => ({ method: "POST", url: `/api/v1/events/${EVENT_ID}/admins`, payload: { userId: other.id } })],
    ["edit ruleset", () => ({ method: "PATCH", url: `/api/v1/rulesets/${rulesetId}`, payload: { name: "Other rules" } })],
    ["add time slot", () => ({ method: "POST", url: `/api/v1/events/${EVENT_ID}/schedule/slots`, payload: { durationMinutes: 30, label: "Late" } })],
    ["add scheduled phase", () => ({ method: "POST", url: "/api/v1/scheduled-phases", payload: { stageId: "fixture-stage", arenaId: "arena-a", timeSlotId: "fixture-slot" } })],
    ["add tournament", () => ({ method: "POST", url: "/api/v1/tournaments", payload: { eventId: EVENT_ID, name: "Late entry" } })],
    ["add entry", () => ({ method: "POST", url: "/api/v1/entries", payload: { tournamentId: live.sourceTournamentId, userId: other.id, kind: "FIGHTER" } })],
    ["edit stage", () => ({ method: "PATCH", url: "/api/v1/stages/fixture-stage", payload: { name: "Renamed" } })],
    ["generate bracket", () => ({ method: "POST", url: "/api/v1/stages/fixture-stage/bracket", payload: {} })],
    ["add arena", () => ({ method: "POST", url: "/api/v1/arenas", payload: { eventId: EVENT_ID, name: "Ring Z", order: 9 } })],
    ["add colour", () => ({ method: "POST", url: `/api/v1/events/${EVENT_ID}/colors`, payload: { name: "Teal", hex: "#119999" } })],
    ["add display screen", () => ({ method: "POST", url: `/api/v1/events/${EVENT_ID}/display-screens`, payload: { name: "Hall", kind: "HALL" } })],
    ["PUT live rules", () => ({ method: "PUT", url: `/api/v1/live-tournaments/${live.liveTournamentId}/rules`, payload: {} })],
    ["complete match", () => ({ method: "POST", url: `/api/v1/matches/${live.matchId("b1")}/complete`, payload: { scoreA: 1, scoreB: 0, exchanges: [] } })],
  ];

  it.each(requests)("refuses: %s", async (_label, build) => {
    const response = await ctx.app.inject({ ...build(), headers: bearer(admin) });
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json().reason).toBe("EVENT_READ_ONLY");
  });

  it("still allows the isPublic flag and the lifecycle transitions", async () => {
    const response = await ctx.app.inject({ method: "PATCH", url: `/api/v1/events/${EVENT_ID}`, headers: bearer(admin), payload: { isPublic: true } });
    expect(response.statusCode, response.body).toBe(200);
    const action = status === "FINISHED" ? "ARCHIVE" : "RESTORE";
    expect((await ctx.app.inject({ method: "POST", url: `/api/v1/events/${EVENT_ID}/transitions`, headers: bearer(admin), payload: { action } })).statusCode).toBe(200);
  });
});

/** Review focus 2: after FINISH nothing on a ring changes, until the Event is reopened. */
describe("live scoring on a finished event", () => {
  const RING_TOKEN = "ring-token-finished";
  const DEVICE_ID = "device-finished";
  let ctx: TestContext;
  let admin: TestUser;
  let scorer: TestUser;
  let live: LiveFixture;

  beforeEach(async () => {
    ctx = await createTestContext();
    admin = await insertUser(ctx.database, { id: "admin", role: "USER" });
    scorer = await insertUser(ctx.database, { id: "scorer", role: "USER" });
    const left = await insertUser(ctx.database, { id: "left", role: "USER" });
    const right = await insertUser(ctx.database, { id: "right", role: "USER" });
    live = await createLiveTournament(ctx, {
      admin,
      rings: [{ key: "a", name: "Ring A", keeperToken: RING_TOKEN }],
      bouts: [{ key: "done", ring: "a", left, right }, { key: "next", ring: "a", left: right, right: left }],
      scorers: [scorer],
    });
    expect((await ctx.app.inject({ method: "POST", url: `/api/v1/live-rings/by-token/${RING_TOKEN}/claim`, payload: { deviceId: DEVICE_ID }, headers: bearer(scorer) })).statusCode).toBe(200);
    expect((await keeper(`/api/v1/live-bouts/${live.boutId("done")}/start`)).statusCode).toBe(200);
    expect((await keeper(`/api/v1/live-bouts/${live.boutId("done")}/exchanges`, { clientExchangeId: "e1", kind: "EXCHANGE", leftPoints: 1, rightPoints: 0 })).statusCode).toBe(200);
    expect((await keeper(`/api/v1/live-bouts/${live.boutId("done")}/finish`)).statusCode).toBe(200);
    await ctx.database.updateTable("Event").set({ date: "2027-04-10", venueName: "Hall", address: "Street 1" }).where("id", "=", EVENT_ID).execute();
    const finished = await ctx.app.inject({ method: "POST", url: `/api/v1/events/${EVENT_ID}/transitions`, headers: bearer(admin), payload: { action: "FINISH" } });
    expect(finished.statusCode, finished.body).toBe(200);
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  function keeper(url: string, payload?: unknown) {
    return ctx.app.inject({ method: "POST", url, payload: payload as object | undefined, headers: { ...bearer(scorer), "x-ring-token": RING_TOKEN, "x-device-id": DEVICE_ID } });
  }

  const correction = () => ctx.app.inject({
    method: "POST",
    url: `/api/v1/live-bouts/${live.boutId("done")}/correction`,
    headers: bearer(admin),
    payload: { exchanges: [{ clientExchangeId: "c1", kind: "EXCHANGE", leftPoints: 0, rightPoints: 2 }] },
  });

  const keeperCalls: Array<[string, () => Promise<{ statusCode: number; body: string; json(): any }>]> = [
    ["start a bout", () => keeper(`/api/v1/live-bouts/${live.boutId("next")}/start`)],
    ["add an exchange", () => keeper(`/api/v1/live-bouts/${live.boutId("next")}/exchanges`, { clientExchangeId: "x", kind: "EXCHANGE", leftPoints: 1, rightPoints: 0 })],
    ["undo", () => keeper(`/api/v1/live-bouts/${live.boutId("done")}/undo`, { expectedExchangeId: "anything" })],
    ["finish a bout", () => keeper(`/api/v1/live-bouts/${live.boutId("next")}/finish`)],
    ["call a timeout", () => keeper(`/api/v1/live-bouts/${live.boutId("next")}/timeout`, { active: true })],
    ["set the clock", () => keeper(`/api/v1/live-bouts/${live.boutId("next")}/clock`, { seconds: 10, running: false })],
    ["correct a result", correction],
    ["claim a ring", () => ctx.app.inject({ method: "POST", url: `/api/v1/live-rings/by-token/${RING_TOKEN}/claim`, payload: { deviceId: "other-device", confirm: true }, headers: bearer(scorer) })],
  ];

  it.each(keeperCalls)("refuses: %s", async (_label, call) => {
    const response = await call();
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json().reason).toBe("EVENT_READ_ONLY");
  });

  it("allows the correction again after REOPEN with a reason", async () => {
    const reopened = await ctx.app.inject({ method: "POST", url: `/api/v1/events/${EVENT_ID}/transitions`, headers: bearer(admin), payload: { action: "REOPEN", reason: "Score fix" } });
    expect(reopened.statusCode, reopened.body).toBe(200);
    const response = await correction();
    expect(response.statusCode, response.body).toBe(200);
  });
});
