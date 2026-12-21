import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth.js";
import { bearer, createTestContext, insertEventAdmin, insertUser, type TestContext, type TestUser } from "./helpers.js";

/**
 * Single-use linking codes (spec 2026-12-08 section 3.5c, plan 2026-12-20 decisions 3 and 4): every event participant
 * gets one; the link lets the person choose a password, or ties their existing account to the participant, merging
 * an admin-made placeholder into that account.
 */
describe("participant linking codes", () => {
  let ctx: TestContext;
  let admin: TestUser;
  let placeholder: TestUser;
  let eventId: string;
  let tournamentIds: string[];

  beforeEach(async () => {
    ctx = await createTestContext();
    admin = await insertUser(ctx.database, { id: "admin", role: "COMPETITION_ADMIN" });
    placeholder = await insertUser(ctx.database, { id: "pat", role: "USER", name: "Pat Placeholder" });
    const event = await ok("POST", "/api/v1/events", { eventName: "Spring Open" });
    eventId = event.id;
    tournamentIds = [
      (await ok("POST", "/api/v1/tournaments", { eventId, name: "Longsword" })).id,
      (await ok("POST", "/api/v1/tournaments", { eventId, name: "Sabre" })).id,
    ];
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  type Method = "GET" | "POST" | "PATCH" | "DELETE";
  async function call(method: Method, url: string, payload?: object, as: TestUser | null = admin) {
    const response = await ctx.app.inject({ method, url, headers: as ? bearer(as) : {}, ...(payload ? { payload } : {}) });
    return { status: response.statusCode, body: response.body ? (response.json() as any) : null };
  }
  async function ok(method: Method, url: string, payload?: object, as: TestUser | null = admin) {
    const response = await call(method, url, payload, as);
    expect(response.status, `${method} ${url}: ${JSON.stringify(response.body)}`).toBeLessThan(300);
    return response.body;
  }
  async function participantOf(userId: string) {
    return ctx.database.selectFrom("EventParticipant").selectAll().where("eventId", "=", eventId).where("userId", "=", userId).executeTakeFirst();
  }
  async function realAccount(id: string, name = id): Promise<TestUser> {
    const user = await insertUser(ctx.database, { id, role: "USER", name });
    await ctx.database.updateTable("User").set({ passwordHash: hashPassword("secret") }).where("id", "=", id).execute();
    return user;
  }
  async function addPlaceholder(): Promise<{ id: string; linkCode: string }> {
    const added = await ok("POST", `/api/v1/events/${eventId}/participants`, { userId: placeholder.id, tournamentIds: [tournamentIds[0]] });
    return { id: added.id, linkCode: added.linkCode };
  }

  it("gives a code to a participant added on its own and to one created by a tournament entry", async () => {
    const single = await addPlaceholder();
    expect(single.linkCode).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect((await participantOf(placeholder.id))?.linkCode).toBe(single.linkCode);

    const fighter = await insertUser(ctx.database, { id: "fighter", role: "USER" });
    await ok("POST", "/api/v1/entries", { tournamentId: tournamentIds[1], userId: fighter.id });
    const viaEntry = await participantOf(fighter.id);
    expect(viaEntry?.linkCode).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(viaEntry?.linkCode).not.toBe(single.linkCode);
    expect(viaEntry?.linkCodeCreatedAt).toEqual(expect.any(String));
    expect(viaEntry?.linkedAt).toBeNull();
  });

  it("shows the code, link state and account state to Event admins only", async () => {
    const { linkCode } = await addPlaceholder();
    const [asAdmin] = await ok("GET", `/api/v1/events/${eventId}/participants`);
    expect(asAdmin).toMatchObject({ linkCode, linkedAt: null, hasAccount: false });

    const tournamentAdmin = await insertUser(ctx.database, { id: "ta", role: "USER" });
    await ctx.database.insertInto("TournamentAdmin").values({ tournamentId: tournamentIds[0], userId: tournamentAdmin.id, addedByUserId: admin.id, createdAt: "2026-12-20T10:00:00.000Z" }).execute();
    const [asTournamentAdmin] = await ok("GET", `/api/v1/events/${eventId}/participants`, undefined, tournamentAdmin);
    expect(asTournamentAdmin.id).toBe(asAdmin.id);
    expect(asTournamentAdmin).toMatchObject({ linkCode: null, linkedAt: null, hasAccount: null });
    const patched = await ok("PATCH", `/api/v1/event-participants/${asAdmin.id}`, { isVolunteer: true }, tournamentAdmin);
    expect(patched.linkCode).toBeNull();
  });

  it("a new code invalidates the old one and makes the link usable again", async () => {
    const { id, linkCode } = await addPlaceholder();
    expect((await call("POST", `/api/v1/event-participants/${id}/link-code`, undefined, placeholder)).status).toBe(403);

    await ctx.database.updateTable("EventParticipant").set({ linkedAt: "2026-12-20T10:00:00.000Z" }).where("id", "=", id).execute();
    const renewed = await ok("POST", `/api/v1/event-participants/${id}/link-code`);
    expect(renewed.linkCode).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(renewed.linkCode).not.toBe(linkCode);
    expect(renewed.linkedAt).toBeNull();

    const old = await call("GET", `/api/v1/participant-links/${linkCode}`, undefined, null);
    expect(old.status).toBe(404);
    expect(old.body.reason).toBe("LINK_NOT_FOUND");
    expect((await ok("GET", `/api/v1/participant-links/${renewed.linkCode}`, undefined, null)).used).toBe(false);
  });

  it("describes a link publicly", async () => {
    const { linkCode } = await addPlaceholder();
    expect(await ok("GET", `/api/v1/participant-links/${linkCode}`, undefined, null)).toEqual({
      eventId,
      eventName: "Spring Open",
      eventDate: null,
      name: "Pat Placeholder",
      username: placeholder.id,
      hasAccount: false,
      used: false,
    });
  });

  it("claim sets username and password, returns a session and uses the link", async () => {
    const { id, linkCode } = await addPlaceholder();
    await ctx.database.updateTable("User").set({ status: "INVITED" }).where("id", "=", placeholder.id).execute();
    const claimed = await ok("POST", `/api/v1/participant-links/${linkCode}/claim`, { username: "pat.p", password: "secret" }, null);
    expect(claimed).toMatchObject({ user: { id: placeholder.id, username: "pat.p" }, eventId, eventParticipantId: id });
    expect(claimed.accessToken).toEqual(expect.any(String));
    expect(claimed.refreshToken).toEqual(expect.any(String));

    const login = await call("POST", "/api/v1/auth/login", { username: "pat.p", password: "secret" }, null);
    expect(login.status).toBe(200);
    const user = await ctx.database.selectFrom("User").select(["status"]).where("id", "=", placeholder.id).executeTakeFirstOrThrow();
    expect(user.status).toBe("ACTIVE");
    expect((await participantOf(placeholder.id))?.linkedAt).toEqual(expect.any(String));

    const again = await call("POST", `/api/v1/participant-links/${linkCode}/claim`, { password: "other" }, null);
    expect(again.status).toBe(410);
    expect(again.body.reason).toBe("LINK_USED");
    expect((await ok("GET", `/api/v1/participant-links/${linkCode}`, undefined, null)).used).toBe(true);
  });

  it("claim refuses a person who already has a password, and a taken username", async () => {
    const { linkCode } = await addPlaceholder();
    await realAccount("taken");
    const taken = await call("POST", `/api/v1/participant-links/${linkCode}/claim`, { username: "taken", password: "secret" }, null);
    expect(taken.status).toBe(409);
    expect(taken.body.reason).toBe("USERNAME_TAKEN");

    await ctx.database.updateTable("User").set({ passwordHash: hashPassword("own") }).where("id", "=", placeholder.id).execute();
    const refused = await call("POST", `/api/v1/participant-links/${linkCode}/claim`, { password: "secret" }, null);
    expect(refused.status).toBe(409);
    expect(refused.body.reason).toBe("HAS_ACCOUNT");
    expect((await participantOf(placeholder.id))?.linkedAt).toBeNull();
  });

  it("linking while signed in as the participant's own account just uses the link", async () => {
    const { id, linkCode } = await addPlaceholder();
    await ctx.database.updateTable("User").set({ passwordHash: hashPassword("own") }).where("id", "=", placeholder.id).execute();
    expect((await call("POST", `/api/v1/participant-links/${linkCode}/link`, undefined, null)).status).toBe(401);
    const linked = await ok("POST", `/api/v1/participant-links/${linkCode}/link`, undefined, placeholder);
    expect(linked).toMatchObject({ eventId, eventParticipantId: id, merged: false });
    expect((await participantOf(placeholder.id))?.linkedAt).toEqual(expect.any(String));
    const again = await call("POST", `/api/v1/participant-links/${linkCode}/link`, undefined, placeholder);
    expect(again.status).toBe(410);
    expect(again.body.reason).toBe("LINK_USED");
  });

  it("linking an existing account merges the placeholder into it", async () => {
    const { id, linkCode } = await addPlaceholder();
    const account = await realAccount("eva", "Eva Account");
    const scheduled = await schedulePhase();
    await ctx.database.insertInto("ScheduledAssignment").values({ id: "assignment-pat", scheduledPhaseId: scheduled, userId: placeholder.id, role: "JUDGE" }).execute();
    await ctx.database.insertInto("Skill").values({ id: "skill-pat", userId: placeholder.id, skillName: "JUDGE", skillLevel: 2 }).execute();
    await ctx.database.insertInto("UserSession").values({ id: "session-pat", userId: placeholder.id, refreshTokenHash: "h", expiresAt: "2027-01-01T00:00:00.000Z", revokedAt: null, rememberMe: 0 }).execute();

    const linked = await ok("POST", `/api/v1/participant-links/${linkCode}/link`, undefined, account);
    expect(linked).toMatchObject({ eventId, eventParticipantId: id, merged: true });

    const participant = await ctx.database.selectFrom("EventParticipant").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
    expect(participant.userId).toBe(account.id);
    expect(participant.linkedAt).toEqual(expect.any(String));
    expect(await ctx.database.selectFrom("Entry").select("userId").where("eventParticipantId", "=", id).execute()).toEqual([{ userId: account.id }]);
    expect((await ctx.database.selectFrom("ScheduledAssignment").select("userId").where("id", "=", "assignment-pat").executeTakeFirstOrThrow()).userId).toBe(account.id);
    expect(await ctx.database.selectFrom("User").select("id").where("id", "=", placeholder.id).executeTakeFirst()).toBeUndefined();
    expect(await ctx.database.selectFrom("Skill").select("id").where("userId", "=", account.id).execute()).toEqual([]);
    const account_ = await ctx.database.selectFrom("User").select(["name", "username"]).where("id", "=", account.id).executeTakeFirstOrThrow();
    expect(account_).toEqual({ name: "Eva Account", username: "eva" });
  });

  it("a merge clash refuses with 409 ALREADY_PARTICIPANT and changes nothing", async () => {
    const { id, linkCode } = await addPlaceholder();
    const account = await realAccount("eva");
    await ok("POST", `/api/v1/events/${eventId}/participants`, { userId: account.id });

    const refused = await call("POST", `/api/v1/participant-links/${linkCode}/link`, undefined, account);
    expect(refused.status).toBe(409);
    expect(refused.body.reason).toBe("ALREADY_PARTICIPANT");
    const participant = await ctx.database.selectFrom("EventParticipant").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
    expect(participant).toMatchObject({ userId: placeholder.id, linkedAt: null });
    expect(await ctx.database.selectFrom("User").select("id").where("id", "=", placeholder.id).executeTakeFirst()).toEqual({ id: placeholder.id });
    expect(await ctx.database.selectFrom("Entry").select("userId").where("eventParticipantId", "=", id).execute()).toEqual([{ userId: placeholder.id }]);
  });

  it("refuses to link a participant who belongs to another real account", async () => {
    const { linkCode } = await addPlaceholder();
    await ctx.database.updateTable("User").set({ passwordHash: hashPassword("own") }).where("id", "=", placeholder.id).execute();
    const other = await realAccount("eva");
    const refused = await call("POST", `/api/v1/participant-links/${linkCode}/link`, undefined, other);
    expect(refused.status).toBe(409);
    expect(refused.body.reason).toBe("LINKED_TO_OTHER_ACCOUNT");
    expect((await participantOf(placeholder.id))?.linkedAt).toBeNull();
  });

  it("an unknown code is 404 LINK_NOT_FOUND everywhere", async () => {
    const eva = await realAccount("eva");
    for (const [method, url, as] of [
      ["GET", "/api/v1/participant-links/nope", null],
      ["POST", "/api/v1/participant-links/nope/claim", null],
      ["POST", "/api/v1/participant-links/nope/link", eva],
    ] as const) {
      const response = await call(method, url, method === "POST" ? { password: "secret" } : undefined, as);
      expect(response.status, url).toBe(404);
      expect(response.body.reason).toBe("LINK_NOT_FOUND");
    }
  });

  it("an Event admin of another Event cannot list the participants or their codes", async () => {
    await addPlaceholder();
    const otherAdmin = await insertUser(ctx.database, { id: "other-admin", role: "USER" });
    const otherEvent = await ok("POST", "/api/v1/events", { eventName: "Autumn Open" });
    await insertEventAdmin(ctx.database, { eventId: otherEvent.id, userId: otherAdmin.id });
    expect((await call("GET", `/api/v1/events/${eventId}/participants`, undefined, otherAdmin)).status).toBe(403);
  });

  /** A scheduled pool phase in the Event's first tournament, to hang an official duty on. */
  async function schedulePhase(): Promise<string> {
    const stage = await ctx.database.selectFrom("Stage").select("id").where("tournamentId", "=", tournamentIds[0]!).executeTakeFirstOrThrow();
    const arena = await ok("POST", "/api/v1/arenas", { eventId, name: "Ring 1", order: 1 });
    const slot = await ok("POST", `/api/v1/events/${eventId}/schedule/slots`, { durationMinutes: 60, label: "Pools" });
    return (await ok("POST", "/api/v1/scheduled-phases", { stageId: stage.id, arenaId: arena.id, timeSlotId: slot.id })).id;
  }
});
