import type { FastifyInstance, FastifyRequest } from "fastify";
import { sql, type Kysely } from "kysely";
import { requirePathParam, type AccessUser } from "../access-user.js";
import { EVENT_ROLE_NAMES } from "../api-types.js";
import { requireUser } from "../bouts/bout-routes.js";
import type { BackendDatabase, DbExecutor, EventMessageKind, EventNoticeKind, MessageAnswer } from "../db.js";
import { ensureObject, HttpError, requireString } from "../http.js";
import { clockTime, currentPhaseOf, loadDayModel, type DayModel } from "./day-overview.js";
import { requireEventWritable } from "./event-guards.js";
import { createEventMessage, loadDutyAnswers, messageText, parseParams, type MessageParams } from "./event-messages.js";
import { coordinatorsOf, DUTY_ROLES, fightersOf, loadDuties } from "./officials.js";
import { nudgeUsers } from "./user-sockets.js";
import { requireAnswer, requireCoordinator } from "./volunteer-routes.js";

/** Messages on the day (plan 2026-12-23 phase 8): everybody's inbox, and writing messages for the coordinator. */

const MAX_BODY = 500;
const INBOX_LIMIT = 100;
const DAY_STATUSES = ["PLANNED", "CHECK_IN", "LIVE"] as const;

export interface ApiInboxMessage {
  /** The person's own copy: used to mark it seen and to answer. */
  id: string;
  eventId: string;
  eventName: string;
  kind: EventMessageKind;
  notice: EventNoticeKind | null;
  title: string;
  body: string;
  at: string;
  time: string;
  seen: boolean;
  answer: MessageAnswer | null;
  /** A question or duty request that can (still) be answered. */
  canAnswer: boolean;
  /** Who answered for them, when somebody else recorded it. */
  recordedBy: string | null;
  /** Where it is about, to open. */
  arenaId: string | null;
}

export interface ApiInbox {
  /** The person has an Event on now or coming up: the app shows its Messages tab. */
  active: boolean;
  unseen: number;
  messages: ApiInboxMessage[];
}

export const AUDIENCE_TYPES = ["EVERYONE", "VOLUNTEERS", "ROLE", "ARENA", "TOURNAMENT", "PERSON"] as const;
export type AudienceType = (typeof AUDIENCE_TYPES)[number];

export interface ApiAudience {
  type: AudienceType;
  /** The role, arena, tournament or person; null for everyone and all volunteers. */
  id: string | null;
  /** The arena's, tournament's or person's name; roles are named by the app. */
  name: string | null;
  /** How many people it reaches now, the sender left out. */
  count: number;
}

export interface ApiSentMessage {
  id: string;
  question: boolean;
  body: string;
  audience: Omit<ApiAudience, "count">;
  byName: string | null;
  at: string;
  time: string;
  total: number;
  seen: number;
  yes: number;
  no: number;
}

export interface ApiSentMessageDetail extends ApiSentMessage {
  recipients: Array<{ id: string; name: string; hasAccount: boolean; seen: boolean; answer: MessageAnswer | null; recordedBy: string | null }>;
}

interface Audience extends Omit<ApiAudience, "count"> {
  userIds: string[];
}

/** Everybody a message can go to, per audience, without the sender. */
async function audiences(executor: DbExecutor, model: DayModel, senderId: string): Promise<Audience[]> {
  const participants = await executor
    .selectFrom("EventParticipant")
    .innerJoin("User", "User.id", "EventParticipant.userId")
    .select(["EventParticipant.id as id", "User.id as userId", "User.name as name", "EventParticipant.isVolunteer as isVolunteer"])
    .where("EventParticipant.eventId", "=", model.eventId)
    .where("EventParticipant.status", "!=", "WITHDRAWN")
    .execute();
  const roles = await executor
    .selectFrom("EventRole")
    .innerJoin("User", "User.id", "EventRole.userId")
    .select(["EventRole.role as role", "User.id as userId", "User.name as name"])
    .where("EventRole.eventId", "=", model.eventId)
    .execute();
  const entries = await executor
    .selectFrom("Entry")
    .innerJoin("Tournament", "Tournament.id", "Entry.tournamentId")
    .innerJoin("EventParticipant", "EventParticipant.id", "Entry.eventParticipantId")
    .select(["Entry.tournamentId as tournamentId", "Entry.userId as userId"])
    .where("Tournament.eventId", "=", model.eventId)
    .where("EventParticipant.status", "!=", "WITHDRAWN")
    .execute();
  const duties = await loadDuties(executor, model.phases.map((phase) => phase.id));
  const people = new Map([...participants, ...roles].map((person) => [person.userId, person.name] as const));
  const statusOf = (phaseId: string) => model.progress.phases.get(phaseId)!.status;

  const list: Audience[] = [
    { type: "EVERYONE", id: null, name: null, userIds: [...people.keys()] },
    { type: "VOLUNTEERS", id: null, name: null, userIds: [...participants.filter((person) => person.isVolunteer === 1), ...duties].map((person) => person.userId) },
    ...EVENT_ROLE_NAMES.map((role): Audience => ({ type: "ROLE", id: role, name: null, userIds: roles.filter((row) => row.role === role).map((row) => row.userId) })),
    ...DUTY_ROLES.map((role): Audience => ({ type: "ROLE", id: role, name: null, userIds: duties.filter((duty) => duty.role === role).map((duty) => duty.userId) })),
    ...model.arenas.map((arena): Audience => {
      const phases = model.phases.filter((phase) => phase.arena.id === arena.id && statusOf(phase.id) !== "DONE");
      const current = currentPhaseOf(model, phases);
      return {
        type: "ARENA", id: arena.id, name: arena.name,
        userIds: [...duties.filter((duty) => phases.some((phase) => phase.id === duty.phaseId)).map((duty) => duty.userId), ...(current ? fightersOf(current) : [])],
      };
    }),
    ...[...model.tournaments.values()].sort((a, b) => a.order - b.order).map((tournament): Audience => ({
      type: "TOURNAMENT", id: tournament.id, name: tournament.name, userIds: entries.filter((entry) => entry.tournamentId === tournament.id).map((entry) => entry.userId),
    })),
    ...[...people].sort(([, a], [, b]) => a.localeCompare(b)).map(([userId, name]): Audience => ({ type: "PERSON", id: userId, name, userIds: [userId] })),
  ];
  return list
    .map((audience) => ({ ...audience, userIds: [...new Set(audience.userIds)].filter((userId) => userId !== senderId) }))
    .filter((audience) => audience.userIds.length > 0);
}

async function sentMessages(executor: DbExecutor, eventId: string, messageId?: string): Promise<ApiSentMessage[]> {
  let query = executor
    .selectFrom("EventMessage")
    .leftJoin("User", "User.id", "EventMessage.byUserId")
    .leftJoin("EventMessageRecipient", "EventMessageRecipient.messageId", "EventMessage.id")
    .selectAll("EventMessage")
    .select([
      "User.name as byName",
      sql<number>`count("EventMessageRecipient"."id")`.as("total"),
      sql<number>`count("EventMessageRecipient"."seenAt")`.as("seen"),
      sql<number>`coalesce(sum("EventMessageRecipient"."answer" = 'YES'), 0)`.as("yes"),
      sql<number>`coalesce(sum("EventMessageRecipient"."answer" = 'NO'), 0)`.as("no"),
    ])
    .where("EventMessage.eventId", "=", eventId)
    .where("EventMessage.kind", "in", ["MESSAGE", "QUESTION"])
    .groupBy("EventMessage.id")
    .orderBy(sql`"EventMessage"."rowid"`, "desc");
  if (messageId !== undefined) query = query.where("EventMessage.id", "=", messageId);
  return (await query.execute()).map((row) => ({
    id: row.id,
    question: row.kind === "QUESTION",
    body: row.body ?? "",
    audience: { type: row.audienceType as AudienceType, id: row.audienceId, name: row.audienceName },
    byName: row.byName,
    at: row.createdAt,
    time: clockTime(Date.parse(row.createdAt)),
    total: row.total,
    seen: row.seen,
    yes: row.yes,
    no: row.no,
  }));
}

async function sentMessage(executor: DbExecutor, eventId: string, messageId: string): Promise<ApiSentMessageDetail> {
  const [message] = await sentMessages(executor, eventId, messageId);
  if (!message) throw new HttpError(404, "Message not found.");
  const recipients = await executor
    .selectFrom("EventMessageRecipient")
    .innerJoin("User", "User.id", "EventMessageRecipient.userId")
    .leftJoin("User as AnsweredBy", "AnsweredBy.id", "EventMessageRecipient.answeredByUserId")
    .selectAll("EventMessageRecipient")
    .select(["User.name as name", "User.passwordHash as passwordHash", "AnsweredBy.name as answeredByName"])
    .where("EventMessageRecipient.messageId", "=", messageId)
    .orderBy("User.name")
    .execute();
  return {
    ...message,
    recipients: recipients.map((row) => ({
      id: row.id,
      name: row.name,
      hasAccount: row.passwordHash !== null,
      seen: row.seenAt !== null,
      answer: row.answer,
      recordedBy: row.answeredByUserId !== null && row.answeredByUserId !== row.userId ? row.answeredByName : null,
    })),
  };
}

async function inbox(executor: DbExecutor, user: AccessUser): Promise<ApiInbox> {
  const { language } = await executor.selectFrom("User").select("language").where("id", "=", user.id).executeTakeFirstOrThrow();
  const rows = await executor
    .selectFrom("EventMessageRecipient")
    .innerJoin("EventMessage", "EventMessage.id", "EventMessageRecipient.messageId")
    .innerJoin("Event", "Event.id", "EventMessage.eventId")
    .leftJoin("User as Sender", "Sender.id", "EventMessage.byUserId")
    .leftJoin("User as AnsweredBy", "AnsweredBy.id", "EventMessageRecipient.answeredByUserId")
    .leftJoin("ScheduledAssignment", "ScheduledAssignment.id", "EventMessage.scheduledAssignmentId")
    .selectAll("EventMessageRecipient")
    .select([
      "EventMessage.kind as kind", "EventMessage.notice as notice", "EventMessage.body as body", "EventMessage.paramsJson as paramsJson",
      "EventMessage.createdAt as createdAt", "EventMessage.eventId as eventId", "EventMessage.scheduledAssignmentId as assignmentId",
      "Event.eventName as eventName", "Sender.name as senderName", "AnsweredBy.name as answeredByName", "ScheduledAssignment.userId as dutyUserId",
    ])
    .where("EventMessageRecipient.userId", "=", user.id)
    .where("Event.status", "in", [...DAY_STATUSES])
    .orderBy(sql`"EventMessageRecipient"."rowid"`, "desc")
    .limit(INBOX_LIMIT)
    .execute();
  // Asked again: only the newest request about a duty is shown (rows come newest first).
  const seenDuties = new Set<string>();
  const shown = rows.filter((row) => {
    if (row.assignmentId === null) return true;
    if (seenDuties.has(row.assignmentId)) return false;
    seenDuties.add(row.assignmentId);
    return true;
  });
  const active = shown.length > 0 || (await hasDayEvent(executor, user.id));
  return {
    active,
    unseen: shown.filter((row) => row.seenAt === null).length,
    messages: shown.map((row) => {
      const params: MessageParams = parseParams(row.paramsJson);
      return {
        id: row.id,
        eventId: row.eventId,
        eventName: row.eventName,
        kind: row.kind,
        notice: row.notice,
        ...messageText(language === "nl" ? "nl" : "en", { kind: row.kind, notice: row.notice, body: row.body, params, byName: row.senderName }),
        at: row.createdAt,
        time: clockTime(Date.parse(row.createdAt)),
        seen: row.seenAt !== null,
        answer: row.answer,
        canAnswer: row.kind === "QUESTION" || (row.kind === "DUTY_REQUEST" && row.dutyUserId === user.id),
        recordedBy: row.answeredByUserId !== null && row.answeredByUserId !== user.id ? row.answeredByName : null,
        arenaId: params.arenaId ?? null,
      };
    }),
  };
}

async function hasDayEvent(executor: DbExecutor, userId: string): Promise<boolean> {
  const inDay = <T extends "EventParticipant" | "EventRole" | "EventAdmin">(table: T) =>
    sql<{ found: number }>`SELECT 1 AS found FROM ${sql.table(table)} AS own JOIN "Event" ON "Event"."id" = own."eventId"
      WHERE own."userId" = ${userId} AND "Event"."status" IN ('PLANNED', 'CHECK_IN', 'LIVE')
      ${table === "EventParticipant" ? sql`AND own."status" <> 'WITHDRAWN'` : sql``} LIMIT 1`.execute(executor);
  for (const table of ["EventParticipant", "EventRole", "EventAdmin"] as const) if ((await inDay(table)).rows.length > 0) return true;
  return false;
}

export function registerMessageRoutes(app: FastifyInstance, database: Kysely<BackendDatabase>): void {
  app.get("/api/v1/me/event-messages", async (request): Promise<ApiInbox> => inbox(database, await requireUser(request, database)));

  app.post("/api/v1/me/event-messages/seen", async (request) => {
    const user = await requireUser(request, database);
    const { ids } = ensureObject(request.body, "Seen messages");
    if (!Array.isArray(ids) || ids.length > INBOX_LIMIT || !ids.every((id): id is string => typeof id === "string")) {
      throw new HttpError(400, `ids must be a list of at most ${INBOX_LIMIT} message ids.`);
    }
    if (ids.length > 0) {
      await database
        .updateTable("EventMessageRecipient")
        .set({ seenAt: app.now().toISOString() })
        .where("id", "in", ids)
        .where("userId", "=", user.id)
        .where("seenAt", "is", null)
        .execute();
    }
    return { ok: true };
  });

  app.post("/api/v1/me/event-messages/:id/answer", async (request): Promise<ApiInbox> => {
    const user = await requireUser(request, database);
    const answer = requireAnswer(ensureObject(request.body, "Answer").answer);
    const id = requirePathParam(request, "id");
    const now = app.now();
    const told = await database.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom("EventMessageRecipient")
        .innerJoin("EventMessage", "EventMessage.id", "EventMessageRecipient.messageId")
        .select(["EventMessage.eventId as eventId", "EventMessage.kind as kind", "EventMessage.byUserId as byUserId", "EventMessage.scheduledAssignmentId as assignmentId", "EventMessageRecipient.answer as answer"])
        .where("EventMessageRecipient.id", "=", id)
        .where("EventMessageRecipient.userId", "=", user.id)
        .executeTakeFirst();
      if (!row) throw new HttpError(404, "Message not found.");
      if (row.kind !== "QUESTION" && row.kind !== "DUTY_REQUEST") throw new HttpError(400, "This message is not a question.");
      await requireEventWritable(trx, row.eventId);
      const told: string[] = row.byUserId ? [row.byUserId] : [];
      if (row.kind === "DUTY_REQUEST") {
        const model = await loadDayModel(trx, row.eventId, now);
        const duty = (await loadDuties(trx, model.phases.map((phase) => phase.id))).find((candidate) => candidate.id === row.assignmentId);
        const current = duty && duty.userId === user.id ? (await loadDutyAnswers(trx, [duty])).get(duty.id)!.confirmation : null;
        if (!duty || !current || current.requestId !== id) {
          throw new HttpError(409, "This duty has changed; you no longer need to answer.", undefined, { reason: "DUTY_CHANGED" });
        }
        const phase = model.phases.find((candidate) => candidate.id === duty.phaseId)!;
        const progress = model.progress.phases.get(phase.id)!;
        if (progress.status === "DONE") throw new HttpError(409, "This phase is done.", undefined, { reason: "PHASE_DONE" });
        if (answer === "NO" && row.answer !== "NO") {
          const coordinators = (await coordinatorsOf(trx, row.eventId)).filter((userId) => userId !== user.id);
          await createEventMessage(trx, {
            eventId: row.eventId, kind: "NOTICE", notice: "DUTY_REFUSED", userIds: coordinators,
            params: { arenaId: phase.arena.id, arena: phase.arena.name, phase: `${phase.tournament.name} · ${phase.stage.name}`, time: clockTime(progress.expectedStart), role: duty.role, name: duty.name },
          }, now);
          told.push(...coordinators);
        }
      }
      await trx
        .updateTable("EventMessageRecipient")
        .set((eb) => ({ answer, answeredAt: now.toISOString(), answeredByUserId: user.id, seenAt: eb.fn.coalesce("seenAt", eb.val(now.toISOString())) }))
        .where("id", "=", id)
        .execute();
      return told;
    });
    nudgeUsers(told);
    return inbox(database, user);
  });

  // ---------- writing ----------

  async function sender(request: FastifyRequest): Promise<{ user: AccessUser; eventId: string }> {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    await requireCoordinator(database, eventId, user);
    return { user, eventId };
  }

  app.get("/api/v1/events/:id/day/audiences", async (request): Promise<{ audiences: ApiAudience[] }> => {
    const { user, eventId } = await sender(request);
    const list = await audiences(database, await loadDayModel(database, eventId, app.now()), user.id);
    return { audiences: list.map(({ userIds, ...audience }) => ({ ...audience, count: userIds.length })) };
  });

  app.get("/api/v1/events/:id/day/messages", async (request): Promise<{ messages: ApiSentMessage[] }> => {
    const { eventId } = await sender(request);
    return { messages: await sentMessages(database, eventId) };
  });

  app.get("/api/v1/events/:id/day/messages/:messageId", async (request): Promise<ApiSentMessageDetail> => {
    const { eventId } = await sender(request);
    return sentMessage(database, eventId, requirePathParam(request, "messageId"));
  });

  app.post("/api/v1/events/:id/day/messages", async (request): Promise<ApiSentMessageDetail> => {
    const { user, eventId } = await sender(request);
    const input = ensureObject(request.body, "Message");
    const body = typeof input.body === "string" ? input.body.trim() : "";
    if (body === "") throw new HttpError(400, "Write a message first.", undefined, { reason: "BODY_REQUIRED" });
    if (body.length > MAX_BODY) throw new HttpError(400, `The message is longer than ${MAX_BODY} characters.`);
    const wanted = ensureObject(input.audience, "Audience");
    const type = requireString(wanted.type, "Audience type");
    const id = wanted.id === undefined || wanted.id === null ? null : requireString(wanted.id, "Audience ID");
    const now = app.now();
    const { messageId, userIds } = await database.transaction().execute(async (trx) => {
      await requireEventWritable(trx, eventId);
      const event = await trx.selectFrom("Event").select("status").where("id", "=", eventId).executeTakeFirstOrThrow();
      if (event.status === "DRAFT") throw new HttpError(409, "Publish the event before sending messages.", undefined, { reason: "EVENT_DRAFT" });
      const audience = (await audiences(trx, await loadDayModel(trx, eventId, now), user.id)).find((option) => option.type === type && option.id === id);
      if (!audience) throw new HttpError(409, "Nobody would get this message.", undefined, { reason: "NO_RECIPIENTS" });
      const messageId = await createEventMessage(trx, {
        eventId, kind: input.question === true ? "QUESTION" : "MESSAGE", body, audience, byUserId: user.id, userIds: audience.userIds,
      }, now);
      return { messageId: messageId!, userIds: audience.userIds };
    });
    nudgeUsers(userIds);
    return sentMessage(database, eventId, messageId);
  });

  /** Records what somebody answered in person to a question. */
  app.post("/api/v1/events/:id/day/messages/:messageId/recipients/:recipientId/answer", async (request): Promise<ApiSentMessageDetail> => {
    const { user, eventId } = await sender(request);
    const answer = requireAnswer(ensureObject(request.body, "Answer").answer);
    const messageId = requirePathParam(request, "messageId");
    await requireEventWritable(database, eventId);
    const message = await sentMessage(database, eventId, messageId);
    if (!message.question) throw new HttpError(400, "This message is not a question.");
    const recipientId = requirePathParam(request, "recipientId");
    if (!message.recipients.some((recipient) => recipient.id === recipientId)) throw new HttpError(404, "Recipient not found.");
    await database
      .updateTable("EventMessageRecipient")
      .set({ answer, answeredAt: app.now().toISOString(), answeredByUserId: user.id })
      .where("id", "=", recipientId)
      .execute();
    return sentMessage(database, eventId, messageId);
  });
}
