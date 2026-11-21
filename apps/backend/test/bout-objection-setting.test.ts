import { beforeEach, describe, expect, it } from "vitest";
import { bearer } from "./helpers.js";
import { boutAction, createBoutWorld, getBout, recordBout, type BoutWorld } from "./bout-fixtures.js";

let world: BoutWorld;

const setObjections = (as: string, competitionId: string, enabled: boolean) =>
  world.ctx.app.inject({
    method: "PATCH",
    url: `/api/v1/competitions/${competitionId}`,
    headers: bearer(world.users[as]!),
    payload: { objectionsEnabled: enabled },
  });

beforeEach(async () => {
  world = await createBoutWorld(); // X and Y allow objections (test helper); bout f1 vs f2 fought for X, also counts in Y
});

describe("objections as a competition setting", () => {
  it("is off for a new competition", async () => {
    const created = await world.ctx.app.inject({
      method: "POST",
      url: "/api/v1/competitions",
      headers: bearer(world.users.ownerX!),
      payload: { name: "New", slug: "new", date: "2026-11-01" },
    });
    expect(created.statusCode, created.body).toBe(200);
    expect((created.json() as { objectionsEnabled: boolean }).objectionsEnabled).toBe(false);
  });

  it("can be switched by the competition's admins only", async () => {
    expect((await setObjections("f1", "X", false)).statusCode).toBe(403);
    const response = await setObjections("ownerX", "X", false);
    expect(response.statusCode).toBe(200);
    expect((response.json() as { objectionsEnabled: boolean }).objectionsEnabled).toBe(false);
    expect((await setObjections("ownerX", "X", "yes" as never)).statusCode).toBe(400);
  });

  it("makes a bout final at the referee's approval when off: no window, no objection, no chat", async () => {
    await setObjections("ownerX", "X", false);
    const boutId = await recordBout(world);
    const approved = await boutAction(world, "ref", boutId, "referee-approval", { fightersApprovedOnSpot: { A: false, B: false } });
    expect(approved.statusCode).toBe(200);
    expect(approved.json()).toMatchObject({ status: "FINAL", windowEndsAt: null });
    const objection = await boutAction(world, "f2", boutId, "objection", { reason: "Double" });
    expect(objection.statusCode).toBe(409);
    const chat = await world.ctx.app.inject({ method: "GET", url: `/api/v1/bouts/${boutId}/chat`, headers: bearer(world.users.f1!) });
    expect(chat.json()).toMatchObject({ open: false, readOnly: true });
    expect(await world.ctx.database.selectFrom("NotificationJob").select("id").execute()).toEqual([]);
  });

  it("lets the competition the bout was fought for decide", async () => {
    await setObjections("ownerY", "Y", false);
    const forX = await recordBout(world); // fought for X (on), also counts in Y (off)
    await boutAction(world, "ref", forX, "referee-approval", { fightersApprovedOnSpot: { A: false, B: false } });
    expect(((await getBout(world, "f1", forX)).json() as { status: string }).status).toBe("COUNTED");

    const forY = await recordBout(world, { startedInCompetitionId: "Y", alsoCountIn: ["X"] });
    await boutAction(world, "ref", forY, "referee-approval", { fightersApprovedOnSpot: { A: false, B: false } });
    expect(((await getBout(world, "f1", forY)).json() as { status: string }).status).toBe("FINAL");
  });

  it("keeps the setting a bout was recorded with", async () => {
    await setObjections("ownerX", "X", false);
    const boutId = await recordBout(world);
    await setObjections("ownerX", "X", true);
    await boutAction(world, "ref", boutId, "referee-approval", { fightersApprovedOnSpot: { A: false, B: false } });
    expect(((await getBout(world, "f1", boutId)).json() as { status: string }).status).toBe("FINAL");
  });
});
