import { pathToFileURL } from "node:url";
import { matchIdsOfEntry, matchIdsOfPhase, matchIdsOfStage, matchIdsOfTournament, requireEventWritable, requireMatchesNotStarted, requireMatchNotWithdrawn, requireNotLiveForMove, requireTournamentWritable } from "./events/event-guards.js";
import { ensureEventParticipant, registerEventParticipantRoutes, requireParticipantNotWithdrawn } from "./events/event-participants.js";
import { registerEventRoleRoutes } from "./events/event-roles.js";
import { registerCheckInRoutes } from "./events/check-in.js";
import { registerTournamentWeaponRoutes } from "./tournaments/weapon-routes.js";
import { registerParticipantLinkRoutes } from "./events/participant-links.js";
import { registerEventDayRoutes } from "./events/event-day-routes.js";
import { registerDayOverviewRoutes } from "./events/day-overview-routes.js";
import { registerEventResultsRoutes } from "./events/event-results-routes.js";
import { registerMatchControlRoutes } from "./events/match-control-routes.js";
import { registerVolunteerRoutes } from "./events/volunteer-routes.js";
import { registerMessageRoutes } from "./events/message-routes.js";
import { startDayNotifier } from "./events/day-notifier.js";
import { registerUserSocket } from "./events/user-sockets.js";
import Fastify from "fastify";
import type { Insertable, Kysely, Updateable } from "kysely";
import { PROTECTION_CHECK_MODES, type ApiRulesetDefinition, type ProtectionCheckMode, type ScheduleRole, type StageOfficialRole, type StageType } from "./api-types.js";
import { db, type BackendDatabase, type DbExecutor, toSqliteBoolean } from "./db.js";
import {
  createAuthTokenPair,
  generateToken,
  hashEmail,
  hashPassword,
  hashToken,
  verifyJwt,
  verifyPassword,
} from "./auth.js";
import { requireAdminUser, requirePathParam, resolveAccessUser, type AccessUser } from "./access-user.js";
import { registerBoutRoutes, requireUser } from "./bouts/bout-routes.js";
import { competitionBoutHistory, competitionStandings, standingsForViewer } from "./bouts/standings.js";
import { registerBoutRoutes as registerLiveBoutRoutes } from "./live/bout-routes.js";
import { registerLiveRoutes } from "./live/live-routes.js";
import { registerRingRoutes } from "./live/ring-routes.js";
import websocket from "@fastify/websocket";
import { registerWebSocket, broadcastToRing } from "./live/websocket.js";
import { syncLiveTournaments, tournamentIdOfMatch } from "./live/live-sync.js";
import { activateDatabaseTournament, projectDatabaseTournament } from "./live/database-mode.js";
import { registerEventLifecycleRoutes, requireEventDetail } from "./events/event-lifecycle-routes.js";
import { registerEventColorRoutes } from "./events/event-color-routes.js";
import { defaultPaletteColors, insertDefaultEventColors, requirePaletteColors } from "./events/event-colors.js";
import { startPushWorker } from "./live/push-notifications.js";
import { renderLandingPage } from "./landing-page.js";
import { appPaths, manualMount, productionAppMounts, registerStaticApps, type StaticAppMount } from "./static-apps.js";
import { registerClubRoutes } from "./club-routes.js";
import { registerPeopleRoutes } from "./people-routes.js";
import { competitionAccessFilter, competitionAdminRole, requireCompetitionAccess } from "./competitions/access.js";
import { registerCompetitionAdminRoutes } from "./competitions/admin-routes.js";
import { registerBoardRoutes } from "./competitions/board-routes.js";
import { registerEventLinkRoutes } from "./competitions/event-link-routes.js";
import { bracketSettingsOfStage, registerBracketRoutes, stagesHaveStarted, syncFinalStages } from "./tournaments/bracket-routes.js";
import { validateBracketSettings, DEFAULT_BRACKET_SETTINGS, type BracketSettings } from "@hema/ranking";
import { advanceBracket } from "./tournaments/bracket-advance.js";
import { registerParticipantRoutes } from "./competitions/participant-routes.js";
import { appDataDir } from "./app-root.js";
import { registerDisplayDataRoutes } from "./displays/display-data-routes.js";
import { registerDisplayRoutes } from "./displays/display-routes.js";
import { registerDisplaySocket } from "./displays/display-sockets.js";
import { registerScreenControlRoutes } from "./displays/screen-control-routes.js";
import { LogoFiles } from "./displays/logo-files.js";
import { withInviteCodeForAdmins } from "./competitions/signup-routes.js";
import { requireEventTournamentAdmin } from "./tournaments/access.js";
import {
  requireEventAdmin,
  requireEventOrTournamentAdmin,
} from "./events/access.js";
import {
  ensureJsonValue,
  ensureObject,
  HttpError,
  isSqliteConstraintError,
  optionalString,
  requireBoolean,
  requireInteger,
  requirePositiveInteger,
  requireString,
} from "./http.js";
import {
  defaultRulesetDefinition,
  ensureSchedule,
  generateId,
  insertExchange,
  listExchangesForMatch,
  listRulesetDetails,
  nextRulesetVersion,
  requireArenaApi,
  requireArenaRow,
  requireEntryApi,
  requireEntryInTournament,
  requireEntryRow,
  requireEventApi,
  requireEventRow,
  requireEventScheduleResponse,
  requireMatchApi,
  requireMatchRow,
  requireRulesetDetail,
  requireRulesetForEvent,
  requireScheduledAssignmentApi,
  requireScheduledAssignmentRow,
  requireScheduledPhaseApi,
  requireScheduledPhaseRow,
  requireScheduleTimeSlotApi,
  requireScheduleTimeSlotRow,
  requireSkillApi,
  requireSkillRow,
  requireStageOfficialRow,
  requireStageApi,
  requireStageRow,
  requireTournamentApi,
  requireTournamentRow,
  requireUserApi,
  requireUserRow,
  listMatches,
  listRounds,
  syncAllPlannerArtifacts,
  syncEventArtifacts,
  syncStageArtifacts,
  toEventMutationResult,
  validateScheduledPhase,
  validateScheduledMatch,
  loadEvents,
  loadUsers,
} from "./read-model.js";
import {
  listBouts,
  listCompetitions,
  listParticipants,
  requireBout,
  requireCompetition,
  withoutWarnings,
} from "./competition-model.js";

const tournamentColors = ["#5B8CFF", "#E06C75", "#98C379", "#E5C07B", "#C678DD", "#56B6C2"];
const loginRefreshTtlSeconds = 7 * 24 * 60 * 60;

const accountRoles = new Set(["USER", "COMPETITION_ADMIN", "SYSTEM_ADMIN"]);
const SUPPORTED_LANGUAGES = new Set(["en", "nl"]);

function requireAccountRole(value: unknown, label: string): "USER" | "COMPETITION_ADMIN" | "SYSTEM_ADMIN" {
  if (typeof value !== "string" || !accountRoles.has(value)) {
    throw new HttpError(400, `${label} must be USER, COMPETITION_ADMIN, or SYSTEM_ADMIN.`);
  }
  return value as "USER" | "COMPETITION_ADMIN" | "SYSTEM_ADMIN";
}


export interface AppOptions {
  /** Clock used for time-based rules (objection window); tests inject a controllable one. */
  now?: () => Date;
  /** Production SPA bundles to serve under their path prefixes. */
  staticApps?: readonly StaticAppMount[];
  /** Persistent data folder (logo files); defaults to `appDataDir()`. Tests pass a temporary folder. */
  dataDir?: string;
}

declare module "fastify" {
  interface FastifyInstance {
    now(): Date;
  }
}

export function createApp(database: Kysely<BackendDatabase> = db, options: AppOptions = {}) {
  const app = Fastify();
  app.register(websocket);
  app.decorate("now", options.now ?? (() => new Date()));
  const logoFiles = new LogoFiles(options.dataDir ?? appDataDir());

  app.addHook("onRequest", async (request, reply) => {
    reply.header("Access-Control-Allow-Origin", "*");
    reply.header("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    reply.header("Access-Control-Allow-Headers", "Content-Type, Accept, Authorization, X-Ring-Token, X-Device-Id");
    reply.header("Vary", "Origin");
    if (request.method === "OPTIONS") {
      reply.status(204).send();
      return reply;
    }
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof HttpError) {
      reply.status(error.statusCode).send({
        ...error.body,
        error: error.message,
        details: error.details,
      });
      return;
    }

    if (isSqliteConstraintError(error)) {
      reply.status(409).send({ error: error.message });
      return;
    }

    // Fastify's own refusals of a body: too large (413) or a content type nobody parses (415).
    const status = (error as { statusCode?: unknown }).statusCode;
    if (status === 413 || status === 415) {
      reply.status(status).send({ error: status === 413 ? "The upload is too large." : "This content type is not accepted." });
      return;
    }

    console.error(error);
    reply.status(500).send({ error: "Internal Server Error" });
  });

  app.setNotFoundHandler((_request, reply) => {
    reply.status(404).send({ error: "Not Found" });
  });

  if (options.staticApps) {
    registerStaticApps(app, options.staticApps);
  }

  app.addHook("onClose", async () => {
    await database.destroy();
  });

  app.get("/health", async () => ({ ok: true }));

  app.get("/", async (request, reply) => {
    const port = Number(request.headers.host?.split(":")[1] ?? process.env.PORT ?? 3001);
    const manual = options.staticApps?.some((mount) => mount.id === "manual") ?? false;
    return reply.type("text/html; charset=utf-8").send(renderLandingPage({ apps: appPaths(), manual, port }));
  });

  /** Owner, co-admin or system admin of the competition. */
  const managesCompetition = async (user: AccessUser | null, competitionId: string): Promise<boolean> =>
    user !== null && (await competitionAdminRole(database, user, competitionId)) !== null;

  app.get("/api/v1/competitions", async (request) => {
    const user = await resolveAccessUser(request, database);
    const competitions = await listCompetitions(database);
    return competitions.filter(await competitionAccessFilter(database, user));
  });
  app.get("/api/v1/competitions/:id", async (request) => {
    const user = await resolveAccessUser(request, database);
    const competition = await requireCompetition(database, requirePathParam(request, "id"));
    await requireCompetitionAccess(database, user, competition);
    return withInviteCodeForAdmins(database, user, competition);
  });
  app.get("/api/v1/competitions/:id/participants", async (request) => {
    const user = await resolveAccessUser(request, database);
    const competitionId = requirePathParam(request, "id");
    const competition = await requireCompetition(database, competitionId);
    await requireCompetitionAccess(database, user, competition);
    const participants = await listParticipants(database, competitionId);
    // Linked emails are for the competition's admins (and system admins) only.
    if (user !== null && (await competitionAdminRole(database, user, competitionId)) !== null) {
      return participants;
    }
    return participants.map(({ linkedUserEmail: _email, linkedUserEmailHash: _hash, ...participant }) => participant);
  });
  app.get("/api/v1/competitions/:id/ranking", async (request) => {
    const user = await resolveAccessUser(request, database);
    const competitionId = requirePathParam(request, "id");
    const competition = await requireCompetition(database, competitionId);
    await requireCompetitionAccess(database, user, competition);
    const standings = await competitionStandings(database, competitionId, app.now());
    return standings.map((row) => ({ participantId: row.participantId, position: row.position, name: row.name, rating: row.rating }));
  });

  app.get("/api/v1/competitions/:id/standings", async (request) => {
    const user = await resolveAccessUser(request, database);
    const competition = await requireCompetition(database, requirePathParam(request, "id"));
    await requireCompetitionAccess(database, user, competition);
    const standings = await competitionStandings(database, competition.id, app.now());
    return standingsForViewer(standings, user, user !== null && (await competitionAdminRole(database, user, competition.id)) !== null);
  });

  app.get("/api/v1/competitions/:id/bout-history", async (request) => {
    const user = await resolveAccessUser(request, database);
    const competition = await requireCompetition(database, requirePathParam(request, "id"));
    await requireCompetitionAccess(database, user, competition);
    return competitionBoutHistory(database, competition.id, app.now());
  });
  // Legacy bouts (before phase 3). Warning events are for the competition's admins only.
  app.get("/api/v1/competitions/:id/bouts", async (request) => {
    const user = await resolveAccessUser(request, database);
    const competitionId = requirePathParam(request, "id");
    const competition = await requireCompetition(database, competitionId);
    await requireCompetitionAccess(database, user, competition);
    const bouts = await listBouts(database, competitionId);
    return (await managesCompetition(user, competitionId)) ? bouts : bouts.map(withoutWarnings);
  });
  app.get("/api/v1/competitions/:id/bouts/:boutId", async (request) => {
    const user = await resolveAccessUser(request, database);
    const competitionId = requirePathParam(request, "id");
    const competition = await requireCompetition(database, competitionId);
    await requireCompetitionAccess(database, user, competition);
    const params = ensureObject(request.params ?? {}, "Route parameters");
    const boutId = requireString(params.boutId, "Bout ID");
    const bout = await requireBout(database, competitionId, boutId);
    if (!bout.published) {
      throw new HttpError(404, `Match "${boutId}" not found.`);
    }
    return (await managesCompetition(user, competitionId)) ? bout : withoutWarnings(bout);
  });
  // Bouts are recorded through /api/v1/bouts (score-keeper, referee approval) since phase 3.
  for (const [method, url] of [
    ["POST", "/api/v1/competitions/:id/bouts"],
    ["PUT", "/api/v1/competitions/:id/bouts/:boutId"],
    ["DELETE", "/api/v1/competitions/:id/bouts/:boutId"],
  ] as const) {
    app.route({
      method,
      url,
      handler: async () => {
        throw new HttpError(410, "Recording bouts moved to the score-keeper.");
      },
    });
  }

  app.get("/api/v1/users", async (request) => {
    await requireAdminUser(request, database);
    return loadUsers(database, undefined, { includeSkills: true });
  });

  app.post("/api/v1/users", async (request) => {
    const admin = await requireAdminUser(request, database);
    const body = ensureObject(request.body, "User");
    if (admin.role !== "SYSTEM_ADMIN" && body.role === "SYSTEM_ADMIN") {
      throw new HttpError(403, "Only a system admin can create system admins.");
    }
    const id = generateId();
    await database.insertInto("User").values({
      id,
      clubId: body.clubId === undefined || body.clubId === null ? null : requireString(body.clubId, "Club ID"),
      name: requireString(body.name, "Name"),
      username: requireString(body.username, "Username"),
      passwordHash: body.passwordHash === undefined || body.passwordHash === null ? null : requireString(body.passwordHash, "Password hash"),
      emailHash: body.emailHash === undefined || body.emailHash === null ? null : requireString(body.emailHash, "Email hash"),
      role: body.role === undefined ? "USER" : requireAccountRole(body.role, "Role"),
      status: body.status === undefined ? "ACTIVE" : requireString(body.status, "Status"),
      judgeVolunteer: 0,
      juryVolunteer: 0,
      tableVolunteer: 0,
      otherVolunteer: 0,
    }).execute();
    return requireUserApi(database, id, { includeSkills: true });
  });

  registerClubRoutes(app, database);
  registerBoutRoutes(app, database);
  registerLiveRoutes(app, database);
  registerLiveBoutRoutes(app, database);
  registerRingRoutes(app, database);
  registerEventColorRoutes(app, database);
  registerPeopleRoutes(app, database);
  registerCompetitionAdminRoutes(app, database);
  registerBoardRoutes(app, database);
  registerEventLinkRoutes(app, database);
  registerEventLifecycleRoutes(app, database);
  registerEventParticipantRoutes(app, database);
  registerEventRoleRoutes(app, database);
  registerCheckInRoutes(app, database);
  registerTournamentWeaponRoutes(app, database);
  registerParticipantLinkRoutes(app, database);
  registerEventDayRoutes(app, database);
  registerDayOverviewRoutes(app, database);
  registerEventResultsRoutes(app, database);
  registerMatchControlRoutes(app, database);
  registerVolunteerRoutes(app, database);
  registerMessageRoutes(app, database);
  registerUserSocket(app, database);
  registerBracketRoutes(app, database);
  registerParticipantRoutes(app, database);
  registerDisplayRoutes(app, database, logoFiles);
  registerDisplayDataRoutes(app, database);
  registerDisplaySocket(app, database);
  registerScreenControlRoutes(app, database);
registerWebSocket(app, database);

  app.post("/api/v1/auth/enrollment-tokens", async (request) => {
    const admin = await requireAdminUser(request, database);
    const body = ensureObject(request.body, "Enrollment token");
    const userId = requireString(body.userId, "User ID");
    const targetUser = await requireUserRow(database, userId);
    const token = generateToken();
    const tokenHash = hashToken(token);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const defaultClubId = admin.clubId ?? targetUser.clubId;

    await database.insertInto("EnrollmentToken").values({
      id: generateId(),
      userId,
      tokenHash,
      expiresAt,
      consumedAt: null,
      defaultClubId,
    }).execute();

    return {
      token,
      expiresAt,
      defaultClubId,
      defaultClubSlug: defaultClubId
        ? (await database.selectFrom("Club").selectAll().where("id", "=", defaultClubId).executeTakeFirst())?.slug ?? null
        : null,
    };
  });

  app.get("/api/v1/auth/enrollment-tokens/:token", async (request) => {
    const token = requireString(requirePathParam(request, "token"), "Enrollment token");
    const tokenHash = hashToken(token);
    const row = await database
      .selectFrom("EnrollmentToken")
      .selectAll()
      .where("tokenHash", "=", tokenHash)
      .executeTakeFirst();
    if (!row) {
      throw new HttpError(404, "Enrollment token not found.");
    }

    const club = row.defaultClubId
      ? await database.selectFrom("Club").selectAll().where("id", "=", row.defaultClubId).executeTakeFirst()
      : null;
    return {
      token: row.tokenHash,
      defaultClubId: row.defaultClubId,
      defaultClubName: club?.name ?? null,
      defaultClubSlug: club?.slug ?? null,
      expiresAt: row.expiresAt,
      consumedAt: row.consumedAt,
    };
  });

  app.post("/api/v1/auth/register", async (request) => {
    const body = ensureObject(request.body, "Registration");
    const password = requireString(body.password, "Password");
    const email = optionalString(body.email);
    const enrollmentToken = optionalString(body.enrollmentToken);
    const emailHash = email ? hashEmail(email) : null;

    if (enrollmentToken) {
      const tokenHash = hashToken(enrollmentToken);
      const tokenRow = await database
        .selectFrom("EnrollmentToken")
        .selectAll()
        .where("tokenHash", "=", tokenHash)
        .executeTakeFirst();
      if (!tokenRow) {
        throw new HttpError(404, "Enrollment token not found.");
      }
      if (tokenRow.consumedAt !== null) {
        throw new HttpError(409, "Enrollment token has already been used.");
      }
      if (new Date(tokenRow.expiresAt).getTime() <= Date.now()) {
        throw new HttpError(409, "Enrollment token has expired.");
      }

      const user = await requireUserRow(database, tokenRow.userId);
      const passwordHash = hashPassword(password);
      const updates: Updateable<BackendDatabase["User"]> = {
        passwordHash,
        status: "ACTIVE",
      };
      const requestedClubSlug = optionalString(body.clubSlug);
      const requestedClubId = optionalString(body.clubId);
      if (requestedClubSlug || requestedClubId) {
        const club = requestedClubId
          ? await database.selectFrom("Club").selectAll().where("id", "=", requestedClubId).executeTakeFirst()
          : await database.selectFrom("Club").selectAll().where("slug", "=", requestedClubSlug ?? "").executeTakeFirst();
        if (!club) {
          throw new HttpError(404, "Selected club not found.");
        }
        updates.clubId = club.id;
      }
      if (emailHash) {
        updates.emailHash = emailHash;
      }

      await database.updateTable("User").set(updates).where("id", "=", user.id).execute();
      await database.updateTable("EnrollmentToken").set({ consumedAt: new Date().toISOString() }).where("id", "=", tokenRow.id).execute();

      const account = await requireUserApi(database, user.id);
      const tokens = createAuthTokenPair(
        { sub: user.id, role: user.role as "USER" | "COMPETITION_ADMIN" | "SYSTEM_ADMIN", clubId: user.clubId },
        loginRefreshTtlSeconds,
      );
      await database.insertInto("UserSession").values({
        id: generateId(),
        userId: user.id,
        refreshTokenHash: tokens.refreshTokenHash,
        expiresAt: tokens.refreshTokenExpiresAt,
        revokedAt: null,
        rememberMe: 1,
      }).execute();

      return {
        user: account,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      };
    }

    const clubSlug = requireString(body.clubSlug, "Club slug");
    const name = requireString(body.name, "Name");
    const username = requireString(body.username, "Username");
    const club = await database.selectFrom("Club").selectAll().where("slug", "=", clubSlug).executeTakeFirst();
    if (!club) {
      throw new HttpError(404, `Club "${clubSlug}" not found.`);
    }

    const existingUser = await database
      .selectFrom("User")
      .selectAll()
      .where("username", "=", username)
      .executeTakeFirst();
    if (existingUser) {
      throw new HttpError(409, `Username "${username}" is already taken.`);
    }

    const userId = generateId();
    const passwordHash = hashPassword(password);
    await database.insertInto("User").values({
      id: userId,
      clubId: club.id,
      name,
      username,
      passwordHash,
      emailHash,
      role: "USER",
      status: "ACTIVE",
      judgeVolunteer: 0,
      juryVolunteer: 0,
      tableVolunteer: 0,
      otherVolunteer: 0,
    }).execute();

    const account = await requireUserApi(database, userId);
    const tokens = createAuthTokenPair(
      { sub: userId, role: "USER", clubId: club.id },
      loginRefreshTtlSeconds,
    );
    await database.insertInto("UserSession").values({
      id: generateId(),
      userId,
      refreshTokenHash: tokens.refreshTokenHash,
      expiresAt: tokens.refreshTokenExpiresAt,
      revokedAt: null,
      rememberMe: 1,
    }).execute();

    return {
      user: account,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  });

  app.post("/api/v1/auth/login", async (request) => {
    const body = ensureObject(request.body, "Login");
    const username = requireString(body.username, "Username");
    const password = requireString(body.password, "Password");
    const rememberMe = body.rememberMe === undefined ? true : requireBoolean(body.rememberMe, "Remember me");

    const user = await database
      .selectFrom("User")
      .selectAll()
      .where("username", "=", username)
      .executeTakeFirst();
    if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      throw new HttpError(401, "Invalid credentials.");
    }
    if (user.status !== "ACTIVE") {
      throw new HttpError(403, "User account is not active.");
    }

    const tokens = createAuthTokenPair(
      { sub: user.id, role: user.role as "USER" | "COMPETITION_ADMIN" | "SYSTEM_ADMIN", clubId: user.clubId },
      rememberMe ? 30 * 24 * 60 * 60 : loginRefreshTtlSeconds,
    );

    await database.insertInto("UserSession").values({
      id: generateId(),
      userId: user.id,
      refreshTokenHash: tokens.refreshTokenHash,
      expiresAt: tokens.refreshTokenExpiresAt,
      revokedAt: null,
      rememberMe: toSqliteBoolean(rememberMe),
    }).execute();

    return {
      user: await requireUserApi(database, user.id),
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  });

  app.post("/api/v1/auth/refresh", async (request) => {
    const body = ensureObject(request.body, "Refresh token");
    const refreshToken = requireString(body.refreshToken, "Refresh token");
    const claims = verifyJwt(refreshToken, "refresh");
    const tokenHash = hashToken(refreshToken);

    const session = await database
      .selectFrom("UserSession")
      .selectAll()
      .where("refreshTokenHash", "=", tokenHash)
      .where("revokedAt", "is", null)
      .executeTakeFirst();
    if (!session) {
      throw new HttpError(401, "Refresh token is not active.");
    }

    const user = await requireUserRow(database, session.userId);
    if (user.status !== "ACTIVE") {
      throw new HttpError(403, "User account is not active.");
    }
    if (claims.sub !== user.id) {
      throw new HttpError(401, "Refresh token does not match the user.");
    }

    const nextTokens = createAuthTokenPair(
      { sub: user.id, role: user.role as "USER" | "COMPETITION_ADMIN" | "SYSTEM_ADMIN", clubId: user.clubId },
      session.rememberMe ? 30 * 24 * 60 * 60 : loginRefreshTtlSeconds,
    );

    await database.updateTable("UserSession").set({
      refreshTokenHash: nextTokens.refreshTokenHash,
      expiresAt: nextTokens.refreshTokenExpiresAt,
    }).where("id", "=", session.id).execute();

    return {
      user: await requireUserApi(database, user.id),
      accessToken: nextTokens.accessToken,
      refreshToken: nextTokens.refreshToken,
    };
  });

  app.post("/api/v1/auth/logout", async (request) => {
    const body = ensureObject(request.body, "Logout");
    const refreshToken = requireString(body.refreshToken, "Refresh token");
    const tokenHash = hashToken(refreshToken);
    const session = await database
      .selectFrom("UserSession")
      .selectAll()
      .where("refreshTokenHash", "=", tokenHash)
      .where("revokedAt", "is", null)
      .executeTakeFirst();
    if (!session) {
      throw new HttpError(404, "Session not found.");
    }

    await database.updateTable("UserSession").set({ revokedAt: new Date().toISOString() }).where("id", "=", session.id).execute();
    return { ok: true };
  });

  app.get("/api/v1/auth/me", async (request) => {
    const user = await resolveAccessUser(request, database);
    if (!user) {
      throw new HttpError(401, "Not authenticated.");
    }
    return requireUserApi(database, user.id);
  });

  app.patch("/api/v1/auth/me", async (request) => {
    const user = await resolveAccessUser(request, database);
    if (!user) {
      throw new HttpError(401, "Not authenticated.");
    }
    const body = ensureObject(request.body, "Profile");
    if (body.language !== undefined) {
      const language = requireString(body.language, "Language");
      if (!SUPPORTED_LANGUAGES.has(language)) {
        throw new HttpError(400, "Language must be en or nl.");
      }
      await database.updateTable("User").set({ language }).where("id", "=", user.id).execute();
    }
    return requireUserApi(database, user.id);
  });

  app.post("/api/v1/auth/password-reset/request", async (request) => {
    const body = ensureObject(request.body, "Password reset request");
    const email = requireString(body.email, "Email");
    const emailHash = hashEmail(email);
    const user = await database.selectFrom("User").selectAll().where("emailHash", "=", emailHash).executeTakeFirst();
    if (!user) {
      throw new HttpError(404, "No account found for that e-mail address.");
    }

    const token = generateToken();
    const tokenHash = hashToken(token);
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await database.insertInto("PasswordResetToken").values({
      id: generateId(),
      userId: user.id,
      emailHash,
      tokenHash,
      expiresAt,
      consumedAt: null,
    }).execute();

    return { resetToken: token, expiresAt };
  });

  app.post("/api/v1/auth/password-reset/confirm", async (request) => {
    const body = ensureObject(request.body, "Password reset confirmation");
    const email = requireString(body.email, "Email");
    const token = requireString(body.token, "Reset token");
    const password = requireString(body.password, "Password");
    const emailHash = hashEmail(email);
    const tokenHash = hashToken(token);

    const resetToken = await database
      .selectFrom("PasswordResetToken")
      .selectAll()
      .where("tokenHash", "=", tokenHash)
      .where("emailHash", "=", emailHash)
      .executeTakeFirst();
    if (!resetToken) {
      throw new HttpError(404, "Reset token not found.");
    }
    if (resetToken.consumedAt !== null) {
      throw new HttpError(409, "Reset token has already been used.");
    }
    if (new Date(resetToken.expiresAt).getTime() <= Date.now()) {
      throw new HttpError(409, "Reset token has expired.");
    }

    const newPasswordHash = hashPassword(password);
    await database.updateTable("User").set({
      passwordHash: newPasswordHash,
      status: "ACTIVE",
    }).where("id", "=", resetToken.userId).execute();
    await database.updateTable("PasswordResetToken").set({ consumedAt: new Date().toISOString() }).where("id", "=", resetToken.id).execute();

    return { ok: true };
  });

  app.patch("/api/v1/users/:id", async (request) => {
    const admin = await requireAdminUser(request, database);
    const id = requirePathParam(request, "id");
    const target = await requireUserRow(database, id);
    const body = ensureObject(request.body, "User");
    if (admin.role !== "SYSTEM_ADMIN") {
      // Without these limits a competition admin could make themselves system admin and bypass
      // every per-competition check, or move into another club to manage it.
      if (target.role === "SYSTEM_ADMIN" || body.role === "SYSTEM_ADMIN") {
        throw new HttpError(403, "Only a system admin can change system admins.");
      }
      if (id === admin.id && (body.role !== undefined || body.clubId !== undefined)) {
        throw new HttpError(403, "You can't change your own role or club.");
      }
    }
    const changes: Updateable<BackendDatabase["User"]> = {};

    if (body.clubId !== undefined) {
      changes.clubId = body.clubId === null ? null : requireString(body.clubId, "Club ID");
    }
    if (body.name !== undefined) {
      changes.name = requireString(body.name, "Name");
    }
    if (body.username !== undefined) {
      changes.username = requireString(body.username, "Username");
    }
    if (body.passwordHash !== undefined) {
      changes.passwordHash = body.passwordHash === null ? null : requireString(body.passwordHash, "Password hash");
    }
    if (body.emailHash !== undefined) {
      changes.emailHash = body.emailHash === null ? null : requireString(body.emailHash, "Email hash");
    }
    if (body.role !== undefined) {
      changes.role = requireAccountRole(body.role, "Role");
    }
    if (body.status !== undefined) {
      changes.status = requireString(body.status, "Status");
    }
    if (body.judgeVolunteer !== undefined) {
      changes.judgeVolunteer = toSqliteBoolean(requireBoolean(body.judgeVolunteer, "Judge volunteer"));
    }
    if (body.juryVolunteer !== undefined) {
      changes.juryVolunteer = toSqliteBoolean(requireBoolean(body.juryVolunteer, "Jury volunteer"));
    }
    if (body.tableVolunteer !== undefined) {
      changes.tableVolunteer = toSqliteBoolean(requireBoolean(body.tableVolunteer, "Table volunteer"));
    }
    if (body.otherVolunteer !== undefined) {
      changes.otherVolunteer = toSqliteBoolean(requireBoolean(body.otherVolunteer, "Other volunteer"));
    }

    if (Object.keys(changes).length > 0) {
      await database.updateTable("User").set(changes).where("id", "=", id).execute();
    }
    return requireUserApi(database, id, { includeSkills: true });
  });

  app.post("/api/v1/skills", async (request) => {
    // Skills are person data shared across events: only system and competition admins change them here.
    // Tournament admins edit skills through the scoped PATCH /api/v1/entries/:id/participant.
    await requireAdminUser(request, database);
    const body = ensureObject(request.body, "Skill");
    const userId = requireString(body.userId, "User ID");
    await requireUserRow(database, userId);
    const id = generateId();
    await database.insertInto("Skill").values({
      id,
      userId,
      skillName: requireString(body.skillName, "Skill name"),
      skillLevel: requirePositiveInteger(body.skillLevel, "Skill level"),
    }).execute();
    return requireSkillApi(database, id);
  });

  app.patch("/api/v1/skills/:id", async (request) => {
    // Skills are person data shared across events: only system and competition admins change them here.
    // Tournament admins edit skills through the scoped PATCH /api/v1/entries/:id/participant.
    await requireAdminUser(request, database);
    const id = requirePathParam(request, "id");
    await requireSkillRow(database, id);
    const body = ensureObject(request.body, "Skill");
    const changes: Partial<BackendDatabase["Skill"]> = {};

    if (body.userId !== undefined) {
      const userId = requireString(body.userId, "User ID");
      await requireUserRow(database, userId);
      changes.userId = userId;
    }
    if (body.skillName !== undefined) {
      changes.skillName = requireString(body.skillName, "Skill name");
    }
    if (body.skillLevel !== undefined) {
      changes.skillLevel = requirePositiveInteger(body.skillLevel, "Skill level");
    }

    if (Object.keys(changes).length > 0) {
      await database.updateTable("Skill").set(changes).where("id", "=", id).execute();
    }
    return requireSkillApi(database, id);
  });

  app.delete("/api/v1/skills/:id", async (request, reply) => {
    // Skills are person data shared across events: only system and competition admins change them here.
    // Tournament admins edit skills through the scoped PATCH /api/v1/entries/:id/participant.
    await requireAdminUser(request, database);
    const id = requirePathParam(request, "id");
    await requireSkillRow(database, id);
    await database.deleteFrom("Skill").where("id", "=", id).execute();
    reply.status(204).send();
  });

  app.get("/api/v1/events", async (request) => {
    const viewer = await resolveAccessUser(request, database);
    const query = (request.query ?? {}) as Record<string, unknown>;
    const includeArchived = query.includeArchived === "true";
    return database.transaction().execute(async (trx) => {
      await syncAllPlannerArtifacts(trx);
      const events = await loadEvents(trx);
      // Management list (spec 3.1, plan decision 5): drafts only for their admins, archived only when asked for.
      const adminOf = new Set(
        viewer
          ? (await trx.selectFrom("EventAdmin").select("eventId").where("userId", "=", viewer.id).execute()).map((row) => row.eventId)
          : [],
      );
      const systemAdmin = viewer?.role === "SYSTEM_ADMIN";
      return events.filter((event) => {
        if (event.status === "DRAFT") return systemAdmin || adminOf.has(event.id);
        if (event.status === "ARCHIVED") return includeArchived;
        return true;
      });
    });
  });

  app.get("/api/v1/events/:id", async (request) => {
    const id = requirePathParam(request, "id");
    return database.transaction().execute(async (trx) => {
      await syncEventArtifacts(trx, id);
      return requireEventDetail(trx, id);
    });
  });

  app.post("/api/v1/events", async (request) => {
    const creator = await requireUser(request, database);
    const body = ensureObject(request.body, "Event");
    if (body.rulesetId !== undefined && body.rulesetId !== null) {
      throw new HttpError(400, "Event ruleset can only be selected after the event has been created.");
    }

    const id = generateId();
    await database.transaction().execute(async (trx) => {
      await trx.insertInto("Event").values({
        id,
        eventName: requireString(body.eventName, "Event name"),
        rulesetId: null,
        allFightersAreVolunteers: body.allFightersAreVolunteers === undefined
          ? 0
          : toSqliteBoolean(requireBoolean(body.allFightersAreVolunteers, "All fighters are volunteers")),
        isPublic: 0,
        ...parseEventPlace(body, { forCreate: true }),
      }).execute();
      await trx.insertInto("EventAdmin").values({
        eventId: id,
        userId: creator.id,
        addedByUserId: creator.id,
        createdAt: app.now().toISOString(),
      }).execute();
      await insertDefaultEventColors(trx, id);
    });
    return toEventMutationResult(await requireEventApi(database, id));
  });

  app.get("/api/v1/events/:id/admins", async (request) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    await requireEventAdmin(database, eventId, user);
    return { admins: await listEventAdmins(database, eventId) };
  });

  app.get("/api/v1/events/:id/admin-candidates", async (request) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    await requireEventAdmin(database, eventId, user);
    const candidates = await database
      .selectFrom("User")
      .select(["id", "name", "username"])
      .where("status", "=", "ACTIVE")
      .orderBy("username")
      .execute();
    return { candidates };
  });

  app.post("/api/v1/events/:id/admins", async (request) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    const body = ensureObject(request.body, "Event admin");
    const targetUserId = requireString(body.userId, "User ID");
    await database.transaction().execute(async (trx) => {
      await requireEventAdminTargetAssignmentAccess(trx, eventId, user);
      await requireEventWritable(trx, eventId);
      const target = await requireUserRow(trx, targetUserId);
      if (target.status !== "ACTIVE") {
        throw new HttpError(409, "An inactive account cannot be assigned as an event admin.");
      }
      await trx.insertInto("EventAdmin").values({
        eventId,
        userId: targetUserId,
        addedByUserId: user.id,
        createdAt: app.now().toISOString(),
      }).onConflict((conflict) => conflict.columns(["eventId", "userId"]).doNothing()).execute();
    });
    return { admins: await listEventAdmins(database, eventId) };
  });

  app.delete("/api/v1/events/:id/admins/:userId", async (request, reply) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    const targetUserId = requirePathParam(request, "userId");
    await database.transaction().execute(async (trx) => {
      await requireEventAdmin(trx, eventId, user);
      await requireEventWritable(trx, eventId);
      const membership = await trx
        .selectFrom("EventAdmin")
        .select("userId")
        .where("eventId", "=", eventId)
        .where("userId", "=", targetUserId)
        .executeTakeFirst();
      if (!membership) {
        throw new HttpError(404, "Event admin not found.");
      }
      const adminCount = await trx
        .selectFrom("EventAdmin")
        .select((eb) => eb.fn.count<number>("userId").as("count"))
        .where("eventId", "=", eventId)
        .executeTakeFirst();
      if ((adminCount?.count ?? 0) <= 1) {
        throw new HttpError(409, "An event must keep at least one assigned admin.");
      }
      await trx.deleteFrom("EventAdmin")
        .where("eventId", "=", eventId)
        .where("userId", "=", targetUserId)
        .execute();
    });
    reply.status(204).send();
  });

  app.patch("/api/v1/events/:id", async (request) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    await requireEventAdmin(database, id, user);
    const body = ensureObject(request.body, "Event");
    // Only the isPublic flag may change on a finished Event (spec section 3.2).
    if (Object.keys(body).some((key) => key !== "isPublic")) await requireEventWritable(database, id);
    const changes: Updateable<BackendDatabase["Event"]> = {};
    if (body.status !== undefined) {
      throw new HttpError(400, "The status changes through POST /api/v1/events/:id/transitions.");
    }
    const current = await database.selectFrom("Event").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
    const place = parseEventPlace(body, { forCreate: false });
    Object.assign(changes, place);
    if (current.status !== "DRAFT") {
      const next = { date: current.date, venueName: current.venueName, address: current.address, ...place };
      if (!next.date || !next.venueName || !next.address) {
        throw new HttpError(409, "A published event keeps its date, venue and address.", undefined, { reason: "PLACE_AND_DATE_REQUIRED" });
      }
    }
    if (body.minimumOfficials !== undefined) {
      Object.assign(changes, parseMinimumOfficials(body.minimumOfficials));
    }
    if (body.startTimeMinutes !== undefined) {
      changes.startTimeMinutes = requireTimeOfDay(body.startTimeMinutes);
    }
    if (body.endTimeMinutes !== undefined) {
      changes.endTimeMinutes = body.endTimeMinutes === null ? null : requireTimeOfDay(body.endTimeMinutes);
    }
    const start = changes.startTimeMinutes ?? current.startTimeMinutes;
    const end = changes.endTimeMinutes === undefined ? current.endTimeMinutes : changes.endTimeMinutes;
    if (end !== null && end !== undefined && end <= start) {
      throw new HttpError(400, "The end time must be after the start time.");
    }

    if (body.eventName !== undefined) {
      changes.eventName = requireString(body.eventName, "Event name");
    }
    if (body.rulesetId !== undefined) {
      changes.rulesetId = body.rulesetId === null
        ? null
        : (await requireRulesetForEvent(database, requireString(body.rulesetId, "Ruleset ID"), id, "Event ruleset")).id;
    }
    if (body.allFightersAreVolunteers !== undefined) {
      changes.allFightersAreVolunteers = toSqliteBoolean(
        requireBoolean(body.allFightersAreVolunteers, "All fighters are volunteers"),
      );
    }
    if (body.isPublic !== undefined) {
      changes.isPublic = toSqliteBoolean(requireBoolean(body.isPublic, "Public"));
    }
    if (body.doorAddsAllowed !== undefined) {
      changes.doorAddsAllowed = toSqliteBoolean(requireBoolean(body.doorAddsAllowed, "Door adds allowed"));
    }
    if (body.protectionCheckMode !== undefined) {
      changes.protectionCheckMode = requireProtectionCheckMode(body.protectionCheckMode);
    }

    if (Object.keys(changes).length > 0) {
      await database.updateTable("Event").set(changes).where("id", "=", id).execute();
    }
    return toEventMutationResult(await requireEventApi(database, id));
  });

  app.delete("/api/v1/events/:id", async (request, reply) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    await requireEventAdmin(database, id, user);
    const logos = await database.selectFrom("EventLogo").select("id").where("eventId", "=", id).execute();
    await database.deleteFrom("Event").where("id", "=", id).execute();
    await logoFiles.remove(logos.map((logo) => logo.id));
    reply.status(204).send();
  });

  app.get("/api/v1/events/:id/rulesets", async (request) =>
    listRulesetDetails(database, requirePathParam(request, "id")));

  app.post("/api/v1/events/:id/rulesets", async (request) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    await requireEventAdmin(database, eventId, user);
    await requireEventWritable(database, eventId);
    const body = ensureObject(request.body, "Ruleset");
    const sourceRulesetId = body.baseRulesetId === undefined ? undefined : optionalString(body.baseRulesetId);
    const source = sourceRulesetId
      ? await requireRulesetForEvent(database, sourceRulesetId, eventId, "Ruleset template")
      : undefined;
    const name = body.name !== undefined
      ? requireString(body.name, "Ruleset name")
      : source?.name ?? "Nieuwe ruleset";
    const version = await nextRulesetVersion(database, eventId, name);
    const definition = body.definition === undefined
      ? ensureJsonValue(parseExistingRulesetDefinition(source?.definition))
      : body.definition === null
        ? null
        : ensureJsonValue(body.definition);
    const id = generateId();

    await database.insertInto("Ruleset").values({
      id,
      eventId,
      name,
      version,
      definition: definition === null ? null : JSON.stringify(definition),
    }).execute();
    return requireRulesetDetail(database, id);
  });

  app.get("/api/v1/rulesets/:id", async (request) =>
    requireRulesetDetail(database, requirePathParam(request, "id")));

  app.patch("/api/v1/rulesets/:id", async (request) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    const existing = await requireRulesetDetail(database, id);
    await requireEventAdmin(database, existing.eventId, user);
    await requireEventWritable(database, existing.eventId);
    if (existing.locked) {
      throw new HttpError(409, "A ruleset that is already used in a match cannot be altered.");
    }

    const body = ensureObject(request.body, "Ruleset");
    const changes: Partial<BackendDatabase["Ruleset"]> = {};

    if (body.name !== undefined) {
      const name = requireString(body.name, "Ruleset name");
      if (name !== existing.name) {
        const conflict = await database.selectFrom("Ruleset")
          .select(["id"])
          .where("eventId", "=", existing.eventId)
          .where("name", "=", name)
          .where("version", "=", existing.version)
          .where("id", "!=", id)
          .executeTakeFirst();
        if (conflict) {
          throw new HttpError(409, "A ruleset with this name and version already exists in this event.");
        }
      }
      changes.name = name;
    }
    if (body.definition !== undefined) {
      const definition = body.definition === null ? null : ensureJsonValue(body.definition);
      changes.definition = definition === null ? null : JSON.stringify(definition);
    }

    if (Object.keys(changes).length > 0) {
      await database.updateTable("Ruleset").set(changes).where("id", "=", id).execute();
    }
    return requireRulesetDetail(database, id);
  });

  app.get("/api/v1/events/:id/schedule", async (request) => {
    const eventId = requirePathParam(request, "id");
    return database.transaction().execute(async (trx) => {
      await syncEventArtifacts(trx, eventId);
      return requireEventScheduleResponse(trx, eventId);
    });
  });

  app.patch("/api/v1/events/:id/schedule", async (request) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    await requireEventAdmin(database, eventId, user);
    await requireEventWritable(database, eventId);
    const body = ensureObject(request.body, "Event schedule");
    const schedule = await ensureSchedule(database, eventId);
    const changes: Partial<BackendDatabase["EventSchedule"]> = {};

    if (body.startTimeMinutes !== undefined) {
      // One source (plan decision 7): the planning starts at the Event's start time.
      const startTimeMinutes = requireTimeOfDay(body.startTimeMinutes);
      const event = await database.selectFrom("Event").select("endTimeMinutes").where("id", "=", eventId).executeTakeFirstOrThrow();
      if (event.endTimeMinutes !== null && event.endTimeMinutes <= startTimeMinutes) {
        throw new HttpError(400, "The end time must be after the start time.");
      }
      await database.updateTable("Event").set({ startTimeMinutes }).where("id", "=", eventId).execute();
    }
    if (body.currentTimeSlotId !== undefined) {
      if (body.currentTimeSlotId === null) {
        changes.currentTimeSlotId = null;
      } else {
        const timeSlot = await requireScheduleTimeSlotRow(
          database,
          requireString(body.currentTimeSlotId, "Current time slot ID"),
        );
        if (timeSlot.scheduleId !== schedule.id) {
          throw new HttpError(400, "Current time slot must belong to the same event schedule.");
        }
        changes.currentTimeSlotId = timeSlot.id;
      }
    }

    if (Object.keys(changes).length > 0) {
      await database.updateTable("EventSchedule").set(changes).where("id", "=", schedule.id).execute();
    }
    return (await requireEventScheduleResponse(database, eventId)).schedule;
  });

  app.post("/api/v1/events/:id/schedule/slots", async (request) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    await requireEventAdmin(database, eventId, user);
    await requireEventWritable(database, eventId);
    const body = ensureObject(request.body, "Schedule time slot");
    const schedule = await ensureSchedule(database, eventId);
    const slots = await database
      .selectFrom("ScheduleTimeSlot")
      .select(["id", "order"])
      .where("scheduleId", "=", schedule.id)
      .orderBy("order asc")
      .execute();
    let requestedOrder = slots.length;
    if (body.order !== undefined) {
      requestedOrder = requireInteger(body.order, "Time slot order");
      if (requestedOrder < 0) {
        throw new HttpError(400, "Time slot order must be 0 or greater.");
      }
      requestedOrder = Math.max(firstFightingOrder(slots), Math.min(requestedOrder, slots.length));
      for (const slot of slots.filter((item) => item.order >= requestedOrder)) {
        await database
          .updateTable("ScheduleTimeSlot")
          .set({ order: slot.order + 1 })
          .where("id", "=", slot.id)
          .execute();
      }
    }
    const id = generateId();
    await database.insertInto("ScheduleTimeSlot").values({
      id,
      scheduleId: schedule.id,
      order: requestedOrder,
      durationMinutes: requireTimeSlotDuration(body.durationMinutes),
      label: requireString(body.label, "Time slot label"),
      color: body.color === undefined || body.color === null ? null : requireString(body.color, "Time slot color"),
      isBreak: body.isBreak === undefined ? 0 : toSqliteBoolean(requireBoolean(body.isBreak, "Time slot break flag")),
    }).execute();
    return requireScheduleTimeSlotApi(database, id);
  });

  app.patch("/api/v1/schedule-time-slots/:id", async (request) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    const timeSlot = await requireScheduleTimeSlotRow(database, id);
    const schedule = await database.selectFrom("EventSchedule")
      .select("eventId")
      .where("id", "=", timeSlot.scheduleId)
      .executeTakeFirstOrThrow();
    await requireEventAdmin(database, schedule.eventId, user);
    await requireEventWritable(database, schedule.eventId);
    const body = ensureObject(request.body, "Schedule time slot");
    const changes: Updateable<BackendDatabase["ScheduleTimeSlot"]> = {};
    if (timeSlot.isCheckIn && (body.order !== undefined || body.isBreak !== undefined)) {
      throw checkInSlotError("The check-in time slot stays first and cannot become a break.");
    }

    if (body.durationMinutes !== undefined) {
      changes.durationMinutes = requireTimeSlotDuration(body.durationMinutes);
    }
    if (body.label !== undefined) {
      changes.label = requireString(body.label, "Time slot label");
    }
    if (body.color !== undefined) {
      changes.color = body.color === null ? null : requireString(body.color, "Time slot color");
    }
    if (body.isBreak !== undefined) {
      const isBreak = requireBoolean(body.isBreak, "Time slot break flag");
      const phaseCount = await database
        .selectFrom("ScheduledPhase")
        .select((expressionBuilder) => expressionBuilder.fn.count<number>("id").as("count"))
        .where("timeSlotId", "=", timeSlot.id)
        .executeTakeFirst();
      if (isBreak && (phaseCount?.count ?? 0) > 0) {
        throw new HttpError(409, "A time slot with phase assignments cannot become a break.");
      }
      changes.isBreak = toSqliteBoolean(isBreak);
    }

    if (body.order !== undefined) {
      const requestedOrder = requireInteger(body.order, "Time slot order");
      if (requestedOrder < 0) {
        throw new HttpError(400, "Time slot order must be 0 or greater.");
      }
      const slots = await database
        .selectFrom("ScheduleTimeSlot")
        .select(["id", "order"])
        .where("scheduleId", "=", timeSlot.scheduleId)
        .orderBy("order asc")
        .execute();
      const withoutCurrent = slots.filter((slot) => slot.id !== id);
      const checkInFirst = await database
        .selectFrom("ScheduleTimeSlot")
        .select("id")
        .where("scheduleId", "=", timeSlot.scheduleId)
        .where("isCheckIn", "=", 1)
        .executeTakeFirst();
      if (checkInFirst && requestedOrder === 0) {
        throw checkInSlotError("Nothing goes before the check-in time slot.");
      }
      const clampedOrder = Math.max(0, Math.min(requestedOrder, withoutCurrent.length));
      withoutCurrent.splice(clampedOrder, 0, { id, order: timeSlot.order });
      for (let index = 0; index < withoutCurrent.length; index += 1) {
        const slot = withoutCurrent[index];
        if (!slot) continue;
        await database
          .updateTable("ScheduleTimeSlot")
          .set({ order: index })
          .where("id", "=", slot.id)
          .execute();
      }
    }

    if (Object.keys(changes).length > 0) {
      await database.updateTable("ScheduleTimeSlot").set(changes).where("id", "=", id).execute();
    }
    return requireScheduleTimeSlotApi(database, id);
  });

  app.delete("/api/v1/schedule-time-slots/:id", async (request, reply) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    const timeSlot = await requireScheduleTimeSlotRow(database, id);
    const schedule = await database.selectFrom("EventSchedule")
      .select("eventId")
      .where("id", "=", timeSlot.scheduleId)
      .executeTakeFirstOrThrow();
    await requireEventAdmin(database, schedule.eventId, user);
    await requireEventWritable(database, schedule.eventId);
    if (timeSlot.isCheckIn) {
      throw checkInSlotError("The check-in time slot cannot be deleted.");
    }
    const phaseCount = await database
      .selectFrom("ScheduledPhase")
      .select((expressionBuilder) => expressionBuilder.fn.count<number>("id").as("count"))
      .where("timeSlotId", "=", id)
      .executeTakeFirst();
    if ((phaseCount?.count ?? 0) > 0) {
      throw new HttpError(409, "Remove phase assignments before deleting this time slot.");
    }
    await database.deleteFrom("ScheduleTimeSlot").where("id", "=", id).execute();
    reply.status(204).send();
  });

  app.post("/api/v1/scheduled-phases", async (request) => {
    const user = await requireUser(request, database);
    const body = ensureObject(request.body, "Scheduled phase");
    const stageId = requireString(body.stageId, "Stage ID");
    const arenaId = requireString(body.arenaId, "Arena ID");
    const timeSlotId = requireString(body.timeSlotId, "Time slot ID");
    const id = generateId();
    return database.transaction().execute(async (trx) => {
      const stage = await requireStageRow(trx, stageId);
      await requireEventOrTournamentAdmin(trx, stage.tournamentId, user);
      await requireTournamentWritable(trx, stage.tournamentId);
      await validateScheduledPhase(trx, stageId, arenaId, timeSlotId);
      await trx.insertInto("ScheduledPhase").values({ id, stageId, arenaId, timeSlotId }).execute();
      await syncStageArtifacts(trx, [stageId]);
      return requireScheduledPhaseApi(trx, id);
    });
  });

  app.patch("/api/v1/scheduled-phases/:id", async (request) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    const body = ensureObject(request.body, "Scheduled phase");
    return database.transaction().execute(async (trx) => {
      const existing = await requireScheduledPhaseRow(trx, id);
      const stageId = body.stageId === undefined ? existing.stageId : requireString(body.stageId, "Stage ID");
      const currentStage = await requireStageRow(trx, existing.stageId);
      await requireEventOrTournamentAdmin(trx, currentStage.tournamentId, user);
      await requireTournamentWritable(trx, currentStage.tournamentId);
      await requireMatchesNotStarted(trx, await matchIdsOfPhase(trx, id));
      const nextStage = await requireStageRow(trx, stageId);
      await requireEventOrTournamentAdmin(trx, nextStage.tournamentId, user);
      const arenaId = body.arenaId === undefined ? existing.arenaId : requireString(body.arenaId, "Arena ID");
      const timeSlotId = body.timeSlotId === undefined ? existing.timeSlotId : requireString(body.timeSlotId, "Time slot ID");
      await validateScheduledPhase(trx, stageId, arenaId, timeSlotId, id);
      await trx.updateTable("ScheduledPhase").set({ stageId, arenaId, timeSlotId }).where("id", "=", id).execute();
      await syncStageArtifacts(trx, [existing.stageId, stageId]);
      return requireScheduledPhaseApi(trx, id);
    });
  });

  app.delete("/api/v1/scheduled-phases/:id", async (request, reply) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    await database.transaction().execute(async (trx) => {
      const existing = await requireScheduledPhaseRow(trx, id);
      const stage = await requireStageRow(trx, existing.stageId);
      await requireEventOrTournamentAdmin(trx, stage.tournamentId, user);
      await requireTournamentWritable(trx, stage.tournamentId);
      await requireMatchesNotStarted(trx, await matchIdsOfPhase(trx, id));
      const assignedMatch = await trx
        .selectFrom("ScheduledMatch")
        .select("matchId")
        .where("scheduledPhaseId", "=", id)
        .executeTakeFirst();
      if (assignedMatch) {
        throw new HttpError(409, "Remove scheduled match orders before deleting this scheduled phase.");
      }
      await trx.deleteFrom("ScheduledPhase").where("id", "=", id).execute();
      await syncStageArtifacts(trx, [existing.stageId]);
    });
    reply.status(204).send();
  });

  app.post("/api/v1/scheduled-phases/:id/assignments", async (request) => {
    const adminUser = await requireUser(request, database);
    const scheduledPhaseId = requirePathParam(request, "id");
    const body = ensureObject(request.body, "Scheduled assignment");
    const scheduledPhase = await requireScheduledPhaseRow(database, scheduledPhaseId);
    const stage = await requireStageRow(database, scheduledPhase.stageId);
    await requireEventOrTournamentAdmin(database, stage.tournamentId, adminUser);
    await requireTournamentWritable(database, stage.tournamentId);
    const tournament = await requireTournamentRow(database, stage.tournamentId);
    const arena = await requireArenaRow(database, scheduledPhase.arenaId);
    const userId = requireString(body.userId, "User ID");
    const role = parseScheduleRole(body.role);
    const user = await requireUserRow(database, userId);
    // Fighters: an entry in this tournament whose event participant has not withdrawn. Officials: a volunteer of
    // the Event (volunteering is Event-level, spec 2026-12-08 section 3.6) who has not withdrawn.
    if (role === "FIGHTER") {
      const fighterEntries = await database.selectFrom("Entry")
        .innerJoin("Tournament", "Tournament.id", "Entry.tournamentId")
        .innerJoin("EventParticipant", "EventParticipant.id", "Entry.eventParticipantId")
        .select(["Entry.tournamentId as tournamentId"])
        .where("Entry.userId", "=", userId)
        .where("Tournament.eventId", "=", arena.eventId)
        .where("EventParticipant.status", "!=", "WITHDRAWN")
        .where("Entry.disqualifiedAt", "is", null)
        .execute();
      if (fighterEntries.length === 0) {
        throw new HttpError(400, `${user.username} is not registered as a fighter for this event.`);
      }
      if (!fighterEntries.some((entry) => entry.tournamentId === tournament.id)) {
        throw new HttpError(400, `${user.username} is not registered for this tournament.`);
      }
    } else {
      const volunteer = await database.selectFrom("EventParticipant")
        .select("id")
        .where("eventId", "=", arena.eventId)
        .where("userId", "=", userId)
        .where("isVolunteer", "=", 1)
        .where("status", "!=", "WITHDRAWN")
        .executeTakeFirst();
      if (!volunteer) {
        throw new HttpError(400, `${user.username} is not a volunteer for this event.`);
      }
    }

    const conflict = await database.selectFrom("ScheduledAssignment")
      .innerJoin("ScheduledPhase", "ScheduledPhase.id", "ScheduledAssignment.scheduledPhaseId")
      .select(["ScheduledAssignment.id as id"])
      .where("ScheduledAssignment.userId", "=", userId)
      .where("ScheduledPhase.timeSlotId", "=", scheduledPhase.timeSlotId)
      .executeTakeFirst();
    if (conflict) {
      throw new HttpError(409, `${user.username} is already assigned in this time slot.`);
    }

    if (role === "FIGHTER") {
      const assignedRoleCount = await database.selectFrom("ScheduledAssignment")
        .select((expressionBuilder) => expressionBuilder.fn.count<number>("id").as("count"))
        .where("scheduledPhaseId", "=", scheduledPhase.id)
        .where("role", "=", role)
        .executeTakeFirst();
      const roleLimit = Math.max(1, stage.maxPoolSize ?? stage.preferredPoolSize ?? 6);
      if ((assignedRoleCount?.count ?? 0) >= roleLimit) {
        throw new HttpError(409, `${role} already has the maximum of ${roleLimit} assignment${roleLimit === 1 ? "" : "s"}.`);
      }
    }

    const id = generateId();
    return database.transaction().execute(async (trx) => {
      await trx.insertInto("ScheduledAssignment").values({
        id,
        scheduledPhaseId: scheduledPhase.id,
        userId,
        role,
      }).execute();
      await syncStageArtifacts(trx, [stage.id]);
      return requireScheduledAssignmentApi(trx, id);
    });
  });

  app.delete("/api/v1/scheduled-assignments/:id", async (request, reply) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    await database.transaction().execute(async (trx) => {
      const assignment = await requireScheduledAssignmentRow(trx, id);
      const phase = await requireScheduledPhaseRow(trx, assignment.scheduledPhaseId);
      const stage = await requireStageRow(trx, phase.stageId);
      await requireEventOrTournamentAdmin(trx, stage.tournamentId, user);
      await requireTournamentWritable(trx, stage.tournamentId);
      await requireMatchesNotStarted(trx, await matchIdsOfPhase(trx, phase.id));
      await trx.deleteFrom("ScheduledAssignment").where("id", "=", id).execute();
      await syncStageArtifacts(trx, [phase.stageId]);
    });
    reply.status(204).send();
  });

  app.post("/api/v1/tournaments", async (request) => {
    const creator = await requireUser(request, database);
    const body = ensureObject(request.body, "Tournament");
    const eventId = requireString(body.eventId, "Event ID");
    await requireEventAdmin(database, eventId, creator);
    await requireEventWritable(database, eventId);
    const rulesetId = body.rulesetId === undefined
      ? undefined
      : body.rulesetId === null
        ? null
        : (await requireRulesetForEvent(database, requireString(body.rulesetId, "Ruleset ID"), eventId, "Tournament ruleset")).id;
    const order = body.order === undefined ? 0 : requirePositiveInteger(body.order, "Tournament order");
    const structure = parseTournamentStructure(body);
    const usedColors = await database.selectFrom("Tournament").select(["color"]).where("eventId", "=", eventId).execute();
    const used = new Set(usedColors.map((row) => row.color));
    const color = tournamentColors.find((candidate) => !used.has(candidate))
      ?? tournamentColors[usedColors.length % tournamentColors.length]
      ?? "#5B8CFF";

    const tournamentId = generateId();
    const poolStageId = generateId();
    await database.transaction().execute(async (trx) => {
      await trx.insertInto("Tournament").values({
        id: tournamentId,
        eventId,
        createdByUserId: creator.id,
        name: requireString(body.name, "Tournament name"),
        rulesetId: rulesetId ?? null,
        currentStageId: null,
        order,
        color,
      }).execute();
      await trx.insertInto("TournamentAdmin").values({
        tournamentId,
        userId: creator.id,
        addedByUserId: creator.id,
        createdAt: app.now().toISOString(),
      }).execute();

      const baseStage = (id: string, type: StageType): Insertable<BackendDatabase["Stage"]> => ({
        id,
        tournamentId,
        type,
        name: null,
        rulesetId: null,
        minPoolSize: type === "POOL" ? 4 : null,
        maxPoolSize: type === "POOL" ? 6 : null,
        preferredPoolSize: type === "POOL" ? 5 : null,
        eliminationParticipantCount: null,
        timeBetweenMatchesMinutes: 2,
      });
      const rootStageId = structure.root ? generateId() : null;
      const stagesToInsert: Array<Insertable<BackendDatabase["Stage"]>> = [];
      if (structure.pools) stagesToInsert.push(baseStage(poolStageId, "POOL"));
      if (structure.root && rootStageId) {
        const rootCount = structure.root === "ELIMINATION"
          ? structure.eliminationParticipantCount
          : structure.root === "SEMI_FINAL"
            ? 4
            : structure.bracket.bronzeMatch ? 4 : 2;
        stagesToInsert.push({
          ...baseStage(rootStageId, structure.root),
          eliminationParticipantCount: rootCount,
          ...bracketColumns(structure.bracket),
        });
      }
      // Pools directly to the finals: the finals stages exist from the start so their time slots can be planned
      // before the finals are filled from the pool results.
      if (structure.root === "SEMI_FINAL" || structure.root === "FINAL") {
        if (structure.bracket.bronzeMatch) stagesToInsert.push(baseStage(generateId(), "BRONZE_FINAL"));
        if (structure.root === "SEMI_FINAL") stagesToInsert.push(baseStage(generateId(), "FINAL"));
      }
      if (stagesToInsert.length > 0) await trx.insertInto("Stage").values(stagesToInsert).execute();

      await trx
        .updateTable("Tournament")
        .set({ currentStageId: structure.pools ? poolStageId : rootStageId })
        .where("id", "=", tournamentId)
        .execute();
      // Separate Final / Bronze final stages (per the elimination stage's settings) exist from the start, so
      // their time slots can be planned in the Event planner before the bracket is generated.
      if (structure.root === "ELIMINATION" && rootStageId) await syncFinalStages(trx, rootStageId);
      // The Event is the only live switch: a tournament added to a live Event is live at once (spec section 3.4).
      const event = await trx.selectFrom("Event").select("status").where("id", "=", eventId).executeTakeFirstOrThrow();
      if (event.status === "LIVE") {
        await activateDatabaseTournament(trx, tournamentId, creator.id, app.now().toISOString(), { allowEmpty: true });
      }
    });
    return requireTournamentApi(database, tournamentId);
  });

  app.get("/api/v1/tournaments/:id/admins", async (request) => {
    const user = await requireUser(request, database);
    const tournamentId = requirePathParam(request, "id");
    await requireEventTournamentAdmin(database, tournamentId, user);
    return { admins: await listTournamentAdmins(database, tournamentId) };
  });

  app.get("/api/v1/tournaments/:id/admin-candidates", async (request) => {
    const user = await requireUser(request, database);
    const tournamentId = requirePathParam(request, "id");
    await requireEventTournamentAdmin(database, tournamentId, user);
    const candidates = await database
      .selectFrom("User")
      .select(["id", "name", "username"])
      .where("status", "=", "ACTIVE")
      .orderBy("username")
      .execute();
    return { candidates };
  });

  app.post("/api/v1/tournaments/:id/admins", async (request) => {
    const user = await requireUser(request, database);
    const tournamentId = requirePathParam(request, "id");
    const body = ensureObject(request.body, "Tournament admin");
    const targetUserId = requireString(body.userId, "User ID");
    await database.transaction().execute(async (trx) => {
      await requireTournamentRow(trx, tournamentId);
      await requireTournamentWritable(trx, tournamentId);
      const adminCount = await trx
        .selectFrom("TournamentAdmin")
        .select((eb) => eb.fn.count<number>("userId").as("count"))
        .where("tournamentId", "=", tournamentId)
        .executeTakeFirst();
      if ((adminCount?.count ?? 0) === 0 && user.role !== "SYSTEM_ADMIN") {
        throw new HttpError(403, "Only a system admin may assign the first admin to an existing tournament.");
      }
      if ((adminCount?.count ?? 0) > 0) {
        await requireEventTournamentAdmin(trx, tournamentId, user);
      }
      const targetUser = await requireUserRow(trx, targetUserId);
      if (targetUser.status !== "ACTIVE") {
        throw new HttpError(409, "An inactive account cannot be assigned as a tournament admin.");
      }
      await trx
        .insertInto("TournamentAdmin")
        .values({
          tournamentId,
          userId: targetUserId,
          addedByUserId: user.id,
          createdAt: app.now().toISOString(),
        })
        .onConflict((conflict) => conflict.columns(["tournamentId", "userId"]).doNothing())
        .execute();
    });
    return { admins: await listTournamentAdmins(database, tournamentId) };
  });

  app.delete("/api/v1/tournaments/:id/admins/:userId", async (request, reply) => {
    const user = await requireUser(request, database);
    const tournamentId = requirePathParam(request, "id");
    const targetUserId = requirePathParam(request, "userId");
    await database.transaction().execute(async (trx) => {
      await requireEventTournamentAdmin(trx, tournamentId, user);
      await requireTournamentWritable(trx, tournamentId);
      const membership = await trx
        .selectFrom("TournamentAdmin")
        .select("userId")
        .where("tournamentId", "=", tournamentId)
        .where("userId", "=", targetUserId)
        .executeTakeFirst();
      if (!membership) throw new HttpError(404, "Tournament admin not found.");
      const adminCount = await trx
        .selectFrom("TournamentAdmin")
        .select((eb) => eb.fn.count<number>("userId").as("count"))
        .where("tournamentId", "=", tournamentId)
        .executeTakeFirst();
      if ((adminCount?.count ?? 0) <= 1) {
        throw new HttpError(409, "A tournament must keep at least one assigned admin.");
      }
      await trx
        .deleteFrom("TournamentAdmin")
        .where("tournamentId", "=", tournamentId)
        .where("userId", "=", targetUserId)
        .execute();
    });
    reply.status(204).send();
  });

  app.patch("/api/v1/tournaments/:id", async (request) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    const currentTournament = await requireTournamentRow(database, id);
    await requireEventTournamentAdmin(database, id, user);
    await requireTournamentWritable(database, id);
    const body = ensureObject(request.body, "Tournament");
    const changes: Updateable<BackendDatabase["Tournament"]> = {};

    if (body.eventId !== undefined) {
      const eventId = requireString(body.eventId, "Event ID");
      const targetEvent = await requireEventRow(database, eventId);
      if (eventId !== currentTournament.eventId) {
        await requireEventAdmin(database, currentTournament.eventId, user);
        await requireEventAdmin(database, eventId, user);
        await requireEventWritable(database, eventId);
        const sourceEvent = await requireEventRow(database, currentTournament.eventId);
        requireNotLiveForMove(sourceEvent.status, targetEvent.status);
      }
      changes.eventId = eventId;
    }
    if (body.name !== undefined) {
      changes.name = requireString(body.name, "Tournament name");
    }
    if (body.rulesetId !== undefined) {
      if (body.rulesetId === null) {
        changes.rulesetId = null;
      } else {
        const eventId = changes.eventId ?? currentTournament.eventId;
        changes.rulesetId = (await requireRulesetForEvent(
          database,
          requireString(body.rulesetId, "Ruleset ID"),
          eventId,
          "Tournament ruleset",
        )).id;
      }
    }
    if (body.order !== undefined) {
      changes.order = requirePositiveInteger(body.order, "Tournament order");
    }
    if (body.doorAddsAllowed !== undefined) {
      changes.doorAddsAllowed = toSqliteBoolean(requireBoolean(body.doorAddsAllowed, "Door adds allowed"));
    }
    if (body.protectionCheck !== undefined) {
      changes.protectionCheck = toSqliteBoolean(requireBoolean(body.protectionCheck, "Protection check"));
    }
    if (body.currentStageId !== undefined) {
      if (body.currentStageId === null) {
        changes.currentStageId = null;
      } else {
        const currentStage = await requireStageRow(database, requireString(body.currentStageId, "Current stage ID"));
        if (currentStage.tournamentId !== id) {
          throw new HttpError(400, "Current stage must belong to the same tournament.");
        }
        changes.currentStageId = currentStage.id;
      }
    }

    const nextEventId = changes.eventId ?? currentTournament.eventId;
    const nextRulesetId = changes.rulesetId === undefined ? currentTournament.rulesetId : changes.rulesetId;
    if (nextRulesetId) {
      await requireRulesetForEvent(database, nextRulesetId, nextEventId, "Tournament ruleset");
    }

    if (Object.keys(changes).length > 0) {
      await database.updateTable("Tournament").set(changes).where("id", "=", id).execute();
    }

    // When the current stage advances, re-project any active live tournament so
    // score keepers pick up the new stage's bouts (broadcast over WebSocket).
    if (changes.currentStageId !== undefined) {
      const liveTournament = await database
        .selectFrom("LiveTournament")
        .select("id")
        .where("sourceTournamentId", "=", id)
        .executeTakeFirst();
      if (liveTournament) {
        try {
          await database.transaction().execute(async (trx) => {
            await projectDatabaseTournament(trx, liveTournament.id, app.now().toISOString());
          });
          const rings = await database.selectFrom("LiveRing").select("id").where("tournamentId", "=", liveTournament.id).execute();
          for (const ring of rings) {
            broadcastToRing(ring.id, JSON.stringify({ type: "reproject" }));
          }
        } catch {
          // Re-projection is best-effort; the user can trigger it manually.
        }
      }
    }

    return requireTournamentApi(database, id);
  });

  app.delete("/api/v1/tournaments/:id", async (request, reply) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    await requireEventTournamentAdmin(database, id, user);
    await requireTournamentWritable(database, id);
    await requireMatchesNotStarted(database, await matchIdsOfTournament(database, id));
    await database.deleteFrom("Tournament").where("id", "=", id).execute();
    reply.status(204).send();
  });

  app.post("/api/v1/arenas", async (request) => {
    const user = await requireUser(request, database);
    const body = ensureObject(request.body, "Arena");
    const eventId = requireString(body.eventId, "Event ID");
    await requireEventAdmin(database, eventId, user);
    await requireEventWritable(database, eventId);
    const id = generateId();
    const name = requireString(body.name, "Arena name");
    const order = body.order === undefined ? 0 : requirePositiveInteger(body.order, "Arena order");
    const defaults = await defaultPaletteColors(database, eventId);
    const colors = await requirePaletteColors(database, eventId, {
      leftColor: body.leftColor ?? defaults.leftColor,
      rightColor: body.rightColor ?? defaults.rightColor,
    });
    await database.insertInto("Arena").values({ id, eventId, name, order, ...colors }).execute();
    return requireArenaApi(database, id);
  });

  app.patch("/api/v1/arenas/:id", async (request) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    const existing = await requireArenaRow(database, id);
    await requireEventAdmin(database, existing.eventId, user);
    await requireEventWritable(database, existing.eventId);
    const body = ensureObject(request.body, "Arena");
    const changes: Partial<BackendDatabase["Arena"]> = {};

    if (body.eventId !== undefined) {
      const eventId = requireString(body.eventId, "Event ID");
      await requireEventRow(database, eventId);
      await requireEventAdmin(database, eventId, user);
      changes.eventId = eventId;
    }
    if (body.name !== undefined) {
      changes.name = requireString(body.name, "Arena name");
    }
    if (body.order !== undefined) {
      changes.order = requirePositiveInteger(body.order, "Arena order");
    }
    if (body.leftColor !== undefined || body.rightColor !== undefined || changes.eventId !== undefined) {
      // Both colours must come from the (possibly new) event's palette and differ.
      const colors = await requirePaletteColors(database, changes.eventId ?? existing.eventId, {
        leftColor: body.leftColor ?? existing.leftColor,
        rightColor: body.rightColor ?? existing.rightColor,
      });
      changes.leftColor = colors.leftColor;
      changes.rightColor = colors.rightColor;
    }

    if (Object.keys(changes).length > 0) {
      await database.updateTable("Arena").set(changes).where("id", "=", id).execute();
    }
    return requireArenaApi(database, id);
  });

  app.delete("/api/v1/arenas/:id", async (request, reply) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    const arena = await requireArenaRow(database, id);
    await requireEventAdmin(database, arena.eventId, user);
    await requireEventWritable(database, arena.eventId);
    // Deleting would silently drop the arena's schedule (cascade) and unlink its matches, live rings and screens.
    const uses = await Promise.all([
      database.selectFrom("StageArena").select("id").where("arenaId", "=", id).executeTakeFirst(),
      database.selectFrom("ScheduledPhase").select("id").where("arenaId", "=", id).executeTakeFirst(),
      database.selectFrom("Match").select("id").where("arenaId", "=", id).executeTakeFirst(),
      database.selectFrom("LiveRing").select("id").where("sourceArenaId", "=", id).executeTakeFirst(),
      database.selectFrom("DisplayScreen").select("id").where("arenaId", "=", id).executeTakeFirst(),
    ]);
    if (uses.some((use) => use !== undefined)) {
      throw new HttpError(409, "This arena is used by the schedule, matches, live scoring or a screen; it cannot be deleted.", undefined, { reason: "ARENA_IN_USE" });
    }
    await database.deleteFrom("Arena").where("id", "=", id).execute();
    reply.status(204).send();
  });

  app.post("/api/v1/entries", async (request) => {
    const user = await requireUser(request, database);
    const body = ensureObject(request.body, "Entry");
    const tournamentId = requireString(body.tournamentId, "Tournament ID");
    const userId = requireString(body.userId, "User ID");
    rejectEntryKind(body);
    const seed = body.seed === undefined && body.rating === undefined ? undefined : requirePositiveInteger(body.seed !== undefined ? body.seed : body.rating, "Seed");
    const tournament = await requireTournamentRow(database, tournamentId);
    await requireEventTournamentAdmin(database, tournamentId, user);
    await requireTournamentWritable(database, tournamentId);
    await requireUserRow(database, userId);
    const id = generateId();
    await database.transaction().execute(async (trx) => {
      const participant = await ensureEventParticipant(trx, tournament.eventId, userId, app.now().toISOString());
      requireParticipantNotWithdrawn(participant);
      await trx.insertInto("Entry").values({
        id,
        tournamentId,
        userId,
        eventParticipantId: participant.id,
        seed: seed ?? null,
      }).execute();
    });
    return requireEntryApi(database, id);
  });

  app.patch("/api/v1/entries/:id", async (request) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    const existing = await requireEntryRow(database, id);
    await requireEventTournamentAdmin(database, existing.tournamentId, user);
    await requireTournamentWritable(database, existing.tournamentId);
    const body = ensureObject(request.body, "Entry");
    rejectEntryKind(body);
    // Moving a fighter who has fought to another tournament or another person would rewrite what was fought.
    if ((body.tournamentId !== undefined && body.tournamentId !== existing.tournamentId) || (body.userId !== undefined && body.userId !== existing.userId)) {
      await requireMatchesNotStarted(database, await matchIdsOfEntry(database, id));
    }
    const changes: Updateable<BackendDatabase["Entry"]> = {};
    let targetTournamentId = existing.tournamentId;
    let targetUserId = existing.userId;

    if (body.tournamentId !== undefined) {
      const destinationId = requireString(body.tournamentId, "Tournament ID");
      if (destinationId !== existing.tournamentId) {
        await requireTournamentRow(database, destinationId);
        await requireEventTournamentAdmin(database, destinationId, user);
        await requireTournamentWritable(database, destinationId);
      }
      targetTournamentId = destinationId;
      changes.tournamentId = destinationId;
    }
    if (body.userId !== undefined) {
      const userId = requireString(body.userId, "User ID");
      await requireUserRow(database, userId);
      targetUserId = userId;
      changes.userId = userId;
    }
    if (body.seed !== undefined) {
      changes.seed = body.seed === null ? null : requirePositiveInteger(body.seed, "Seed");
    }

    if (Object.keys(changes).length > 0) {
      await database.transaction().execute(async (trx) => {
        if (targetTournamentId !== existing.tournamentId) {
          await assertEntryCanBeReassigned(trx, existing, targetTournamentId);
        }
        const participantId = await entryParticipantFor(trx, existing, targetTournamentId, targetUserId, app.now().toISOString());
        if (participantId !== existing.eventParticipantId) changes.eventParticipantId = participantId;
        await trx.updateTable("Entry").set(changes).where("id", "=", id).execute();
      });
    }
    return requireEntryApi(database, id);
  });

  app.delete("/api/v1/entries/:id", async (request, reply) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    const entry = await requireEntryRow(database, id);
    await requireEventTournamentAdmin(database, entry.tournamentId, user);
    await requireTournamentWritable(database, entry.tournamentId);
    await requireMatchesNotStarted(database, await matchIdsOfEntry(database, id));
    await database.deleteFrom("Entry").where("id", "=", id).execute();
    reply.status(204).send();
  });

  app.post("/api/v1/stages", async (request) => {
    const user = await requireUser(request, database);
    const body = ensureObject(request.body, "Stage");
    const tournamentId = requireString(body.tournamentId, "Tournament ID");
    const type = parseStageType(body.type);
    const tournament = await requireTournamentRow(database, tournamentId);
    await requireEventTournamentAdmin(database, tournamentId, user);
    await requireTournamentWritable(database, tournamentId);
    const event = await requireEventRow(database, tournament.eventId);
    const rulesetId = body.rulesetId === undefined
      ? tournament.rulesetId ?? event.rulesetId ?? null
      : body.rulesetId === null
        ? null
        : (await requireRulesetForEvent(database, requireString(body.rulesetId, "Ruleset ID"), tournament.eventId, "Stage ruleset")).id;
    const timeBetweenMatchesMinutes = body.timeBetweenMatchesMinutes === undefined || body.timeBetweenMatchesMinutes === null
      ? 2
      : requirePositiveInteger(body.timeBetweenMatchesMinutes, "Time between matches");

    let minPoolSize: number | null = null;
    let maxPoolSize: number | null = null;
    let preferredPoolSize: number | null = null;
    if (type === "POOL") {
      minPoolSize = body.minPoolSize === undefined || body.minPoolSize === null ? 4 : requireStagePoolSize(body.minPoolSize, "Minimum pool size");
      maxPoolSize = body.maxPoolSize === undefined || body.maxPoolSize === null ? 6 : requireStagePoolSize(body.maxPoolSize, "Maximum pool size");
      preferredPoolSize = body.preferredPoolSize === undefined || body.preferredPoolSize === null ? 5 : requireStagePoolSize(body.preferredPoolSize, "Preferred pool size");
      validateStagePoolRange(minPoolSize, maxPoolSize, preferredPoolSize);
    }

    const id = generateId();
    const bracket = type === "ELIMINATION"
      ? await resolveBracketSettings(database, tournamentId, body, null)
      : rejectBracketFields(body);
    await database.transaction().execute(async (trx) => {
    await trx.insertInto("Stage").values({
      id,
      tournamentId,
      type,
      name: body.name === undefined ? null : optionalString(body.name) ?? null,
      rulesetId,
      minPoolSize,
      maxPoolSize,
      preferredPoolSize,
      eliminationParticipantCount: type === "ELIMINATION"
        ? body.eliminationParticipantCount === undefined || body.eliminationParticipantCount === null
          ? null
          : requireStagePoolSize(body.eliminationParticipantCount, "Elimination participant count")
        : null,
      timeBetweenMatchesMinutes,
      ...(bracket ? bracketColumns(bracket) : {}),
    }).execute();
    if (type === "ELIMINATION") {
      await syncFinalStages(trx, id);
    }
    });
    return requireStageApi(database, id);
  });

  app.patch("/api/v1/stages/:id", async (request) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    const currentStage = await requireStageRow(database, id);
    await requireEventTournamentAdmin(database, currentStage.tournamentId, user);
    await requireTournamentWritable(database, currentStage.tournamentId);
    const body = ensureObject(request.body, "Stage");
    const nextType = body.type === undefined ? currentStage.type : parseStageType(body.type);
    const nextTournamentId = body.tournamentId === undefined ? currentStage.tournamentId : requireString(body.tournamentId, "Tournament ID");
    const nextTournament = await requireTournamentRow(database, nextTournamentId);
    await requireEventTournamentAdmin(database, nextTournamentId, user);
    if (nextTournamentId !== currentStage.tournamentId) {
      await requireTournamentWritable(database, nextTournamentId);
    }
    const changes: Updateable<BackendDatabase["Stage"]> = {};

    if (body.tournamentId !== undefined) {
      changes.tournamentId = nextTournamentId;
    }
    if (body.type !== undefined) {
      changes.type = nextType;
    }
    if (body.name !== undefined) {
      changes.name = optionalString(body.name) ?? null;
    }
    if (body.rulesetId !== undefined) {
      changes.rulesetId = body.rulesetId === null
        ? null
        : (await requireRulesetForEvent(
          database,
          requireString(body.rulesetId, "Ruleset ID"),
          nextTournament.eventId,
          "Stage ruleset",
        )).id;
    }
    changes.timeBetweenMatchesMinutes = body.timeBetweenMatchesMinutes === undefined
      ? currentStage.timeBetweenMatchesMinutes
      : body.timeBetweenMatchesMinutes === null
        ? 2
        : requirePositiveInteger(body.timeBetweenMatchesMinutes, "Time between matches");

    if (nextType === "POOL") {
      const minPoolSize = body.minPoolSize === undefined
        ? currentStage.type === "POOL" ? (currentStage.minPoolSize ?? 4) : 4
        : body.minPoolSize === null ? 4 : requireStagePoolSize(body.minPoolSize, "Minimum pool size");
      const maxPoolSize = body.maxPoolSize === undefined
        ? currentStage.type === "POOL" ? (currentStage.maxPoolSize ?? 6) : 6
        : body.maxPoolSize === null ? 6 : requireStagePoolSize(body.maxPoolSize, "Maximum pool size");
      const preferredPoolSize = body.preferredPoolSize === undefined
        ? currentStage.type === "POOL" ? (currentStage.preferredPoolSize ?? 5) : 5
        : body.preferredPoolSize === null ? 5 : requireStagePoolSize(body.preferredPoolSize, "Preferred pool size");
      validateStagePoolRange(minPoolSize, maxPoolSize, preferredPoolSize);
      changes.minPoolSize = minPoolSize;
      changes.maxPoolSize = maxPoolSize;
      changes.preferredPoolSize = preferredPoolSize;
      changes.eliminationParticipantCount = null;
      rejectBracketFields(body);
      Object.assign(changes, NO_BRACKET_COLUMNS);
    } else if (nextType === "ELIMINATION") {
      changes.minPoolSize = null;
      changes.maxPoolSize = null;
      changes.preferredPoolSize = null;
      const currentCount = currentStage.type === "ELIMINATION" ? currentStage.eliminationParticipantCount : null;
      const nextCount = body.eliminationParticipantCount === undefined
        ? currentCount
        : body.eliminationParticipantCount === null
          ? null
          : requireStagePoolSize(body.eliminationParticipantCount, "Elimination participant count");
      const current = currentStage.type === "ELIMINATION" ? bracketSettingsOfStage(currentStage) : null;
      const next = await resolveBracketSettings(database, nextTournamentId, body, current);
      const structureChanged = nextCount !== currentCount
        || current === null
        || (Object.keys(next) as Array<keyof BracketSettings>).some((key) => next[key] !== current[key]);
      if (structureChanged && (await stagesHaveStarted(database, [id]))) {
        throw new HttpError(409, "This stage has started; its structure can no longer change.", undefined, { reason: "STAGE_STARTED" });
      }
      changes.eliminationParticipantCount = nextCount;
      Object.assign(changes, bracketColumns(next));
    } else {
      changes.minPoolSize = null;
      changes.maxPoolSize = null;
      changes.preferredPoolSize = null;
      rejectBracketFields(body);
      // A semi-final or final stage of a finals structure keeps its bracket settings and count while its type
      // stays the same (the stage form only edits its name, ruleset and timing).
      const keepsBracket = currentStage.type === nextType && (nextType === "SEMI_FINAL" || nextType === "FINAL");
      if (!keepsBracket) {
        changes.eliminationParticipantCount = null;
        Object.assign(changes, NO_BRACKET_COLUMNS);
      }
    }

    const nextRulesetId = changes.rulesetId === undefined ? currentStage.rulesetId : changes.rulesetId;
    if (nextRulesetId) {
      await requireRulesetForEvent(database, nextRulesetId, nextTournament.eventId, "Stage ruleset");
    }

    // After the bracket checks, so their more specific STAGE_STARTED wins. Spec 2026-12-08 sections 3.4/3.5a: once a match of the stage is fought, only its name and timing may change.
    if (Object.keys(body).some((key) => key !== "name" && key !== "timeBetweenMatchesMinutes")) {
      await requireMatchesNotStarted(database, await matchIdsOfStage(database, id));
    }
    await database.transaction().execute(async (trx) => {
      if (Object.keys(changes).length > 0) {
        await trx.updateTable("Stage").set(changes).where("id", "=", id).execute();
      }
      if (nextType === "ELIMINATION") {
        await syncFinalStages(trx, id);
      }
    });
    return requireStageApi(database, id);
  });

  app.delete("/api/v1/stages/:id", async (request, reply) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    const stage = await requireStageRow(database, id);
    await requireEventTournamentAdmin(database, stage.tournamentId, user);
    await requireTournamentWritable(database, stage.tournamentId);
    await requireMatchesNotStarted(database, await matchIdsOfStage(database, id));
    await database.deleteFrom("Stage").where("id", "=", id).execute();
    reply.status(204).send();
  });

  app.post("/api/v1/stages/:id/arenas", async (request) => {
    const user = await requireUser(request, database);
    const stageId = requirePathParam(request, "id");
    const stage = await requireStageRow(database, stageId);
    await requireEventTournamentAdmin(database, stage.tournamentId, user);
    await requireTournamentWritable(database, stage.tournamentId);
    const body = ensureObject(request.body, "Stage arena");
    const arenaId = requireString(body.arenaId, "Arena ID");
    const arena = await requireArenaRow(database, arenaId);
    const tournament = await requireTournamentRow(database, stage.tournamentId);
    if (arena.eventId !== tournament.eventId) {
      throw new HttpError(400, "Arena must belong to the same event as the stage.");
    }
    const id = generateId();
    await database.insertInto("StageArena").values({ id, stageId, arenaId }).execute();
    const updated = await requireStageApi(database, stageId);
    const result = updated.arenas.find((item) => item.id === id);
    if (!result) {
      throw new HttpError(500, `Stage arena "${id}" not found after creation.`);
    }
    return result;
  });

  app.delete("/api/v1/stages/:id/arenas/:arenaId", async (request, reply) => {
    const user = await requireUser(request, database);
    const stageId = requirePathParam(request, "id");
    const arenaId = requirePathParam(request, "arenaId");
    const assignment = await database.selectFrom("StageArena")
      .select(["id", "stageId"])
      .where("stageId", "=", stageId)
      .where("arenaId", "=", arenaId)
      .executeTakeFirst();
    if (!assignment) {
      throw new HttpError(404, `Stage arena assignment "${stageId}/${arenaId}" not found.`);
    }
    const stage = await requireStageRow(database, assignment.stageId);
    await requireEventTournamentAdmin(database, stage.tournamentId, user);
    await requireTournamentWritable(database, stage.tournamentId);
    await database.deleteFrom("StageArena").where("id", "=", assignment.id).execute();
    reply.status(204).send();
  });

  app.post("/api/v1/stages/:id/officials", async (request) => {
    const user = await requireUser(request, database);
    const stageId = requirePathParam(request, "id");
    const stage = await requireStageRow(database, stageId);
    await requireEventTournamentAdmin(database, stage.tournamentId, user);
    await requireTournamentWritable(database, stage.tournamentId);
    const body = ensureObject(request.body, "Stage official");
    const entryId = requireString(body.entryId, "Entry ID");
    const entry = await requireEntryRow(database, entryId);
    if (entry.tournamentId !== stage.tournamentId) {
      throw new HttpError(400, "Official must belong to the same tournament as the stage.");
    }
    const participant = await database.selectFrom("EventParticipant").select(["isVolunteer", "status"]).where("id", "=", entry.eventParticipantId).executeTakeFirstOrThrow();
    if (participant.isVolunteer !== 1 || participant.status === "WITHDRAWN") {
      throw new HttpError(400, "Only volunteers of this event can be assigned as stage officials.");
    }
    const id = generateId();
    await database.insertInto("StageOfficial").values({
      id,
      stageId,
      entryId,
      role: parseStageOfficialRole(body.role),
    }).execute();
    const updated = await requireStageApi(database, stageId);
    const result = updated.officials.find((item) => item.id === id);
    if (!result) {
      throw new HttpError(500, `Stage official "${id}" not found after creation.`);
    }
    return result;
  });

  app.delete("/api/v1/stage-officials/:id", async (request, reply) => {
    const user = await requireUser(request, database);
    const id = requirePathParam(request, "id");
    const official = await requireStageOfficialRow(database, id);
    const stage = await requireStageRow(database, official.stageId);
    await requireEventTournamentAdmin(database, stage.tournamentId, user);
    await requireTournamentWritable(database, stage.tournamentId);
    await database.deleteFrom("StageOfficial").where("id", "=", id).execute();
    await syncStageArtifacts(database, [official.stageId]);
    reply.status(204).send();
  });

  app.get("/api/v1/rounds", async () => listRounds(database));

  app.get("/api/v1/matches", async () => listMatches(database));

  /** After a committed change to a match: while its tournament is live, project its live bouts and reload the rings. */
  async function syncLiveOfMatch(matchId: string): Promise<void> {
    const tournamentId = await tournamentIdOfMatch(database, matchId);
    if (tournamentId) await syncLiveTournaments(database, [tournamentId], app.now().toISOString());
  }

  app.put("/api/v1/matches/:id/schedule", async (request) => {
    const user = await requireUser(request, database);
    const matchId = requirePathParam(request, "id");
    const body = ensureObject(request.body, "Match schedule");
    const scheduledPhaseId = requireString(body.scheduledPhaseId, "Scheduled phase ID");
    const order = requirePositiveInteger(body.order, "Match order");

    await database.transaction().execute(async (trx) => {
      const match = await requireMatchRow(trx, matchId);
      const round = await trx.selectFrom("Round").selectAll().where("id", "=", match.roundId).executeTakeFirstOrThrow();
      const stage = await requireStageRow(trx, round.stageId);
      await requireEventOrTournamentAdmin(trx, stage.tournamentId, user);
      await requireTournamentWritable(trx, stage.tournamentId);
      await requireMatchesNotStarted(trx, [matchId]);
      await validateScheduledMatch(trx, matchId, scheduledPhaseId, order);
      await trx
        .insertInto("ScheduledMatch")
        .values({ matchId, scheduledPhaseId, order })
        .onConflict((conflict) => conflict.column("matchId").doUpdateSet({ scheduledPhaseId, order }))
        .execute();
    });
    // While live, a match planned by hand is on its ring at once.
    await syncLiveOfMatch(matchId);
    return requireMatchApi(database, matchId);
  });

  app.delete("/api/v1/matches/:id/schedule", async (request, reply) => {
    const user = await requireUser(request, database);
    const matchId = requirePathParam(request, "id");
    await database.transaction().execute(async (trx) => {
      const match = await requireMatchRow(trx, matchId);
      const round = await trx.selectFrom("Round").selectAll().where("id", "=", match.roundId).executeTakeFirstOrThrow();
      const stage = await requireStageRow(trx, round.stageId);
      await requireEventOrTournamentAdmin(trx, stage.tournamentId, user);
      await requireTournamentWritable(trx, stage.tournamentId);
      await requireMatchesNotStarted(trx, [matchId]);
      if (stage.type === "POOL") {
        throw new HttpError(409, "Pool match orders cannot be removed; assign a different ring order.");
      }
      await trx.deleteFrom("ScheduledMatch").where("matchId", "=", matchId).execute();
    });
    await syncLiveOfMatch(matchId);
    reply.status(204).send();
  });

  app.post("/api/v1/matches/:id/complete", async (request) => {
    const user = await requireUser(request, database);
    const matchId = requirePathParam(request, "id");
    const match = await requireMatchRow(database, matchId);
    const existingExchanges = await listExchangesForMatch(database, matchId);
    if (match.scoreA !== null || match.scoreB !== null || match.winnerEntryId !== null || existingExchanges.length > 0) {
      throw new HttpError(409, "This match has already been completed.");
    }

    const round = await database.selectFrom("Round").selectAll().where("id", "=", match.roundId).executeTakeFirst();
    if (!round) {
      throw new HttpError(500, `Round "${match.roundId}" not found.`);
    }
    const stage = await requireStageRow(database, round.stageId);
    await requireEventTournamentAdmin(database, stage.tournamentId, user);
    await requireTournamentWritable(database, stage.tournamentId);
    const body = ensureObject(request.body, "Match completion");
    const scoreA = requireInteger(body.scoreA, "Score A");
    const scoreB = requireInteger(body.scoreB, "Score B");
    const exchangeInputs = Array.isArray(body.exchanges) ? body.exchanges : undefined;
    if (!exchangeInputs) {
      throw new HttpError(400, "Match completion exchanges must be an array.");
    }

    let winnerEntryId: string | null = null;
    if (body.winnerEntryId !== undefined) {
      if (body.winnerEntryId === null) {
        winnerEntryId = null;
      } else {
        winnerEntryId = requireString(body.winnerEntryId, "Winner entry ID");
        await requireEntryInTournament(database, winnerEntryId, stage.tournamentId, "Winner entry");
      }
    }

    const exchanges = exchangeInputs.map((item, index) => {
      const exchange = ensureObject(item, `Match exchange ${index + 1}`);
      return {
        scoreA: requireInteger(exchange.scoreA, `Match exchange ${index + 1} score A`),
        scoreB: requireInteger(exchange.scoreB, `Match exchange ${index + 1} score B`),
        details: exchange.details === undefined ? undefined : ensureJsonValue(exchange.details),
      };
    });

    if (exchanges.length > 0) {
      const lastExchange = exchanges[exchanges.length - 1];
      if (!lastExchange || lastExchange.scoreA !== scoreA || lastExchange.scoreB !== scoreB) {
        throw new HttpError(400, "Final scores must match the last saved exchange.");
      }
    }

    await database.transaction().execute(async (trx) => {
      const liveBout = await trx
        .selectFrom("LiveBout")
        .select("id")
        .where("sourceMatchId", "=", matchId)
        .executeTakeFirst();
      if (liveBout) {
        throw new HttpError(409, "This match is completed through live scoring.");
      }
      await requireMatchNotWithdrawn(trx, matchId);
      for (const exchange of exchanges) {
        if (exchange.details === undefined) {
          throw new HttpError(400, "Match exchange details must be provided.");
        }
        await insertExchange(trx, matchId, exchange.scoreA, exchange.scoreB, exchange.details);
      }

      await trx.updateTable("Match").set({
        scoreA,
        scoreB,
        winnerEntryId,
      }).where("id", "=", matchId).execute();
      await advanceBracket(trx, matchId);
    });
    // The result may have given the next bracket match both fighters: put it on its ring now.
    await syncLiveOfMatch(matchId);

    return requireMatchApi(database, matchId);
  });

  return app;
}

async function listTournamentAdmins(database: Kysely<BackendDatabase>, tournamentId: string) {
  const rows = await database
    .selectFrom("TournamentAdmin as Membership")
    .innerJoin("User as Account", "Account.id", "Membership.userId")
    .select([
      "Membership.userId as userId",
      "Membership.addedByUserId as addedByUserId",
      "Membership.createdAt as createdAt",
      "Account.name as name",
      "Account.username as username",
    ])
    .where("Membership.tournamentId", "=", tournamentId)
    .orderBy("Account.name", "asc")
    .orderBy("Account.username", "asc")
    .execute();
  return rows.map(({ userId, addedByUserId, createdAt, name, username }) => ({
    userId,
    addedByUserId,
    createdAt,
    user: { id: userId, name, username },
  }));
}

async function listEventAdmins(database: Kysely<BackendDatabase>, eventId: string) {
  const rows = await database
    .selectFrom("EventAdmin as Membership")
    .innerJoin("User as Account", "Account.id", "Membership.userId")
    .select([
      "Membership.userId as userId",
      "Membership.addedByUserId as addedByUserId",
      "Membership.createdAt as createdAt",
      "Account.name as name",
      "Account.username as username",
    ])
    .where("Membership.eventId", "=", eventId)
    .orderBy("Account.name")
    .orderBy("Account.username")
    .execute();
  return rows.map(({ userId, addedByUserId, createdAt, name, username }) => ({
    userId,
    addedByUserId,
    createdAt,
    user: { id: userId, name, username },
  }));
}

async function requireEventAdminTargetAssignmentAccess(
  executor: DbExecutor,
  eventId: string,
  user: AccessUser,
): Promise<void> {
  const event = await executor.selectFrom("Event")
    .select("id")
    .where("id", "=", eventId)
    .executeTakeFirst();
  if (!event) {
    throw new HttpError(404, "Event not found.");
  }
  const adminCount = await executor.selectFrom("EventAdmin")
    .select((eb) => eb.fn.count<number>("userId").as("count"))
    .where("eventId", "=", eventId)
    .executeTakeFirst();
  if ((adminCount?.count ?? 0) === 0 && user.role !== "SYSTEM_ADMIN") {
    throw new HttpError(403, "Only a system admin may assign the first admin to an existing event.");
  }
  if ((adminCount?.count ?? 0) > 0) {
    await requireEventAdmin(executor, eventId, user);
  }
}

function parseExistingRulesetDefinition(definition: string | null | undefined): ApiRulesetDefinition {
  return definition
    ? (JSON.parse(definition) as ApiRulesetDefinition)
    : defaultRulesetDefinition();
}

function requireTimeSlotDuration(value: unknown): number {
  const durationMinutes = requirePositiveInteger(value, "Time slot duration");
  if (durationMinutes < 1 || durationMinutes > 24 * 60) {
    throw new HttpError(400, "Time slot duration must be between 1 and 1440 minutes.");
  }
  return durationMinutes;
}

function requireTimeOfDay(value: unknown): number {
  const minutes = requirePositiveInteger(value, "Schedule start time");
  if (minutes >= 24 * 60) {
    throw new HttpError(400, "Schedule start time must be between 00:00 and 23:59.");
  }
  return minutes;
}

function parseStageType(value: unknown): StageType {
  const type = requireString(value, "Stage type");
  if (!["POOL", "ELIMINATION", "SEMI_FINAL", "BRONZE_FINAL", "FINAL"].includes(type)) {
    throw new HttpError(400, "Stage type must be POOL, ELIMINATION, SEMI_FINAL, or FINAL.");
  }
  return type as StageType;
}

/** Entries only mean "fights in this tournament"; volunteering is set on the event participant (spec 2026-12-08 section 3.6). */
function rejectEntryKind(body: Record<string, unknown>): void {
  if (body.kind !== undefined) {
    throw new HttpError(400, "Entries have no kind; volunteering is set on the event participant.");
  }
}

/**
 * The event participant an entry must hang under once it belongs to `targetUserId` in `targetTournamentId`: its
 * current one when neither the person nor the Event changes (refused when withdrawn and the tournament changes),
 * otherwise that person's participant in the target Event (created when missing; refused when withdrawn).
 */
async function entryParticipantFor(
  executor: DbExecutor,
  entry: { tournamentId: string; userId: string; eventParticipantId: string },
  targetTournamentId: string,
  targetUserId: string,
  now: string,
): Promise<string> {
  const source = await requireTournamentRow(executor, entry.tournamentId);
  const targetEventId = targetTournamentId === entry.tournamentId ? source.eventId : (await requireTournamentRow(executor, targetTournamentId)).eventId;
  if (targetUserId === entry.userId && targetEventId === source.eventId) {
    // A withdrawn person's entry stays where it is: it may not move to another tournament of the Event.
    if (targetTournamentId !== entry.tournamentId) {
      const current = await executor.selectFrom("EventParticipant").selectAll().where("id", "=", entry.eventParticipantId).executeTakeFirstOrThrow();
      requireParticipantNotWithdrawn(current);
    }
    return entry.eventParticipantId;
  }
  const participant = await ensureEventParticipant(executor, targetEventId, targetUserId, now);
  requireParticipantNotWithdrawn(participant);
  return participant.id;
}

/**
 * Guards a move of an entry into another tournament. Moves may not duplicate the
 * participant in the destination, and may not leave the old tournament's history
 * (matches, stage officials) pointing at an entry that is no longer part of it.
 */
async function assertEntryCanBeReassigned(
  executor: DbExecutor,
  entry: { id: string; userId: string },
  destinationTournamentId: string,
): Promise<void> {
  const duplicate = await executor
    .selectFrom("Entry")
    .where("tournamentId", "=", destinationTournamentId)
    .where("userId", "=", entry.userId)
    .where("id", "!=", entry.id)
    .select("id")
    .executeTakeFirst();
  if (duplicate !== undefined) {
    throw new HttpError(409, "The participant already has an entry in the destination tournament.");
  }

  const matchReference = await executor
    .selectFrom("Match")
    .where((expression) =>
      expression.or([
        expression("entryAId", "=", entry.id),
        expression("entryBId", "=", entry.id),
        expression("winnerEntryId", "=", entry.id),
      ]),
    )
    .select("id")
    .executeTakeFirst();
  const officialReference = matchReference === undefined
    ? await executor
      .selectFrom("StageOfficial")
      .where("entryId", "=", entry.id)
      .select("id")
      .executeTakeFirst()
    : undefined;
  if (matchReference !== undefined || officialReference !== undefined) {
    throw new HttpError(409, "The entry is still referenced by matches or stage official assignments and cannot be moved.");
  }
}

function parseStageOfficialRole(value: unknown): StageOfficialRole {
  const role = requireString(value, "Stage official role");
  if (!["JUDGE", "JURY", "TABLE"].includes(role)) {
    throw new HttpError(400, "Stage official role must be JUDGE, JURY, or TABLE.");
  }
  return role as StageOfficialRole;
}

function requireProtectionCheckMode(value: unknown): ProtectionCheckMode {
  const mode = requireString(value, "Protection check mode");
  if (!PROTECTION_CHECK_MODES.includes(mode as ProtectionCheckMode)) {
    throw new HttpError(400, `Protection check mode must be one of ${PROTECTION_CHECK_MODES.join(", ")}.`);
  }
  return mode as ProtectionCheckMode;
}

function parseScheduleRole(value: unknown): ScheduleRole {
  const role = requireString(value, "Schedule role");
  if (!["JUDGE", "JURY", "TABLE", "FACILITATOR", "FIGHTER"].includes(role)) {
    throw new HttpError(400, "Schedule role must be JUDGE, JURY, TABLE, FACILITATOR, or FIGHTER.");
  }
  return role as ScheduleRole;
}

function requireStagePoolSize(value: unknown, label: string): number {
  const size = requirePositiveInteger(value, label);
  if (size < 1) {
    throw new HttpError(400, `${label} must be at least 1.`);
  }
  return size;
}

function validateStagePoolRange(minPoolSize: number, maxPoolSize: number, preferredPoolSize: number): void {
  if (minPoolSize > maxPoolSize) {
    throw new HttpError(400, "Minimum pool size cannot exceed maximum pool size.");
  }
  if (preferredPoolSize < minPoolSize || preferredPoolSize > maxPoolSize) {
    throw new HttpError(400, "Preferred pool size must be between the minimum and maximum pool size.");
  }
}

/** The refusal for anything that would move, remove or misuse the check-in time slot (plan decision 8). */
function checkInSlotError(message: string): HttpError {
  return new HttpError(409, message, undefined, { reason: "CHECK_IN_SLOT" });
}

/** New slots go after the check-in slot when the schedule has one. */
function firstFightingOrder(slots: ReadonlyArray<{ order: number }>): number {
  return slots.length > 0 ? 1 : 0;
}

/** Date, venue and address from a create or update body; `null` or "" clears a field. */
function parseEventPlace(body: Record<string, unknown>, options: { forCreate: boolean }): {
  date?: string | null;
  venueName?: string | null;
  address?: string | null;
} {
  const text = (value: unknown, label: string): string | null => {
    if (value === null) return null;
    if (typeof value !== "string") throw new HttpError(400, `${label} must be text.`);
    return value.trim() || null;
  };
  const place: { date?: string | null; venueName?: string | null; address?: string | null } = {};
  if (body.date !== undefined) {
    const date = text(body.date, "Date");
    if (date !== null && !isCalendarDate(date)) throw new HttpError(400, "Date must be a real date as YYYY-MM-DD.");
    place.date = date;
  }
  if (body.venueName !== undefined) place.venueName = text(body.venueName, "Venue name");
  if (body.address !== undefined) place.address = text(body.address, "Address");
  if (options.forCreate) {
    return { date: place.date ?? null, venueName: place.venueName ?? null, address: place.address ?? null };
  }
  return place;
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const OFFICIAL_MINIMUM_COLUMNS = { JUDGE: "minJudges", JURY: "minJury", TABLE: "minTable", FACILITATOR: "minFacilitators" } as const;

/** A partial `{ JUDGE?, JURY?, TABLE?, FACILITATOR? }` of non-negative integers, as Event columns. */
function parseMinimumOfficials(value: unknown): Partial<Record<(typeof OFFICIAL_MINIMUM_COLUMNS)[keyof typeof OFFICIAL_MINIMUM_COLUMNS], number>> {
  const input = ensureObject(value, "Minimum officials");
  const columns: Partial<Record<(typeof OFFICIAL_MINIMUM_COLUMNS)[keyof typeof OFFICIAL_MINIMUM_COLUMNS], number>> = {};
  for (const [role, count] of Object.entries(input)) {
    const column = OFFICIAL_MINIMUM_COLUMNS[role as keyof typeof OFFICIAL_MINIMUM_COLUMNS];
    if (!column) throw new HttpError(400, `Unknown official role "${role}".`);
    if (typeof count !== "number" || !Number.isInteger(count) || count < 0) {
      throw new HttpError(400, `Minimum ${role} must be a whole number of at least 0.`);
    }
    columns[column] = count;
  }
  return columns;
}

const TOURNAMENT_STRUCTURES = [
  "POOLS_ELIMINATION_FINALS",
  "POOLS_ELIMINATION",
  "POOLS_FINALS",
  "POOLS_SEMI_FINALS",
  "POOLS_ONLY",
  "ELIMINATION_ONLY",
] as const;
type TournamentStructure = (typeof TOURNAMENT_STRUCTURES)[number];
type TournamentStageRoot = "ELIMINATION" | "SEMI_FINAL" | "FINAL";

/** The stages a new tournament gets (spec 2026-12-08 section 3.5a), from the request body and the defaults. */
function parseTournamentStructure(body: Record<string, unknown>): {
  pools: boolean;
  root: TournamentStageRoot | null;
  eliminationParticipantCount: number | null;
  bracket: BracketSettings;
} {
  const structure = (body.structure === undefined ? "POOLS_ELIMINATION_FINALS" : requireString(body.structure, "Structure")) as TournamentStructure;
  if (!TOURNAMENT_STRUCTURES.includes(structure)) {
    throw new HttpError(400, `Unknown tournament structure "${structure}".`);
  }
  let eliminationParticipantCount: number | null = 16;
  if (body.eliminationParticipantCount !== undefined) {
    eliminationParticipantCount = body.eliminationParticipantCount === null
      ? null
      : requirePositiveInteger(body.eliminationParticipantCount, "Elimination participant count");
    if (eliminationParticipantCount !== null && eliminationParticipantCount < 2) {
      throw new HttpError(400, "Elimination participant count must be at least 2.");
    }
  }
  const pools = structure !== "ELIMINATION_ONLY";
  const root: TournamentStageRoot | null = structure === "POOLS_ONLY"
    ? null
    : structure === "POOLS_FINALS"
      ? "FINAL"
      : structure === "POOLS_SEMI_FINALS"
        ? "SEMI_FINAL"
        : "ELIMINATION";
  const finalsStructure = root === "FINAL" || root === "SEMI_FINAL";
  const bracket: BracketSettings = {
    seeding: pools ? "by-pool-place" : "by-entry-seed",
    pairing: pools ? "standard-pools-apart" : "standard",
    bronzeMatch: body.bronzeMatch === undefined ? true : requireBoolean(body.bronzeMatch, "Bronze match"),
    separateFinalStages: finalsStructure
      ? true
      : body.separateFinalStages === undefined
        ? structure !== "POOLS_ELIMINATION"
        : requireBoolean(body.separateFinalStages, "Separate final stages"),
  };
  return { pools, root, eliminationParticipantCount: finalsStructure ? null : eliminationParticipantCount, bracket };
}

const BRACKET_FIELDS = ["seeding", "pairing", "bronzeMatch", "separateFinalStages"] as const;
const NO_BRACKET_COLUMNS = { seeding: null, pairing: null, bronzeMatch: null, separateFinalStages: null, drawOrderJson: null };

/** The stage columns for bracket settings. */
function bracketColumns(settings: BracketSettings) {
  return {
    seeding: settings.seeding,
    pairing: settings.pairing,
    bronzeMatch: toSqliteBoolean(settings.bronzeMatch),
    separateFinalStages: toSqliteBoolean(settings.separateFinalStages),
  };
}

/** Bracket settings belong to ELIMINATION stages only. */
function rejectBracketFields(body: Record<string, unknown>): null {
  if (BRACKET_FIELDS.some((field) => body[field] !== undefined)) {
    throw new HttpError(400, "Bracket settings belong to an elimination stage.");
  }
  return null;
}

/**
 * The elimination stage's bracket settings after applying the request body to `current`, or for a new stage to
 * the defaults: by pool result when the tournament has pools, otherwise by entry seed with standard pairing.
 */
async function resolveBracketSettings(
  executor: DbExecutor,
  tournamentId: string,
  body: Record<string, unknown>,
  current: BracketSettings | null,
): Promise<BracketSettings> {
  const hasPools = (await executor.selectFrom("Stage").select("id").where("tournamentId", "=", tournamentId).where("type", "=", "POOL").executeTakeFirst()) !== undefined;
  const base: BracketSettings = current ?? (hasPools
    ? { ...DEFAULT_BRACKET_SETTINGS, separateFinalStages: true }
    : { ...DEFAULT_BRACKET_SETTINGS, seeding: "by-entry-seed", pairing: "standard", separateFinalStages: true });
  const next: BracketSettings = {
    seeding: body.seeding === undefined ? base.seeding : (requireString(body.seeding, "Seeding") as BracketSettings["seeding"]),
    pairing: body.pairing === undefined ? base.pairing : (requireString(body.pairing, "Pairing") as BracketSettings["pairing"]),
    bronzeMatch: body.bronzeMatch === undefined ? base.bronzeMatch : requireBoolean(body.bronzeMatch, "Bronze match"),
    separateFinalStages: body.separateFinalStages === undefined ? base.separateFinalStages : requireBoolean(body.separateFinalStages, "Separate final stages"),
  };
  try {
    validateBracketSettings(next);
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : String(error));
  }
  if (next.seeding === "by-pool-place" && !hasPools) {
    throw new HttpError(409, "Seeding by pool result needs a pool stage before the bracket.", undefined, { reason: "NO_POOL_STAGE" });
  }
  return next;
}

async function start(): Promise<void> {
  if (!process.env.AUTH_SECRET?.trim()) {
    console.warn(
      "WARNING: AUTH_SECRET is not set; sign-in tokens use the built-in development secret. Set AUTH_SECRET to a long random value before using this server at a venue.",
    );
  }
  const app = createApp(db, { staticApps: [...productionAppMounts(), ...manualMount()] });
  const host = process.env.IP?.trim() || process.env.HOST?.trim() || "0.0.0.0";
  const port = Number(process.env.PORT ?? 3001);
  if (process.env.NODE_ENV !== "test") {
    const stopPush = startPushWorker(db);
    const stopNotices = startDayNotifier(db);
    app.addHook("onClose", async () => {
      stopPush();
      stopNotices();
    });
  }
  await app.listen({ port, host });
  console.log(`HEMA backend listening on http://${host}:${port}`);
  if (process.env.HEMASCORE_SHUTDOWN_ON_STDIN === "1") {
    process.stdin.resume();
    process.stdin.once("end", () => {
      void app.close().catch((error: unknown) => {
        console.error("Could not close the HEMA backend cleanly.", error);
        process.exitCode = 1;
      });
    });
  }
}

// Only listen when run directly (node dist/server.js), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void start();
}
