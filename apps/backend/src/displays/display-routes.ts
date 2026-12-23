import { randomUUID } from "node:crypto";
import { requireEventWritable } from "../events/event-guards.js";
import type { FastifyInstance } from "fastify";
import type { Kysely } from "kysely";
import { isScreenKind } from "@hema/display-domain";
import { requirePathParam } from "../access-user.js";
import { requireUser } from "../bouts/bout-routes.js";
import type { BackendDatabase, DbExecutor } from "../db.js";
import { requireEventAdmin } from "../events/access.js";
import { ensureObject, HttpError, requireString } from "../http.js";
import { closeScreenSockets } from "./display-sockets.js";
import {
  defaultRules,
  listDisplays,
  logoJson,
  newScreenToken,
  parseRules,
  requireArenaOfEvent,
  requireUniqueScreenName,
  screenJson,
  seedTemplates,
  writeRules,
} from "./display-store.js";
import { LOGO_CONTENT_TYPES, LogoFiles, matchesSignature, MAX_LOGO_BYTES, type LogoContentType } from "./logo-files.js";

const MAX_NAME_LENGTH = 100;

function screenName(value: unknown): string {
  const name = requireString(value, "name").trim();
  if (name === "") throw new HttpError(400, "A screen needs a name.");
  if (name.length > MAX_NAME_LENGTH) throw new HttpError(400, `A screen name has at most ${MAX_NAME_LENGTH} characters.`);
  return name;
}

function arenaIdOf(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || value === "") throw new HttpError(400, "arenaId must be an arena id or null.");
  return value;
}

/** The file name a browser sent with the upload, without any path, for the admin list only. */
function logoFileName(value: unknown): string {
  const raw = typeof value === "string" ? value : "";
  const base = raw.split(/[\\/]/).pop()!.replace(/[^\p{L}\p{N} ._()-]/gu, "").trim();
  return (base || "logo").slice(0, 120);
}

async function getScreen(db: DbExecutor, screenId: string) {
  const screen = await db.selectFrom("DisplayScreen").selectAll().where("id", "=", screenId).executeTakeFirst();
  if (!screen) throw new HttpError(404, "Screen not found.");
  return screen;
}

/**
 * The Event admin's routes for display screens and logos. Views and collections are only seeded and read in phase 1;
 * the editor (phase 4) adds their editing routes.
 */
export function registerDisplayRoutes(app: FastifyInstance, database: Kysely<BackendDatabase>, logoFiles: LogoFiles): void {
  // Logos arrive as the raw file. Any other type has no parser and is refused with 415; above 2 MB, 413.
  app.addContentTypeParser([...LOGO_CONTENT_TYPES], { parseAs: "buffer", bodyLimit: MAX_LOGO_BYTES }, (_request, body, done) => done(null, body));

  app.get("/api/v1/events/:id/displays", async (request) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    return database.transaction().execute(async (trx) => {
      await requireEventAdmin(trx, eventId, user);
      return listDisplays(trx, eventId);
    });
  });

  app.post("/api/v1/events/:id/display-screens", async (request, reply) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    const body = ensureObject(request.body, "Screen");
    const result = await database.transaction().execute(async (trx) => {
      await requireEventAdmin(trx, eventId, user);
      await requireEventWritable(trx, eventId);
      const name = screenName(body.name);
      if (!isScreenKind(body.kind)) throw new HttpError(400, "kind must be HALL or OVERLAY.");
      const kind = body.kind;
      const arenaId = arenaIdOf(body.arenaId ?? null);
      if (arenaId) await requireArenaOfEvent(trx, eventId, arenaId);
      await requireUniqueScreenName(trx, eventId, name);
      const templates = await seedTemplates(trx, eventId);
      const id = randomUUID();
      await trx
        .insertInto("DisplayScreen")
        .values({ id, eventId, name, kind, arenaId, token: newScreenToken(), lastSeenAt: null, createdAt: app.now().toISOString() })
        .execute();
      await writeRules(trx, id, defaultRules(kind, templates));
      return screenJson(trx, await getScreen(trx, id));
    });
    reply.code(201);
    return result;
  });

  app.patch("/api/v1/display-screens/:id", async (request) => {
    const user = await requireUser(request, database);
    const screenId = requirePathParam(request, "id");
    const body = ensureObject(request.body, "Screen");
    return database.transaction().execute(async (trx) => {
      const screen = await getScreen(trx, screenId);
      await requireEventAdmin(trx, screen.eventId, user);
      await requireEventWritable(trx, screen.eventId);
      const changes: { name?: string; arenaId?: string | null } = {};
      if (body.name !== undefined) {
        changes.name = screenName(body.name);
        await requireUniqueScreenName(trx, screen.eventId, changes.name, screen.id);
      }
      if (body.arenaId !== undefined) {
        changes.arenaId = arenaIdOf(body.arenaId);
        if (changes.arenaId) await requireArenaOfEvent(trx, screen.eventId, changes.arenaId);
      }
      if (body.rules !== undefined) await writeRules(trx, screen.id, await parseRules(trx, screen, body.rules));
      if (Object.keys(changes).length > 0) await trx.updateTable("DisplayScreen").set(changes).where("id", "=", screen.id).execute();
      return screenJson(trx, await getScreen(trx, screen.id));
    });
  });

  app.delete("/api/v1/display-screens/:id", async (request, reply) => {
    const user = await requireUser(request, database);
    const screenId = requirePathParam(request, "id");
    await database.transaction().execute(async (trx) => {
      const screen = await getScreen(trx, screenId);
      await requireEventAdmin(trx, screen.eventId, user);
      await requireEventWritable(trx, screen.eventId);
      await trx.deleteFrom("DisplayScreen").where("id", "=", screen.id).execute();
    });
    closeScreenSockets(screenId);
    reply.code(204).send();
  });

  // A new secret link: the old one stops working at once.
  app.post("/api/v1/display-screens/:id/rotate-token", async (request) => {
    const user = await requireUser(request, database);
    const screenId = requirePathParam(request, "id");
    const rotated = await database.transaction().execute(async (trx) => {
      const screen = await getScreen(trx, screenId);
      await requireEventAdmin(trx, screen.eventId, user);
      await requireEventWritable(trx, screen.eventId);
      await trx.updateTable("DisplayScreen").set({ token: newScreenToken(), lastSeenAt: null }).where("id", "=", screen.id).execute();
      return screenJson(trx, await getScreen(trx, screen.id));
    });
    closeScreenSockets(screenId);
    return rotated;
  });

  app.post("/api/v1/events/:id/logos", async (request, reply) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    await requireEventAdmin(database, eventId, user);
    await requireEventWritable(database, eventId);
    const contentType = (request.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase() as LogoContentType;
    const bytes = request.body;
    if (!LOGO_CONTENT_TYPES.includes(contentType) || !Buffer.isBuffer(bytes)) {
      throw new HttpError(415, "A logo must be a PNG, JPEG or WebP image.");
    }
    if (bytes.length === 0) throw new HttpError(400, "The logo file is empty.");
    if (!matchesSignature(contentType, bytes)) throw new HttpError(415, "The file is not the image type it says it is.");
    const id = randomUUID();
    const query = (request.query ?? {}) as Record<string, unknown>;
    await logoFiles.write(id, bytes);
    const row = { id, eventId, fileName: logoFileName(query.fileName), contentType, bytes: bytes.length, createdAt: app.now().toISOString() };
    try {
      await database.insertInto("EventLogo").values(row).execute();
    } catch (error) {
      await logoFiles.remove([id]);
      throw error;
    }
    reply.code(201);
    return logoJson(row);
  });

  app.delete("/api/v1/logos/:id", async (request, reply) => {
    const user = await requireUser(request, database);
    const logoId = requirePathParam(request, "id");
    const logo = await database.selectFrom("EventLogo").select(["id", "eventId"]).where("id", "=", logoId).executeTakeFirst();
    if (!logo) throw new HttpError(404, "Logo not found.");
    await requireEventAdmin(database, logo.eventId, user);
    await requireEventWritable(database, logo.eventId);
    await database.deleteFrom("EventLogo").where("id", "=", logo.id).execute();
    await logoFiles.remove([logo.id]);
    reply.code(204).send();
  });

  // Screens open without sign-in, so their logos are public.
  app.get("/api/v1/logos/:id", async (request, reply) => {
    const logoId = requirePathParam(request, "id");
    const logo = await database.selectFrom("EventLogo").select(["id", "contentType"]).where("id", "=", logoId).executeTakeFirst();
    const bytes = logo ? await logoFiles.read(logo.id) : null;
    if (!logo || !bytes) throw new HttpError(404, "Logo not found.");
    return reply
      .header("Content-Type", logo.contentType)
      .header("Cache-Control", "public, max-age=3600")
      .header("X-Content-Type-Options", "nosniff")
      .send(bytes);
  });
}
