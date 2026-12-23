import type { FastifyInstance } from "fastify";
import type { Kysely, Selectable } from "kysely";
import { requirePathParam, type AccessUser } from "../access-user.js";
import type { ApiEventParticipant, ParticipantPreferenceRole, RegistrationStatus } from "../api-types.js";
import { requireUser } from "../bouts/bout-routes.js";
import { toSqliteBoolean, type BackendDatabase, type DbExecutor } from "../db.js";
import { ensureObject, HttpError, requireBoolean, requireString } from "../http.js";
import { generateId } from "../read-model.js";
import { uniqueUsername } from "./usernames.js";
import { newLinkCode } from "./link-codes.js";
import { isEventTournamentAdmin } from "../tournaments/access.js";
import { isEventAdmin, requireEventAdmin } from "./access.js";
import { applyAssessedSkills, loadParticipantSkills, parseSkillLevelChanges } from "./event-skills.js";
import { matchIdsOfEntry, requireEventWritable, requireMatchesNotStarted } from "./event-guards.js";
import { removeUnstartedAssignments, undoWithdrawal, withdrawParticipant } from "./withdrawal.js";
import { syncLiveTournaments } from "../live/live-sync.js";

export type EventParticipantRow = Selectable<BackendDatabase["EventParticipant"]>;

/**
 * The person's event participant in this Event (spec 2026-12-08 section 3.6), created when missing: CONFIRMED, role
 * preferences copied from the User's defaults, a volunteer when the Event says all fighters are volunteers, and a
 * fresh single-use linking code (section 3.5c).
 */
export async function ensureEventParticipant(
  executor: DbExecutor,
  eventId: string,
  userId: string,
  now: string,
): Promise<EventParticipantRow> {
  const existing = await executor
    .selectFrom("EventParticipant")
    .selectAll()
    .where("eventId", "=", eventId)
    .where("userId", "=", userId)
    .executeTakeFirst();
  if (existing) return existing;

  const event = await executor.selectFrom("Event").select("allFightersAreVolunteers").where("id", "=", eventId).executeTakeFirst();
  if (!event) throw new HttpError(404, `Event "${eventId}" not found.`);
  const user = await executor
    .selectFrom("User")
    .select(["judgeVolunteer", "juryVolunteer", "tableVolunteer", "otherVolunteer"])
    .where("id", "=", userId)
    .executeTakeFirst();
  if (!user) throw new HttpError(404, `User "${userId}" not found.`);

  const id = generateId();
  await executor
    .insertInto("EventParticipant")
    .values({
      id,
      eventId,
      userId,
      status: "CONFIRMED",
      isVolunteer: event.allFightersAreVolunteers === 1 ? 1 : 0,
      judgeVolunteer: user.judgeVolunteer,
      juryVolunteer: user.juryVolunteer,
      tableVolunteer: user.tableVolunteer,
      otherVolunteer: user.otherVolunteer,
      createdAt: now,
      linkCode: newLinkCode(),
      linkCodeCreatedAt: now,
    })
    .execute();
  return executor.selectFrom("EventParticipant").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
}

/** Refuses (409 PARTICIPANT_WITHDRAWN) a new tournament entry for a participant who withdrew from the Event. */
export function requireParticipantNotWithdrawn(participant: EventParticipantRow): void {
  if (participant.status === "WITHDRAWN") {
    throw new HttpError(409, "This person has withdrawn from the event.", undefined, { reason: "PARTICIPANT_WITHDRAWN" });
  }
}

const PREFERENCE_COLUMNS = {
  JUDGE: "judgeVolunteer",
  JURY: "juryVolunteer",
  TABLE: "tableVolunteer",
  OTHER: "otherVolunteer",
} as const satisfies Record<ParticipantPreferenceRole, keyof EventParticipantRow>;
const PREFERENCE_ROLES = Object.keys(PREFERENCE_COLUMNS) as ParticipantPreferenceRole[];

async function requireParticipantRow(executor: DbExecutor, id: string): Promise<EventParticipantRow> {
  const participant = await executor.selectFrom("EventParticipant").selectAll().where("id", "=", id).executeTakeFirst();
  if (!participant) throw new HttpError(404, `Event participant "${id}" not found.`);
  return participant;
}

/**
 * Who may edit a participant's preferences, volunteering and assessed skills: an Event admin, or a
 * tournament admin of a tournament the participant has an entry in (plan 2026-12-09 decision 9). Otherwise 403.
 * Status changes and deletion stay Event-admin only; callers use the returned flag for that.
 */
export async function requireParticipantEditor(
  executor: DbExecutor,
  participant: EventParticipantRow,
  user: AccessUser,
): Promise<{ isEventAdmin: boolean }> {
  if (await isEventAdmin(executor, participant.eventId, user)) return { isEventAdmin: true };
  const entries = await executor.selectFrom("Entry").select("tournamentId").where("eventParticipantId", "=", participant.id).execute();
  for (const entry of entries) {
    if (await isEventTournamentAdmin(executor, entry.tournamentId, user)) return { isEventAdmin: false };
  }
  throw new HttpError(403, "Event admin or admin of one of the participant's tournaments required.");
}

/**
 * The API shape of the participants of one Event (all, or only the given ids), sorted by user name. The linking code,
 * link state and account state are only filled in for an Event admin (`withLink`).
 */
async function loadEventParticipants(
  executor: DbExecutor,
  eventId: string,
  withLink: boolean,
  onlyIds?: readonly string[],
): Promise<ApiEventParticipant[]> {
  if (onlyIds && onlyIds.length === 0) return [];
  let query = executor
    .selectFrom("EventParticipant")
    .innerJoin("User", "User.id", "EventParticipant.userId")
    .leftJoin("User as WithdrawnBy", "WithdrawnBy.id", "EventParticipant.withdrawnByUserId")
    .select([
      "EventParticipant.id as id",
      "EventParticipant.eventId as eventId",
      "EventParticipant.userId as userId",
      "EventParticipant.status as status",
      "EventParticipant.isVolunteer as isVolunteer",
      "EventParticipant.judgeVolunteer as judgeVolunteer",
      "EventParticipant.juryVolunteer as juryVolunteer",
      "EventParticipant.tableVolunteer as tableVolunteer",
      "EventParticipant.otherVolunteer as otherVolunteer",
      "EventParticipant.withdrawnAt as withdrawnAt",
      "EventParticipant.linkCode as linkCode",
      "EventParticipant.linkedAt as linkedAt",
      "EventParticipant.checkedInAt as checkedInAt",
      "User.passwordHash as passwordHash",
      "User.name as userName",
      "User.username as username",
      "User.clubId as clubId",
      "WithdrawnBy.id as withdrawnById",
      "WithdrawnBy.name as withdrawnByName",
    ])
    .where("EventParticipant.eventId", "=", eventId)
    .orderBy("User.name")
    .orderBy("User.username")
    .orderBy("EventParticipant.id");
  if (onlyIds) query = query.where("EventParticipant.id", "in", [...onlyIds]);
  const rows = await query.execute();
  if (rows.length === 0) return [];

  const entryRows = await executor
    .selectFrom("Entry")
    .innerJoin("Tournament", "Tournament.id", "Entry.tournamentId")
    .select(["Entry.id as id", "Entry.tournamentId as tournamentId", "Entry.seed as seed", "Entry.eventParticipantId as eventParticipantId"])
    .where("Entry.eventParticipantId", "in", rows.map((row) => row.id))
    .orderBy("Tournament.order")
    .orderBy("Entry.id")
    .execute();
  const skills = await loadParticipantSkills(executor, eventId, rows.map((row) => ({ id: row.id, userId: row.userId })));

  return rows.map((row) => ({
    id: row.id,
    eventId: row.eventId,
    userId: row.userId,
    user: { id: row.userId, name: row.userName, username: row.username, clubId: row.clubId },
    status: row.status as RegistrationStatus,
    isVolunteer: row.isVolunteer === 1,
    preferences: {
      JUDGE: row.judgeVolunteer === 1,
      JURY: row.juryVolunteer === 1,
      TABLE: row.tableVolunteer === 1,
      OTHER: row.otherVolunteer === 1,
    },
    entries: entryRows
      .filter((entry) => entry.eventParticipantId === row.id)
      .map((entry) => ({ id: entry.id, tournamentId: entry.tournamentId, seed: entry.seed })),
    skills: skills.get(row.id)!,
    withdrawnAt: row.withdrawnAt,
    withdrawnBy: row.withdrawnById && row.withdrawnByName !== null ? { id: row.withdrawnById, name: row.withdrawnByName } : null,
    linkCode: withLink ? row.linkCode : null,
    linkedAt: withLink ? row.linkedAt : null,
    hasAccount: withLink ? row.passwordHash !== null : null,
    checkedInAt: row.checkedInAt,
  }));
}

async function requireEventParticipantApi(executor: DbExecutor, eventId: string, id: string, withLink: boolean): Promise<ApiEventParticipant> {
  const [participant] = await loadEventParticipants(executor, eventId, withLink, [id]);
  if (!participant) throw new HttpError(404, `Event participant "${id}" not found.`);
  return participant;
}

function parseStringList(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) throw new HttpError(400, `${label} must be a list.`);
  return [...new Set(value.map((item) => requireString(item, label)))];
}

function parsePreferences(value: unknown): Array<[ParticipantPreferenceRole, boolean]> {
  const body = ensureObject(value, "Preferences");
  return Object.entries(body).map(([role, flag]) => {
    if (!PREFERENCE_ROLES.includes(role as ParticipantPreferenceRole)) {
      throw new HttpError(400, `Preference "${role}" must be one of ${PREFERENCE_ROLES.join(", ")}.`);
    }
    return [role as ParticipantPreferenceRole, requireBoolean(flag, `Preference ${role}`)];
  });
}

export function registerEventParticipantRoutes(app: FastifyInstance, database: Kysely<BackendDatabase>): void {
  app.get("/api/v1/events/:id/participants", async (request) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    if (await isEventAdmin(database, eventId, user)) {
      await requireEventAdmin(database, eventId, user);
      return loadEventParticipants(database, eventId, true);
    }
    // A tournament admin sees the participants who have an entry in one of their tournaments.
    const tournaments = await database.selectFrom("Tournament").select("id").where("eventId", "=", eventId).execute();
    const adminOf: string[] = [];
    for (const tournament of tournaments) {
      if (await isEventTournamentAdmin(database, tournament.id, user)) adminOf.push(tournament.id);
    }
    if (adminOf.length === 0) {
      await requireEventAdmin(database, eventId, user);
    }
    const visible = await database.selectFrom("Entry").select("eventParticipantId").where("tournamentId", "in", adminOf).execute();
    return loadEventParticipants(database, eventId, false, [...new Set(visible.map((row) => row.eventParticipantId))]);
  });

  app.post("/api/v1/events/:id/participants", async (request) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    await requireEventAdmin(database, eventId, user);
    await requireEventWritable(database, eventId);
    const body = ensureObject(request.body, "Participant");
    const userId = requireString(body.userId, "User ID");
    const isVolunteer = body.isVolunteer === undefined ? undefined : requireBoolean(body.isVolunteer, "Volunteer");
    const tournamentIds = body.tournamentIds === undefined ? [] : parseStringList(body.tournamentIds, "Tournament IDs");
    const preferences = body.preferences === undefined ? [] : parsePreferences(body.preferences);
    const assessedSkills = body.assessedSkills === undefined ? [] : parseSkillLevelChanges(body.assessedSkills, "Assessed skills");
    if (tournamentIds.length > 0) {
      const found = await database.selectFrom("Tournament").select("id").where("eventId", "=", eventId).where("id", "in", tournamentIds).execute();
      if (found.length !== tournamentIds.length) throw new HttpError(400, "Every tournament must belong to this event.");
    }

    const now = app.now().toISOString();
    const id = await database.transaction().execute(async (trx) => {
      const existing = await trx.selectFrom("EventParticipant").select("id").where("eventId", "=", eventId).where("userId", "=", userId).executeTakeFirst();
      if (existing) {
        throw new HttpError(409, "This person already takes part in the event.", undefined, { reason: "PARTICIPANT_EXISTS" });
      }
      const participant = await ensureEventParticipant(trx, eventId, userId, now);
      const changes: Partial<Pick<EventParticipantRow, "isVolunteer" | "judgeVolunteer" | "juryVolunteer" | "tableVolunteer" | "otherVolunteer">> = {};
      if (isVolunteer !== undefined) changes.isVolunteer = toSqliteBoolean(isVolunteer);
      for (const [role, flag] of preferences) changes[PREFERENCE_COLUMNS[role]] = toSqliteBoolean(flag);
      if (Object.keys(changes).length > 0) {
        await trx.updateTable("EventParticipant").set(changes).where("id", "=", participant.id).execute();
      }
      for (const tournamentId of tournamentIds) {
        await trx.insertInto("Entry").values({ id: generateId(), tournamentId, userId, eventParticipantId: participant.id, seed: null }).execute();
      }
      await applyAssessedSkills(trx, participant.id, assessedSkills, user.id, now);
      return participant.id;
    });
    return requireEventParticipantApi(database, eventId, id, true);
  });

  app.patch("/api/v1/event-participants/:id", async (request) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    const participant = await requireParticipantRow(database, id);
    const rights = await requireParticipantEditor(database, participant, user);
    await requireEventWritable(database, participant.eventId);
    const body = ensureObject(request.body, "Participant");

    const changes: Partial<Pick<EventParticipantRow, "status" | "isVolunteer" | "judgeVolunteer" | "juryVolunteer" | "tableVolunteer" | "otherVolunteer">> = {};
    // Withdrawal and its undo are Event-wide transitions with side effects (withdrawal.ts); other statuses are a plain set.
    let transition: "withdraw" | "undo" | null = null;
    if (body.status !== undefined) {
      if (!rights.isEventAdmin) throw new HttpError(403, "Event admin access required to change the status.");
      const status = requireString(body.status, "Status");
      if (status !== "REGISTERED" && status !== "CONFIRMED" && status !== "WITHDRAWN") {
        throw new HttpError(400, "Status must be REGISTERED, CONFIRMED or WITHDRAWN.");
      }
      if (status === "WITHDRAWN") {
        if (participant.status !== "WITHDRAWN") transition = "withdraw";
      } else {
        if (participant.status === "WITHDRAWN") transition = "undo";
        changes.status = status;
      }
    }
    if (body.isVolunteer !== undefined) {
      changes.isVolunteer = toSqliteBoolean(requireBoolean(body.isVolunteer, "Volunteer"));
    }
    if (body.preferences !== undefined) {
      for (const [role, flag] of parsePreferences(body.preferences)) {
        changes[PREFERENCE_COLUMNS[role]] = toSqliteBoolean(flag);
      }
    }
    const assessedSkills = body.assessedSkills === undefined ? [] : parseSkillLevelChanges(body.assessedSkills, "Assessed skills");
    // The person's name, with the same rights as preferences: Event admin or one of their tournaments' admins.
    let name: string | null = null;
    if (body.name !== undefined) {
      name = requireString(body.name, "Name").trim();
      if (name === "") throw new HttpError(400, "Name must not be empty.");
    }
    if (Object.keys(changes).length > 0 || assessedSkills.length > 0 || transition !== null || name !== null) {
      await database.transaction().execute(async (trx) => {
        const now = app.now().toISOString();
        if (transition === "withdraw") await withdrawParticipant(trx, id, user.id, now);
        if (transition === "undo") await undoWithdrawal(trx, id);
        if (Object.keys(changes).length > 0) {
          await trx.updateTable("EventParticipant").set(changes).where("id", "=", id).execute();
        }
        await applyAssessedSkills(trx, id, assessedSkills, user.id, now);
        if (name !== null) {
          // Somebody with an account keeps the username they sign in with; without one it follows the name.
          const person = await trx.selectFrom("User").select("passwordHash").where("id", "=", participant.userId).executeTakeFirstOrThrow();
          const username = person.passwordHash === null ? { username: await uniqueUsername(trx, name, participant.userId) } : {};
          await trx.updateTable("User").set({ name, ...username }).where("id", "=", participant.userId).execute();
        }
      });
      if (transition !== null) {
        // A withdrawal can give an opponent a walkover or bring in a replacement: put the next bouts on their rings now.
        const tournaments = await database.selectFrom("Tournament").select("id").where("eventId", "=", participant.eventId).execute();
        await syncLiveTournaments(database, tournaments.map((tournament) => tournament.id), app.now().toISOString());
      }
    }
    return requireEventParticipantApi(database, participant.eventId, id, rights.isEventAdmin);
  });

  // A new single-use linking code (plan 2026-12-20 decision 3): the old link stops working, the new one can be used once.
  app.post("/api/v1/event-participants/:id/link-code", async (request) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    const participant = await requireParticipantRow(database, id);
    await requireEventAdmin(database, participant.eventId, user);
    await requireEventWritable(database, participant.eventId);
    const linkCodeCreatedAt = app.now().toISOString();
    const linkCode = newLinkCode();
    await database.updateTable("EventParticipant").set({ linkCode, linkCodeCreatedAt, linkedAt: null }).where("id", "=", id).execute();
    return { linkCode, linkCodeCreatedAt, linkedAt: null };
  });

  app.delete("/api/v1/event-participants/:id", async (request, reply) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    const participant = await requireParticipantRow(database, id);
    await requireEventAdmin(database, participant.eventId, user);
    await requireEventWritable(database, participant.eventId);
    await database.transaction().execute(async (trx) => {
      const entries = await trx.selectFrom("Entry").select("id").where("eventParticipantId", "=", id).execute();
      const matchIds: string[] = [];
      for (const entry of entries) matchIds.push(...(await matchIdsOfEntry(trx, entry.id)));
      await requireMatchesNotStarted(trx, matchIds);
      // Their places in phases that have not started (pool places, official duties) go too; the pools regenerate.
      await removeUnstartedAssignments(trx, participant.eventId, participant.userId);
      await trx.deleteFrom("Entry").where("eventParticipantId", "=", id).execute();
      await trx.deleteFrom("EventParticipant").where("id", "=", id).execute();
    });
    reply.status(204).send();
  });
}
