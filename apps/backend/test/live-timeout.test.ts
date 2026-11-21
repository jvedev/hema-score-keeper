import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bearer, createTestContext, insertUser, type TestContext, type TestUser } from "./helpers.js";
import { createLiveTournament, type LiveFixture } from "./live-fixtures.js";

const RING_TOKEN = "ring-token-T";
const DEVICE_ID = "device-t";

describe("live bout timeout", () => {
  let ctx: TestContext;
  let user: TestUser;
  let live: LiveFixture;
  let boutId: string;

  beforeEach(async () => {
    ctx = await createTestContext();
    const admin = await insertUser(ctx.database, { id: "organizer", role: "USER" });
    user = await insertUser(ctx.database, { id: "scorer", role: "USER" });
    const left = await insertUser(ctx.database, { id: "left", role: "USER", name: "Left" });
    const right = await insertUser(ctx.database, { id: "right", role: "USER", name: "Right" });
    live = await createLiveTournament(ctx, {
      admin,
      rings: [{ key: "one", name: "Ring 1", keeperToken: RING_TOKEN }],
      bouts: [
        { key: "main", ring: "one", left, right },
        { key: "next", ring: "one", left: right, right: left },
      ],
      scorers: [user],
    });
    boutId = live.boutId("main");
    const claimed = await ctx.app.inject({
      method: "POST", url: `/api/v1/live-rings/by-token/${RING_TOKEN}/claim`, payload: { deviceId: DEVICE_ID }, headers: bearer(user),
    });
    expect(claimed.statusCode).toBe(200);
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  function post(url: string, payload?: unknown, as: TestUser = user, token = RING_TOKEN) {
    return ctx.app.inject({ method: "POST", url, payload: payload as object | undefined, headers: { ...bearer(as), "x-ring-token": token, "x-device-id": DEVICE_ID } });
  }

  async function boutRow() {
    return ctx.database.selectFrom("LiveBout").selectAll().where("id", "=", boutId).executeTakeFirstOrThrow();
  }

  it("timeout pauses the clock", async () => {
    expect((await post(`/api/v1/live-bouts/${boutId}/start`)).statusCode).toBe(200);
    expect((await post(`/api/v1/live-bouts/${boutId}/clock`, { seconds: 42, running: true })).statusCode).toBe(200);
    const response = await post(`/api/v1/live-bouts/${boutId}/timeout`, { active: true });
    expect(response.statusCode, response.body).toBe(200);
    const body = response.json() as { timeout: { active: boolean; startedAt: string | null } };
    expect(body.timeout.active).toBe(true);
    expect(body.timeout.startedAt).toEqual(expect.any(String));
    const bout = await boutRow();
    expect(bout.clockRunning).toBe(0);
    expect(bout.clockSeconds).toBe(42);
    expect(bout.timeoutStartedAt).toBe(body.timeout.startedAt);
  });

  it("ending a timeout keeps the clock paused", async () => {
    await post(`/api/v1/live-bouts/${boutId}/start`);
    await post(`/api/v1/live-bouts/${boutId}/clock`, { seconds: 30, running: true });
    await post(`/api/v1/live-bouts/${boutId}/timeout`, { active: true });
    const response = await post(`/api/v1/live-bouts/${boutId}/timeout`, { active: false });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ timeout: { active: false, startedAt: null } });
    const bout = await boutRow();
    expect(bout.timeoutStartedAt).toBeNull();
    expect(bout.clockRunning).toBe(0);
    expect(bout.clockSeconds).toBe(30);
  });

  it("only the keeper may call a timeout", async () => {
    const outsider = await insertUser(ctx.database, { id: "outsider", role: "USER" });
    expect((await post(`/api/v1/live-bouts/${boutId}/timeout`, { active: true }, outsider)).statusCode).toBe(403);
    expect((await post(`/api/v1/live-bouts/${boutId}/timeout`, { active: true }, user, "wrong-token")).statusCode).toBe(403);
    expect((await boutRow()).timeoutStartedAt).toBeNull();
  });

  it("refuses a body without active", async () => {
    expect((await post(`/api/v1/live-bouts/${boutId}/timeout`, {})).statusCode).toBe(400);
  });

  it("an exchange clears the timeout", async () => {
    await post(`/api/v1/live-bouts/${boutId}/start`);
    await post(`/api/v1/live-bouts/${boutId}/timeout`, { active: true });
    const scored = await post(`/api/v1/live-bouts/${boutId}/exchanges`, { clientExchangeId: "x1", kind: "EXCHANGE", leftPoints: 1, rightPoints: 0 });
    expect(scored.statusCode).toBe(200);
    expect((await boutRow()).timeoutStartedAt).toBeNull();
  });

  it("finishing clears the timeout", async () => {
    await post(`/api/v1/live-bouts/${boutId}/start`);
    await post(`/api/v1/live-bouts/${boutId}/timeout`, { active: true });
    expect((await post(`/api/v1/live-bouts/${boutId}/finish`)).statusCode).toBe(200);
    expect((await boutRow()).timeoutStartedAt).toBeNull();
  });

  it("a finished bout cannot get a timeout", async () => {
    await post(`/api/v1/live-bouts/${boutId}/finish`);
    expect((await post(`/api/v1/live-bouts/${boutId}/timeout`, { active: true })).statusCode).toBe(409);
  });

  it("the bout read shows the timeout", async () => {
    await post(`/api/v1/live-bouts/${boutId}/start`);
    await post(`/api/v1/live-bouts/${boutId}/timeout`, { active: true });
    const read = await ctx.app.inject({ method: "GET", url: `/api/v1/live-bouts/${boutId}`, headers: bearer(user) });
    expect((read.json() as { timeout: { active: boolean } }).timeout.active).toBe(true);
  });
});
