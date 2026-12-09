import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bearer, createTestContext, insertUser, TestClock, type TestContext, type TestUser } from "./helpers.js";

/**
 * Skills of an event participant (spec 2026-12-08 section 3.7, plan 2026-12-09 decision 8): the person's own
 * self-assessed level (the `Skill` row, set through /me/skills) and an Event admin's assessed level per Event, which
 * only that Event's admins see. Admins of another Event see it only as a suggestion.
 */
describe("event skills", () => {
  let ctx: TestContext;
  let clock: TestClock;
  let admin: TestUser;
  let fighter: TestUser;

  beforeEach(async () => {
    clock = new TestClock();
    clock.set("2026-11-03T09:17:42.123Z");
    ctx = await createTestContext({ now: () => clock.now() });
    admin = await insertUser(ctx.database, { id: "admin", role: "COMPETITION_ADMIN" });
    fighter = await insertUser(ctx.database, { id: "fighter", role: "USER" });
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  const call = async (as: TestUser, method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: unknown) => {
    const response = await ctx.app.inject({ method, url, headers: bearer(as), ...(payload !== undefined ? { payload: payload as object } : {}) });
    return { status: response.statusCode, text: response.body, body: response.body ? (response.json() as any) : null };
  };
  const ok = async (as: TestUser, method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: unknown) => {
    const response = await call(as, method, url, payload);
    expect(response.status, `${method} ${url}: ${response.text}`).toBeLessThan(300);
    return response.body;
  };

  /** An Event (named `name`, dated `date`) with one tournament, run by `by`, in which the fighter takes part. */
  async function eventWithFighter(name: string, date: string | null, by: TestUser = admin): Promise<{ eventId: string; participantId: string }> {
    const event = await ok(by, "POST", "/api/v1/events", { eventName: name });
    await ctx.database.updateTable("Event").set({ date }).where("id", "=", event.id).execute();
    const tournament = await ok(by, "POST", "/api/v1/tournaments", { eventId: event.id, name: "Longsword" });
    const participant = await ok(by, "POST", `/api/v1/events/${event.id}/participants`, { userId: fighter.id, tournamentIds: [tournament.id] });
    return { eventId: event.id, participantId: participant.id };
  }

  async function fighterIn(eventId: string, as: TestUser = admin) {
    const participants = await ok(as, "GET", `/api/v1/events/${eventId}/participants`);
    return participants.find((participant: any) => participant.userId === fighter.id);
  }

  it("admin assesses a skill per Event with who and when", async () => {
    await ctx.database.insertInto("Skill").values({ id: "own", userId: fighter.id, skillName: "JUDGE", skillLevel: 1 }).execute();
    const { participantId } = await eventWithFighter("X", "2026-05-01");

    const updated = await ok(admin, "PATCH", `/api/v1/event-participants/${participantId}`, {
      assessedSkills: [{ skillName: "JUDGE", skillLevel: 3 }],
    });

    expect(updated.skills.JUDGE).toEqual({
      self: 1,
      assessed: { level: 3, by: { id: admin.id, name: admin.id }, at: "2026-11-03T09:17:42.123Z" },
      suggestion: null,
    });
    expect(updated.skills.JURY).toEqual({ self: null, assessed: null, suggestion: null });
    const skills = await ctx.database.selectFrom("Skill").selectAll().execute();
    expect(skills).toEqual([{ id: "own", userId: fighter.id, skillName: "JUDGE", skillLevel: 1 }]);

    const removed = await ok(admin, "PATCH", `/api/v1/event-participants/${participantId}`, {
      assessedSkills: [{ skillName: "JUDGE", skillLevel: null }],
    });
    expect(removed.skills.JUDGE.assessed).toBeNull();
  });

  it("suggests the latest assessment from an earlier Event", async () => {
    const x = await eventWithFighter("X", "2026-05-01");
    const y = await eventWithFighter("Y", "2026-10-12");
    const z = await eventWithFighter("Z", "2026-12-20");
    await ok(admin, "PATCH", `/api/v1/event-participants/${y.participantId}`, { assessedSkills: [{ skillName: "JUDGE", skillLevel: 4 }] });
    clock.advance(60_000);
    // Assessed later in time, but at the earlier Event: the Event date wins.
    await ok(admin, "PATCH", `/api/v1/event-participants/${x.participantId}`, { assessedSkills: [{ skillName: "JUDGE", skillLevel: 2 }] });

    const before = await fighterIn(z.eventId);
    expect(before.skills.JUDGE.assessed).toBeNull();
    expect(before.skills.JUDGE.suggestion).toEqual({
      level: 4,
      eventId: y.eventId,
      eventName: "Y",
      eventDate: "2026-10-12",
      assessedAt: "2026-11-03T09:17:42.123Z",
    });
    expect(before.skills.JURY.suggestion).toBeNull();

    await ok(admin, "PATCH", `/api/v1/event-participants/${z.participantId}`, { assessedSkills: [{ skillName: "JUDGE", skillLevel: 5 }] });
    const after = await fighterIn(z.eventId);
    expect(after.skills.JUDGE.assessed.level).toBe(5);
    expect(after.skills.JUDGE.suggestion).toBeNull();
  });

  it("person sets their own self-assessed level", async () => {
    const { eventId } = await eventWithFighter("X", "2026-05-01");
    await ctx.database.insertInto("Skill").values({ id: "other", userId: fighter.id, skillName: "TABLE", skillLevel: 1 }).execute();

    expect(await ok(fighter, "PUT", "/api/v1/me/skills", [{ skillName: "JURY", skillLevel: 2 }])).toEqual([{ skillName: "JURY", skillLevel: 2 }]);
    expect(await ok(fighter, "GET", "/api/v1/me/skills")).toEqual([{ skillName: "JURY", skillLevel: 2 }]);
    expect((await fighterIn(eventId)).skills.JURY.self).toBe(2);

    // PUT replaces the JUDGE/JURY rows; other skills stay.
    await ok(fighter, "PUT", "/api/v1/me/skills", [{ skillName: "JUDGE", skillLevel: 3 }]);
    expect(await ok(fighter, "GET", "/api/v1/me/skills")).toEqual([{ skillName: "JUDGE", skillLevel: 3 }]);
    const table = await ctx.database.selectFrom("Skill").select("id").where("skillName", "=", "TABLE").execute();
    expect(table).toEqual([{ id: "other" }]);
  });

  it("a person never sees their assessment", async () => {
    const { participantId } = await eventWithFighter("X", "2026-05-01");
    await ok(fighter, "PUT", "/api/v1/me/skills", [{ skillName: "JUDGE", skillLevel: 1 }]);
    await ok(admin, "PATCH", `/api/v1/event-participants/${participantId}`, { assessedSkills: [{ skillName: "JUDGE", skillLevel: 4 }] });

    for (const url of ["/api/v1/me/skills", "/api/v1/auth/me", "/api/v1/me/home"]) {
      const response = await call(fighter, "GET", url);
      expect(response.status, url).toBe(200);
      expect(response.text, url).not.toContain("2026-11-03T09:17:42.123Z");
      expect(response.text, url).not.toContain("assessed");
    }
    expect(await ok(fighter, "GET", "/api/v1/me/skills")).toEqual([{ skillName: "JUDGE", skillLevel: 1 }]);
  });

  it("assessed levels stay inside their Event's admins", async () => {
    const otherAdmin = await insertUser(ctx.database, { id: "other-admin", role: "COMPETITION_ADMIN" });
    const x = await eventWithFighter("X", "2026-05-01");
    const y = await eventWithFighter("Y", "2026-10-12", otherAdmin);
    await ok(admin, "PATCH", `/api/v1/event-participants/${x.participantId}`, { assessedSkills: [{ skillName: "JURY", skillLevel: 3 }] });

    // The other Event's admin cannot read or change this Event's participants.
    expect((await call(otherAdmin, "GET", `/api/v1/events/${x.eventId}/participants`)).status).toBe(403);
    expect((await call(otherAdmin, "PATCH", `/api/v1/event-participants/${x.participantId}`, {
      assessedSkills: [{ skillName: "JURY", skillLevel: 1 }],
    })).status).toBe(403);

    // In their own Event, X's assessment is never `assessed`; it shows only as a suggestion. Accepted by the spec's
    // section 3.7: suggestions show other Events' assessments to the admins of the current Event.
    const inY = await fighterIn(y.eventId, otherAdmin);
    expect(inY.skills.JURY.assessed).toBeNull();
    expect(inY.skills.JURY.suggestion).toMatchObject({ level: 3, eventId: x.eventId, eventName: "X" });
  });

  it("rejects bad levels", async () => {
    const { participantId } = await eventWithFighter("X", "2026-05-01");
    const patch = (assessedSkills: unknown) => call(admin, "PATCH", `/api/v1/event-participants/${participantId}`, { assessedSkills });
    expect((await patch([{ skillName: "JUDGE", skillLevel: 0 }])).status).toBe(400);
    expect((await patch([{ skillName: "TABLE", skillLevel: 2 }])).status).toBe(400);
    expect((await patch([{ skillName: "JUDGE", skillLevel: 1.5 }])).status).toBe(400);
    expect((await patch("JUDGE")).status).toBe(400);
    expect((await call(fighter, "PUT", "/api/v1/me/skills", [{ skillName: "JUDGE", skillLevel: 0 }])).status).toBe(400);
    expect((await call(fighter, "PUT", "/api/v1/me/skills", [{ skillName: "TABLE", skillLevel: 2 }])).status).toBe(400);
    expect((await call(fighter, "PUT", "/api/v1/me/skills", { skillName: "JUDGE" })).status).toBe(400);
    expect(await ctx.database.selectFrom("EventSkillAssessment").selectAll().execute()).toEqual([]);
    expect(await ctx.database.selectFrom("Skill").selectAll().execute()).toEqual([]);
  });
});
