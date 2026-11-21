import type { FastifyInstance } from "fastify";
import type { Kysely, Selectable } from "kysely";
import { requirePathParam, resolveAccessUser, type AccessUser } from "../access-user.js";
import { requireCompetition } from "../competition-model.js";
import type { BackendDatabase, BoardAudience, DbExecutor } from "../db.js";
import { ensureObject, HttpError, requireBoolean, requireString } from "../http.js";
import { generateId } from "../read-model.js";
import { competitionAdminRole, requireCompetitionAccess } from "./access.js";

export const MAX_BOARD_POST_LENGTH = 4000;

export interface BoardPostView {
  id: string;
  audience: BoardAudience;
  body: string;
  pinned: boolean;
  author: { userId: string; name: string } | null;
  createdAt: string;
}

export interface BoardView {
  /** The reader is an admin of the competition: they may post, pin and delete. */
  canPost: boolean;
  posts: BoardPostView[];
}

export interface BoardPostedEvent {
  competitionId: string;
  postId: string;
  audience: BoardAudience;
  authorUserId: string;
  now: Date;
}

type PostRow = Selectable<BackendDatabase["CompetitionBoardPost"]> & { authorName: string | null };

/**
 * A competition's board (spec 4.7): admins post for its participants or for the public; posts can be pinned
 * and deleted, not edited, and have no replies. Public posts are read by anyone who may see the competition;
 * participant posts by its active participants and its admins.
 */
export function registerBoardRoutes(
  app: FastifyInstance,
  database: Kysely<BackendDatabase>,
  onPosted: (executor: DbExecutor, event: BoardPostedEvent) => Promise<void> = async () => {},
): void {
  app.get("/api/v1/competitions/:id/board", async (request): Promise<BoardView> => {
    const user = await resolveAccessUser(request, database);
    const competition = await requireCompetition(database, requirePathParam(request, "id"));
    await requireCompetitionAccess(database, user, competition);
    const isAdmin = user !== null && (await competitionAdminRole(database, user, competition.id)) !== null;
    const seesParticipantPosts = isAdmin || (user !== null && (await isActiveParticipant(database, user, competition.id)));
    let query = database
      .selectFrom("CompetitionBoardPost")
      .leftJoin("User", "User.id", "CompetitionBoardPost.authorUserId")
      .selectAll("CompetitionBoardPost")
      .select("User.name as authorName")
      .where("CompetitionBoardPost.competitionId", "=", competition.id);
    if (!seesParticipantPosts) {
      query = query.where("CompetitionBoardPost.audience", "=", "PUBLIC");
    }
    const rows = await query
      .orderBy("CompetitionBoardPost.pinned", "desc")
      .orderBy("CompetitionBoardPost.createdAt", "desc")
      .orderBy("CompetitionBoardPost.id", "desc")
      .execute();
    return { canPost: isAdmin, posts: rows.map(toView) };
  });

  app.post("/api/v1/competitions/:id/board", async (request): Promise<BoardPostView> => {
    const { user, competitionId } = await requireBoardAdmin(request);
    const body = ensureObject(request.body, "Board post");
    const audience = requireAudience(body.audience);
    const text = requireString(body.body, "Text").trim();
    if (text.length === 0) {
      throw new HttpError(400, "The post is empty.");
    }
    if (text.length > MAX_BOARD_POST_LENGTH) {
      throw new HttpError(400, `The post is longer than ${MAX_BOARD_POST_LENGTH} characters.`);
    }
    const now = app.now();
    const id = generateId();
    await database.transaction().execute(async (transaction) => {
      await transaction
        .insertInto("CompetitionBoardPost")
        .values({ id, competitionId, authorUserId: user.id, audience, body: text, pinned: 0, createdAt: now.toISOString() })
        .execute();
      await onPosted(transaction, { competitionId, postId: id, audience, authorUserId: user.id, now });
    });
    return toView(await loadPost(database, competitionId, id));
  });

  app.patch("/api/v1/competitions/:id/board/:postId", async (request): Promise<BoardPostView> => {
    const { competitionId } = await requireBoardAdmin(request);
    const body = ensureObject(request.body, "Board post");
    const keys = Object.keys(body);
    if (keys.length !== 1 || keys[0] !== "pinned") {
      throw new HttpError(400, "A board post can only be pinned or unpinned; it can't be edited.");
    }
    const pinned = requireBoolean(body.pinned, "Pinned");
    const postId = requirePathParam(request, "postId");
    await loadPost(database, competitionId, postId);
    await database.updateTable("CompetitionBoardPost").set({ pinned: pinned ? 1 : 0 }).where("id", "=", postId).execute();
    return toView(await loadPost(database, competitionId, postId));
  });

  app.delete("/api/v1/competitions/:id/board/:postId", async (request) => {
    const { competitionId } = await requireBoardAdmin(request);
    const postId = requirePathParam(request, "postId");
    await loadPost(database, competitionId, postId);
    await database.deleteFrom("CompetitionBoardPost").where("id", "=", postId).execute();
    return { ok: true };
  });

  /** 401 without an account, 404 when the competition can't be seen, 403 for anyone but its admins. */
  async function requireBoardAdmin(request: Parameters<typeof resolveAccessUser>[0]): Promise<{ user: AccessUser; competitionId: string }> {
    const user = await resolveAccessUser(request, database);
    if (!user) {
      throw new HttpError(401, "Not authenticated.");
    }
    const competition = await requireCompetition(database, requirePathParam(request, "id"));
    await requireCompetitionAccess(database, user, competition);
    if ((await competitionAdminRole(database, user, competition.id)) === null) {
      throw new HttpError(403, "Only the competition's admins can do that on its board.");
    }
    return { user, competitionId: competition.id };
  }
}

async function isActiveParticipant(executor: DbExecutor, user: AccessUser, competitionId: string): Promise<boolean> {
  const row = await executor
    .selectFrom("CompetitionParticipant")
    .select("id")
    .where("competitionId", "=", competitionId)
    .where("userId", "=", user.id)
    .where("status", "=", "ACTIVE")
    .executeTakeFirst();
  return row !== undefined;
}

async function loadPost(executor: DbExecutor, competitionId: string, postId: string): Promise<PostRow> {
  const row = await executor
    .selectFrom("CompetitionBoardPost")
    .leftJoin("User", "User.id", "CompetitionBoardPost.authorUserId")
    .selectAll("CompetitionBoardPost")
    .select("User.name as authorName")
    .where("CompetitionBoardPost.id", "=", postId)
    .where("CompetitionBoardPost.competitionId", "=", competitionId)
    .executeTakeFirst();
  if (!row) {
    throw new HttpError(404, `Board post "${postId}" not found.`);
  }
  return row;
}

function requireAudience(value: unknown): BoardAudience {
  const audience = requireString(value, "Audience");
  if (audience !== "PARTICIPANTS" && audience !== "PUBLIC") {
    throw new HttpError(400, "Audience must be PARTICIPANTS or PUBLIC.");
  }
  return audience;
}

function toView(row: PostRow): BoardPostView {
  return {
    id: row.id,
    audience: row.audience,
    body: row.body,
    pinned: row.pinned === 1,
    author: row.authorUserId === null ? null : { userId: row.authorUserId, name: row.authorName ?? "" },
    createdAt: row.createdAt,
  };
}
