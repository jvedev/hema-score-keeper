import { beforeEach, describe, expect, it, vi } from "vitest";
import { bearer } from "./helpers.js";
import { boutAction, countedBout, createBoutWorld, recordBout, type BoutWorld } from "./bout-fixtures.js";
import { runPushOnce } from "../src/live/push-notifications.js";
import { queueNotification } from "../src/notifications/notifications.js";

let world: BoutWorld;

interface Job {
  userId: string;
  subscriptionId: string;
  kind: string;
  dedupeKey: string;
  payload: { title: string; body: string; tag: string; url: string };
}

async function subscribe(userId: string, device = 1): Promise<void> {
  const now = "2026-10-15T19:00:00.000Z";
  await world.ctx.database
    .insertInto("LivePushSubscription")
    .values({ id: `${userId}-${device}`, userId, endpoint: `https://fcm.googleapis.com/${userId}-${device}`, p256dh: "k", auth: "a", createdAt: now, updatedAt: now })
    .execute();
}

async function jobs(): Promise<Job[]> {
  const rows = await world.ctx.database
    .selectFrom("NotificationJob")
    .innerJoin("LivePushSubscription", "LivePushSubscription.id", "NotificationJob.subscriptionId")
    .select(["LivePushSubscription.userId", "NotificationJob.subscriptionId", "NotificationJob.kind", "NotificationJob.dedupeKey", "NotificationJob.payload"])
    .orderBy("NotificationJob.createdAt")
    .orderBy("LivePushSubscription.userId")
    .execute();
  return rows.map((row) => ({ ...row, payload: JSON.parse(row.payload) as Job["payload"] }));
}

/** Kind per user for the jobs whose dedupe key starts with `prefix`. */
async function kindsFor(prefix: string): Promise<Record<string, string>> {
  return Object.fromEntries((await jobs()).filter((job) => job.dedupeKey.startsWith(prefix)).map((job) => [job.userId, job.kind]));
}

async function clearJobs(): Promise<void> {
  await world.ctx.database.deleteFrom("NotificationJob").execute();
}

beforeEach(async () => {
  world = await createBoutWorld();
  vi.stubEnv("COMPETITION_PWA_BASE_PATH", "/app/");
  for (const userId of ["f1", "f2", "f3", "ref", "jury1", "table", "outsider", "ownerX", "ownerY", "coY", "ownerW", "sys"]) {
    await subscribe(userId);
  }
});

describe("bout notifications", () => {
  it("tells both fighters when the referee approves (one job per device), not who approved on the spot", async () => {
    await subscribe("f1", 2);
    const boutId = await recordBout(world);
    await boutAction(world, "ref", boutId, "referee-approval", { fightersApprovedOnSpot: { A: false, B: true } });
    const counted = (await jobs()).filter((job) => job.kind === "BOUT_COUNTED");
    expect(counted.map((job) => job.subscriptionId).sort()).toEqual(["f1-1", "f1-2"]);
    expect(counted[0]!.payload).toMatchObject({
      title: "F1 vs F2: the bout counts",
      url: `/app/competitions/X/bouts/${boutId}`,
    });
    expect(counted[0]!.payload.body).toContain("3 days");
  });

  it("tells every chat member but the objector about an objection, with the reason", async () => {
    const boutId = await countedBout(world);
    await clearJobs();
    await boutAction(world, "f2", boutId, "objection", { reason: "It was a double" });
    expect(await kindsFor("chat:")).toEqual({
      f1: "OBJECTION",
      ref: "OBJECTION",
      jury1: "OBJECTION",
      table: "OBJECTION",
      ownerX: "OBJECTION",
      ownerY: "OBJECTION",
      coY: "OBJECTION",
    });
    const job = (await jobs()).find((entry) => entry.userId === "ownerX")!;
    expect(job.payload.title).toBe("F2 objected: F1 vs F2");
    expect(job.payload.body).toBe("It was a double");
  });

  it("sends one notification per person per chat message; a mention replaces the plain one", async () => {
    const boutId = await countedBout(world);
    await boutAction(world, "f2", boutId, "objection", { reason: "Double" });
    await clearJobs();
    const response = await world.ctx.app.inject({
      method: "POST",
      url: `/api/v1/bouts/${boutId}/chat`,
      headers: bearer(world.users.f2!),
      payload: { body: "@ownerX @ownerX please check" },
    });
    expect(response.statusCode).toBe(200);
    const kinds = await kindsFor("chat:");
    expect(kinds).toEqual({
      f1: "CHAT_MESSAGE",
      ref: "CHAT_MESSAGE",
      jury1: "CHAT_MESSAGE",
      table: "CHAT_MESSAGE",
      ownerX: "CHAT_MENTION",
      ownerY: "CHAT_MESSAGE",
      coY: "CHAT_MESSAGE",
    });
    const mention = (await jobs()).find((job) => job.userId === "ownerX")!;
    expect(mention.payload).toMatchObject({ title: "F2 mentioned you: F1 vs F2", body: "@ownerX @ownerX please check" });
  });

  it("tells the members about a resolution, not the admin who made it", async () => {
    const boutId = await countedBout(world);
    await boutAction(world, "f2", boutId, "objection", { reason: "Double" });
    await clearJobs();
    await boutAction(world, "ownerX", boutId, "resolution", {
      kind: "correct",
      result: { scoreA: 4, scoreB: 4, winnerSide: null, warningsA: 0, warningsB: 0, exchanges: [] },
    });
    const kinds = await kindsFor("chat:");
    expect(Object.keys(kinds).sort()).toEqual(["coY", "f1", "f2", "jury1", "ownerY", "ref", "table"]);
    expect(new Set(Object.values(kinds))).toEqual(new Set(["BOUT_UPDATE"]));
    const fighter = (await jobs()).find((job) => job.userId === "f1")!;
    expect(fighter.payload.body).toBe("ownerX corrected the score: 5–3 → 4–4. Both fighters get three new days.");
  });

  it("writes in the person's language", async () => {
    await world.ctx.database.updateTable("User").set({ language: "nl" }).where("id", "=", "f1").execute();
    const boutId = await countedBout(world);
    await clearJobs();
    await boutAction(world, "f2", boutId, "objection", { reason: "Dubbel" });
    const job = (await jobs()).find((entry) => entry.userId === "f1")!;
    expect(job.payload.title).toBe("F2 maakte bezwaar: F1 vs F2");
  });

  it("queues nothing for people without a subscription", async () => {
    await world.ctx.database.deleteFrom("LivePushSubscription").where("userId", "in", ["ref", "jury1"]).execute();
    const boutId = await countedBout(world);
    await boutAction(world, "f2", boutId, "objection", { reason: "Double" });
    const users = new Set((await jobs()).map((job) => job.userId));
    expect(users.has("ref")).toBe(false);
    expect(users.has("jury1")).toBe(false);
  });
});

describe("sign-up and board notifications", () => {
  async function pendingSignup(userId: string): Promise<string> {
    const participantId = `X:${userId}-pending`;
    await world.ctx.database
      .insertInto("CompetitionParticipant")
      .values({ id: participantId, competitionId: "X", name: userId, displayName: null, linkedUserEmail: null, linkedUserEmailHash: null, clubId: null, userId, kind: "MEMBER", status: "PENDING" })
      .execute();
    return participantId;
  }

  it("tells the fighter whether their sign-up was approved or declined", async () => {
    const approved = await pendingSignup("outsider");
    const decide = (participantId: string, accept: boolean) =>
      world.ctx.app.inject({
        method: "POST",
        url: `/api/v1/competitions/X/participants/${encodeURIComponent(participantId)}/decision`,
        headers: bearer(world.users.ownerX!),
        payload: { accept },
      });
    expect((await decide(approved, true)).statusCode).toBe(200);
    await world.ctx.database.insertInto("CompetitionParticipant").values({ id: "Y:sys-pending", competitionId: "Y", name: "sys", displayName: null, linkedUserEmail: null, linkedUserEmailHash: null, clubId: null, userId: "sys", kind: "MEMBER", status: "PENDING" }).execute();
    const declined = await world.ctx.app.inject({
      method: "POST",
      url: "/api/v1/competitions/Y/participants/Y%3Asys-pending/decision",
      headers: bearer(world.users.ownerY!),
      payload: { accept: false },
    });
    expect(declined.statusCode).toBe(200);
    const all = await jobs();
    expect(all.map((job) => [job.userId, job.kind])).toEqual([
      ["outsider", "SIGNUP_APPROVED"],
      ["sys", "SIGNUP_DECLINED"],
    ]);
    expect(all[0]!.payload).toMatchObject({ title: "You're in: X", url: "/app/competitions/X" });
  });

  it("tells the competition's active participants about a new board post, not its author", async () => {
    await pendingSignup("outsider");
    const response = await world.ctx.app.inject({
      method: "POST",
      url: "/api/v1/competitions/X/board",
      headers: bearer(world.users.ownerX!),
      payload: { audience: "PARTICIPANTS", body: "Finals on Sunday" },
    });
    expect(response.statusCode).toBe(200);
    expect(await kindsFor("board:")).toEqual({ f1: "BOARD_POST", f2: "BOARD_POST", f3: "BOARD_POST" });
    const job = (await jobs())[0]!;
    expect(job.payload).toMatchObject({ title: "New on the board: X", body: "Finals on Sunday", url: "/app/competitions/X" });
  });
});

describe("queue and delivery", () => {
  it("queues an event only once per device", async () => {
    const message = { title: "T", body: "B", url: "/app/" };
    for (let i = 0; i < 2; i += 1) {
      await queueNotification(world.ctx.database, { userIds: ["f1"], kind: "BOARD_POST", dedupeKey: "board:p1", message: () => message }, world.clock.now());
    }
    expect((await jobs()).length).toBe(1);
  });

  it("sends queued notifications with the push worker and drops expired subscriptions", async () => {
    const now = world.clock.now();
    await queueNotification(world.ctx.database, { userIds: ["f1", "f2"], kind: "BOARD_POST", dedupeKey: "board:p1", message: () => ({ title: "T", body: "B", url: "/app/" }) }, now);
    const gone = Object.assign(new Error("gone"), { statusCode: 410 });
    const send = vi.fn(async (subscription: { endpoint: string }) => {
      if (subscription.endpoint.endsWith("f2-1")) throw gone;
    });
    const result = await runPushOnce(world.ctx.database, { send }, now);
    expect(result).toMatchObject({ sent: 1, expired: 1 });
    expect(JSON.parse(send.mock.calls[0]![1] as string)).toMatchObject({ title: "T", body: "B", url: "/app/", tag: "board:p1" });
    const statuses = await world.ctx.database.selectFrom("NotificationJob").select(["subscriptionId", "status"]).execute();
    expect(statuses).toEqual([{ subscriptionId: "f1-1", status: "DONE" }]);
    expect(await world.ctx.database.selectFrom("LivePushSubscription").select("id").where("id", "=", "f2-1").executeTakeFirst()).toBeUndefined();
    expect((await runPushOnce(world.ctx.database, { send }, now)).sent).toBe(0);
  });

  it("retries a failed delivery later", async () => {
    const now = world.clock.now();
    await queueNotification(world.ctx.database, { userIds: ["f1"], kind: "BOARD_POST", dedupeKey: "board:p1", message: () => ({ title: "T", body: "B", url: "/app/" }) }, now);
    const send = vi.fn().mockRejectedValueOnce(Object.assign(new Error("busy"), { statusCode: 503 })).mockResolvedValue(undefined);
    expect((await runPushOnce(world.ctx.database, { send }, now)).failed).toBe(1);
    expect((await runPushOnce(world.ctx.database, { send }, now)).sent).toBe(0);
    expect((await runPushOnce(world.ctx.database, { send }, new Date(now.getTime() + 10_000))).sent).toBe(1);
  });
});
