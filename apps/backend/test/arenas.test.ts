import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bearer, createTestContext, insertUser, type TestContext, type TestUser } from "./helpers.js";

describe("Arenas of an Event", () => {
  let ctx: TestContext;
  let admin: TestUser;
  let other: TestUser;
  let eventId: string;

  function send(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, as: TestUser, payload?: unknown) {
    return ctx.app.inject({ method, url, payload: payload as object | undefined, headers: bearer(as) });
  }

  beforeEach(async () => {
    ctx = await createTestContext();
    admin = await insertUser(ctx.database, { id: "admin", role: "USER", name: "Admin" });
    other = await insertUser(ctx.database, { id: "other", role: "USER", name: "Other" });
    eventId = (await send("POST", "/api/v1/events", admin, { eventName: "Cup" })).json().id as string;
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  it("lets only an Event admin create, change and delete an unused arena", async () => {
    expect((await send("POST", "/api/v1/arenas", other, { eventId, name: "Ring 1" })).statusCode).toBe(403);
    const created = await send("POST", "/api/v1/arenas", admin, { eventId, name: "Ring 1", order: 1 });
    expect(created.statusCode).toBe(200);
    const arena = created.json() as { id: string; leftColor: string; rightColor: string };
    expect(arena.leftColor).not.toBe(arena.rightColor);
    expect((await send("PATCH", `/api/v1/arenas/${arena.id}`, admin, { name: "Ring A" })).json()).toMatchObject({ name: "Ring A" });
    expect((await send("DELETE", `/api/v1/arenas/${arena.id}`, other)).statusCode).toBe(403);
    expect((await send("DELETE", `/api/v1/arenas/${arena.id}`, admin)).statusCode).toBe(204);
  });

  it("refuses to delete an arena that the schedule uses, instead of silently dropping the schedule", async () => {
    const arena = (await send("POST", "/api/v1/arenas", admin, { eventId, name: "Ring 1" })).json() as { id: string };
    const tournament = (await send("POST", "/api/v1/tournaments", admin, { eventId, name: "Open" })).json() as { stages: Array<{ id: string }> };
    const slot = (await send("POST", `/api/v1/events/${eventId}/schedule/slots`, admin, { durationMinutes: 60, label: "Pools" })).json() as { id: string };
    const phase = await send("POST", "/api/v1/scheduled-phases", admin, { stageId: tournament.stages[0]!.id, arenaId: arena.id, timeSlotId: slot.id });
    expect(phase.statusCode).toBeLessThan(300);

    const refused = await send("DELETE", `/api/v1/arenas/${arena.id}`, admin);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ reason: "ARENA_IN_USE" });
    expect(await ctx.database.selectFrom("Arena").select("id").where("id", "=", arena.id).executeTakeFirst()).toBeDefined();
    expect(await ctx.database.selectFrom("ScheduledPhase").select("id").where("arenaId", "=", arena.id).execute()).toHaveLength(1);
  });
});
