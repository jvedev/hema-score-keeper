import type { FastifyInstance } from "fastify";
import type { Kysely, Selectable } from "kysely";
import { requirePathParam } from "../access-user.js";
import type { ApiTournamentWeapon } from "../api-types.js";
import { requireUser } from "../bouts/bout-routes.js";
import type { BackendDatabase, DbExecutor } from "../db.js";
import { requireEventOrTournamentAdmin } from "../events/access.js";
import { requireTournamentWritable } from "../events/event-guards.js";
import { ensureObject, HttpError, isSqliteConstraintError, requirePositiveInteger, requireString } from "../http.js";
import { generateId } from "../read-model.js";

type WeaponRow = Selectable<BackendDatabase["TournamentWeapon"]>;

function toApiWeapon(row: WeaponRow): ApiTournamentWeapon {
  return { id: row.id, tournamentId: row.tournamentId, name: row.name, order: row.order };
}

async function requireWeapon(executor: DbExecutor, id: string): Promise<WeaponRow> {
  const weapon = await executor.selectFrom("TournamentWeapon").selectAll().where("id", "=", id).executeTakeFirst();
  if (!weapon) throw new HttpError(404, "Weapon not found.");
  return weapon;
}

function weaponExists(): HttpError {
  return new HttpError(409, "This tournament already has a weapon with this name.", undefined, { reason: "WEAPON_EXISTS" });
}

/**
 * A tournament's weapon list for the weapon check (spec 2026-12-08 section 3.8, plan 2026-12-21 phase 5 decision 1),
 * edited by its Event or tournament admins. Removing a weapon removes its check results (cascade).
 */
export function registerTournamentWeaponRoutes(app: FastifyInstance, database: Kysely<BackendDatabase>): void {
  app.post("/api/v1/tournaments/:id/weapons", async (request) => {
    const user = await requireUser(request, database);
    const tournamentId = requirePathParam(request, "id");
    await requireEventOrTournamentAdmin(database, tournamentId, user);
    await requireTournamentWritable(database, tournamentId);
    const body = ensureObject(request.body, "Weapon");
    const name = requireString(body.name, "Weapon name");
    const last = await database
      .selectFrom("TournamentWeapon")
      .select((eb) => eb.fn.max<number>("order").as("order"))
      .where("tournamentId", "=", tournamentId)
      .executeTakeFirst();
    const order = body.order === undefined ? (last?.order ?? -1) + 1 : requirePositiveInteger(body.order, "Weapon order");
    const id = generateId();
    try {
      await database.insertInto("TournamentWeapon").values({ id, tournamentId, name, order }).execute();
    } catch (error) {
      if (isSqliteConstraintError(error) && error.message.includes("UNIQUE")) throw weaponExists();
      throw error;
    }
    return toApiWeapon(await requireWeapon(database, id));
  });

  app.patch("/api/v1/tournament-weapons/:id", async (request) => {
    const user = await requireUser(request, database);
    const weapon = await requireWeapon(database, requirePathParam(request, "id"));
    await requireEventOrTournamentAdmin(database, weapon.tournamentId, user);
    await requireTournamentWritable(database, weapon.tournamentId);
    const body = ensureObject(request.body, "Weapon");
    const changes: Partial<Pick<WeaponRow, "name" | "order">> = {};
    if (body.name !== undefined) changes.name = requireString(body.name, "Weapon name");
    if (body.order !== undefined) changes.order = requirePositiveInteger(body.order, "Weapon order");
    if (Object.keys(changes).length > 0) {
      try {
        await database.updateTable("TournamentWeapon").set(changes).where("id", "=", weapon.id).execute();
      } catch (error) {
        if (isSqliteConstraintError(error) && error.message.includes("UNIQUE")) throw weaponExists();
        throw error;
      }
    }
    return toApiWeapon(await requireWeapon(database, weapon.id));
  });

  app.delete("/api/v1/tournament-weapons/:id", async (request, reply) => {
    const user = await requireUser(request, database);
    const weapon = await requireWeapon(database, requirePathParam(request, "id"));
    await requireEventOrTournamentAdmin(database, weapon.tournamentId, user);
    await requireTournamentWritable(database, weapon.tournamentId);
    await database.deleteFrom("TournamentWeapon").where("id", "=", weapon.id).execute();
    reply.status(204).send();
  });
}
