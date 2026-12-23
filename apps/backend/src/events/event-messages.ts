import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import type { ScheduleRole } from "../api-types.js";
import type { DbExecutor, EventMessageKind, EventNoticeKind } from "../db.js";
import { participantAppBase, queueNotification, type Language } from "../notifications/notifications.js";

/**
 * Messages on the day (plan 2026-12-23 phase 8): written messages and yes/no questions, requests to confirm a duty,
 * and automatic notices. One row per message, one per person it is for. Web Push is queued along with it; the open
 * apps are told by the caller after its transaction (`nudgeUsers`).
 */

export type DutyRole = Exclude<ScheduleRole, "FIGHTER">;

export interface MessageParams {
  role?: DutyRole;
  arenaId?: string;
  arena?: string;
  slot?: string;
  /** Tournament and stage. */
  phase?: string;
  time?: string;
  oldTime?: string;
  name?: string;
  nameA?: string;
  nameB?: string;
}

export interface NewEventMessage {
  eventId: string;
  kind: EventMessageKind;
  notice?: EventNoticeKind;
  body?: string;
  params?: MessageParams;
  /** Sent once per key. */
  dedupeKey?: string;
  audience?: { type: string; id: string | null; name: string | null };
  assignmentId?: string;
  byUserId?: string | null;
  userIds: readonly string[];
  /** False: only in the app (it is told another way, or recorded in person). */
  push?: boolean;
}

/** Stores a message for its recipients; returns its id, or null when it has no recipients or was sent before. */
export async function createEventMessage(executor: DbExecutor, input: NewEventMessage, now: Date): Promise<string | null> {
  const userIds = [...new Set(input.userIds)];
  if (userIds.length === 0) return null;
  const id = randomUUID();
  const createdAt = now.toISOString();
  const inserted = await executor
    .insertInto("EventMessage")
    .values({
      id,
      eventId: input.eventId,
      kind: input.kind,
      notice: input.notice ?? null,
      body: input.body ?? null,
      paramsJson: input.params ? JSON.stringify(input.params) : null,
      dedupeKey: input.dedupeKey ?? null,
      audienceType: input.audience?.type ?? null,
      audienceId: input.audience?.id ?? null,
      audienceName: input.audience?.name ?? null,
      scheduledAssignmentId: input.assignmentId ?? null,
      byUserId: input.byUserId ?? null,
      createdAt,
    })
    .onConflict((conflict) => conflict.doNothing())
    .executeTakeFirst();
  if (Number(inserted.numInsertedOrUpdatedRows ?? 0) === 0) return null;
  for (const userId of userIds) {
    await executor
      .insertInto("EventMessageRecipient")
      .values({ id: randomUUID(), messageId: id, userId, seenAt: null, answer: null, answeredAt: null, answeredByUserId: null })
      .execute();
  }
  if (input.push !== false) {
    const byName = input.byUserId ? ((await executor.selectFrom("User").select("name").where("id", "=", input.byUserId).executeTakeFirst())?.name ?? null) : null;
    await queueNotification(
      executor,
      {
        userIds,
        kind: input.kind === "NOTICE" ? "EVENT_NOTICE" : input.kind === "DUTY_REQUEST" ? "DUTY_REQUEST" : "EVENT_MESSAGE",
        dedupeKey: `event-message:${id}`,
        message: (language) => ({
          ...messageText(language, { kind: input.kind, notice: input.notice ?? null, body: input.body ?? null, params: input.params ?? {}, byName }),
          url: `${participantAppBase()}messages`,
        }),
      },
      now,
    );
  }
  return id;
}

// ---------- texts ----------

const TEXTS = {
  en: {
    MESSAGE: "Message from {name}",
    QUESTION: "Question from {name}",
    someone: "the organisers",
    DUTY_REQUEST: "Can and will you do this?",
    dutyRequestBody: "{role} on {arena}: {phase}, around {time}.",
    PHASE_SOON: "You fight soon",
    phaseSoonBody: "{phase} on {arena} starts around {time}.",
    DUTY_SOON: "Your duty starts soon",
    dutySoonBody: "{role} on {arena} around {time}: {phase}.",
    MATCH_NEXT: "Your match is next",
    matchNextBody: "{nameA} vs {nameB} on {arena}.",
    START_MOVED: "It is running late",
    startMovedBody: "{phase} on {arena} is now expected around {time} instead of {oldTime}.",
    SLOT_SHIFTED: "New starting time",
    slotShiftedBody: "{phase} on {arena} now starts at {time}.",
    DUTY_RELEASED: "You are no longer needed here",
    dutyReleasedBody: "Somebody else takes over: {role} on {arena}, {phase}.",
    DUTY_REFUSED: "{name} can't do a duty",
    dutyRefusedBody: "{role} on {arena}: {phase}, around {time}. Choose a replacement.",
    JUDGE: "Judge",
    JURY: "Jury",
    TABLE: "Table",
    FACILITATOR: "Ringmaster",
  },
  nl: {
    MESSAGE: "Bericht van {name}",
    QUESTION: "Vraag van {name}",
    someone: "de organisatie",
    DUTY_REQUEST: "Kun en wil je dit doen?",
    dutyRequestBody: "{role} bij {arena}: {phase}, rond {time}.",
    PHASE_SOON: "Je moet bijna vechten",
    phaseSoonBody: "{phase} bij {arena} begint rond {time}.",
    DUTY_SOON: "Je taak begint bijna",
    dutySoonBody: "{role} bij {arena} rond {time}: {phase}.",
    MATCH_NEXT: "Jouw partij is de volgende",
    matchNextBody: "{nameA} tegen {nameB} bij {arena}.",
    START_MOVED: "Het loopt uit",
    startMovedBody: "{phase} bij {arena} wordt nu rond {time} verwacht in plaats van {oldTime}.",
    SLOT_SHIFTED: "Nieuwe begintijd",
    slotShiftedBody: "{phase} bij {arena} begint nu om {time}.",
    DUTY_RELEASED: "Je bent hier niet meer nodig",
    dutyReleasedBody: "Iemand anders neemt het over: {role} bij {arena}, {phase}.",
    DUTY_REFUSED: "{name} kan een taak niet doen",
    dutyRefusedBody: "{role} bij {arena}: {phase}, rond {time}. Kies een vervanger.",
    JUDGE: "Scheidsrechter",
    JURY: "Jury",
    TABLE: "Tafel",
    FACILITATOR: "Ringmeester",
  },
} satisfies Record<Language, Record<string, string>>;

const NOTICE_BODY = {
  PHASE_SOON: "phaseSoonBody",
  DUTY_SOON: "dutySoonBody",
  MATCH_NEXT: "matchNextBody",
  START_MOVED: "startMovedBody",
  SLOT_SHIFTED: "slotShiftedBody",
  DUTY_RELEASED: "dutyReleasedBody",
  DUTY_REFUSED: "dutyRefusedBody",
} as const satisfies Record<EventNoticeKind, keyof (typeof TEXTS)["en"]>;

/** Title and text of a message in `language`. */
export function messageText(
  language: Language,
  message: { kind: EventMessageKind; notice: EventNoticeKind | null; body: string | null; params: MessageParams; byName: string | null },
): { title: string; body: string } {
  const texts = TEXTS[language];
  const params: Record<string, string | undefined> = { ...message.params, role: message.params.role ? texts[message.params.role] : undefined };
  const fill = (template: string, extra: Record<string, string> = {}) =>
    template.replace(/\{(\w+)\}/g, (_match, name: string) => extra[name] ?? params[name] ?? "");
  if (message.kind === "NOTICE" && message.notice) return { title: fill(texts[message.notice]), body: fill(texts[NOTICE_BODY[message.notice]]) };
  if (message.kind === "DUTY_REQUEST") return { title: texts.DUTY_REQUEST, body: fill(texts.dutyRequestBody) };
  return { title: fill(message.kind === "QUESTION" ? texts.QUESTION : texts.MESSAGE, { name: message.byName ?? texts.someone }), body: message.body ?? "" };
}

export function parseParams(json: string | null): MessageParams {
  return json === null ? {} : (JSON.parse(json) as MessageParams);
}

// ---------- confirming duties ----------

export type ConfirmationState = "NOT_ASKED" | "ASKED" | "YES" | "NO";

export interface DutyConfirmation {
  state: ConfirmationState;
  /** The recipient row of the newest request to the person who has the duty now. */
  requestId: string | null;
  askedAt: string | null;
  seen: boolean;
  answeredAt: string | null;
  /** Who recorded the answer, when it was somebody else. */
  recordedBy: string | null;
}

export interface DutyAnswers {
  confirmation: DutyConfirmation;
  /** Everybody whose last answer for this duty was no. */
  refusedBy: ReadonlySet<string>;
}

const NOT_ASKED: DutyConfirmation = { state: "NOT_ASKED", requestId: null, askedAt: null, seen: false, answeredAt: null, recordedBy: null };

/** The confirmation of each duty: the newest request to the person on it (decision 1). */
export async function loadDutyAnswers(executor: DbExecutor, duties: ReadonlyArray<{ id: string; userId: string }>): Promise<Map<string, DutyAnswers>> {
  const rows = duties.length === 0
    ? []
    : await executor
        .selectFrom("EventMessage")
        .innerJoin("EventMessageRecipient", "EventMessageRecipient.messageId", "EventMessage.id")
        .leftJoin("User as AnsweredBy", "AnsweredBy.id", "EventMessageRecipient.answeredByUserId")
        .select([
          "EventMessage.scheduledAssignmentId as assignmentId", "EventMessage.createdAt as createdAt", "EventMessageRecipient.id as requestId",
          "EventMessageRecipient.userId as userId", "EventMessageRecipient.seenAt as seenAt", "EventMessageRecipient.answer as answer",
          "EventMessageRecipient.answeredAt as answeredAt", "EventMessageRecipient.answeredByUserId as answeredByUserId", "AnsweredBy.name as answeredByName",
        ])
        .where("EventMessage.kind", "=", "DUTY_REQUEST")
        .where("EventMessage.scheduledAssignmentId", "in", duties.map((duty) => duty.id))
        .orderBy(sql`"EventMessageRecipient"."rowid"`)
        .execute();
  return new Map(duties.map((duty) => {
    const newest = new Map(rows.filter((row) => row.assignmentId === duty.id).map((row) => [row.userId, row] as const));
    const own = newest.get(duty.userId);
    return [duty.id, {
      confirmation: own
        ? {
            state: own.answer ?? "ASKED",
            requestId: own.requestId,
            askedAt: own.createdAt,
            seen: own.seenAt !== null,
            answeredAt: own.answeredAt,
            recordedBy: own.answeredByUserId !== null && own.answeredByUserId !== own.userId ? own.answeredByName : null,
          }
        : NOT_ASKED,
      refusedBy: new Set([...newest.values()].filter((row) => row.answer === "NO").map((row) => row.userId)),
    }] as const;
  }));
}
