import type { FastifyInstance } from "fastify";
import type { Kysely, Transaction } from "kysely";
import { requirePathParam } from "../access-user.js";
import type { AccountRole } from "../api-types.js";
import { createAuthTokenPair, hashPassword } from "../auth.js";
import { requireUser } from "../bouts/bout-routes.js";
import type { BackendDatabase, DbExecutor } from "../db.js";
import { ensureObject, HttpError, optionalString, requireString } from "../http.js";
import { generateId, requireUserApi } from "../read-model.js";
import { mergePlaceholderInto } from "../users/merge-placeholder.js";

/** Same refresh lifetime as a registration (`POST /api/v1/auth/register`). */
const CLAIM_REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60;

interface LinkRow {
  participantId: string;
  eventId: string;
  eventName: string;
  eventDate: string | null;
  linkedAt: string | null;
  userId: string;
  name: string;
  username: string;
  passwordHash: string | null;
  role: string;
  clubId: string | null;
}

/** The participant behind a linking code; 404 LINK_NOT_FOUND for an unknown or replaced code. */
async function requireLink(executor: DbExecutor, code: string): Promise<LinkRow> {
  const row = await executor
    .selectFrom("EventParticipant")
    .innerJoin("Event", "Event.id", "EventParticipant.eventId")
    .innerJoin("User", "User.id", "EventParticipant.userId")
    .select([
      "EventParticipant.id as participantId",
      "EventParticipant.eventId as eventId",
      "EventParticipant.linkedAt as linkedAt",
      "Event.eventName as eventName",
      "Event.date as eventDate",
      "User.id as userId",
      "User.name as name",
      "User.username as username",
      "User.passwordHash as passwordHash",
      "User.role as role",
      "User.clubId as clubId",
    ])
    .where("EventParticipant.linkCode", "=", code)
    .executeTakeFirst();
  if (!row) throw new HttpError(404, "This link is not valid (any more).", undefined, { reason: "LINK_NOT_FOUND" });
  return row;
}

/** Refuses (410 LINK_USED) a link that was used already: the person signs in in the app instead. */
function requireUnused(link: LinkRow): void {
  if (link.linkedAt !== null) {
    throw new HttpError(410, "This link has been used already; sign in in the app.", undefined, { reason: "LINK_USED" });
  }
}

async function markLinked(trx: Transaction<BackendDatabase>, participantId: string, now: string): Promise<void> {
  await trx.updateTable("EventParticipant").set({ linkedAt: now }).where("id", "=", participantId).execute();
}

/**
 * Linking an account to an event participant with its single-use code (spec 2026-12-08 section 3.5c, plan 2026-12-20
 * decision 4): a public description, "choose a password" for a person without one, and "link my signed-in account".
 */
export function registerParticipantLinkRoutes(app: FastifyInstance, database: Kysely<BackendDatabase>): void {
  app.get("/api/v1/participant-links/:code", async (request) => {
    const link = await requireLink(database, requirePathParam(request, "code"));
    return {
      eventId: link.eventId,
      eventName: link.eventName,
      eventDate: link.eventDate,
      name: link.name,
      username: link.username,
      hasAccount: link.passwordHash !== null,
      used: link.linkedAt !== null,
    };
  });

  // Signed out: the person chooses a username (prefilled) and password, and is signed in straight away.
  app.post("/api/v1/participant-links/:code/claim", async (request) => {
    const code = requirePathParam(request, "code");
    const body = ensureObject(request.body ?? {}, "Claim");
    const password = requireString(body.password, "Password");
    const requestedUsername = optionalString(body.username)?.trim();
    const now = app.now().toISOString();

    const link = await database.transaction().execute(async (trx) => {
      const link = await requireLink(trx, code);
      requireUnused(link);
      if (link.passwordHash !== null) {
        throw new HttpError(409, "This person has an account already; sign in to link it.", undefined, { reason: "HAS_ACCOUNT" });
      }
      const username = requestedUsername || link.username;
      if (username !== link.username) {
        const holder = await trx.selectFrom("User").select("id").where("username", "=", username).executeTakeFirst();
        if (holder) throw new HttpError(409, `Username "${username}" is already taken.`, undefined, { reason: "USERNAME_TAKEN" });
      }
      await trx.updateTable("User").set({ username, passwordHash: hashPassword(password), status: "ACTIVE" }).where("id", "=", link.userId).execute();
      await markLinked(trx, link.participantId, now);
      return link;
    });

    const tokens = createAuthTokenPair({ sub: link.userId, role: link.role as AccountRole, clubId: link.clubId }, CLAIM_REFRESH_TTL_SECONDS);
    await database.insertInto("UserSession").values({
      id: generateId(),
      userId: link.userId,
      refreshTokenHash: tokens.refreshTokenHash,
      expiresAt: tokens.refreshTokenExpiresAt,
      revokedAt: null,
      rememberMe: 1,
    }).execute();
    return {
      user: await requireUserApi(database, link.userId),
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      eventId: link.eventId,
      eventParticipantId: link.participantId,
    };
  });

  // Signed in: ties the signed-in account to the participant, merging an admin-made placeholder into it.
  app.post("/api/v1/participant-links/:code/link", async (request) => {
    const user = await requireUser(request, database);
    const code = requirePathParam(request, "code");
    const now = app.now().toISOString();
    return database.transaction().execute(async (trx) => {
      const link = await requireLink(trx, code);
      requireUnused(link);
      let merged = false;
      if (link.userId !== user.id) {
        if (link.passwordHash !== null) {
          throw new HttpError(409, "This participant belongs to another account.", undefined, { reason: "LINKED_TO_OTHER_ACCOUNT" });
        }
        await mergePlaceholderInto(trx, link.userId, user.id);
        merged = true;
      }
      await markLinked(trx, link.participantId, now);
      return { eventId: link.eventId, eventName: link.eventName, eventParticipantId: link.participantId, linkedAt: now, merged };
    });
  });
}
