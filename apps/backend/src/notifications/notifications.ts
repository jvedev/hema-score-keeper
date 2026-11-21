import { randomUUID } from "node:crypto";
import type { BoutChatSystemEvent, DbExecutor, NotificationKind } from "../db.js";

/**
 * Competition notifications (spec 4.8): web push from the installed participant app. Every event is queued as
 * one `NotificationJob` per device of each person it is for (a person gets one notification per event; the
 * dedupe key makes queueing an event twice harmless). The push worker in `live/push-notifications.ts` sends them.
 * Admins get theirs in the participant app too (same account), so every URL points into that app.
 */

export type Language = "en" | "nl";

export interface NotificationMessage {
  title: string;
  body: string;
  url: string;
}

const MAX_BODY_LENGTH = 180;

/** The participant app's base path, as served to phones (same setting as the live on-deck notifications). */
export function participantAppBase(env: NodeJS.ProcessEnv = process.env): string {
  const basePath = env.COMPETITION_PWA_BASE_PATH?.trim() || "/hema-score-keeper/competition/";
  const withSlash = basePath.startsWith("/") ? basePath : `/${basePath}`;
  return withSlash.endsWith("/") ? withSlash : `${withSlash}/`;
}

export function competitionUrl(competitionId: string): string {
  return `${participantAppBase()}competitions/${encodeURIComponent(competitionId)}`;
}

export function boutUrl(competitionId: string, boutId: string): string {
  return `${competitionUrl(competitionId)}/bouts/${encodeURIComponent(boutId)}`;
}

/** Queues `kind` for every device of `userIds`, each in the person's own language. Returns how many jobs were added. */
export async function queueNotification(
  executor: DbExecutor,
  input: { userIds: string[]; kind: NotificationKind; dedupeKey: string; message: (language: Language) => NotificationMessage },
  now: Date,
): Promise<number> {
  const userIds = [...new Set(input.userIds)];
  if (userIds.length === 0) {
    return 0;
  }
  const subscriptions = await executor
    .selectFrom("LivePushSubscription")
    .innerJoin("User", "User.id", "LivePushSubscription.userId")
    .select(["LivePushSubscription.id as subscriptionId", "User.language as language"])
    .where("LivePushSubscription.userId", "in", userIds)
    .execute();
  let queued = 0;
  const payloads = new Map<Language, string>();
  for (const subscription of subscriptions) {
    const language: Language = subscription.language === "nl" ? "nl" : "en";
    let payload = payloads.get(language);
    if (payload === undefined) {
      const message = input.message(language);
      payload = JSON.stringify({ title: message.title, body: shorten(message.body), tag: input.dedupeKey, url: message.url });
      payloads.set(language, payload);
    }
    const inserted = await executor
      .insertInto("NotificationJob")
      .values({
        id: randomUUID(),
        subscriptionId: subscription.subscriptionId,
        kind: input.kind,
        dedupeKey: input.dedupeKey,
        payload,
        status: "PENDING",
        attempts: 0,
        nextAttemptAt: now.toISOString(),
        lastError: null,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      })
      .onConflict((conflict) => conflict.columns(["subscriptionId", "dedupeKey"]).doNothing())
      .executeTakeFirst();
    queued += Number(inserted.numInsertedOrUpdatedRows ?? 0);
  }
  return queued;
}

// --- texts --------------------------------------------------------------------------------------

const TEXTS = {
  en: {
    boutCountedTitle: "{a} vs {b}: the bout counts",
    boutCountedBody: "Approve it, or object within 3 days if the result is wrong.",
    objectionTitle: "{name} objected: {a} vs {b}",
    mentionTitle: "{name} mentioned you: {a} vs {b}",
    messageTitle: "{name} in the chat: {a} vs {b}",
    updateTitle: "{a} vs {b}",
    OBJECTION_WITHDRAWN: "{name} withdrew the objection; the bout counts again.",
    RESTORED: "{name} kept the result; the bout counts again.",
    CORRECTED: "{name} corrected the score: {from} → {to}. Both fighters get three new days.",
    VOIDED: "{name} voided the bout: {reason}",
    signupApprovedTitle: "You're in: {competition}",
    signupApprovedBody: "Your sign-up was approved.",
    signupDeclinedTitle: "Sign-up declined: {competition}",
    signupDeclinedBody: "The organiser declined your sign-up.",
    boardTitle: "New on the board: {competition}",
    someone: "Someone",
  },
  nl: {
    boutCountedTitle: "{a} vs {b}: de partij telt",
    boutCountedBody: "Keur hem goed, of maak binnen 3 dagen bezwaar als de uitslag niet klopt.",
    objectionTitle: "{name} maakte bezwaar: {a} vs {b}",
    mentionTitle: "{name} noemde je: {a} vs {b}",
    messageTitle: "{name} in de chat: {a} vs {b}",
    updateTitle: "{a} vs {b}",
    OBJECTION_WITHDRAWN: "{name} trok het bezwaar in; de partij telt weer mee.",
    RESTORED: "{name} behield de uitslag; de partij telt weer mee.",
    CORRECTED: "{name} corrigeerde de score: {from} → {to}. Beide vechters krijgen drie nieuwe dagen.",
    VOIDED: "{name} liet de partij vervallen: {reason}",
    signupApprovedTitle: "Je bent erbij: {competition}",
    signupApprovedBody: "Je aanmelding is goedgekeurd.",
    signupDeclinedTitle: "Aanmelding afgewezen: {competition}",
    signupDeclinedBody: "De organisator heeft je aanmelding afgewezen.",
    boardTitle: "Nieuw op het prikbord: {competition}",
    someone: "Iemand",
  },
} satisfies Record<Language, Record<string, string>>;

type TextKey = keyof (typeof TEXTS)["en"];

function text(language: Language, key: TextKey, params: Record<string, string> = {}): string {
  return TEXTS[language][key].replace(/\{(\w+)\}/g, (match, name: string) => params[name] ?? match);
}

function shorten(value: string): string {
  const single = value.replace(/\s+/g, " ").trim();
  return single.length <= MAX_BODY_LENGTH ? single : `${single.slice(0, MAX_BODY_LENGTH - 1)}…`;
}

// --- bouts --------------------------------------------------------------------------------------

interface BoutFacts {
  id: string;
  competitionId: string;
  revision: number;
  fighterAUserId: string;
  fighterBUserId: string;
  fighterApprovedA: number;
  fighterApprovedB: number;
  names: Map<string, string>;
}

async function boutFacts(executor: DbExecutor, boutId: string, extraUserIds: string[] = []): Promise<BoutFacts> {
  const bout = await executor
    .selectFrom("Bout")
    .select(["id", "fighterAUserId", "fighterBUserId", "startedInCompetitionId", "revision", "fighterApprovedA", "fighterApprovedB"])
    .where("id", "=", boutId)
    .executeTakeFirstOrThrow();
  const competitionId =
    bout.startedInCompetitionId ??
    (await executor.selectFrom("BoutCompetition").select("competitionId").where("boutId", "=", boutId).orderBy("competitionId").executeTakeFirst())
      ?.competitionId ??
    "";
  const wanted = [...new Set([bout.fighterAUserId, bout.fighterBUserId, ...extraUserIds])];
  const users = await executor.selectFrom("User").select(["id", "name"]).where("id", "in", wanted).execute();
  return { ...bout, competitionId, names: new Map(users.map((user) => [user.id, user.name])) };
}

function pair(facts: BoutFacts): { a: string; b: string } {
  return { a: facts.names.get(facts.fighterAUserId) ?? "", b: facts.names.get(facts.fighterBUserId) ?? "" };
}

/** The referee approved: the bout counts and its three-day window starts. For the fighters who haven't approved yet. */
export async function notifyBoutCounted(executor: DbExecutor, boutId: string, now: Date): Promise<void> {
  const facts = await boutFacts(executor, boutId);
  const userIds = [
    ...(facts.fighterApprovedA === 1 ? [] : [facts.fighterAUserId]),
    ...(facts.fighterApprovedB === 1 ? [] : [facts.fighterBUserId]),
  ];
  await queueNotification(
    executor,
    {
      userIds,
      kind: "BOUT_COUNTED",
      dedupeKey: `counted:${boutId}:${facts.revision}`,
      message: (language) => ({
        title: text(language, "boutCountedTitle", pair(facts)),
        body: text(language, "boutCountedBody"),
        url: boutUrl(facts.competitionId, boutId),
      }),
    },
    now,
  );
}

/**
 * A chat line (spec 4.5): for every member but whoever wrote it or made the decision. An objection line is an
 * "objection", the app's other lines a "bout update"; a member's message is a "mention" for the people it names
 * and a plain chat message for the rest — one notification each.
 */
export async function notifyChatMessage(
  executor: DbExecutor,
  input: { boutId: string; messageId: number; memberUserIds: string[] },
  now: Date,
): Promise<void> {
  const message = await executor.selectFrom("BoutChatMessage").selectAll().where("id", "=", input.messageId).executeTakeFirstOrThrow();
  const details = message.detailsJson === null ? {} : (JSON.parse(message.detailsJson) as Record<string, unknown>);
  const actorUserId = message.authorUserId ?? (typeof details.userId === "string" ? details.userId : null);
  const facts = await boutFacts(executor, input.boutId, actorUserId === null ? [] : [actorUserId]);
  const name = (language: Language) => (actorUserId !== null ? facts.names.get(actorUserId) : undefined) ?? text(language, "someone");
  const recipients = input.memberUserIds.filter((userId) => userId !== actorUserId);
  const dedupeKey = `chat:${message.id}`;
  const url = boutUrl(facts.competitionId, input.boutId);

  if (message.kind === "SYSTEM") {
    const event = message.systemEvent as BoutChatSystemEvent;
    await queueNotification(
      executor,
      {
        userIds: recipients,
        kind: event === "OBJECTION" ? "OBJECTION" : "BOUT_UPDATE",
        dedupeKey,
        message: (language) =>
          event === "OBJECTION"
            ? { title: text(language, "objectionTitle", { name: name(language), ...pair(facts) }), body: message.body, url }
            : {
                title: text(language, "updateTitle", pair(facts)),
                body: text(language, event, { name: name(language), reason: message.body, from: score(details.from), to: score(details.to) }),
                url,
              },
      },
      now,
    );
    return;
  }

  const mentioned = new Set(JSON.parse(message.mentionedUserIdsJson) as string[]);
  const forKind = (kind: "CHAT_MENTION" | "CHAT_MESSAGE", userIds: string[]) =>
    queueNotification(
      executor,
      {
        userIds,
        kind,
        dedupeKey,
        message: (language) => ({
          title: text(language, kind === "CHAT_MENTION" ? "mentionTitle" : "messageTitle", { name: name(language), ...pair(facts) }),
          body: message.body,
          url,
        }),
      },
      now,
    );
  await forKind("CHAT_MENTION", recipients.filter((userId) => mentioned.has(userId)));
  await forKind("CHAT_MESSAGE", recipients.filter((userId) => !mentioned.has(userId)));
}

function score(value: unknown): string {
  if (typeof value !== "object" || value === null) {
    return "";
  }
  const { scoreA, scoreB } = value as { scoreA?: unknown; scoreB?: unknown };
  return `${String(scoreA)}–${String(scoreB)}`;
}

// --- competitions -------------------------------------------------------------------------------

async function competitionName(executor: DbExecutor, competitionId: string): Promise<string> {
  return (await executor.selectFrom("Competition").select("name").where("id", "=", competitionId).executeTakeFirst())?.name ?? "";
}

export async function notifySignupDecision(
  executor: DbExecutor,
  input: { competitionId: string; participantId: string; userId: string | null; accepted: boolean },
  now: Date,
): Promise<void> {
  if (input.userId === null) {
    return;
  }
  const competition = await competitionName(executor, input.competitionId);
  await queueNotification(
    executor,
    {
      userIds: [input.userId],
      kind: input.accepted ? "SIGNUP_APPROVED" : "SIGNUP_DECLINED",
      dedupeKey: `signup:${input.participantId}:${now.toISOString()}`,
      message: (language) => ({
        title: text(language, input.accepted ? "signupApprovedTitle" : "signupDeclinedTitle", { competition }),
        body: text(language, input.accepted ? "signupApprovedBody" : "signupDeclinedBody"),
        url: competitionUrl(input.competitionId),
      }),
    },
    now,
  );
}

/** A new board post: for the competition's active participants (public posts too: nobody else follows it). */
export async function notifyBoardPost(
  executor: DbExecutor,
  input: { competitionId: string; postId: string; authorUserId: string },
  now: Date,
): Promise<void> {
  const post = await executor.selectFrom("CompetitionBoardPost").select("body").where("id", "=", input.postId).executeTakeFirstOrThrow();
  const participants = await executor
    .selectFrom("CompetitionParticipant")
    .select("userId")
    .where("competitionId", "=", input.competitionId)
    .where("status", "=", "ACTIVE")
    .where("userId", "is not", null)
    .execute();
  const competition = await competitionName(executor, input.competitionId);
  await queueNotification(
    executor,
    {
      userIds: participants.map((row) => row.userId!).filter((userId) => userId !== input.authorUserId),
      kind: "BOARD_POST",
      dedupeKey: `board:${input.postId}`,
      message: (language) => ({ title: text(language, "boardTitle", { competition }), body: post.body, url: competitionUrl(input.competitionId) }),
    },
    now,
  );
}
