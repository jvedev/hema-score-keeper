import type { FastifyInstance } from "fastify";
import type { Kysely } from "kysely";
import { requirePathParam, type AccessUser } from "../access-user.js";
import type {
  ApiCheckTile,
  ApiCheckTileKey,
  ApiDesk,
  ApiDeskParticipant,
  ApiDoorParticipantResult,
  ApiPoolNotices,
  CheckKind,
  CheckResult,
  EventStatus,
  RegistrationStatus,
} from "../api-types.js";
import { requireUser } from "../bouts/bout-routes.js";
import { toSqliteBoolean, type BackendDatabase, type DbExecutor } from "../db.js";
import { ensureObject, HttpError, requireBoolean, requireString } from "../http.js";
import { generateId } from "../read-model.js";
import { loadDeskRights, mayRecordCheck, mayWithdraw, requireEventAdmin, type DeskRights } from "./access.js";
import { tileKey, tilesFor, type TileTournament } from "./check-tiles.js";
import { matchIdsOfStage, matchIdsOfTournament } from "./event-guards.js";
import { ensureEventParticipant } from "./event-participants.js";
import { startedMatchIds } from "./withdrawal.js";

/**
 * Check-in, protection and weapon checks and adding participants at the door (spec 2026-12-08 sections 3.5c and 3.8,
 * plan 2026-12-21 phase 5 decisions 2–10). Every check-in and check records who and when.
 */

const OPEN_STATUSES: readonly EventStatus[] = ["CHECK_IN", "LIVE"];

function isOpen(status: EventStatus): boolean {
  return OPEN_STATUSES.includes(status);
}

/** Refuses (409 CHECK_IN_CLOSED) unless the Event is in CHECK_IN or LIVE (decision 2). */
function requireOpen(status: EventStatus): void {
  if (!isOpen(status)) {
    throw new HttpError(409, "Check-in is open only while the event is checking in or live.", undefined, { reason: "CHECK_IN_CLOSED" });
  }
}

async function requireEvent(executor: DbExecutor, eventId: string) {
  const event = await executor.selectFrom("Event").selectAll().where("id", "=", eventId).executeTakeFirst();
  if (!event) throw new HttpError(404, "Event not found.");
  return event;
}

async function requireParticipant(executor: DbExecutor, id: string) {
  const participant = await executor.selectFrom("EventParticipant").selectAll().where("id", "=", id).executeTakeFirst();
  if (!participant) throw new HttpError(404, `Event participant "${id}" not found.`);
  return participant;
}

/** 403 (reason NO_DESK_ACCESS) unless `allowed`. */
function requireRight(allowed: boolean, message: string): void {
  if (!allowed) throw new HttpError(403, message, undefined, { reason: "NO_DESK_ACCESS" });
}

/** Whether any match of the tournament has started (PENDING live bouts do not count): it then closes for door adds. */
async function tournamentHasStarted(executor: DbExecutor, tournamentId: string): Promise<boolean> {
  return (await startedMatchIds(executor, await matchIdsOfTournament(executor, tournamentId))).size > 0;
}

/**
 * The tournaments a participant can be added to at the door now (decision 6): the Event switch is on, the tournament's
 * switch is on and none of its matches has started (its pool stage comes first). Empty while the desk is closed.
 */
async function loadDoorTournaments(executor: DbExecutor, eventId: string): Promise<Array<{ id: string; name: string }>> {
  const event = await requireEvent(executor, eventId);
  if (event.doorAddsAllowed !== 1 || !isOpen(event.status)) return [];
  const tournaments = await executor
    .selectFrom("Tournament")
    .select(["id", "name"])
    .where("eventId", "=", eventId)
    .where("doorAddsAllowed", "=", 1)
    .orderBy("order")
    .orderBy("name")
    .execute();
  const open: Array<{ id: string; name: string }> = [];
  for (const tournament of tournaments) {
    if (!(await tournamentHasStarted(executor, tournament.id))) open.push(tournament);
  }
  return open;
}

/** The Event's tournaments with what they check, in order. */
async function loadTileTournaments(executor: DbExecutor, eventId: string): Promise<Map<string, TileTournament>> {
  const tournaments = await executor
    .selectFrom("Tournament")
    .select(["id", "name", "protectionCheck"])
    .where("eventId", "=", eventId)
    .orderBy("order")
    .orderBy("name")
    .execute();
  const weapons = tournaments.length === 0
    ? []
    : await executor
      .selectFrom("TournamentWeapon")
      .select(["id", "tournamentId", "name"])
      .where("tournamentId", "in", tournaments.map((tournament) => tournament.id))
      .orderBy("order")
      .orderBy("name")
      .execute();
  return new Map(tournaments.map((tournament) => [tournament.id, {
    id: tournament.id,
    name: tournament.name,
    protectionCheck: tournament.protectionCheck === 1,
    weapons: weapons.filter((weapon) => weapon.tournamentId === tournament.id).map(({ id, name }) => ({ id, name })),
  }] as const));
}

/** The desk's view of the Event's participants (all, or the given ids), sorted by name. */
async function loadDeskParticipants(
  executor: DbExecutor,
  eventId: string,
  rights: DeskRights,
  onlyIds?: readonly string[],
): Promise<ApiDeskParticipant[]> {
  if (onlyIds && onlyIds.length === 0) return [];
  const event = await requireEvent(executor, eventId);
  let query = executor
    .selectFrom("EventParticipant")
    .innerJoin("User", "User.id", "EventParticipant.userId")
    .leftJoin("Club", "Club.id", "User.clubId")
    .leftJoin("User as CheckedInBy", "CheckedInBy.id", "EventParticipant.checkedInByUserId")
    .select([
      "EventParticipant.id as id",
      "EventParticipant.userId as userId",
      "EventParticipant.status as status",
      "EventParticipant.isVolunteer as isVolunteer",
      "EventParticipant.checkedInAt as checkedInAt",
      "User.name as name",
      "User.username as username",
      "Club.id as clubId",
      "Club.name as clubName",
      "CheckedInBy.id as checkedInById",
      "CheckedInBy.name as checkedInByName",
    ])
    .where("EventParticipant.eventId", "=", eventId)
    .orderBy("User.name")
    .orderBy("User.username")
    .orderBy("EventParticipant.id");
  if (onlyIds) query = query.where("EventParticipant.id", "in", [...onlyIds]);
  const rows = await query.execute();
  if (rows.length === 0) return [];
  const participantIds = rows.map((row) => row.id);

  const tournaments = await loadTileTournaments(executor, eventId);
  const tournamentOrder = [...tournaments.keys()];
  const entries = await executor
    .selectFrom("Entry")
    .select(["eventParticipantId", "tournamentId"])
    .where("eventParticipantId", "in", participantIds)
    .execute();
  const checks = await executor
    .selectFrom("ParticipantCheck")
    .leftJoin("User", "User.id", "ParticipantCheck.checkedByUserId")
    .selectAll("ParticipantCheck")
    .select(["User.name as checkedByName"])
    .where("ParticipantCheck.eventParticipantId", "in", participantIds)
    .execute();

  return rows.map((row) => {
    const fightsIn = entries
      .filter((entry) => entry.eventParticipantId === row.id)
      .map((entry) => entry.tournamentId)
      .sort((a, b) => tournamentOrder.indexOf(a) - tournamentOrder.indexOf(b))
      .map((id) => tournaments.get(id))
      .filter((tournament): tournament is TileTournament => tournament !== undefined);
    const fightsInIds = fightsIn.map((tournament) => tournament.id);
    const stored = new Map(checks.filter((check) => check.eventParticipantId === row.id).map((check) => [tileKey(check), check] as const));
    const tiles = tilesFor(event.protectionCheckMode, fightsIn).map((tile): ApiCheckTile => {
      const check = stored.get(tileKey(tile));
      return {
        ...tile,
        state: check?.result ?? "NONE",
        note: check?.note ?? null,
        checkedAt: check?.checkedAt ?? null,
        checkedBy: check && check.checkedByUserId !== null && check.checkedByName !== null ? { id: check.checkedByUserId, name: check.checkedByName } : null,
        editable: mayRecordCheck(rights, tile.tournamentId === null ? fightsInIds : [tile.tournamentId]),
      };
    });
    return {
      id: row.id,
      userId: row.userId,
      name: row.name,
      username: row.username,
      club: row.clubId !== null && row.clubName !== null ? { id: row.clubId, name: row.clubName } : null,
      status: row.status as RegistrationStatus,
      isVolunteer: row.isVolunteer === 1,
      checkedInAt: row.checkedInAt,
      checkedInBy: row.checkedInById !== null && row.checkedInByName !== null ? { id: row.checkedInById, name: row.checkedInByName } : null,
      tournaments: fightsIn.map(({ id, name }) => ({ id, name })),
      tiles,
      mayWithdraw: mayWithdraw(rights, entries.filter((entry) => entry.eventParticipantId === row.id).map((entry) => entry.tournamentId)),
    };
  });
}

async function requireDeskParticipant(executor: DbExecutor, eventId: string, id: string, rights: DeskRights): Promise<ApiDeskParticipant> {
  const [participant] = await loadDeskParticipants(executor, eventId, rights, [id]);
  if (!participant) throw new HttpError(404, `Event participant "${id}" not found.`);
  return participant;
}

export async function loadDesk(executor: DbExecutor, eventId: string, user: AccessUser): Promise<ApiDesk> {
  const event = await requireEvent(executor, eventId);
  const rights = await loadDeskRights(executor, eventId, user);
  const participants = await loadDeskParticipants(executor, eventId, rights);
  const active = participants.filter((participant) => participant.status !== "WITHDRAWN");
  return {
    event: {
      id: event.id,
      name: event.eventName,
      status: event.status,
      doorAddsAllowed: event.doorAddsAllowed === 1,
      protectionCheckMode: event.protectionCheckMode,
    },
    open: isOpen(event.status),
    rights: { checkIn: rights.checkIn, checks: rights.checks, addAtDoor: rights.addAtDoor },
    counts: {
      checkedIn: active.filter((participant) => participant.checkedInAt !== null).length,
      total: active.length,
      checksOpen: active.filter((participant) => participant.tiles.some((tile) => tile.state === "NONE")).length,
    },
    doorTournaments: rights.addAtDoor ? await loadDoorTournaments(executor, eventId) : [],
    participants,
  };
}

function parseTileKey(value: unknown): { kind: CheckKind; tournamentId: string | null; weaponId: string | null } {
  const body = ensureObject(value ?? {}, "Check");
  const kind = requireString(body.kind, "Check kind");
  if (kind !== "PROTECTION" && kind !== "WEAPON") throw new HttpError(400, "Check kind must be PROTECTION or WEAPON.");
  const optionalId = (raw: unknown, label: string) => (raw === undefined || raw === null || raw === "" ? null : requireString(raw, label));
  return { kind, tournamentId: optionalId(body.tournamentId, "Tournament ID"), weaponId: optionalId(body.weaponId, "Weapon ID") };
}

/** The participant's tile for the key (409 CHECK_NOT_APPLICABLE when the person has no such tile now). */
function requireTile(participant: ApiDeskParticipant, key: ApiCheckTileKey): ApiCheckTile {
  const tile = participant.tiles.find((candidate) =>
    candidate.kind === key.kind
    && candidate.weaponId === key.weaponId
    // A weapon names its tournament; the caller need not repeat it.
    && (key.kind === "WEAPON" ? key.tournamentId === null || candidate.tournamentId === key.tournamentId : candidate.tournamentId === key.tournamentId));
  if (!tile) throw new HttpError(409, "This check does not apply to this person.", undefined, { reason: "CHECK_NOT_APPLICABLE" });
  return tile;
}

function requireNotWithdrawn(status: string): void {
  if (status === "WITHDRAWN") {
    throw new HttpError(409, "This person has withdrawn from the event.", undefined, { reason: "PARTICIPANT_WITHDRAWN" });
  }
}

/** A username from the name, made unique with a number ("Ann Smith", "Ann Smith 2", ...). */
async function uniqueUsername(executor: DbExecutor, name: string): Promise<string> {
  for (let number = 1; ; number += 1) {
    const candidate = number === 1 ? name : `${name} ${number}`;
    const holder = await executor.selectFrom("User").select("id").where("username", "=", candidate).executeTakeFirst();
    if (!holder) return candidate;
  }
}

/**
 * Checked-in fighters (not withdrawn) with an entry in a tournament whose pools already have fighters assigned, but
 * who are in none of its pools (decision 7). Tournaments whose pools have started are left out: they can no longer
 * be re-assigned.
 */
export async function loadPoolNotices(executor: DbExecutor, eventId: string): Promise<ApiPoolNotices> {
  const tournaments = await executor.selectFrom("Tournament").select(["id", "name"]).where("eventId", "=", eventId).orderBy("order").orderBy("name").execute();
  const result: ApiPoolNotices = { tournaments: [] };
  for (const tournament of tournaments) {
    const poolStages = await executor.selectFrom("Stage").select("id").where("tournamentId", "=", tournament.id).where("type", "=", "POOL").execute();
    if (poolStages.length === 0) continue;
    const stageIds = poolStages.map((stage) => stage.id);
    const assigned = await executor
      .selectFrom("ScheduledAssignment")
      .innerJoin("ScheduledPhase", "ScheduledPhase.id", "ScheduledAssignment.scheduledPhaseId")
      .select("ScheduledAssignment.userId as userId")
      .where("ScheduledPhase.stageId", "in", stageIds)
      .where("ScheduledAssignment.role", "=", "FIGHTER")
      .execute();
    if (assigned.length === 0) continue;
    const poolMatchIds: string[] = [];
    for (const stageId of stageIds) poolMatchIds.push(...(await matchIdsOfStage(executor, stageId)));
    if ((await startedMatchIds(executor, poolMatchIds)).size > 0) continue;
    const inPool = new Set(assigned.map((row) => row.userId));
    const fighters = await executor
      .selectFrom("Entry")
      .innerJoin("EventParticipant", "EventParticipant.id", "Entry.eventParticipantId")
      .innerJoin("User", "User.id", "Entry.userId")
      .select(["EventParticipant.id as participantId", "User.id as userId", "User.name as name"])
      .where("Entry.tournamentId", "=", tournament.id)
      .where("EventParticipant.status", "!=", "WITHDRAWN")
      .where("EventParticipant.checkedInAt", "is not", null)
      .orderBy("User.name")
      .orderBy("User.username")
      .execute();
    const missing = fighters.filter((fighter) => !inPool.has(fighter.userId));
    if (missing.length > 0) result.tournaments.push({ tournamentId: tournament.id, tournamentName: tournament.name, fighters: missing });
  }
  return result;
}

export function registerCheckInRoutes(app: FastifyInstance, database: Kysely<BackendDatabase>): void {
  app.get("/api/v1/events/:id/desk", async (request) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    await requireEvent(database, eventId);
    const rights = await loadDeskRights(database, eventId, user);
    requireRight(rights.checkIn || rights.checks || rights.addAtDoor, "Only the check-in desk, gear checkers, head referees, the volunteer coordinator and Event admins can open the desk.");
    return loadDesk(database, eventId, user);
  });

  app.post("/api/v1/event-participants/:id/check-in", async (request) => {
    const user = await requireUser(request, database);
    const participant = await requireParticipant(database, requirePathParam(request, "id"));
    const event = await requireEvent(database, participant.eventId);
    const rights = await loadDeskRights(database, participant.eventId, user);
    requireRight(rights.checkIn, "You cannot check people in at this event.");
    requireOpen(event.status);
    requireNotWithdrawn(participant.status);
    // Checking in twice keeps the first who and when.
    if (participant.checkedInAt === null) {
      await database
        .updateTable("EventParticipant")
        .set({ checkedInAt: app.now().toISOString(), checkedInByUserId: user.id })
        .where("id", "=", participant.id)
        .where("checkedInAt", "is", null)
        .execute();
    }
    return requireDeskParticipant(database, participant.eventId, participant.id, rights);
  });

  app.delete("/api/v1/event-participants/:id/check-in", async (request) => {
    const user = await requireUser(request, database);
    const participant = await requireParticipant(database, requirePathParam(request, "id"));
    const event = await requireEvent(database, participant.eventId);
    const rights = await loadDeskRights(database, participant.eventId, user);
    requireRight(rights.checkIn, "You cannot check people in at this event.");
    requireOpen(event.status);
    await database.updateTable("EventParticipant").set({ checkedInAt: null, checkedInByUserId: null }).where("id", "=", participant.id).execute();
    return requireDeskParticipant(database, participant.eventId, participant.id, rights);
  });

  // Records one tile (decision 3): a new result overwrites the old one with the new who and when.
  app.put("/api/v1/event-participants/:id/checks", async (request) => {
    const user = await requireUser(request, database);
    const participantRow = await requireParticipant(database, requirePathParam(request, "id"));
    const event = await requireEvent(database, participantRow.eventId);
    const rights = await loadDeskRights(database, participantRow.eventId, user);
    requireRight(rights.checks, "You cannot record checks at this event.");
    requireOpen(event.status);
    requireNotWithdrawn(participantRow.status);
    const body = ensureObject(request.body, "Check");
    const key = parseTileKey(body);
    const result = requireString(body.result, "Result");
    if (result !== "PASSED" && result !== "FAILED") throw new HttpError(400, "Result must be PASSED or FAILED.");
    const note = body.note === undefined || body.note === null ? null : requireString(body.note, "Note", { allowEmpty: true }) || null;
    const participant = await requireDeskParticipant(database, participantRow.eventId, participantRow.id, rights);
    const tile = requireTile(participant, key);
    requireRight(tile.editable, "You can record checks only for your own tournament(s).");

    const values = { result: result as CheckResult, note, checkedAt: app.now().toISOString(), checkedByUserId: user.id };
    await database.transaction().execute(async (trx) => {
      const existing = await findCheck(trx, participant.id, tile);
      if (existing) {
        await trx.updateTable("ParticipantCheck").set(values).where("id", "=", existing.id).execute();
      } else {
        await trx
          .insertInto("ParticipantCheck")
          .values({ id: generateId(), eventParticipantId: participant.id, kind: tile.kind, tournamentId: tile.tournamentId, weaponId: tile.weaponId, ...values })
          .execute();
      }
    });
    return requireDeskParticipant(database, participantRow.eventId, participant.id, rights);
  });

  // Back to grey (not checked). The tile key comes in the body or the query string.
  app.delete("/api/v1/event-participants/:id/checks", async (request) => {
    const user = await requireUser(request, database);
    const participantRow = await requireParticipant(database, requirePathParam(request, "id"));
    const event = await requireEvent(database, participantRow.eventId);
    const rights = await loadDeskRights(database, participantRow.eventId, user);
    requireRight(rights.checks, "You cannot record checks at this event.");
    requireOpen(event.status);
    const key = parseTileKey(request.body ?? request.query);
    const participant = await requireDeskParticipant(database, participantRow.eventId, participantRow.id, rights);
    const tile = requireTile(participant, key);
    requireRight(tile.editable, "You can record checks only for your own tournament(s).");
    const existing = await findCheck(database, participant.id, tile);
    if (existing) await database.deleteFrom("ParticipantCheck").where("id", "=", existing.id).execute();
    return requireDeskParticipant(database, participantRow.eventId, participant.id, rights);
  });

  // Adds a person at the door (decision 6): a new person (name, club) or an existing one not yet in the Event, with
  // entries and the volunteer flag, checked in at once; returns the linking code.
  app.post("/api/v1/events/:id/door-participants", async (request): Promise<ApiDoorParticipantResult> => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    const event = await requireEvent(database, eventId);
    const rights = await loadDeskRights(database, eventId, user);
    requireRight(rights.addAtDoor, "You cannot add participants at this event.");
    requireOpen(event.status);
    if (event.doorAddsAllowed !== 1) {
      throw new HttpError(409, "This event does not allow adding participants at the door.", undefined, { reason: "DOOR_ADDS_CLOSED" });
    }
    const body = ensureObject(request.body, "Participant");
    const existingUserId = body.userId === undefined || body.userId === null ? null : requireString(body.userId, "User ID");
    const name = existingUserId === null ? requireString(body.name, "Name") : null;
    const clubId = body.clubId === undefined || body.clubId === null || body.clubId === "" ? null : requireString(body.clubId, "Club ID");
    // Without a choice, the Event's "all fighters are volunteers" default applies (as for any new participant).
    const isVolunteer = body.isVolunteer === undefined ? undefined : requireBoolean(body.isVolunteer, "Volunteer");
    if (!Array.isArray(body.tournamentIds)) throw new HttpError(400, "Tournament IDs must be a list.");
    const tournamentIds = [...new Set(body.tournamentIds.map((id) => requireString(id, "Tournament ID")))];
    if (tournamentIds.length === 0 && isVolunteer !== true) throw new HttpError(400, "Choose a tournament or add the person as a volunteer.");

    const now = app.now().toISOString();
    const result = await database.transaction().execute(async (trx) => {
      if (tournamentIds.length > 0) {
        const found = await trx.selectFrom("Tournament").select("id").where("eventId", "=", eventId).where("id", "in", tournamentIds).execute();
        if (found.length !== tournamentIds.length) throw new HttpError(400, "Every tournament must belong to this event.");
        const open = new Set((await loadDoorTournaments(trx, eventId)).map((tournament) => tournament.id));
        if (tournamentIds.some((id) => !open.has(id))) {
          throw new HttpError(409, "A chosen tournament no longer takes participants at the door.", undefined, { reason: "TOURNAMENT_CLOSED_FOR_DOOR" });
        }
      }
      if (clubId !== null) {
        const club = await trx.selectFrom("Club").select("id").where("id", "=", clubId).executeTakeFirst();
        if (!club) throw new HttpError(400, "Unknown club.");
      }

      let userId: string;
      if (existingUserId !== null) {
        const person = await trx.selectFrom("User").select("id").where("id", "=", existingUserId).executeTakeFirst();
        if (!person) throw new HttpError(404, "Person not found.");
        const already = await trx.selectFrom("EventParticipant").select("id").where("eventId", "=", eventId).where("userId", "=", existingUserId).executeTakeFirst();
        if (already) throw new HttpError(409, "This person already takes part in the event.", undefined, { reason: "PARTICIPANT_EXISTS" });
        userId = existingUserId;
      } else {
        userId = generateId();
        await trx.insertInto("User").values({
          id: userId,
          clubId,
          name: name!,
          username: await uniqueUsername(trx, name!),
          passwordHash: null,
          emailHash: null,
          role: "USER",
          status: "ACTIVE",
          judgeVolunteer: 0,
          juryVolunteer: 0,
          tableVolunteer: 0,
          otherVolunteer: 0,
        }).execute();
      }

      const participant = await ensureEventParticipant(trx, eventId, userId, now);
      await trx
        .updateTable("EventParticipant")
        .set({ ...(isVolunteer === undefined ? {} : { isVolunteer: toSqliteBoolean(isVolunteer) }), checkedInAt: now, checkedInByUserId: user.id })
        .where("id", "=", participant.id)
        .execute();
      for (const tournamentId of tournamentIds) {
        await trx.insertInto("Entry").values({ id: generateId(), tournamentId, userId, eventParticipantId: participant.id, seed: null }).execute();
      }
      return { participantId: participant.id, linkCode: participant.linkCode };
    });
    return {
      participant: await requireDeskParticipant(database, eventId, result.participantId, rights),
      linkCode: result.linkCode,
    };
  });

  app.get("/api/v1/events/:id/pool-notices", async (request) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    await requireEventAdmin(database, eventId, user);
    return loadPoolNotices(database, eventId);
  });
}

async function findCheck(executor: DbExecutor, participantId: string, tile: ApiCheckTileKey) {
  let query = executor
    .selectFrom("ParticipantCheck")
    .select("id")
    .where("eventParticipantId", "=", participantId)
    .where("kind", "=", tile.kind);
  query = tile.kind === "WEAPON"
    ? query.where("weaponId", "=", tile.weaponId)
    : tile.tournamentId === null
      ? query.where("tournamentId", "is", null)
      : query.where("tournamentId", "=", tile.tournamentId);
  return query.executeTakeFirst();
}
