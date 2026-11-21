import { beforeEach, describe, expect, it } from "vitest";
import { bearer, createTestContext, insertCompetition, insertEventAdmin, insertUser, TestClock, type TestContext, type TestUser } from "./helpers.js";

interface BoardPost {
  id: string;
  audience: "PARTICIPANTS" | "PUBLIC";
  body: string;
  pinned: boolean;
  author: { userId: string; name: string } | null;
  createdAt: string;
}

interface Board {
  canPost: boolean;
  posts: BoardPost[];
}

let ctx: TestContext;
let clock: TestClock;
const users: Record<string, TestUser> = {};

function request(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, as?: string, payload?: Record<string, unknown>) {
  return ctx.app.inject({ method, url, headers: as ? bearer(users[as]!) : {}, ...(payload ? { payload } : {}) });
}

const board = (as?: string, competitionId = "C") => request("GET", `/api/v1/competitions/${competitionId}/board`, as);
const post = (as: string, payload: Record<string, unknown>, competitionId = "C") =>
  request("POST", `/api/v1/competitions/${competitionId}/board`, as, payload);

async function postId(as: string, audience: string, body: string): Promise<string> {
  const response = await post(as, { audience, body });
  expect(response.statusCode, response.body).toBe(200);
  return (response.json() as BoardPost).id;
}

beforeEach(async () => {
  clock = new TestClock();
  ctx = await createTestContext({ now: () => clock.now() });
  for (const id of ["fighter", "pending", "outsider"]) {
    users[id] = await insertUser(ctx.database, { id, role: "USER" });
  }
  users.owner = await insertUser(ctx.database, { id: "owner", role: "COMPETITION_ADMIN", name: "Olga Owner" });
  users.co = await insertUser(ctx.database, { id: "co", role: "COMPETITION_ADMIN" });
  users.otherAdmin = await insertUser(ctx.database, { id: "otherAdmin", role: "COMPETITION_ADMIN" });
  users.sys = await insertUser(ctx.database, { id: "sys", role: "SYSTEM_ADMIN" });
  await insertCompetition(ctx.database, { id: "C", status: "RUNNING", userIds: ["fighter", "pending"], adminUserId: "owner" });
  await ctx.database.updateTable("CompetitionParticipant").set({ status: "PENDING" }).where("userId", "=", "pending").execute();
  await ctx.database.insertInto("CompetitionAdmin").values({ competitionId: "C", userId: "co", role: "CO_ADMIN" }).execute();
  await insertCompetition(ctx.database, { id: "Other", status: "RUNNING", userIds: [], adminUserId: "otherAdmin" });
});

describe("competition board: reading", () => {
  beforeEach(async () => {
    await postId("owner", "PUBLIC", "Welcome to the open!");
    clock.advance(1000);
    await postId("owner", "PARTICIPANTS", "Bring your own mask.");
  });

  it("shows public posts to anyone who may see the competition, also without an account", async () => {
    for (const as of [undefined, "outsider", "pending", "otherAdmin"]) {
      const response = await board(as);
      expect(response.statusCode, String(as)).toBe(200);
      const { posts, canPost } = response.json() as Board;
      expect(posts.map((entry) => entry.body), String(as)).toEqual(["Welcome to the open!"]);
      expect(canPost).toBe(false);
    }
  });

  it("adds participant posts for its active participants and its admins, newest first", async () => {
    for (const as of ["fighter", "owner", "co", "sys"]) {
      const { posts } = (await board(as)).json() as Board;
      expect(posts.map((entry) => entry.body), as).toEqual(["Bring your own mask.", "Welcome to the open!"]);
    }
    const { posts, canPost } = (await board("owner")).json() as Board;
    expect(canPost).toBe(true);
    expect(posts[0]).toMatchObject({ audience: "PARTICIPANTS", pinned: false, author: { userId: "owner", name: "Olga Owner" } });
  });

  it("lets an admin of the competition's Event post and read everything", async () => {
    await ctx.database.insertInto("Event").values({ id: "ev", eventName: "Ev", rulesetId: null, allFightersAreVolunteers: 0 }).execute();
    await ctx.database.updateTable("Competition").set({ eventId: "ev" }).where("id", "=", "C").execute();
    await insertEventAdmin(ctx.database, { eventId: "ev", userId: "outsider" });
    expect(((await board("outsider")).json() as Board).posts).toHaveLength(2);
    expect((await post("outsider", { audience: "PUBLIC", body: "From the Event" })).statusCode).toBe(200);
  });

  it("is 404 for a competition the reader may not see", async () => {
    await ctx.database.updateTable("Competition").set({ visibility: "CLUB_ONLY" }).where("id", "=", "C").execute();
    expect((await board()).statusCode).toBe(404);
    expect((await board("outsider")).statusCode).toBe(404);
    expect((await board("fighter")).statusCode).toBe(200);
    expect((await board(undefined, "nope")).statusCode).toBe(404);
  });
});

describe("competition board: writing", () => {
  it("only lets the competition's admins post", async () => {
    for (const as of ["fighter", "outsider", "otherAdmin"]) {
      expect((await post(as, { audience: "PUBLIC", body: "Hi" })).statusCode, as).toBe(403);
    }
    expect((await request("POST", "/api/v1/competitions/C/board", undefined, { audience: "PUBLIC", body: "Hi" })).statusCode).toBe(401);
    expect((await post("co", { audience: "PUBLIC", body: "Hi" })).statusCode).toBe(200);
    expect((await post("sys", { audience: "PUBLIC", body: "Hi" })).statusCode).toBe(200);
  });

  it("validates audience and text", async () => {
    expect((await post("owner", { audience: "EVERYONE", body: "Hi" })).statusCode).toBe(400);
    expect((await post("owner", { audience: "PUBLIC", body: "  " })).statusCode).toBe(400);
    expect((await post("owner", { audience: "PUBLIC", body: "x".repeat(4001) })).statusCode).toBe(400);
    const created = (await post("owner", { audience: "PUBLIC", body: "  Trimmed  " })).json() as BoardPost;
    expect(created.body).toBe("Trimmed");
  });

  it("pins and unpins; pinned posts come first", async () => {
    const first = await postId("owner", "PUBLIC", "First");
    clock.advance(1000);
    await postId("owner", "PUBLIC", "Second");
    const pinned = await request("PATCH", `/api/v1/competitions/C/board/${first}`, "co", { pinned: true });
    expect(pinned.statusCode).toBe(200);
    expect((pinned.json() as BoardPost).pinned).toBe(true);
    expect(((await board()).json() as Board).posts.map((entry) => entry.body)).toEqual(["First", "Second"]);
    await request("PATCH", `/api/v1/competitions/C/board/${first}`, "owner", { pinned: false });
    expect(((await board()).json() as Board).posts.map((entry) => entry.body)).toEqual(["Second", "First"]);
    expect((await request("PATCH", `/api/v1/competitions/C/board/${first}`, "owner", { body: "Edited" })).statusCode).toBe(400);
    expect((await request("PATCH", `/api/v1/competitions/C/board/${first}`, "fighter", { pinned: true })).statusCode).toBe(403);
  });

  it("deletes a post; another competition's post id is 404", async () => {
    const id = await postId("owner", "PUBLIC", "Oops");
    expect((await request("DELETE", `/api/v1/competitions/C/board/${id}`, "fighter")).statusCode).toBe(403);
    expect((await request("DELETE", `/api/v1/competitions/Other/board/${id}`, "otherAdmin")).statusCode).toBe(404);
    expect((await request("DELETE", `/api/v1/competitions/C/board/${id}`, "co")).statusCode).toBe(200);
    expect(((await board()).json() as Board).posts).toEqual([]);
    expect((await request("DELETE", `/api/v1/competitions/C/board/${id}`, "co")).statusCode).toBe(404);
  });
});
