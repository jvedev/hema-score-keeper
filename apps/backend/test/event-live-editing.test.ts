import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bearer, createTestContext, insertUser, type TestContext, type TestUser } from "./helpers.js";
import { createLiveTournament, type LiveFixture } from "./live-fixtures.js";

/** Spec 2026-12-08 section 3.2: while LIVE, nothing that was already fought changes. */
describe("editing a live event", () => {
  let ctx: TestContext;
  let admin: TestUser;
  let scorer: TestUser;
  let live: LiveFixture;

  beforeEach(async () => {
    ctx = await createTestContext();
    admin = await insertUser(ctx.database, { id: "admin", role: "USER" });
    scorer = await insertUser(ctx.database, { id: "scorer", role: "USER" });
    const [f1, f2, f3, f4] = await Promise.all(["f1", "f2", "f3", "f4"].map((id) => insertUser(ctx.database, { id, role: "USER" })));
    live = await createLiveTournament(ctx, {
      admin,
      rings: [{ key: "a", name: "Ring A" }, { key: "b", name: "Ring B" }],
      bouts: [{ key: "fought", ring: "a", left: f1!, right: f2! }, { key: "fresh", ring: "b", left: f3!, right: f4! }],
      scorers: [scorer],
    });
    // The bout on ring A was started: it counts as fought even without exchanges.
    await ctx.database.updateTable("LiveBout").set({ status: "RUNNING" }).where("id", "=", live.boutId("fought")).execute();
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  const call = (method: "PATCH" | "PUT" | "DELETE", url: string, payload?: object) =>
    ctx.app.inject({ method, url, headers: bearer(admin), ...(payload ? { payload } : {}) });

  async function newSlot(): Promise<string> {
    const slot = await ctx.app.inject({ method: "POST", url: "/api/v1/events/fixture-event/schedule/slots", headers: bearer(admin), payload: { durationMinutes: 30, label: "Later" } });
    expect(slot.statusCode, slot.body).toBe(200);
    return slot.json().id;
  }

  function expectFought(response: { statusCode: number; body: string; json(): any }) {
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json().reason).toBe("ALREADY_FOUGHT");
  }

  function expectOk(response: { statusCode: number; body: string }) {
    expect(response.statusCode, response.body).toBeLessThan(300);
  }

  it("does not delete the entry of a fighter who has fought", async () => {
    expectFought(await call("DELETE", "/api/v1/entries/entry-f1"));
    expectOk(await call("DELETE", "/api/v1/entries/entry-f3"));
  });

  it("does not move a phase in which a match was fought", async () => {
    const slotId = await newSlot();
    expectFought(await call("PATCH", `/api/v1/scheduled-phases/${live.phaseId("a")}`, { timeSlotId: slotId }));
    expectOk(await call("PATCH", `/api/v1/scheduled-phases/${live.phaseId("b")}`, { timeSlotId: slotId }));
  });

  it("does not delete a phase in which a match was fought", async () => {
    expectFought(await call("DELETE", `/api/v1/scheduled-phases/${live.phaseId("a")}`));
  });

  it("does not remove an official from a phase in which a match was fought", async () => {
    expectFought(await call("DELETE", `/api/v1/scheduled-assignments/assignment-a-${scorer.id}`));
    expectOk(await call("DELETE", `/api/v1/scheduled-assignments/assignment-b-${scorer.id}`));
  });

  it("does not reschedule a fought match", async () => {
    expectFought(await call("PUT", `/api/v1/matches/${live.matchId("fought")}/schedule`, { scheduledPhaseId: live.phaseId("b"), order: 2 }));
    expectFought(await call("DELETE", `/api/v1/matches/${live.matchId("fought")}/schedule`));
    expectOk(await call("PUT", `/api/v1/matches/${live.matchId("fresh")}/schedule`, { scheduledPhaseId: live.phaseId("b"), order: 3 }));
  });

  it("does not delete a stage with a fought match", async () => {
    expectFought(await call("DELETE", "/api/v1/stages/fixture-stage"));
  });

  it("does not delete a tournament with a fought match", async () => {
    expectFought(await call("DELETE", `/api/v1/tournaments/${live.sourceTournamentId}`));
  });

  it("keeps a stage with a fought match fixed except its name and timing", async () => {
    // A pool stage with a fought match (the bracket rules have their own STAGE_STARTED check).
    await ctx.database.updateTable("Stage").set({ type: "POOL", minPoolSize: 2, maxPoolSize: 6, preferredPoolSize: 4 }).where("id", "=", "fixture-stage").execute();
    expectFought(await call("PATCH", "/api/v1/stages/fixture-stage", { rulesetId: null }));
    expectFought(await call("PATCH", "/api/v1/stages/fixture-stage", { minPoolSize: 3 }));
    expectOk(await call("PATCH", "/api/v1/stages/fixture-stage", { name: "Renamed pools", timeBetweenMatchesMinutes: 2 }));
  });

  describe("moving things between events", () => {
    async function newEvent(name: string): Promise<{ eventId: string; tournamentId: string }> {
      const event = await ctx.app.inject({ method: "POST", url: "/api/v1/events", headers: bearer(admin), payload: { eventName: name } });
      expect(event.statusCode, event.body).toBe(200);
      const tournament = await ctx.app.inject({ method: "POST", url: "/api/v1/tournaments", headers: bearer(admin), payload: { eventId: event.json().id, name: `${name} longsword` } });
      expect(tournament.statusCode, tournament.body).toBe(200);
      return { eventId: event.json().id, tournamentId: tournament.json().id };
    }

    function expectRefused(response: { statusCode: number; body: string; json(): any }, reason: string) {
      expect(response.statusCode, response.body).toBe(409);
      expect(response.json().reason).toBe(reason);
    }

    it("does not move entries or stages into a finished event", async () => {
      const finished = await newEvent("Finished");
      await ctx.database.updateTable("Event").set({ status: "FINISHED" }).where("id", "=", finished.eventId).execute();
      expectRefused(await call("PATCH", "/api/v1/entries/entry-f3", { tournamentId: finished.tournamentId }), "EVENT_READ_ONLY");
      const stage = await ctx.app.inject({ method: "POST", url: "/api/v1/stages", headers: bearer(admin), payload: { tournamentId: live.sourceTournamentId, type: "POOL", name: "Extra pools" } });
      expect(stage.statusCode, stage.body).toBe(200);
      expectRefused(await call("PATCH", `/api/v1/stages/${stage.json().id}`, { tournamentId: finished.tournamentId }), "EVENT_READ_ONLY");
    });

    it("does not move a tournament into a finished event", async () => {
      const draft = await newEvent("Draft");
      const finished = await newEvent("Finished");
      await ctx.database.updateTable("Event").set({ status: "FINISHED" }).where("id", "=", finished.eventId).execute();
      expectRefused(await call("PATCH", `/api/v1/tournaments/${draft.tournamentId}`, { eventId: finished.eventId }), "EVENT_READ_ONLY");
    });

    it("does not move a tournament into or out of a live event", async () => {
      const draft = await newEvent("Draft");
      expectRefused(await call("PATCH", `/api/v1/tournaments/${live.sourceTournamentId}`, { eventId: draft.eventId }), "EVENT_LIVE");
      expectRefused(await call("PATCH", `/api/v1/tournaments/${draft.tournamentId}`, { eventId: "fixture-event" }), "EVENT_LIVE");
    });
  });
});
