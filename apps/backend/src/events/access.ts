import type { DbExecutor } from "../db.js";
import type { AccessUser } from "../access-user.js";
import { HttpError } from "../http.js";
import { isEventTournamentAdmin } from "../tournaments/access.js";

export async function isEventAdmin(
  executor: DbExecutor,
  eventId: string,
  user: AccessUser,
): Promise<boolean> {
  if (user.role === "SYSTEM_ADMIN") {
    return true;
  }
  const membership = await executor
    .selectFrom("EventAdmin")
    .select("userId")
    .where("eventId", "=", eventId)
    .where("userId", "=", user.id)
    .executeTakeFirst();
  return membership !== undefined;
}

export async function requireEventAdmin(
  executor: DbExecutor,
  eventId: string,
  user: AccessUser,
): Promise<void> {
  const event = await executor
    .selectFrom("Event")
    .select("id")
    .where("id", "=", eventId)
    .executeTakeFirst();
  if (!event) {
    throw new HttpError(404, "Event not found.");
  }
  if (!(await isEventAdmin(executor, eventId, user))) {
    throw new HttpError(403, "Event admin access required.");
  }
}

export async function requireEventOrTournamentAdmin(
  executor: DbExecutor,
  tournamentId: string,
  user: AccessUser,
): Promise<void> {
  const tournament = await executor
    .selectFrom("Tournament")
    .select(["id", "eventId"])
    .where("id", "=", tournamentId)
    .executeTakeFirst();
  if (!tournament) {
    throw new HttpError(404, "Tournament not found.");
  }
  if (
    !(await isEventAdmin(executor, tournament.eventId, user))
    && !(await isEventTournamentAdmin(executor, tournamentId, user))
  ) {
    throw new HttpError(403, "Event or tournament admin access required.");
  }
}

/**
 * Whether the person has a place in the Event on the day (plan 2026-12-21 phase 4, decision 1): a non-withdrawn
 * participant, anyone with an Event role, an Event admin, a tournament admin of one of its tournaments, or a system
 * admin.
 */
export async function hasEventDayAccess(executor: DbExecutor, eventId: string, user: AccessUser): Promise<boolean> {
  if (await isEventAdmin(executor, eventId, user)) return true;
  const participant = await executor
    .selectFrom("EventParticipant")
    .select("id")
    .where("eventId", "=", eventId)
    .where("userId", "=", user.id)
    .where("status", "!=", "WITHDRAWN")
    .executeTakeFirst();
  if (participant) return true;
  const role = await executor.selectFrom("EventRole").select("id").where("eventId", "=", eventId).where("userId", "=", user.id).executeTakeFirst();
  if (role) return true;
  const tournamentAdmin = await executor
    .selectFrom("TournamentAdmin")
    .innerJoin("Tournament", "Tournament.id", "TournamentAdmin.tournamentId")
    .select("TournamentAdmin.userId")
    .where("Tournament.eventId", "=", eventId)
    .where("TournamentAdmin.userId", "=", user.id)
    .executeTakeFirst();
  return tournamentAdmin !== undefined;
}

/** 404 for an unknown Event, 403 (reason NOT_IN_EVENT) for someone without a place in it (see `hasEventDayAccess`). */
export async function requireEventDayAccess(executor: DbExecutor, eventId: string, user: AccessUser): Promise<void> {
  const event = await executor.selectFrom("Event").select("id").where("id", "=", eventId).executeTakeFirst();
  if (!event) throw new HttpError(404, "Event not found.");
  if (!(await hasEventDayAccess(executor, eventId, user))) {
    throw new HttpError(403, "Only people taking part in this event can see how its day is going.", undefined, { reason: "NOT_IN_EVENT" });
  }
}
