import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { signAccessToken } from "../src/auth.js";
import { runDayNotices } from "../src/events/day-notifier.js";
import { insertDefaultEventColors } from "../src/events/event-colors.js";
import { ensureEventParticipant } from "../src/events/event-participants.js";
import { bearer, createTestContext, goLive, insertEntry, insertUser, TestClock, type TestContext, type TestUser } from "./helpers.js";

/**
 * Volunteers and messages on the day (plan 2026-12-23 phase 8). Ring 1: a pool at 09:30 (Anna, Bob, Carl), then a final
 * at 10:30 (Anna, Bob). Judge is on both; Table is on the final. Spare and Extra are free volunteers.
 */
const EVENT = "event";
const local = (time: string) => {
  const [hours, minutes] = time.split(":").map(Number);
  return new Date(2026, 11, 21, hours!, minutes!).toISOString();
};
const NAMES = ["admin", "coordinator", "judge", "table", "spare", "extra", "anna", "bob", "carl"] as const;
type Name = (typeof NAMES)[number];

describe("volunteers and messages on the day", () => {
  let ctx: TestContext;
  let clock: TestClock;
  let people: Record<Name, TestUser>;

  beforeEach(async () => {
    clock = new TestClock();
    clock.set(local("09:00"));
    ctx = await createTestContext({ now: () => clock.now() });
    const db = ctx.database;
    people = {} as Record<Name, TestUser>;
    for (const id of NAMES) people[id] = await insertUser(db, { id, role: "USER", name: id[0]!.toUpperCase() + id.slice(1) });
    await db.updateTable("User").set({ passwordHash: "x" }).where("id", "!=", "table").execute();
    await db.updateTable("User").set({ language: "nl" }).where("id", "=", "bob").execute();
    await db.insertInto("Event").values({
      id: EVENT, eventName: "Day", rulesetId: null, allFightersAreVolunteers: 0, status: "PLANNED", date: "2026-12-21", startTimeMinutes: 540,
    }).execute();
    await insertDefaultEventColors(db, EVENT);
    const createdAt = "2026-12-01T10:00:00.000Z";
    await db.insertInto("EventAdmin").values({ eventId: EVENT, userId: "admin", addedByUserId: "admin", createdAt }).execute();
    await db.insertInto("EventRole").values({ id: "role-vc", eventId: EVENT, userId: "coordinator", role: "VOLUNTEER_COORDINATOR", tournamentId: null, addedByUserId: "admin", createdAt }).execute();
    await db.insertInto("Tournament").values({ id: "t", eventId: EVENT, createdByUserId: "admin", name: "Longsword", rulesetId: null, currentStageId: null, order: 0, color: "#5B8CFF" }).execute();
    const stage = { tournamentId: "t", rulesetId: null, minPoolSize: null, maxPoolSize: null, preferredPoolSize: null, timeBetweenMatchesMinutes: 2 };
    await db.insertInto("Stage").values([
      { ...stage, id: "pools", type: "POOL", name: "Pools", minPoolSize: 2, maxPoolSize: 4, preferredPoolSize: 3, eliminationParticipantCount: null },
      { ...stage, id: "final", type: "ELIMINATION", name: "Final", eliminationParticipantCount: 2 },
    ]).execute();
    await db.insertInto("Arena").values({ id: "ring-1", eventId: EVENT, name: "Ring 1", order: 1, leftColor: "#d62828", rightColor: "#2f7dfa" }).execute();
    await db.insertInto("EventSchedule").values({ id: "schedule", eventId: EVENT, currentTimeSlotId: null }).execute();
    await db.insertInto("ScheduleTimeSlot").values([
      { id: "check-in", scheduleId: "schedule", order: 0, durationMinutes: 30, label: "Check-in", color: null, isBreak: 0, isCheckIn: 1 },
      { id: "slot-1", scheduleId: "schedule", order: 1, durationMinutes: 60, label: "Morning", color: null, isBreak: 0, isCheckIn: 0 },
      { id: "slot-2", scheduleId: "schedule", order: 2, durationMinutes: 60, label: "Finals", color: null, isBreak: 0, isCheckIn: 0 },
    ]).execute();
    await db.insertInto("ScheduledPhase").values([
      { id: "pool", stageId: "pools", arenaId: "ring-1", timeSlotId: "slot-1" },
      { id: "last", stageId: "final", arenaId: "ring-1", timeSlotId: "slot-2" },
    ]).execute();
    for (const [index, userId] of (["anna", "bob", "carl"] as const).entries()) await insertEntry(db, { id: `t-${userId}`, tournamentId: "t", userId, seed: index + 1 });
    for (const userId of ["judge", "table", "spare", "extra"]) {
      const participant = await ensureEventParticipant(db, EVENT, userId, createdAt);
      await db.updateTable("EventParticipant").set({ isVolunteer: 1, judgeVolunteer: userId === "spare" ? 1 : 0 }).where("id", "=", participant.id).execute();
    }
    await db.insertInto("ScheduledAssignment").values([
      ...(["anna", "bob", "carl"] as const).map((userId) => ({ id: `f-${userId}`, scheduledPhaseId: "pool", userId, role: "FIGHTER" as const })),
      { id: "judge-pool", scheduledPhaseId: "pool", userId: "judge", role: "JUDGE" as const },
      { id: "judge-last", scheduledPhaseId: "last", userId: "judge", role: "JUDGE" as const },
      { id: "table-last", scheduledPhaseId: "last", userId: "table", role: "TABLE" as const },
    ]).execute();
    await db.insertInto("Round").values([{ id: "r1", stageId: "pools", roundNumber: 1 }, { id: "r2", stageId: "final", roundNumber: 1 }]).execute();
    const match = (id: string, roundId: string, arenaId: string | null, a: string, b: string, bracket: boolean) => ({
      id, roundId, arenaId, entryAId: `t-${a}`, entryBId: `t-${b}`, winnerEntryId: null, scoreA: null, scoreB: null, rulesetId: null,
      bracketRound: bracket ? 0 : null, bracketPosition: bracket ? 0 : null, bracketKind: bracket ? ("MAIN" as const) : null,
    });
    await db.insertInto("Match").values([
      match("p1", "r1", "ring-1", "anna", "bob", false), match("p2", "r1", "ring-1", "anna", "carl", false), match("p3", "r1", "ring-1", "bob", "carl", false),
      match("m1", "r2", null, "anna", "bob", true),
    ]).execute();
    await db.insertInto("ScheduledMatch").values({ matchId: "m1", scheduledPhaseId: "last", order: 1 }).execute();
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  const inject = (method: "GET" | "POST", url: string, as: Name, payload?: object) =>
    ctx.app.inject({ method, url: `/api/v1${url}`, headers: bearer(people[as]), ...(payload ? { payload } : {}) });
  async function ok(method: "GET" | "POST", url: string, as: Name, payload?: object) {
    const response = await inject(method, url, as, payload);
    expect(response.statusCode, `${url}: ${response.body}`).toBe(200);
    return response.json() as any;
  }
  async function refused(url: string, as: Name, payload: object, status: number, reason: string) {
    const response = await inject("POST", url, as, payload);
    expect(response.statusCode, `${url}: ${response.body}`).toBe(status);
    expect(response.json()).toMatchObject({ reason });
  }
  const day = `/events/${EVENT}/day`;
  const inbox = async (as: Name) => (await ok("GET", "/me/event-messages", as)).messages as any[];
  const setStatus = (status: "PLANNED" | "CHECK_IN" | "LIVE") => ctx.database.updateTable("Event").set({ status }).where("id", "=", EVENT).execute();
  const notices = () => runDayNotices(ctx.database, clock.now());
  const officials = async () => Object.fromEntries((await ok("GET", `${day}/volunteers`, "coordinator")).phases.map((phase: any) => [phase.id, phase.officials])) as Record<string, any[]>;
  const result = (id: string) => ctx.database.updateTable("Match").set({ scoreA: 1, scoreB: 0, winnerEntryId: "t-anna" }).where("id", "=", id).execute();
  const checkIn = (...ids: Name[]) => ctx.database.updateTable("EventParticipant").set({ checkedInAt: clock.now().toISOString() }).where("userId", "in", ids).execute();

  describe("confirming a duty", () => {
    it("asks for the first phase when check-in opens and for the next one when that is done, once", async () => {
      expect(await notices()).toEqual([]);
      await setStatus("CHECK_IN");
      expect(await notices()).toEqual(["judge"]);
      expect(await notices()).toEqual([]);
      const [request] = await inbox("judge");
      expect(request).toMatchObject({ kind: "DUTY_REQUEST", canAnswer: true, answer: null, seen: false, arenaId: "ring-1", title: "Can and will you do this?", body: "Judge on Ring 1: Longsword · Pools, around 09:30." });
      for (const id of ["p1", "p2", "p3"]) await result(id);
      await setStatus("LIVE");
      expect((await notices()).filter((id) => id === "judge" || id === "table")).toEqual(["judge", "table"]);
    });

    it("shows the coordinator who said yes, was asked and saw it; others may not look", async () => {
      await setStatus("CHECK_IN");
      expect((await inject("GET", `${day}/volunteers`, "judge")).statusCode).toBe(403);
      expect(await ok("POST", `${day}/phases/last/ask`, "coordinator")).toEqual({ asked: 2 });
      expect(await ok("POST", `${day}/phases/last/ask`, "coordinator")).toEqual({ asked: 0 });
      clock.set(local("09:07"));
      const [request] = await inbox("judge");
      await ok("POST", "/me/event-messages/seen", "judge", { ids: [request.id] });
      expect((await officials()).last).toMatchObject([
        { id: "judge-last", confirmation: { state: "ASKED", openMinutes: 7, seen: true }, hasAccount: true },
        { id: "table-last", confirmation: { state: "ASKED", seen: false }, hasAccount: false },
      ]);
      await ok("POST", `/me/event-messages/${request.id}/answer`, "judge", { answer: "YES" });
      await ok("POST", `${day}/duties/table-last/answer`, "coordinator", { answer: "YES" });
      expect((await officials()).last).toMatchObject([
        { confirmation: { state: "YES", recordedBy: null, answeredTime: "09:07" } }, { confirmation: { state: "YES", recordedBy: "Coordinator" } },
      ]);
      expect((await ok("GET", `${day}/arenas`, "coordinator")).arenas[0].officials).toEqual({ slot: "Morning", confirmed: 0, total: 1 });
      expect((await ok("GET", `${day}/arenas`, "anna")).arenas[0].officials).toBeNull();
      expect((await ok("GET", `${day}/me`, "judge")).duties.map((duty: any) => duty.confirmation.state)).toEqual(["NOT_ASKED", "YES"]);
    });

    it("proposes somebody else after a refusal, and asks them; the old request is closed", async () => {
      await setStatus("CHECK_IN");
      await notices();
      const [request] = await inbox("judge");
      await ok("POST", `/me/event-messages/${request.id}/answer`, "judge", { answer: "NO" });
      expect((await inbox("coordinator"))[0]).toMatchObject({ notice: "DUTY_REFUSED", title: "Judge can't do a duty" });
      // Spare prefers judging.
      expect((await officials()).pool).toMatchObject([{ problem: "DECLINED", proposal: { userId: "spare" } }]);
      expect(await ok("POST", `${day}/duties/judge-pool/replace`, "coordinator", { userId: "spare" })).toMatchObject({ userId: "spare", problem: null, confirmation: { state: "ASKED" } });
      const [asked] = await inbox("spare");
      expect(asked).toMatchObject({ kind: "DUTY_REQUEST", canAnswer: true });
      expect((await inbox("judge")).map((message) => [message.kind, message.canAnswer])).toEqual([["DUTY_REQUEST", false]]);
      await refused(`/me/event-messages/${request.id}/answer`, "judge", { answer: "YES" }, 409, "DUTY_CHANGED");
      // Spare refuses too: neither is proposed again.
      await ok("POST", `/me/event-messages/${asked.id}/answer`, "spare", { answer: "NO" });
      expect((await officials()).pool![0].proposal).toEqual({ userId: "extra", name: "Extra" });
    });

    it("tells somebody who is replaced without refusing, and records an agreement in person", async () => {
      await setStatus("CHECK_IN");
      expect(await ok("POST", `${day}/duties/judge-pool/replace`, "admin", { userId: "extra", agreed: true })).toMatchObject({ confirmation: { state: "YES", recordedBy: "Admin" } });
      expect((await inbox("judge"))[0]).toMatchObject({ notice: "DUTY_RELEASED" });
    });

    it("sees a no-show just before the phase, and proposes only somebody who is there", async () => {
      await setStatus("CHECK_IN");
      expect((await officials()).pool![0].problem).toBeNull();
      await checkIn("anna", "extra");
      expect((await officials()).pool![0].problem).toBeNull();
      clock.set(local("09:16"));
      const { pool, last } = await officials();
      expect(pool![0]).toMatchObject({ problem: "NOT_HERE", proposal: { userId: "extra" } });
      expect(last![0].problem).toBeNull();
    });

    it("puts a free volunteer on a phase, not somebody who fights then", async () => {
      await setStatus("CHECK_IN");
      const participant = await ctx.database.selectFrom("EventParticipant").select("id").where("userId", "=", "anna").executeTakeFirstOrThrow();
      await ctx.database.updateTable("EventParticipant").set({ isVolunteer: 1 }).where("id", "=", participant.id).execute();
      const names = async (phase: string) => (await ok("GET", `${day}/phases/${phase}/candidates?role=JUDGE`, "coordinator")).candidates.map((row: any) => row.name);
      expect(await names("last")).toEqual(["Spare", "Extra"]);
      await refused(`${day}/phases/last/duties`, "coordinator", { userId: "anna", role: "JUDGE" }, 409, "NOT_AVAILABLE");
      await ok("POST", `${day}/phases/last/duties`, "coordinator", { userId: "spare", role: "FACILITATOR" });
      expect((await officials()).last!.map((official) => [official.role, official.name])).toEqual([["JUDGE", "Judge"], ["TABLE", "Table"], ["FACILITATOR", "Spare"]]);
      expect((await inbox("spare"))[0].kind).toBe("DUTY_REQUEST");
    });
  });

  describe("automatic notices", () => {
    it("tells fighters and officials that it is nearly time, and who is next, once", async () => {
      expect((await goLive(ctx, EVENT, people.admin)).statusCode).toBe(200);
      await notices();
      expect((await inbox("carl")).length).toBe(0);
      clock.set(local("09:16"));
      await ok("POST", `${day}/duties/judge-pool/answer`, "coordinator", { answer: "YES" });
      await notices();
      await notices();
      expect((await inbox("carl")).map((message) => message.notice)).toEqual(["PHASE_SOON"]);
      const bob = await inbox("bob");
      expect(bob.map((message) => message.notice)).toEqual(["MATCH_NEXT", "PHASE_SOON"]);
      expect(bob[0]).toMatchObject({ title: "Jouw partij is de volgende", body: "Anna tegen Bob bij Ring 1." });
      expect((await inbox("judge")).filter((message) => message.notice).map((message) => message.notice)).toEqual(["DUTY_SOON"]);
    });

    it("tells once that a phase runs late", async () => {
      await goLive(ctx, EVENT, people.admin);
      // The pool has not begun an hour after its start, and takes over half an hour: the final is late too.
      await ctx.database.updateTable("Stage").set({ timeBetweenMatchesMinutes: 10 }).where("id", "=", "pools").execute();
      clock.set(local("10:45"));
      await notices();
      clock.set(local("10:50"));
      await notices();
      const table = (await inbox("table")).filter((message) => message.notice === "START_MOVED");
      expect(table).toHaveLength(1);
      expect(table[0].body).toMatch(/^Longsword · Final on Ring 1 is now expected around 1\d:\d\d instead of 10:30\.$/);
    });

    it("tells everybody the new time of their first phase after a shift", async () => {
      await goLive(ctx, EVENT, people.admin);
      await ok("POST", `${day}/slots/slot-1/shift`, "admin", { startInMinutes: 45 });
      expect((await inbox("anna")).map((message) => message.body)).toEqual(["Longsword · Pools on Ring 1 now starts at 09:45."]);
      expect((await inbox("table")).map((message) => message.body)).toEqual(["Longsword · Final on Ring 1 now starts at 10:45."]);
    });
  });

  describe("written messages", () => {
    it("reaches the chosen people, counts who saw it and what they answered", async () => {
      await setStatus("CHECK_IN");
      const { audiences } = await ok("GET", `${day}/audiences`, "coordinator");
      const count = (type: string, id: string | null) => audiences.find((audience: any) => audience.type === type && audience.id === id)?.count;
      // Everyone but the sender; the Event admin takes no part.
      expect([count("EVERYONE", null), count("VOLUNTEERS", null), count("TOURNAMENT", "t"), count("ARENA", "ring-1"), count("ROLE", "JUDGE"), count("ROLE", "DIRECTOR")]).toEqual([7, 4, 3, 5, 1, undefined]);

      const sent = await ok("POST", `${day}/messages`, "coordinator", { audience: { type: "TOURNAMENT", id: "t" }, body: " Who wants lunch now? ", question: true });
      expect(sent).toMatchObject({ body: "Who wants lunch now?", question: true, total: 3, yes: 0, audience: { type: "TOURNAMENT", name: "Longsword" } });
      const [question] = await inbox("bob");
      expect(question).toMatchObject({ title: "Vraag van Coordinator", canAnswer: true });
      await ok("POST", `/me/event-messages/${question.id}/answer`, "bob", { answer: "YES" });
      const carl = sent.recipients.find((recipient: any) => recipient.name === "Carl");
      await ok("POST", `${day}/messages/${sent.id}/recipients/${carl.id}/answer`, "coordinator", { answer: "NO" });
      expect((await ok("GET", `${day}/messages`, "admin")).messages).toMatchObject([{ total: 3, seen: 1, yes: 1, no: 1 }]);
      expect((await inbox("carl"))[0]).toMatchObject({ answer: "NO", recordedBy: "Coordinator" });
      expect((await inject("GET", `/me/event-messages`, "extra")).json()).toEqual({ active: true, unseen: 0, messages: [] });
    });

    it("needs a text, recipients and the right role; nobody answers for another", async () => {
      await setStatus("CHECK_IN");
      const everyone = { type: "EVERYONE", id: null };
      await refused(`${day}/messages`, "judge", { audience: everyone, body: "Hi" }, 403, "NO_OFFICIAL_CONTROL");
      await refused(`${day}/messages`, "coordinator", { audience: everyone, body: " " }, 400, "BODY_REQUIRED");
      await refused(`${day}/messages`, "coordinator", { audience: { type: "ROLE", id: "DIRECTOR" }, body: "Hi" }, 409, "NO_RECIPIENTS");
      await ok("POST", `${day}/messages`, "coordinator", { audience: { type: "PERSON", id: "anna" }, body: "Hi" });
      const [message] = await inbox("anna");
      expect((await inject("POST", `/me/event-messages/${message.id}/answer`, "anna", { answer: "YES" })).statusCode).toBe(400);
      expect((await inject("POST", `/me/event-messages/${message.id}/answer`, "bob", { answer: "YES" })).statusCode).toBe(404);
      await ok("POST", "/me/event-messages/seen", "bob", { ids: [message.id] });
      expect((await inbox("anna"))[0].seen).toBe(false);
    });

    it("queues a push per device, in the person's language", async () => {
      await setStatus("CHECK_IN");
      const at = clock.now().toISOString();
      await ctx.database.insertInto("LivePushSubscription").values({ id: "sub", userId: "bob", endpoint: "https://fcm.googleapis.com/x", p256dh: "k", auth: "a", createdAt: at, updatedAt: at }).execute();
      await ok("POST", `${day}/messages`, "coordinator", { audience: { type: "PERSON", id: "bob" }, body: "Kom je?", question: true });
      const [job] = await ctx.database.selectFrom("NotificationJob").selectAll().execute();
      expect(JSON.parse(job!.payload)).toMatchObject({ title: "Vraag van Coordinator", body: "Kom je?", url: "/hema-score-keeper/competition/messages" });
    });
  });

  it("tells an open app that there is something new, only after signing in", async () => {
    await setStatus("CHECK_IN");
    const token = signAccessToken({ sub: "anna", role: "USER", clubId: null });
    const socket = await ctx.app.injectWS("/ws/me");
    const next = () => new Promise<any>((resolve) => socket.once("message", (raw) => resolve(JSON.parse(String(raw)))));
    let message = next();
    socket.send(JSON.stringify({ type: "auth", token }));
    expect(await message).toEqual({ type: "ready" });
    message = next();
    await ok("POST", `${day}/messages`, "coordinator", { audience: { type: "PERSON", id: "anna" }, body: "Hi" });
    expect(await message).toEqual({ type: "messages" });
    socket.terminate();

    const stranger = await ctx.app.injectWS("/ws/me");
    const closed = new Promise((resolve) => stranger.once("close", resolve));
    stranger.send(JSON.stringify({ type: "auth", token: "nope" }));
    await closed;
  });
});
