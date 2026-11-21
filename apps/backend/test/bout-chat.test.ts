import { beforeEach, describe, expect, it } from "vitest";
import { bearer, insertEventAdmin } from "./helpers.js";
import { boutAction, countedBout, createBoutWorld, type BoutWorld } from "./bout-fixtures.js";

let world: BoutWorld;
let boutId: string;

interface ChatMessage {
  id: number;
  kind: "USER" | "SYSTEM";
  systemEvent: string | null;
  author: { userId: string; name: string } | null;
  body: string;
  details: Record<string, unknown> | null;
  mentions: Array<{ userId: string; name: string }>;
  createdAt: string;
}

interface Chat {
  open: boolean;
  readOnly: boolean;
  members: Array<{ userId: string; name: string; username: string; roles: string[] }>;
  messages: ChatMessage[];
}

function getChat(as: string, id = boutId) {
  return world.ctx.app.inject({ method: "GET", url: `/api/v1/bouts/${id}/chat`, headers: bearer(world.users[as]!) });
}

function post(as: string, body: string, id = boutId) {
  return world.ctx.app.inject({ method: "POST", url: `/api/v1/bouts/${id}/chat`, headers: bearer(world.users[as]!), payload: { body } });
}

async function chat(as = "f1"): Promise<Chat> {
  const response = await getChat(as);
  expect(response.statusCode).toBe(200);
  return response.json() as Chat;
}

beforeEach(async () => {
  world = await createBoutWorld();
  boutId = await countedBout(world); // f1 vs f2, ref, jury1, table; counts in X (ownerX) and Y (ownerY, coY)
});

describe("bout chat membership and privacy", () => {
  it("is closed and empty until the first objection", async () => {
    const before = await chat("f1");
    expect(before).toMatchObject({ open: false, readOnly: true, messages: [] });
    expect((await post("f1", "hello")).statusCode).toBe(409);
  });

  it("lets fighters, referee, jury, table and the competitions' admins read it", async () => {
    await boutAction(world, "f2", boutId, "objection", { reason: "Last exchange was a double" });
    for (const member of ["f1", "f2", "ref", "jury1", "table", "ownerX", "ownerY", "coY", "sys"]) {
      expect((await getChat(member)).statusCode, member).toBe(200);
    }
  });

  it("answers 404 to everyone else, also admins of other competitions", async () => {
    await boutAction(world, "f2", boutId, "objection", { reason: "Double" });
    for (const outsider of ["outsider", "f3", "ownerW"]) {
      expect((await getChat(outsider)).statusCode, outsider).toBe(404);
      expect((await post(outsider, "hi")).statusCode, outsider).toBe(404);
    }
    expect((await world.ctx.app.inject({ method: "GET", url: `/api/v1/bouts/${boutId}/chat` })).statusCode).toBe(401);
  });

  it("lets an admin of the competition's Event read it", async () => {
    const { database } = world.ctx;
    await database.insertInto("Event").values({ id: "ev", eventName: "Ev", rulesetId: null, allFightersAreVolunteers: 0 }).execute();
    await database.updateTable("Competition").set({ eventId: "ev" }).where("id", "=", "X").execute();
    await insertEventAdmin(database, { eventId: "ev", userId: "outsider" });
    await boutAction(world, "f2", boutId, "objection", { reason: "Double" });
    expect((await getChat("outsider")).statusCode).toBe(200);
  });

  it("lists the members with their roles, admins included", async () => {
    await boutAction(world, "f2", boutId, "objection", { reason: "Double" });
    const { members } = await chat("ref");
    const roles = Object.fromEntries(members.map((member) => [member.userId, member.roles]));
    expect(roles).toEqual({
      f1: ["FIGHTER"],
      f2: ["FIGHTER"],
      ref: ["REFEREE"],
      jury1: ["JURY"],
      table: ["TABLE"],
      ownerX: ["ADMIN"],
      ownerY: ["ADMIN"],
      coY: ["ADMIN"],
    });
  });
});

describe("posting", () => {
  beforeEach(async () => {
    await boutAction(world, "f2", boutId, "objection", { reason: "Double" });
  });

  it("stores messages in order with their author", async () => {
    expect((await post("f2", "The last one was a double.")).statusCode).toBe(200);
    world.clock.advance(1000);
    expect((await post("ownerX", "Checking the video.")).statusCode).toBe(200);
    const { messages, open, readOnly } = await chat("table");
    expect({ open, readOnly }).toEqual({ open: true, readOnly: false });
    expect(messages.map((message) => [message.kind, message.author?.userId ?? null, message.body])).toEqual([
      ["SYSTEM", null, "Double"],
      ["USER", "f2", "The last one was a double."],
      ["USER", "ownerX", "Checking the video."],
    ]);
  });

  it("refuses empty and over-long messages", async () => {
    expect((await post("f1", "   ")).statusCode).toBe(400);
    expect((await post("f1", "x".repeat(2001))).statusCode).toBe(400);
  });

  it("resolves @username mentions among members only", async () => {
    const response = await post("f2", "@ownerX can you check? @outsider @ref");
    expect(response.statusCode).toBe(200);
    const message = response.json() as ChatMessage;
    expect(message.mentions.map((mention) => mention.userId).sort()).toEqual(["ownerX", "ref"]);
  });

  it("stays writable after a restore, and becomes read-only once voided", async () => {
    await boutAction(world, "ownerX", boutId, "resolution", { kind: "restore" });
    expect((await post("f1", "Thanks")).statusCode).toBe(200);
    await boutAction(world, "f1", boutId, "objection", { reason: "Again" });
    await boutAction(world, "ownerX", boutId, "resolution", { kind: "void", reason: "Refight" });
    expect(await chat("f1")).toMatchObject({ readOnly: true, boutStatus: "VOIDED" });
    expect((await post("f1", "Hm")).statusCode).toBe(409);
    expect((await getChat("f1")).statusCode).toBe(200);
  });

  it("becomes read-only once the bout is final", async () => {
    await boutAction(world, "ownerX", boutId, "resolution", { kind: "restore" });
    world.clock.advance(4 * 24 * 60 * 60 * 1000);
    expect((await chat("f1")).readOnly).toBe(true);
    expect((await post("f1", "Late")).statusCode).toBe(409);
  });
});

describe("system messages", () => {
  async function systemEvents(): Promise<Array<[string | null, string, Record<string, unknown> | null]>> {
    return (await chat("f1")).messages
      .filter((message) => message.kind === "SYSTEM")
      .map((message) => [message.systemEvent, message.body, message.details]);
  }

  it("records the objection with side and reason", async () => {
    await boutAction(world, "f2", boutId, "objection", { reason: "Double" });
    expect(await systemEvents()).toEqual([["OBJECTION", "Double", { side: "B", userId: "f2" }]]);
  });

  it("records a withdrawal", async () => {
    await boutAction(world, "f2", boutId, "objection", { reason: "Double" });
    await boutAction(world, "f2", boutId, "objection/withdrawal");
    expect((await systemEvents()).map(([event]) => event)).toEqual(["OBJECTION", "OBJECTION_WITHDRAWN"]);
  });

  it("records a restore, a correction with old and new score, and a void with its reason", async () => {
    await boutAction(world, "f2", boutId, "objection", { reason: "Double" });
    await boutAction(world, "ownerX", boutId, "resolution", { kind: "restore" });
    await boutAction(world, "f1", boutId, "objection", { reason: "Still a double" });
    await boutAction(world, "ownerX", boutId, "resolution", {
      kind: "correct",
      result: { scoreA: 4, scoreB: 4, winnerSide: null, warningsA: 0, warningsB: 0, exchanges: [] },
    });
    await boutAction(world, "f1", boutId, "objection", { reason: "No" });
    await boutAction(world, "coY", boutId, "resolution", { kind: "void", reason: "Refight" });
    expect(await systemEvents()).toEqual([
      ["OBJECTION", "Double", { side: "B", userId: "f2" }],
      ["RESTORED", "", { userId: "ownerX" }],
      ["OBJECTION", "Still a double", { side: "A", userId: "f1" }],
      ["CORRECTED", "", { userId: "ownerX", from: { scoreA: 5, scoreB: 3, winnerSide: "A" }, to: { scoreA: 4, scoreB: 4, winnerSide: null } }],
      ["OBJECTION", "No", { side: "A", userId: "f1" }],
      ["VOIDED", "Refight", { userId: "coY" }],
    ]);
  });

  it("posts nothing when a refused action leaves the bout unchanged", async () => {
    await boutAction(world, "f2", boutId, "objection", { reason: "Double" });
    expect((await boutAction(world, "f1", boutId, "objection", { reason: "Me too" })).statusCode).toBe(409);
    expect((await systemEvents()).length).toBe(1);
  });

  it("records a referee void once the chat is open", async () => {
    await boutAction(world, "f2", boutId, "objection", { reason: "Double" });
    await boutAction(world, "ownerX", boutId, "resolution", { kind: "restore" });
    expect((await boutAction(world, "ref", boutId, "void", { reason: "Injury" })).statusCode).toBe(200);
    expect((await systemEvents()).map(([event, body]) => [event, body])).toEqual([
      ["OBJECTION", "Double"],
      ["RESTORED", ""],
      ["VOIDED", "Injury"],
    ]);
  });
});
