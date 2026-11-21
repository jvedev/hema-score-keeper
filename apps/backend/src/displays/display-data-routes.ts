import type { FastifyInstance } from "fastify";
import type { Kysely } from "kysely";
import { requirePathParam } from "../access-user.js";
import type { BackendDatabase } from "../db.js";
import { HttpError } from "../http.js";
import { displayData } from "./display-data.js";

/** A screen reports itself at most this often, so "connected" in the admin list stays cheap. */
const SEEN_EVERY_MS = 30_000;

/** The screen's own read: no sign-in, the secret token is the access. Screens poll it every second. */
export function registerDisplayDataRoutes(app: FastifyInstance, database: Kysely<BackendDatabase>): void {
  app.get("/api/v1/display/:token", async (request, reply) => {
    const token = requirePathParam(request, "token");
    const screen = await database.selectFrom("DisplayScreen").selectAll().where("token", "=", token).executeTakeFirst();
    if (!screen) throw new HttpError(404, "This screen link is no longer valid.");
    const now = app.now();
    if (screen.lastSeenAt === null || now.getTime() - Date.parse(screen.lastSeenAt) >= SEEN_EVERY_MS) {
      await database.updateTable("DisplayScreen").set({ lastSeenAt: now.toISOString() }).where("id", "=", screen.id).execute();
    }
    reply.header("Cache-Control", "no-store");
    return database.transaction().execute((trx) => displayData(trx, screen, now));
  });
}
