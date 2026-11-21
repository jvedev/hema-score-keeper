import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import { requirePathParam, type AccessUser } from "../access-user.js";
import type { BackendDatabase, BoutChatSystemEvent, DbExecutor } from "../db.js";
import { ensureObject, HttpError, requireString } from "../http.js";
import { notifyChatMessage } from "../notifications/notifications.js";
import { boutCompetitionIds, loadBout, loadUnsettledBout, type BoutRow } from "./bout-store.js";

export const MAX_CHAT_MESSAGE_LENGTH = 2000;

export type ChatMemberRole = "FIGHTER" | "REFEREE" | "JURY" | "TABLE" | "ADMIN";

export interface ChatMember {
  userId: string;
  name: string;
  username: string;
  roles: ChatMemberRole[];
}

export interface ChatMessageView {
  id: number;
  kind: "USER" | "SYSTEM";
  systemEvent: BoutChatSystemEvent | null;
  author: { userId: string; name: string } | null;
  body: string;
  details: Record<string, unknown> | null;
  mentions: Array<{ userId: string; name: string }>;
  createdAt: string;
}

export interface ChatView {
  /** Opened by the bout's first objection; before that nobody can post. */
  open: boolean;
  /** Nobody can post: not open yet, or the bout is final or voided. */
  readOnly: boolean;
  /** The bout's status, so a view can say why the chat is read-only. */
  boutStatus: string;
  members: ChatMember[];
  messages: ChatMessageView[];
}

/**
 * The people of a bout's chat (spec 4.5): both fighters, referee, jury, table officials and the admins
 * (owners, co-admins, admins of the parent Event) of every competition the bout counts in.
 */
export async function chatMembers(executor: DbExecutor, row: BoutRow): Promise<ChatMember[]> {
  const roles = new Map<string, Set<ChatMemberRole>>();
  const add = (userId: string, role: ChatMemberRole) => {
    const set = roles.get(userId) ?? new Set<ChatMemberRole>();
    set.add(role);
    roles.set(userId, set);
  };
  add(row.fighterAUserId, "FIGHTER");
  add(row.fighterBUserId, "FIGHTER");
  add(row.refereeUserId, "REFEREE");
  for (const jury of await executor.selectFrom("BoutJury").select("userId").where("boutId", "=", row.id).execute()) {
    add(jury.userId, "JURY");
  }
  for (const table of await executor.selectFrom("BoutTableOfficial").select("userId").where("boutId", "=", row.id).execute()) {
    add(table.userId, "TABLE");
  }
  for (const userId of await competitionAdminUserIds(executor, await boutCompetitionIds(executor, row.id))) {
    add(userId, "ADMIN");
  }

  const users = await executor.selectFrom("User").select(["id", "name", "username"]).where("id", "in", [...roles.keys()]).execute();
  const order: ChatMemberRole[] = ["FIGHTER", "REFEREE", "JURY", "TABLE", "ADMIN"];
  return users
    .map((user) => ({
      userId: user.id,
      name: user.name,
      username: user.username,
      roles: order.filter((role) => roles.get(user.id)!.has(role)),
    }))
    .sort((a, b) => order.indexOf(a.roles[0]!) - order.indexOf(b.roles[0]!) || a.name.localeCompare(b.name));
}

/** Owners, co-admins and parent-Event admins of the given competitions (system admins are not listed). */
export async function competitionAdminUserIds(executor: DbExecutor, competitionIds: string[]): Promise<string[]> {
  if (competitionIds.length === 0) {
    return [];
  }
  const direct = await executor.selectFrom("CompetitionAdmin").select("userId").where("competitionId", "in", competitionIds).execute();
  const viaEvent = await executor
    .selectFrom("Competition")
    .innerJoin("EventAdmin", "EventAdmin.eventId", "Competition.eventId")
    .select("EventAdmin.userId as userId")
    .where("Competition.id", "in", competitionIds)
    .execute();
  return [...new Set([...direct, ...viaEvent].map((row) => row.userId))];
}

/** Members read the chat; system admins too, since they may resolve any objection. */
async function requireChatReader(executor: DbExecutor, user: AccessUser, row: BoutRow): Promise<ChatMember[]> {
  const members = await chatMembers(executor, row);
  if (user.role !== "SYSTEM_ADMIN" && !members.some((member) => member.userId === user.id)) {
    // A chat you may not read doesn't exist for you.
    throw new HttpError(404, `Bout "${row.id}" not found.`);
  }
  return members;
}

export async function isChatOpen(executor: DbExecutor, boutId: string): Promise<boolean> {
  const row = await executor.selectFrom("BoutChatMessage").select("id").where("boutId", "=", boutId).limit(1).executeTakeFirst();
  return row !== undefined;
}

function isReadOnlyStatus(status: string): boolean {
  return status === "FINAL" || status === "VOIDED";
}

/** The app's own line in the chat: what happened, by whom, with the free text (reason) as body. Notifies the members. */
export async function postSystemMessage(
  executor: DbExecutor,
  boutId: string,
  event: BoutChatSystemEvent,
  now: Date,
  options: { body?: string; details?: Record<string, unknown> } = {},
): Promise<void> {
  const inserted = await executor
    .insertInto("BoutChatMessage")
    .values({
      boutId,
      authorUserId: null,
      kind: "SYSTEM",
      systemEvent: event,
      body: options.body ?? "",
      detailsJson: options.details ? JSON.stringify(options.details) : null,
      mentionedUserIdsJson: "[]",
      createdAt: now.toISOString(),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const members = await chatMembers(executor, await loadUnsettledBout(executor, boutId));
  await notifyChatMessage(executor, { boutId, messageId: inserted.id, memberUserIds: members.map((member) => member.userId) }, now);
}

/** `@username` words that name a member; others stay plain text. */
export function resolveMentions(body: string, members: ChatMember[]): string[] {
  const byUsername = new Map(members.map((member) => [member.username.toLocaleLowerCase("en"), member.userId]));
  const found = new Set<string>();
  for (const match of body.matchAll(/(?<![\w@])@([\w.-]+)/g)) {
    const userId = byUsername.get(match[1]!.replace(/[.-]+$/, "").toLocaleLowerCase("en"));
    if (userId !== undefined) {
      found.add(userId);
    }
  }
  return [...found];
}

async function loadMessages(executor: DbExecutor, boutId: string, members: ChatMember[], afterId?: number): Promise<ChatMessageView[]> {
  let query = executor
    .selectFrom("BoutChatMessage")
    .leftJoin("User", "User.id", "BoutChatMessage.authorUserId")
    .selectAll("BoutChatMessage")
    .select("User.name as authorName")
    .where("BoutChatMessage.boutId", "=", boutId)
    .orderBy("BoutChatMessage.id");
  if (afterId !== undefined) {
    query = query.where("BoutChatMessage.id", ">", afterId);
  }
  const rows = await query.execute();
  const names = new Map(members.map((member) => [member.userId, member.name]));
  const mentioned = new Set(rows.flatMap((row) => JSON.parse(row.mentionedUserIdsJson) as string[]).filter((id) => !names.has(id)));
  if (mentioned.size > 0) {
    // Someone mentioned earlier who is no longer a member (an admin who left) keeps their name.
    for (const user of await executor.selectFrom("User").select(["id", "name"]).where("id", "in", [...mentioned]).execute()) {
      names.set(user.id, user.name);
    }
  }
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    systemEvent: row.systemEvent,
    author: row.authorUserId === null ? null : { userId: row.authorUserId, name: row.authorName ?? "" },
    body: row.body,
    details: row.detailsJson === null ? null : (JSON.parse(row.detailsJson) as Record<string, unknown>),
    mentions: (JSON.parse(row.mentionedUserIdsJson) as string[]).map((userId) => ({ userId, name: names.get(userId) ?? "" })),
    createdAt: row.createdAt,
  }));
}

export function registerBoutChatRoutes(
  app: FastifyInstance,
  database: Kysely<BackendDatabase>,
  requireUser: (request: FastifyRequest) => Promise<AccessUser>,
): void {
  app.get("/api/v1/bouts/:id/chat", async (request): Promise<ChatView> => {
    const user = await requireUser(request);
    const row = await loadBout(database, requirePathParam(request, "id"), app.now());
    const members = await requireChatReader(database, user, row);
    const messages = await loadMessages(database, row.id, members);
    const open = messages.length > 0;
    return { open, readOnly: !open || isReadOnlyStatus(row.status), boutStatus: row.status, members, messages };
  });

  app.post("/api/v1/bouts/:id/chat", async (request): Promise<ChatMessageView> => {
    const user = await requireUser(request);
    const body = requireString(ensureObject(request.body, "Message").body, "Message").trim();
    if (body.length === 0) {
      throw new HttpError(400, "Message is empty.");
    }
    if (body.length > MAX_CHAT_MESSAGE_LENGTH) {
      throw new HttpError(400, `Message is longer than ${MAX_CHAT_MESSAGE_LENGTH} characters.`);
    }
    const now = app.now();
    const row = await loadBout(database, requirePathParam(request, "id"), now);
    return database.transaction().execute(async (transaction) => {
      const members = await requireChatReader(transaction, user, row);
      if (!(await isChatOpen(transaction, row.id))) {
        throw new HttpError(409, "The chat opens with the first objection.", { code: "CHAT_NOT_OPEN" });
      }
      if (isReadOnlyStatus(row.status)) {
        throw new HttpError(409, `The chat is read-only: the bout is ${row.status}.`, { code: "CHAT_READ_ONLY" });
      }
      const mentionedUserIds = resolveMentions(body, members).filter((userId) => userId !== user.id);
      const inserted = await transaction
        .insertInto("BoutChatMessage")
        .values({
          boutId: row.id,
          authorUserId: user.id,
          kind: "USER",
          systemEvent: null,
          body,
          detailsJson: null,
          mentionedUserIdsJson: JSON.stringify(mentionedUserIds),
          createdAt: now.toISOString(),
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await notifyChatMessage(transaction, { boutId: row.id, messageId: inserted.id, memberUserIds: members.map((member) => member.userId) }, now);
      const [message] = await loadMessages(transaction, row.id, members, inserted.id - 1);
      return message!;
    });
  });
}
