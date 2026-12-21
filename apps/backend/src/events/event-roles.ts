import type { FastifyInstance } from "fastify";
import type { Kysely, Selectable } from "kysely";
import { requirePathParam } from "../access-user.js";
import { EVENT_ROLE_NAMES, type ApiEventRole, type EventRoleName } from "../api-types.js";
import { requireUser } from "../bouts/bout-routes.js";
import type { BackendDatabase, DbExecutor } from "../db.js";
import { ensureObject, HttpError, isSqliteConstraintError, requireString } from "../http.js";
import { generateId } from "../read-model.js";
import { requireEventAdmin } from "./access.js";
import { requireEventWritable } from "./event-guards.js";

export type EventRoleRow = Selectable<BackendDatabase["EventRole"]>;

function roleRank(role: EventRoleName): number {
  return EVENT_ROLE_NAMES.indexOf(role);
}

/** A person's roles in one Event (plan 2026-12-20 decision 1), in role order; Event admin is not one of them. */
export async function loadEventRoles(executor: DbExecutor, eventId: string, userId: string): Promise<EventRoleRow[]> {
  const rows = await executor
    .selectFrom("EventRole")
    .leftJoin("Tournament", "Tournament.id", "EventRole.tournamentId")
    .selectAll("EventRole")
    .select("Tournament.order as tournamentOrder")
    .where("EventRole.eventId", "=", eventId)
    .where("EventRole.userId", "=", userId)
    .execute();
  return rows
    .sort((a, b) => roleRank(a.role) - roleRank(b.role) || (a.tournamentOrder ?? -1) - (b.tournamentOrder ?? -1))
    .map(({ tournamentOrder: _order, ...role }) => role);
}

/**
 * Whether the person holds one of `roles` in the Event. With a `tournamentId`, a head referee role counts when it is
 * for that tournament or for the whole Event (tournament NULL); other roles are Event-wide anyway.
 */
export async function hasEventRole(
  executor: DbExecutor,
  eventId: string,
  userId: string,
  roles: readonly EventRoleName[],
  tournamentId?: string,
): Promise<boolean> {
  if (roles.length === 0) return false;
  let query = executor
    .selectFrom("EventRole")
    .select("id")
    .where("eventId", "=", eventId)
    .where("userId", "=", userId)
    .where("role", "in", [...roles]);
  if (tournamentId !== undefined) {
    query = query.where((eb) => eb.or([eb("tournamentId", "is", null), eb("tournamentId", "=", tournamentId)]));
  }
  return (await query.executeTakeFirst()) !== undefined;
}

/** The API shape of an Event's roles (all, or one), sorted by role, then person, then tournament. */
async function listEventRoles(executor: DbExecutor, eventId: string, onlyId?: string): Promise<ApiEventRole[]> {
  let query = executor
    .selectFrom("EventRole")
    .innerJoin("User", "User.id", "EventRole.userId")
    .leftJoin("Tournament", "Tournament.id", "EventRole.tournamentId")
    .leftJoin("User as AddedBy", "AddedBy.id", "EventRole.addedByUserId")
    .select([
      "EventRole.id as id",
      "EventRole.eventId as eventId",
      "EventRole.role as role",
      "EventRole.createdAt as createdAt",
      "User.id as userId",
      "User.name as userName",
      "User.username as username",
      "Tournament.id as tournamentId",
      "Tournament.name as tournamentName",
      "Tournament.order as tournamentOrder",
      "AddedBy.id as addedById",
      "AddedBy.name as addedByName",
    ])
    .where("EventRole.eventId", "=", eventId);
  if (onlyId !== undefined) query = query.where("EventRole.id", "=", onlyId);
  const rows = await query.execute();
  rows.sort(
    (a, b) =>
      roleRank(a.role) - roleRank(b.role)
      || a.userName.localeCompare(b.userName)
      || a.username.localeCompare(b.username)
      || (a.tournamentOrder ?? -1) - (b.tournamentOrder ?? -1),
  );
  return rows.map((row) => ({
    id: row.id,
    eventId: row.eventId,
    role: row.role,
    user: { id: row.userId, name: row.userName, username: row.username },
    tournament: row.tournamentId !== null && row.tournamentName !== null ? { id: row.tournamentId, name: row.tournamentName } : null,
    addedBy: row.addedById !== null && row.addedByName !== null ? { id: row.addedById, name: row.addedByName } : null,
    createdAt: row.createdAt,
  }));
}

function requireRoleName(value: unknown): EventRoleName {
  const role = requireString(value, "Role");
  if (!EVENT_ROLE_NAMES.includes(role as EventRoleName)) {
    throw new HttpError(400, `Role must be one of ${EVENT_ROLE_NAMES.join(", ")}.`);
  }
  return role as EventRoleName;
}

/** Refuses (409 NOT_IN_EVENT) a person who is neither a (not withdrawn) participant nor an Event admin of the Event. */
async function requireEventPerson(executor: DbExecutor, eventId: string, userId: string): Promise<void> {
  const participant = await executor
    .selectFrom("EventParticipant")
    .select("id")
    .where("eventId", "=", eventId)
    .where("userId", "=", userId)
    .where("status", "!=", "WITHDRAWN")
    .executeTakeFirst();
  if (participant) return;
  const admin = await executor.selectFrom("EventAdmin").select("userId").where("eventId", "=", eventId).where("userId", "=", userId).executeTakeFirst();
  if (admin) return;
  throw new HttpError(409, "Only a participant or an admin of this event can hold a role in it.", undefined, { reason: "NOT_IN_EVENT" });
}

export function registerEventRoleRoutes(app: FastifyInstance, database: Kysely<BackendDatabase>): void {
  app.get("/api/v1/events/:id/roles", async (request) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    await requireEventAdmin(database, eventId, user);
    return { roles: await listEventRoles(database, eventId) };
  });

  app.post("/api/v1/events/:id/roles", async (request) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    await requireEventAdmin(database, eventId, user);
    await requireEventWritable(database, eventId);
    const body = ensureObject(request.body, "Event role");
    const userId = requireString(body.userId, "User ID");
    const role = requireRoleName(body.role);
    const tournamentId = body.tournamentId === undefined || body.tournamentId === null ? null : requireString(body.tournamentId, "Tournament ID");
    if (tournamentId !== null) {
      if (role !== "HEAD_REFEREE") throw new HttpError(400, "Only a head referee role can be limited to one tournament.");
      const tournament = await database.selectFrom("Tournament").select("id").where("id", "=", tournamentId).where("eventId", "=", eventId).executeTakeFirst();
      if (!tournament) throw new HttpError(400, "The tournament must belong to this event.");
    }
    await requireEventPerson(database, eventId, userId);

    const id = generateId();
    try {
      await database
        .insertInto("EventRole")
        .values({ id, eventId, userId, role, tournamentId, addedByUserId: user.id, createdAt: app.now().toISOString() })
        .execute();
    } catch (error) {
      if (isSqliteConstraintError(error) && error.message.includes("UNIQUE")) {
        throw new HttpError(409, "This person already has this role.", undefined, { reason: "ROLE_EXISTS" });
      }
      throw error;
    }
    const [created] = await listEventRoles(database, eventId, id);
    return created;
  });

  app.delete("/api/v1/event-roles/:roleId", async (request, reply) => {
    const user = await requireUser(request, database);
    const roleId = requirePathParam(request, "roleId");
    const role = await database.selectFrom("EventRole").select(["id", "eventId"]).where("id", "=", roleId).executeTakeFirst();
    if (!role) throw new HttpError(404, "Event role not found.");
    await requireEventAdmin(database, role.eventId, user);
    await requireEventWritable(database, role.eventId);
    await database.deleteFrom("EventRole").where("id", "=", roleId).execute();
    reply.status(204).send();
  });
}
