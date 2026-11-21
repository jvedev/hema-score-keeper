import { describe, expect, it, vi } from "vitest";
import { bearer } from "./helpers.js";
import { boutAction, countedBout, createBoutWorld } from "./bout-fixtures.js";
import { runPushOnce } from "../src/live/push-notifications.js";

/**
 * Phase 8 end to end over the API: devices subscribe, a fighter objects, the chat opens, members talk with a
 * mention, an admin posts on the board and corrects the bout; the right notifications are queued and the push
 * worker delivers them once.
 */
describe("competition phase 8 journey", () => {
  it("objection → chat → board → resolution, with notifications", async () => {
    const world = await createBoutWorld();
    const { app, database } = world.ctx;
    const as = (user: string) => bearer(world.users[user]!);

    for (const user of ["f1", "f2", "ownerX"]) {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/me/push-subscriptions",
        headers: as(user),
        payload: { subscription: { endpoint: `https://fcm.googleapis.com/fcm/send/${user}`, keys: { p256dh: "key", auth: "auth" } } },
      });
      expect(response.statusCode, user).toBe(200);
    }

    const boutId = await countedBout(world);
    const counted = await database.selectFrom("NotificationJob").select("kind").execute();
    expect(counted.map((job) => job.kind).sort()).toEqual(["BOUT_COUNTED", "BOUT_COUNTED"]);

    const chatUrl = `/api/v1/bouts/${boutId}/chat`;
    expect((await app.inject({ method: "GET", url: chatUrl, headers: as("f1") })).json()).toMatchObject({ open: false });

    expect((await boutAction(world, "f2", boutId, "objection", { reason: "The last hit was a double" })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: chatUrl, headers: as("f1"), payload: { body: "@ownerX it was clean, see the video" } })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: chatUrl, headers: as("outsider") })).statusCode).toBe(404);

    expect(
      (await app.inject({ method: "POST", url: "/api/v1/competitions/X/board", headers: as("ownerX"), payload: { audience: "PUBLIC", body: "Ring 2 closes at 18:00" } }))
        .statusCode,
    ).toBe(200);

    const corrected = await boutAction(world, "ownerX", boutId, "resolution", {
      kind: "correct",
      result: { scoreA: 4, scoreB: 4, winnerSide: null, warningsA: 0, warningsB: 0, exchanges: [] },
    });
    expect(corrected.statusCode).toBe(200);

    const chat = (await app.inject({ method: "GET", url: chatUrl, headers: as("ownerX") })).json() as {
      readOnly: boolean;
      messages: Array<{ kind: string; systemEvent: string | null; author: { userId: string } | null }>;
    };
    expect(chat.readOnly).toBe(false);
    expect(chat.messages.map((message) => message.systemEvent ?? `USER:${message.author?.userId}`)).toEqual(["OBJECTION", "USER:f1", "CORRECTED"]);

    const queued = await database
      .selectFrom("NotificationJob")
      .innerJoin("LivePushSubscription", "LivePushSubscription.id", "NotificationJob.subscriptionId")
      .select(["LivePushSubscription.userId as userId", "NotificationJob.kind as kind"])
      .orderBy("NotificationJob.createdAt")
      .execute();
    const byUser = (userId: string) => queued.filter((job) => job.userId === userId).map((job) => job.kind);
    expect(byUser("f1")).toEqual(["BOUT_COUNTED", "OBJECTION", "BOARD_POST", "BOUT_UPDATE"]);
    expect(byUser("f2")).toEqual(["BOUT_COUNTED", "CHAT_MESSAGE", "BOARD_POST", "BOUT_UPDATE"]);
    expect(byUser("ownerX")).toEqual(["OBJECTION", "CHAT_MENTION"]);

    const send = vi.fn().mockResolvedValue(undefined);
    expect((await runPushOnce(database, { send }, world.clock.now())).sent).toBe(queued.length);
    expect((await runPushOnce(database, { send }, world.clock.now())).sent).toBe(0);
    await app.close();
  });
});
