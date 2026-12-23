import type { FastifyInstance } from "fastify";
import type { Kysely } from "kysely";
import { EVENT_ROLE_NAMES, type EventRoleName } from "../api-types.js";
import { requireUser } from "../bouts/bout-routes.js";
import type { BackendDatabase } from "../db.js";
import { formatTime } from "./event-facts.js";

/** Events that matter on the day: published, checking in or running (plan 2026-12-20 decision 7). */
const EVENT_DAY_STATUSES = ["PLANNED", "CHECK_IN", "LIVE"] as const;
/** A finished Event stays in the app this long after its date, for its results (plan 2026-12-23 phase 10 decision 13). */
const RESULTS_DAYS = 14;

export interface ApiEventDayRole {
  role: EventRoleName;
  /** Only for a head referee of one tournament; null = the whole Event. */
  tournamentId: string | null;
  tournamentName: string | null;
}

/** One Event in the signed-in person's event day, with what they do there. */
export interface ApiEventDayEvent {
  id: string;
  name: string;
  date: string | null;
  /** The Event's start time, `HH:MM`. */
  startTime: string;
  /** FINISHED: only its results and overviews are left. */
  status: (typeof EVENT_DAY_STATUSES)[number] | "FINISHED";
  venueName: string | null;
  /** Their event participant (not withdrawn), or null. */
  participantId: string | null;
  /** Has a tournament entry. */
  fights: boolean;
  /** Volunteers at the Event. */
  volunteers: boolean;
  /** Listed as Event admin (a system admin is not shown every Event). */
  isEventAdmin: boolean;
  roles: ApiEventDayRole[];
  /** Has a ringmaster (FACILITATOR) duty in one of the Event's scheduled phases (plan 2026-12-21 decision 9). */
  ringmaster: boolean;
}

export function registerEventDayRoutes(app: FastifyInstance, database: Kysely<BackendDatabase>): void {
  app.get("/api/v1/me/event-day", async (request): Promise<{ events: ApiEventDayEvent[] }> => {
    const user = await requireUser(request, database);

    const participants = await database
      .selectFrom("EventParticipant")
      .select(["id", "eventId", "isVolunteer"])
      .where("userId", "=", user.id)
      .where("status", "!=", "WITHDRAWN")
      .execute();
    const roles = await database
      .selectFrom("EventRole")
      .leftJoin("Tournament", "Tournament.id", "EventRole.tournamentId")
      .select(["EventRole.eventId as eventId", "EventRole.role as role", "EventRole.tournamentId as tournamentId", "Tournament.name as tournamentName", "Tournament.order as tournamentOrder"])
      .where("EventRole.userId", "=", user.id)
      .execute();
    const adminOf = new Set(
      (await database.selectFrom("EventAdmin").select("eventId").where("userId", "=", user.id).execute()).map((row) => row.eventId),
    );

    const resultsSince = new Date(app.now().getTime() - RESULTS_DAYS * 86_400_000).toISOString().slice(0, 10);
    const eventIds = [...new Set([...participants.map((row) => row.eventId), ...roles.map((row) => row.eventId), ...adminOf])];
    if (eventIds.length === 0) return { events: [] };
    const events = await database
      .selectFrom("Event")
      .select(["id", "eventName", "date", "startTimeMinutes", "status", "venueName"])
      .where("id", "in", eventIds)
      .where((eb) => eb.or([eb("status", "in", [...EVENT_DAY_STATUSES]), eb.and([eb("status", "=", "FINISHED"), eb("date", ">=", resultsSince)])]))
      .execute();
    if (events.length === 0) return { events: [] };

    const ringmasterOf = new Set(
      (await database
        .selectFrom("ScheduledAssignment")
        .innerJoin("ScheduledPhase", "ScheduledPhase.id", "ScheduledAssignment.scheduledPhaseId")
        .innerJoin("Stage", "Stage.id", "ScheduledPhase.stageId")
        .innerJoin("Tournament", "Tournament.id", "Stage.tournamentId")
        .select("Tournament.eventId as eventId")
        .where("ScheduledAssignment.userId", "=", user.id)
        .where("ScheduledAssignment.role", "=", "FACILITATOR")
        .where("Tournament.eventId", "in", events.map((event) => event.id))
        .execute()).map((row) => row.eventId),
    );
    const fighting = new Set(
      participants.length === 0
        ? []
        : (await database.selectFrom("Entry").select("eventParticipantId").where("eventParticipantId", "in", participants.map((row) => row.id)).execute())
          .map((row) => row.eventParticipantId),
    );

    events.sort((a, b) => Number(a.status === "FINISHED") - Number(b.status === "FINISHED") || (a.date ?? "9999").localeCompare(b.date ?? "9999") || a.startTimeMinutes - b.startTimeMinutes || a.eventName.localeCompare(b.eventName));
    return {
      events: events.map((event) => {
        const participant = participants.find((row) => row.eventId === event.id) ?? null;
        return {
          id: event.id,
          name: event.eventName,
          date: event.date,
          startTime: formatTime(event.startTimeMinutes),
          status: event.status as ApiEventDayEvent["status"],
          venueName: event.venueName,
          participantId: participant?.id ?? null,
          fights: participant !== null && fighting.has(participant.id),
          volunteers: participant?.isVolunteer === 1,
          isEventAdmin: adminOf.has(event.id),
          roles: roles
            .filter((role) => role.eventId === event.id)
            .sort((a, b) => EVENT_ROLE_NAMES.indexOf(a.role) - EVENT_ROLE_NAMES.indexOf(b.role) || (a.tournamentOrder ?? -1) - (b.tournamentOrder ?? -1))
            .map((role) => ({ role: role.role, tournamentId: role.tournamentId, tournamentName: role.tournamentName })),
          ringmaster: ringmasterOf.has(event.id),
        };
      }),
    };
  });
}
