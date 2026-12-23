import type { DbExecutor } from "../db.js";
import type { ApiDeskRights } from "../api-types.js";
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

/**
 * What a person may do at the check-in desk of an Event (plan 2026-12-21 phase 5 decision 5, spec 3.5c rights table).
 * Event admins (and system admins) may do everything. Check in and add at the door: head referee (any scope),
 * volunteer coordinator, check-in desk. Checks: gear checker, and head referees within their tournament(s).
 */
export interface DeskRights extends ApiDeskRights {
  /** The tournaments whose checks a head referee limited to tournaments may record; null = no limit. */
  checkTournamentIds: ReadonlySet<string> | null;
  withdrawScope: WithdrawScope;
}

/** Whom a person may withdraw as a no-show: everyone, or only people whose tournaments are all in the set. */
export type WithdrawScope = "ALL" | ReadonlySet<string>;

const NO_DESK_RIGHTS: DeskRights = { checkIn: false, checks: false, addAtDoor: false, checkTournamentIds: null, withdrawScope: new Set() };

export async function loadDeskRights(executor: DbExecutor, eventId: string, user: AccessUser): Promise<DeskRights> {
  if (await isEventAdmin(executor, eventId, user)) {
    return { checkIn: true, checks: true, addAtDoor: true, checkTournamentIds: null, withdrawScope: "ALL" };
  }
  const roles = await executor.selectFrom("EventRole").select(["role", "tournamentId"]).where("eventId", "=", eventId).where("userId", "=", user.id).execute();
  if (roles.length === 0) return NO_DESK_RIGHTS;
  const has = (name: string) => roles.some((role) => role.role === name);
  const desk = has("HEAD_REFEREE") || has("VOLUNTEER_COORDINATOR") || has("CHECK_IN_DESK");
  const checks = has("GEAR_CHECKER") || has("HEAD_REFEREE");
  const unlimited = has("GEAR_CHECKER") || roles.some((role) => role.role === "HEAD_REFEREE" && role.tournamentId === null);
  const refereeTournaments = roles.filter((role) => role.role === "HEAD_REFEREE" && role.tournamentId !== null).map((role) => role.tournamentId!);
  return {
    checkIn: desk,
    addAtDoor: desk,
    checks,
    checkTournamentIds: checks && !unlimited ? new Set(refereeTournaments) : null,
    withdrawScope: roles.some((role) => role.role === "HEAD_REFEREE" && role.tournamentId === null) ? "ALL" : new Set(refereeTournaments),
  };
}

/** Whether a person fighting in these tournaments may be withdrawn (plan 2026-12-23 phase 7 decision 1). */
export function mayWithdraw(rights: DeskRights, tournamentIds: readonly string[]): boolean {
  const scope = rights.withdrawScope;
  return scope === "ALL" || (tournamentIds.length > 0 && tournamentIds.every((id) => scope.has(id)));
}

/**
 * Whether the rights allow recording a check that concerns these tournaments: the tile's tournament, or for the
 * Event-wide Gear tile the tournaments the person fights in.
 */
export function mayRecordCheck(rights: DeskRights, tournamentIds: readonly string[]): boolean {
  if (!rights.checks) return false;
  if (rights.checkTournamentIds === null) return true;
  return tournamentIds.some((id) => rights.checkTournamentIds!.has(id));
}

export async function canCheckIn(executor: DbExecutor, eventId: string, user: AccessUser): Promise<boolean> {
  return (await loadDeskRights(executor, eventId, user)).checkIn;
}

export async function canAddAtDoor(executor: DbExecutor, eventId: string, user: AccessUser): Promise<boolean> {
  return (await loadDeskRights(executor, eventId, user)).addAtDoor;
}

/** Without `tournamentIds`: may record any check at all; with them, see `mayRecordCheck`. */
export async function canRecordChecks(executor: DbExecutor, eventId: string, user: AccessUser, tournamentIds?: readonly string[]): Promise<boolean> {
  const rights = await loadDeskRights(executor, eventId, user);
  return tournamentIds === undefined ? rights.checks : mayRecordCheck(rights, tournamentIds);
}
