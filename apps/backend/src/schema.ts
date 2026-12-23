import type BetterSqlite3 from "better-sqlite3";
import type { BackendDatabase } from "./db.js";

type NativeDatabase = InstanceType<typeof BetterSqlite3>;

/**
 * Version of {@link BASELINE_SCHEMA_SQL}, stored in `PRAGMA user_version`.
 * Until the first production release, schema changes edit the baseline directly and the dev database is
 * recreated (`npm run backend:db:reset`); real migrations keyed on this version come once production data exists.
 */
export const SCHEMA_VERSION = 16;

/** Every table of the baseline, in creation (dependency) order. Must list exactly the tables of `BackendDatabase`. */
export const BACKEND_TABLES = [
  "Club",
  "User",
  "UserSession",
  "EnrollmentToken",
  "PasswordResetToken",
  "Skill",
  "Event",
  "EventColor",
  "Ruleset",
  "EventAdmin",
  "EventSchedule",
  "ScheduleTimeSlot",
  "Arena",
  "Tournament",
  "TournamentAdmin",
  "TournamentWeapon",
  "EventParticipant",
  "EventRole",
  "EventSkillAssessment",
  "ParticipantCheck",
  "Entry",
  "Stage",
  "StageArena",
  "StageOfficial",
  "ScheduledPhase",
  "ScheduledAssignment",
  "Round",
  "Match",
  "ScheduledMatch",
  "Exchange",
  "Competition",
  "CompetitionAdmin",
  "CompetitionParticipant",
  "CompetitionBout",
  "CompetitionBoardPost",
  "Bout",
  "BoutJury",
  "BoutTableOfficial",
  "BoutCompetition",
  "BoutRevision",
  "BoutChatMessage",
  "LiveTournament",
  "LiveTournamentFighter",
  "LiveRing",
  "LiveBout",
  "LiveBoutRevision",
  "LiveExchange",
  "LivePushSubscription",
  "LivePushJob",
  "NotificationJob",
  "EventLogo",
  "DisplayView",
  "DisplayCollection",
  "DisplayScreen",
  "DisplayScreenRule",
  "EventDayChange",
  "EventMessage",
  "EventMessageRecipient",
] as const;

export type BackendTableName = (typeof BACKEND_TABLES)[number];

type SameKeys<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
/** Compile-time guard: adding a table to `BackendDatabase` without listing it here (or vice versa) fails the build. */
const tablesMatchBackendDatabase: SameKeys<BackendTableName, keyof BackendDatabase> = true;
void tablesMatchBackendDatabase;

/**
 * The complete database schema. SQLite resolves foreign keys when rows are written, so the few nullable
 * back-pointers between Event-admin tables (Event.rulesetId, Tournament.currentStageId,
 * EventSchedule.currentTimeSlotId) may name a table that is created later in this script.
 */
export const BASELINE_SCHEMA_SQL = `
-- Accounts and clubs -------------------------------------------------------------------------

CREATE TABLE "Club" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "slug" TEXT NOT NULL UNIQUE,
  "area" TEXT,
  "countryCode" TEXT
);

CREATE TABLE "User" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "clubId" TEXT REFERENCES "Club" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "username" TEXT NOT NULL,
  "passwordHash" TEXT,
  "emailHash" TEXT,
  "role" TEXT NOT NULL DEFAULT 'USER',
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "judgeVolunteer" INTEGER NOT NULL DEFAULT 0,
  "juryVolunteer" INTEGER NOT NULL DEFAULT 0,
  "tableVolunteer" INTEGER NOT NULL DEFAULT 0,
  "otherVolunteer" INTEGER NOT NULL DEFAULT 0,
  "language" TEXT NOT NULL DEFAULT 'en'
);
CREATE UNIQUE INDEX "User_username_key" ON "User" ("username");
CREATE UNIQUE INDEX "User_emailHash_key" ON "User" ("emailHash");
CREATE INDEX "User_clubId_idx" ON "User" ("clubId");
CREATE INDEX "User_role_idx" ON "User" ("role");
CREATE INDEX "User_status_idx" ON "User" ("status");

CREATE TABLE "UserSession" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "refreshTokenHash" TEXT NOT NULL,
  "expiresAt" TEXT NOT NULL,
  "revokedAt" TEXT,
  "rememberMe" INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX "UserSession_refreshTokenHash_key" ON "UserSession" ("refreshTokenHash");
CREATE INDEX "UserSession_userId_idx" ON "UserSession" ("userId");

CREATE TABLE "EnrollmentToken" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "tokenHash" TEXT NOT NULL,
  "expiresAt" TEXT NOT NULL,
  "consumedAt" TEXT,
  "defaultClubId" TEXT REFERENCES "Club" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "EnrollmentToken_tokenHash_key" ON "EnrollmentToken" ("tokenHash");
CREATE INDEX "EnrollmentToken_userId_idx" ON "EnrollmentToken" ("userId");
CREATE INDEX "EnrollmentToken_defaultClubId_idx" ON "EnrollmentToken" ("defaultClubId");

CREATE TABLE "PasswordResetToken" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "emailHash" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "expiresAt" TEXT NOT NULL,
  "consumedAt" TEXT
);
CREATE UNIQUE INDEX "PasswordResetToken_tokenHash_key" ON "PasswordResetToken" ("tokenHash");
CREATE INDEX "PasswordResetToken_userId_idx" ON "PasswordResetToken" ("userId");

CREATE TABLE "Skill" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "skillName" TEXT NOT NULL,
  "skillLevel" INTEGER NOT NULL
);
CREATE INDEX "Skill_userId_idx" ON "Skill" ("userId");

-- Event administration -----------------------------------------------------------------------

CREATE TABLE "Event" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventName" TEXT NOT NULL,
  "rulesetId" TEXT REFERENCES "Ruleset" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "allFightersAreVolunteers" INTEGER NOT NULL DEFAULT 0,
  "isPublic" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'DRAFT' CHECK ("status" IN ('DRAFT', 'PLANNED', 'CHECK_IN', 'LIVE', 'FINISHED', 'ARCHIVED')),
  "date" TEXT,
  "venueName" TEXT,
  "address" TEXT,
  "reopenedAt" TEXT,
  "reopenedByUserId" TEXT REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "reopenReason" TEXT,
  "minJudges" INTEGER NOT NULL DEFAULT 1 CHECK ("minJudges" >= 0),
  "minJury" INTEGER NOT NULL DEFAULT 1 CHECK ("minJury" >= 0),
  "minTable" INTEGER NOT NULL DEFAULT 1 CHECK ("minTable" >= 0),
  "minFacilitators" INTEGER NOT NULL DEFAULT 0 CHECK ("minFacilitators" >= 0),
  "startTimeMinutes" INTEGER NOT NULL DEFAULT 540 CHECK ("startTimeMinutes" BETWEEN 0 AND 1439),
  "endTimeMinutes" INTEGER CHECK ("endTimeMinutes" BETWEEN 0 AND 1439),
  -- Check-in (plan 2026-12-21 phase 5 decision 1): participants may be added at the door (per tournament too), and
  -- whether and how the protection check is recorded.
  "doorAddsAllowed" INTEGER NOT NULL DEFAULT 0,
  "protectionCheckMode" TEXT NOT NULL DEFAULT 'NONE' CHECK ("protectionCheckMode" IN ('NONE', 'EVENT', 'PER_TOURNAMENT'))
);

CREATE TABLE "EventColor" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventId" TEXT NOT NULL REFERENCES "Event" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT,
  "preset" TEXT CHECK ("preset" IN ('RED', 'BLUE')),
  "hex" TEXT NOT NULL CHECK ("hex" GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'),
  "order" INTEGER NOT NULL,
  CHECK ("name" IS NOT NULL OR "preset" IS NOT NULL)
);
CREATE UNIQUE INDEX "EventColor_eventId_hex_key" ON "EventColor" ("eventId", "hex");

CREATE TABLE "Ruleset" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventId" TEXT NOT NULL REFERENCES "Event" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "definition" TEXT
);
CREATE UNIQUE INDEX "Ruleset_eventId_name_version_key" ON "Ruleset" ("eventId", "name", "version");

CREATE TABLE "EventAdmin" (
  "eventId" TEXT NOT NULL REFERENCES "Event" ("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE,
  "addedByUserId" TEXT REFERENCES "User" ("id") ON DELETE SET NULL,
  "createdAt" TEXT NOT NULL,
  PRIMARY KEY ("eventId", "userId")
);
CREATE INDEX "EventAdmin_userId_idx" ON "EventAdmin" ("userId");

CREATE TABLE "EventSchedule" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventId" TEXT NOT NULL REFERENCES "Event" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "currentTimeSlotId" TEXT REFERENCES "ScheduleTimeSlot" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "EventSchedule_eventId_key" ON "EventSchedule" ("eventId");
CREATE UNIQUE INDEX "EventSchedule_currentTimeSlotId_key" ON "EventSchedule" ("currentTimeSlotId");

CREATE TABLE "ScheduleTimeSlot" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "scheduleId" TEXT NOT NULL REFERENCES "EventSchedule" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "order" INTEGER NOT NULL,
  "durationMinutes" INTEGER NOT NULL,
  "label" TEXT NOT NULL,
  "color" TEXT,
  "isBreak" INTEGER NOT NULL DEFAULT 0,
  "isCheckIn" INTEGER NOT NULL DEFAULT 0,
  -- Moved on the day (spec 2026-12-08 section 3.5c): this slot and all later ones start this much later (or earlier).
  "shiftMinutes" INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX "ScheduleTimeSlot_scheduleId_order_key" ON "ScheduleTimeSlot" ("scheduleId", "order");

CREATE TABLE "Arena" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventId" TEXT NOT NULL REFERENCES "Event" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "order" INTEGER NOT NULL DEFAULT 0,
  "leftColor" TEXT NOT NULL DEFAULT '#d62828',
  "rightColor" TEXT NOT NULL DEFAULT '#2f7dfa'
);
CREATE INDEX "Arena_eventId_idx" ON "Arena" ("eventId");

CREATE TABLE "Tournament" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventId" TEXT NOT NULL REFERENCES "Event" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "createdByUserId" TEXT REFERENCES "User" ("id") ON DELETE SET NULL,
  "name" TEXT NOT NULL,
  "rulesetId" TEXT REFERENCES "Ruleset" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "currentStageId" TEXT REFERENCES "Stage" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "order" INTEGER NOT NULL DEFAULT 0,
  "color" TEXT NOT NULL DEFAULT '#5B8CFF',
  -- Door adds also need the Event switch; protectionCheck counts only when the Event's mode is PER_TOURNAMENT.
  "doorAddsAllowed" INTEGER NOT NULL DEFAULT 0,
  "protectionCheck" INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX "Tournament_eventId_idx" ON "Tournament" ("eventId");
CREATE UNIQUE INDEX "Tournament_currentStageId_key" ON "Tournament" ("currentStageId");

CREATE TABLE "TournamentAdmin" (
  "tournamentId" TEXT NOT NULL REFERENCES "Tournament" ("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE,
  "addedByUserId" TEXT REFERENCES "User" ("id") ON DELETE SET NULL,
  "createdAt" TEXT NOT NULL,
  PRIMARY KEY ("tournamentId", "userId")
);
CREATE INDEX "TournamentAdmin_userId_idx" ON "TournamentAdmin" ("userId");

-- A weapon checked for this tournament's fighters (spec 2026-12-08 section 3.8). None = the tournament supplies them.
CREATE TABLE "TournamentWeapon" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tournamentId" TEXT NOT NULL REFERENCES "Tournament" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "order" INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX "TournamentWeapon_tournamentId_name_key" ON "TournamentWeapon" ("tournamentId", "name");

-- A person taking part in an Event (spec 2026-12-08 section 3.6): registration status, Event-level volunteering and
-- role preferences (copied from the User when added, then editable per Event). Tournament entries hang under it.
CREATE TABLE "EventParticipant" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventId" TEXT NOT NULL REFERENCES "Event" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "status" TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK ("status" IN ('REGISTERED', 'CONFIRMED', 'WITHDRAWN')),
  "isVolunteer" INTEGER NOT NULL DEFAULT 0,
  "judgeVolunteer" INTEGER NOT NULL DEFAULT 0,
  "juryVolunteer" INTEGER NOT NULL DEFAULT 0,
  "tableVolunteer" INTEGER NOT NULL DEFAULT 0,
  "otherVolunteer" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TEXT NOT NULL,
  "withdrawnAt" TEXT,
  "withdrawnByUserId" TEXT REFERENCES "User" ("id") ON DELETE SET NULL,
  -- Single-use linking code (spec 2026-12-08 section 3.5c): ties an account to this person. Kept in plain text so
  -- the admin can copy the link at any time; "used" once linkedAt is set. A new code clears linkedAt.
  "linkCode" TEXT NOT NULL UNIQUE,
  "linkCodeCreatedAt" TEXT NOT NULL,
  "linkedAt" TEXT,
  -- Checked in at the desk (spec section 3.8); both cleared by an undo.
  "checkedInAt" TEXT,
  "checkedInByUserId" TEXT REFERENCES "User" ("id") ON DELETE SET NULL
);
CREATE UNIQUE INDEX "EventParticipant_eventId_userId_key" ON "EventParticipant" ("eventId", "userId");
CREATE INDEX "EventParticipant_userId_idx" ON "EventParticipant" ("userId");

-- Per-Event roles on the day (spec 2026-12-08 section 3.5). Event admins stay in EventAdmin, tournament admins in
-- TournamentAdmin. Only HEAD_REFEREE may name a tournament; NULL means the whole Event.
CREATE TABLE "EventRole" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventId" TEXT NOT NULL REFERENCES "Event" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "role" TEXT NOT NULL CHECK ("role" IN ('HEAD_REFEREE', 'VOLUNTEER_COORDINATOR', 'DIRECTOR', 'CHECK_IN_DESK', 'GEAR_CHECKER')),
  "tournamentId" TEXT REFERENCES "Tournament" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "addedByUserId" TEXT REFERENCES "User" ("id") ON DELETE SET NULL,
  "createdAt" TEXT NOT NULL,
  CHECK ("tournamentId" IS NULL OR "role" = 'HEAD_REFEREE')
);
CREATE UNIQUE INDEX "EventRole_eventId_userId_role_key" ON "EventRole" ("eventId", "userId", "role") WHERE "tournamentId" IS NULL;
CREATE UNIQUE INDEX "EventRole_eventId_userId_role_tournamentId_key" ON "EventRole" ("eventId", "userId", "role", "tournamentId") WHERE "tournamentId" IS NOT NULL;
CREATE INDEX "EventRole_userId_idx" ON "EventRole" ("userId");
CREATE INDEX "EventRole_tournamentId_idx" ON "EventRole" ("tournamentId");

-- An Event admin's assessment of a participant's judge or jury skill in this Event (spec 2026-12-08 section 3.7).
-- Seen only by admins of this Event (and, as a suggestion, by admins of the person's other Events).
CREATE TABLE "EventSkillAssessment" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventParticipantId" TEXT NOT NULL REFERENCES "EventParticipant" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "skillName" TEXT NOT NULL CHECK ("skillName" IN ('JUDGE', 'JURY')),
  "skillLevel" INTEGER NOT NULL CHECK ("skillLevel" > 0),
  "assessedByUserId" TEXT REFERENCES "User" ("id") ON DELETE SET NULL,
  "assessedAt" TEXT NOT NULL
);
CREATE UNIQUE INDEX "EventSkillAssessment_eventParticipantId_skillName_key" ON "EventSkillAssessment" ("eventParticipantId", "skillName");

-- One protection or weapon check of a participant (spec 2026-12-08 section 3.8, plan 2026-12-21 phase 5 decision 3):
-- one row per tile, no row = not checked. Protection: tournamentId NULL for the Event-wide check, else per tournament.
-- Weapon: the weapon and its tournament.
CREATE TABLE "ParticipantCheck" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventParticipantId" TEXT NOT NULL REFERENCES "EventParticipant" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('PROTECTION', 'WEAPON')),
  "tournamentId" TEXT REFERENCES "Tournament" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "weaponId" TEXT REFERENCES "TournamentWeapon" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "result" TEXT NOT NULL CHECK ("result" IN ('PASSED', 'FAILED')),
  "note" TEXT,
  "checkedAt" TEXT NOT NULL,
  "checkedByUserId" TEXT REFERENCES "User" ("id") ON DELETE SET NULL,
  CHECK (("kind" = 'PROTECTION' AND "weaponId" IS NULL) OR ("kind" = 'WEAPON' AND "weaponId" IS NOT NULL AND "tournamentId" IS NOT NULL))
);
CREATE UNIQUE INDEX "ParticipantCheck_event_protection_key" ON "ParticipantCheck" ("eventParticipantId") WHERE "kind" = 'PROTECTION' AND "tournamentId" IS NULL;
CREATE UNIQUE INDEX "ParticipantCheck_tournament_protection_key" ON "ParticipantCheck" ("eventParticipantId", "tournamentId") WHERE "kind" = 'PROTECTION' AND "tournamentId" IS NOT NULL;
CREATE UNIQUE INDEX "ParticipantCheck_weapon_key" ON "ParticipantCheck" ("eventParticipantId", "weaponId") WHERE "kind" = 'WEAPON';
CREATE INDEX "ParticipantCheck_tournamentId_idx" ON "ParticipantCheck" ("tournamentId");
CREATE INDEX "ParticipantCheck_weaponId_idx" ON "ParticipantCheck" ("weaponId");

-- "Fights in this tournament". Its userId always equals its event participant's userId.
CREATE TABLE "Entry" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tournamentId" TEXT NOT NULL REFERENCES "Tournament" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "eventParticipantId" TEXT NOT NULL REFERENCES "EventParticipant" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "seed" INTEGER,
  -- Disqualified for the whole tournament (spec 2026-12-08 section 3.5c): treated as withdrawn from this tournament.
  "disqualifiedAt" TEXT,
  "disqualifiedByUserId" TEXT REFERENCES "User" ("id") ON DELETE SET NULL,
  "disqualificationReason" TEXT
);
CREATE UNIQUE INDEX "Entry_tournamentId_userId_key" ON "Entry" ("tournamentId", "userId");
CREATE INDEX "Entry_userId_idx" ON "Entry" ("userId");
CREATE INDEX "Entry_eventParticipantId_idx" ON "Entry" ("eventParticipantId");

CREATE TABLE "Stage" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tournamentId" TEXT NOT NULL REFERENCES "Tournament" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "type" TEXT NOT NULL,
  "name" TEXT,
  "rulesetId" TEXT REFERENCES "Ruleset" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "minPoolSize" INTEGER,
  "maxPoolSize" INTEGER,
  "preferredPoolSize" INTEGER,
  "eliminationParticipantCount" INTEGER,
  "timeBetweenMatchesMinutes" INTEGER NOT NULL DEFAULT 2,
  "seeding" TEXT,
  "pairing" TEXT,
  "bronzeMatch" INTEGER,
  "separateFinalStages" INTEGER,
  "drawOrderJson" TEXT
);
CREATE INDEX "Stage_tournamentId_idx" ON "Stage" ("tournamentId");

CREATE TABLE "StageArena" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "stageId" TEXT NOT NULL REFERENCES "Stage" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "arenaId" TEXT NOT NULL REFERENCES "Arena" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "StageArena_stageId_arenaId_key" ON "StageArena" ("stageId", "arenaId");
CREATE INDEX "StageArena_arenaId_idx" ON "StageArena" ("arenaId");

CREATE TABLE "StageOfficial" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "stageId" TEXT NOT NULL REFERENCES "Stage" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "entryId" TEXT NOT NULL REFERENCES "Entry" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "role" TEXT NOT NULL
);
CREATE UNIQUE INDEX "StageOfficial_stageId_entryId_role_key" ON "StageOfficial" ("stageId", "entryId", "role");
CREATE INDEX "StageOfficial_entryId_idx" ON "StageOfficial" ("entryId");

-- Several stages may share one arena in one time slot, so (arenaId, timeSlotId) is not unique.
CREATE TABLE "ScheduledPhase" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "stageId" TEXT NOT NULL REFERENCES "Stage" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "arenaId" TEXT NOT NULL REFERENCES "Arena" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "timeSlotId" TEXT NOT NULL REFERENCES "ScheduleTimeSlot" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ScheduledPhase_stageId_arenaId_timeSlotId_key" ON "ScheduledPhase" ("stageId", "arenaId", "timeSlotId");
CREATE INDEX "ScheduledPhase_arenaId_idx" ON "ScheduledPhase" ("arenaId");
CREATE INDEX "ScheduledPhase_timeSlotId_idx" ON "ScheduledPhase" ("timeSlotId");

CREATE TABLE "ScheduledAssignment" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "scheduledPhaseId" TEXT NOT NULL REFERENCES "ScheduledPhase" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "role" TEXT NOT NULL
);
CREATE UNIQUE INDEX "ScheduledAssignment_scheduledPhaseId_userId_key" ON "ScheduledAssignment" ("scheduledPhaseId", "userId");
CREATE INDEX "ScheduledAssignment_userId_idx" ON "ScheduledAssignment" ("userId");

CREATE TABLE "Round" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "stageId" TEXT NOT NULL REFERENCES "Stage" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "roundNumber" INTEGER NOT NULL
);
CREATE UNIQUE INDEX "Round_stageId_roundNumber_key" ON "Round" ("stageId", "roundNumber");

CREATE TABLE "Match" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "roundId" TEXT NOT NULL REFERENCES "Round" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "arenaId" TEXT REFERENCES "Arena" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "entryAId" TEXT REFERENCES "Entry" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "entryBId" TEXT REFERENCES "Entry" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "winnerEntryId" TEXT REFERENCES "Entry" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "scoreA" INTEGER,
  "scoreB" INTEGER,
  "rulesetId" TEXT REFERENCES "Ruleset" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  -- Elimination brackets: where the match sits in the tree (round 0 = first round, position top to bottom)
  -- and whether it is a main-bracket or the bronze match. Null for pool matches.
  "bracketRound" INTEGER,
  "bracketPosition" INTEGER,
  "bracketKind" TEXT CHECK ("bracketKind" IN ('MAIN', 'BRONZE')),
  -- The entry that withdrew from the Event before this match was fought; null when nobody withdrew. In a pool the
  -- match is void; in the elimination the opponent wins by walkover, or a replacement took the withdrawn place.
  "withdrawnEntryId" TEXT REFERENCES "Entry" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  -- 1 on the gold final while a finalist's place waits for the bronze final's winner (a finalist withdrew).
  "awaitsBronzeWinner" INTEGER NOT NULL DEFAULT 0,
  -- The fighter disqualified for this match: the opponent wins whatever the score says.
  "disqualifiedEntryId" TEXT REFERENCES "Entry" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "Match_roundId_idx" ON "Match" ("roundId");
CREATE INDEX "Match_arenaId_idx" ON "Match" ("arenaId");

CREATE TABLE "ScheduledMatch" (
  "matchId" TEXT NOT NULL PRIMARY KEY REFERENCES "Match" ("id") ON DELETE CASCADE,
  "scheduledPhaseId" TEXT NOT NULL REFERENCES "ScheduledPhase" ("id") ON DELETE CASCADE,
  "order" INTEGER NOT NULL CHECK ("order" > 0)
);
CREATE UNIQUE INDEX "ScheduledMatch_scheduledPhaseId_order_key" ON "ScheduledMatch" ("scheduledPhaseId", "order");

CREATE TABLE "Exchange" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "matchId" TEXT NOT NULL REFERENCES "Match" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "scoreA" INTEGER,
  "scoreB" INTEGER,
  "details" TEXT
);
CREATE INDEX "Exchange_matchId_idx" ON "Exchange" ("matchId");

-- Competitions -------------------------------------------------------------------------------

CREATE TABLE "Competition" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "slug" TEXT NOT NULL UNIQUE,
  "status" TEXT NOT NULL,
  "date" TEXT NOT NULL,
  "rulesetJson" TEXT NOT NULL,
  "visibility" TEXT NOT NULL DEFAULT 'PUBLIC',
  "clubId" TEXT REFERENCES "Club" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "scopeKind" TEXT NOT NULL DEFAULT 'OPEN',
  "scopeValuesJson" TEXT NOT NULL DEFAULT '[]',
  "acceptsOtherBouts" INTEGER NOT NULL DEFAULT 1,
  -- Fighters may object within three days of the referee's approval; off: the bout is final at once.
  "objectionsEnabled" INTEGER NOT NULL DEFAULT 0,
  "signupsNeedApproval" INTEGER NOT NULL DEFAULT 0,
  "placeLimit" INTEGER,
  "inviteCode" TEXT,
  "eventId" TEXT REFERENCES "Event" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "Competition_status_idx" ON "Competition" ("status");
CREATE INDEX "Competition_date_idx" ON "Competition" ("date");
CREATE INDEX "Competition_visibility_idx" ON "Competition" ("visibility");
CREATE INDEX "Competition_clubId_idx" ON "Competition" ("clubId");
CREATE INDEX "Competition_eventId_idx" ON "Competition" ("eventId");
CREATE UNIQUE INDEX "Competition_inviteCode_key" ON "Competition" ("inviteCode") WHERE "inviteCode" IS NOT NULL;

CREATE TABLE "CompetitionAdmin" (
  "competitionId" TEXT NOT NULL REFERENCES "Competition" ("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE,
  "role" TEXT NOT NULL CHECK ("role" IN ('OWNER', 'CO_ADMIN')),
  PRIMARY KEY ("competitionId", "userId")
);
CREATE INDEX "CompetitionAdmin_userId_idx" ON "CompetitionAdmin" ("userId");
CREATE UNIQUE INDEX "CompetitionAdmin_one_owner_key" ON "CompetitionAdmin" ("competitionId") WHERE "role" = 'OWNER';

CREATE TABLE "CompetitionParticipant" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "competitionId" TEXT NOT NULL REFERENCES "Competition" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "displayName" TEXT,
  "linkedUserEmail" TEXT,
  "linkedUserEmailHash" TEXT,
  "clubId" TEXT REFERENCES "Club" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "userId" TEXT REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "kind" TEXT NOT NULL DEFAULT 'MEMBER',
  "status" TEXT NOT NULL DEFAULT 'ACTIVE' CHECK ("status" IN ('ACTIVE', 'PENDING', 'LEFT')),
  "joinedAt" TEXT
);
CREATE UNIQUE INDEX "CompetitionParticipant_competitionId_userId_key" ON "CompetitionParticipant" ("competitionId", "userId");
CREATE INDEX "CompetitionParticipant_userId_idx" ON "CompetitionParticipant" ("userId");
CREATE INDEX "CompetitionParticipant_clubId_idx" ON "CompetitionParticipant" ("clubId");
CREATE INDEX "CompetitionParticipant_kind_idx" ON "CompetitionParticipant" ("kind");

CREATE TABLE "CompetitionBout" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "competitionId" TEXT NOT NULL REFERENCES "Competition" ("id") ON DELETE CASCADE,
  "fighterAId" TEXT NOT NULL REFERENCES "CompetitionParticipant" ("id") ON DELETE CASCADE,
  "fighterBId" TEXT NOT NULL REFERENCES "CompetitionParticipant" ("id") ON DELETE CASCADE,
  "scoreA" INTEGER NOT NULL,
  "scoreB" INTEGER NOT NULL,
  "winnerParticipantId" TEXT REFERENCES "CompetitionParticipant" ("id") ON DELETE SET NULL,
  "date" TEXT NOT NULL,
  "published" INTEGER NOT NULL DEFAULT 1,
  "details" TEXT NOT NULL
);
CREATE INDEX "CompetitionBout_competitionId_idx" ON "CompetitionBout" ("competitionId");

-- A competition's board: only its admins post; a post is for its participants or public. Never edited.
CREATE TABLE "CompetitionBoardPost" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "competitionId" TEXT NOT NULL REFERENCES "Competition" ("id") ON DELETE CASCADE,
  "authorUserId" TEXT REFERENCES "User" ("id") ON DELETE SET NULL,
  "audience" TEXT NOT NULL CHECK ("audience" IN ('PARTICIPANTS', 'PUBLIC')),
  "body" TEXT NOT NULL,
  "pinned" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TEXT NOT NULL
);
CREATE INDEX "CompetitionBoardPost_competitionId_idx" ON "CompetitionBoardPost" ("competitionId", "pinned", "createdAt");

-- Bouts (free-standing, counted for zero or more competitions) -------------------------------

CREATE TABLE "Bout" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "fighterAUserId" TEXT NOT NULL REFERENCES "User" ("id"),
  "fighterBUserId" TEXT NOT NULL REFERENCES "User" ("id"),
  "refereeUserId" TEXT NOT NULL REFERENCES "User" ("id"),
  "ring" TEXT,
  "startedAt" TEXT NOT NULL,
  "scoreA" INTEGER NOT NULL,
  "scoreB" INTEGER NOT NULL,
  "winnerSide" TEXT CHECK ("winnerSide" IN ('A', 'B')),
  "warningsA" INTEGER NOT NULL DEFAULT 0,
  "warningsB" INTEGER NOT NULL DEFAULT 0,
  "exchangesJson" TEXT NOT NULL DEFAULT '[]',
  "startedInCompetitionId" TEXT REFERENCES "Competition" ("id") ON DELETE SET NULL,
  "createdByUserId" TEXT NOT NULL REFERENCES "User" ("id"),
  -- Copied from the competition the bout was fought for when it is recorded.
  "objectionsEnabled" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "windowStartedAt" TEXT,
  "fighterApprovedA" INTEGER NOT NULL DEFAULT 0,
  "fighterApprovedB" INTEGER NOT NULL DEFAULT 0,
  "objectionBy" TEXT CHECK ("objectionBy" IN ('A', 'B')),
  "objectionAt" TEXT,
  "objectionReason" TEXT,
  "voidReason" TEXT
);
CREATE INDEX "Bout_fighterAUserId_idx" ON "Bout" ("fighterAUserId");
CREATE INDEX "Bout_fighterBUserId_idx" ON "Bout" ("fighterBUserId");
CREATE INDEX "Bout_refereeUserId_idx" ON "Bout" ("refereeUserId");

CREATE TABLE "BoutJury" (
  "boutId" TEXT NOT NULL REFERENCES "Bout" ("id") ON DELETE CASCADE,
  "seat" INTEGER NOT NULL CHECK ("seat" BETWEEN 1 AND 4),
  "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE,
  PRIMARY KEY ("boutId", "seat"),
  UNIQUE ("boutId", "userId")
);

CREATE TABLE "BoutTableOfficial" (
  "boutId" TEXT NOT NULL REFERENCES "Bout" ("id") ON DELETE CASCADE,
  "seat" INTEGER NOT NULL CHECK ("seat" BETWEEN 1 AND 2),
  "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE,
  PRIMARY KEY ("boutId", "seat"),
  UNIQUE ("boutId", "userId")
);

CREATE TABLE "BoutCompetition" (
  "boutId" TEXT NOT NULL REFERENCES "Bout" ("id") ON DELETE CASCADE,
  "competitionId" TEXT NOT NULL REFERENCES "Competition" ("id") ON DELETE CASCADE,
  PRIMARY KEY ("boutId", "competitionId")
);
CREATE INDEX "BoutCompetition_competitionId_idx" ON "BoutCompetition" ("competitionId");

CREATE TABLE "BoutRevision" (
  "boutId" TEXT NOT NULL REFERENCES "Bout" ("id") ON DELETE CASCADE,
  "revision" INTEGER NOT NULL,
  "scoreA" INTEGER NOT NULL,
  "scoreB" INTEGER NOT NULL,
  "winnerSide" TEXT,
  "warningsA" INTEGER NOT NULL,
  "warningsB" INTEGER NOT NULL,
  "exchangesJson" TEXT NOT NULL,
  "replacedAt" TEXT NOT NULL,
  "replacedByUserId" TEXT NOT NULL REFERENCES "User" ("id"),
  PRIMARY KEY ("boutId", "revision")
);

-- The private chat of a bout, opened by its first objection. Messages are never edited or deleted.
CREATE TABLE "BoutChatMessage" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "boutId" TEXT NOT NULL REFERENCES "Bout" ("id") ON DELETE CASCADE,
  "authorUserId" TEXT REFERENCES "User" ("id") ON DELETE SET NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('USER', 'SYSTEM')),
  "systemEvent" TEXT CHECK ("systemEvent" IN ('OBJECTION', 'OBJECTION_WITHDRAWN', 'RESTORED', 'CORRECTED', 'VOIDED')),
  "body" TEXT NOT NULL,
  "detailsJson" TEXT,
  "mentionedUserIdsJson" TEXT NOT NULL DEFAULT '[]',
  "createdAt" TEXT NOT NULL
);
CREATE INDEX "BoutChatMessage_boutId_idx" ON "BoutChatMessage" ("boutId", "id");

-- Tournament mode: the live projection of an Event-admin tournament ----------------------------

CREATE TABLE "LiveTournament" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "sourceTournamentId" TEXT NOT NULL UNIQUE REFERENCES "Tournament" ("id") ON DELETE CASCADE,
  "createdByUserId" TEXT NOT NULL REFERENCES "User" ("id"),
  "createdAt" TEXT NOT NULL,
  "ruleset" TEXT
);

CREATE TABLE "LiveTournamentFighter" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tournamentId" TEXT NOT NULL REFERENCES "LiveTournament" ("id") ON DELETE CASCADE,
  "name" TEXT NOT NULL,
  "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);
CREATE UNIQUE INDEX "LiveTournamentFighter_tournamentId_userId_key" ON "LiveTournamentFighter" ("tournamentId", "userId");
CREATE INDEX "LiveTournamentFighter_userId_idx" ON "LiveTournamentFighter" ("userId");

CREATE TABLE "LiveRing" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventId" TEXT NOT NULL REFERENCES "Event" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "tournamentId" TEXT REFERENCES "LiveTournament" ("id") ON DELETE SET NULL,
  "sourceArenaId" TEXT REFERENCES "Arena" ("id") ON DELETE SET NULL,
  "name" TEXT NOT NULL,
  "order" INTEGER NOT NULL,
  "keeperToken" TEXT NOT NULL,
  "activeDeviceId" TEXT,
  "activeUserId" TEXT REFERENCES "User" ("id"),
  "activeSince" TEXT,
  "scoreboardToken" TEXT NOT NULL,
  "leftColor" TEXT NOT NULL DEFAULT '#d62828',
  "rightColor" TEXT NOT NULL DEFAULT '#2f7dfa',
  "scoreboardMirrored" INTEGER NOT NULL DEFAULT 0 CHECK ("scoreboardMirrored" IN (0, 1)),
  "scoreboardShowNext" INTEGER NOT NULL DEFAULT 1 CHECK ("scoreboardShowNext" IN (0, 1)),
  "scoreboardTextSize" TEXT NOT NULL DEFAULT 'MEDIUM' CHECK ("scoreboardTextSize" IN ('SMALL', 'MEDIUM', 'LARGE')),
  "scoreboardTheme" TEXT NOT NULL DEFAULT 'DARK' CHECK ("scoreboardTheme" IN ('DARK', 'LIGHT'))
);
CREATE UNIQUE INDEX "LiveRing_tournamentId_name_key" ON "LiveRing" ("tournamentId", "name");
CREATE UNIQUE INDEX "LiveRing_tournamentId_sourceArenaId_key" ON "LiveRing" ("tournamentId", "sourceArenaId") WHERE "sourceArenaId" IS NOT NULL;
CREATE UNIQUE INDEX "LiveRing_keeperToken_key" ON "LiveRing" ("keeperToken");
CREATE UNIQUE INDEX "LiveRing_scoreboardToken_key" ON "LiveRing" ("scoreboardToken");

CREATE TABLE "LiveBout" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tournamentId" TEXT NOT NULL REFERENCES "LiveTournament" ("id") ON DELETE CASCADE,
  "sourceMatchId" TEXT NOT NULL UNIQUE REFERENCES "Match" ("id") ON DELETE RESTRICT,
  "scheduledPhaseId" TEXT REFERENCES "ScheduledPhase" ("id") ON DELETE SET NULL,
  "sourceScheduleSignature" TEXT,
  "sourceResultSignature" TEXT,
  "ringId" TEXT NOT NULL REFERENCES "LiveRing" ("id") ON DELETE CASCADE,
  "order" INTEGER NOT NULL,
  "label" TEXT NOT NULL,
  "fighterLeft" TEXT NOT NULL,
  "fighterRight" TEXT NOT NULL,
  "fighterLeftId" TEXT REFERENCES "LiveTournamentFighter" ("id") ON DELETE SET NULL,
  "fighterRightId" TEXT REFERENCES "LiveTournamentFighter" ("id") ON DELETE SET NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING', 'RUNNING', 'DONE')),
  "startedAt" TEXT,
  "finishedAt" TEXT,
  "clockSeconds" INTEGER NOT NULL DEFAULT 0,
  "clockRunning" INTEGER NOT NULL DEFAULT 0,
  "clockUpdatedAt" TEXT,
  "round" INTEGER NOT NULL DEFAULT 1,
  "period" TEXT NOT NULL DEFAULT 'REGULAR' CHECK ("period" IN ('REGULAR', 'BREAK', 'EXTENSION', 'SUDDEN_DEATH')),
  "extension" INTEGER NOT NULL DEFAULT 0,
  "periodStartedAt" TEXT,
  "warningsLeft" INTEGER NOT NULL DEFAULT 0,
  "warningsRight" INTEGER NOT NULL DEFAULT 0,
  "timeoutStartedAt" TEXT,
  -- The side whose fighter withdrew from the Event before this bout was fought; such a bout cannot be started.
  "withdrawnSide" TEXT CHECK ("withdrawnSide" IN ('LEFT', 'RIGHT'))
);
CREATE INDEX "LiveBout_ringId_order_idx" ON "LiveBout" ("ringId", "order");

CREATE TABLE "LiveBoutRevision" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "boutId" TEXT NOT NULL REFERENCES "LiveBout" ("id") ON DELETE CASCADE,
  "revision" INTEGER NOT NULL CHECK ("revision" > 0),
  "boutStateJson" TEXT NOT NULL,
  "exchangesJson" TEXT NOT NULL,
  "replacedAt" TEXT NOT NULL,
  "replacedByUserId" TEXT NOT NULL REFERENCES "User" ("id"),
  UNIQUE ("boutId", "revision")
);

CREATE TABLE "LiveExchange" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "boutId" TEXT NOT NULL REFERENCES "LiveBout" ("id") ON DELETE CASCADE,
  "seq" INTEGER NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('EXCHANGE', 'DEDUCTION')),
  "leftPoints" INTEGER NOT NULL,
  "rightPoints" INTEGER NOT NULL,
  "isDouble" INTEGER NOT NULL DEFAULT 0,
  "firstScorer" TEXT CHECK ("firstScorer" IN ('LEFT', 'RIGHT')),
  "round" INTEGER NOT NULL DEFAULT 1,
  "clientExchangeId" TEXT NOT NULL,
  "createdByUserId" TEXT NOT NULL REFERENCES "User" ("id"),
  "createdAt" TEXT NOT NULL,
  "undoneAt" TEXT
);
CREATE UNIQUE INDEX "LiveExchange_boutId_clientExchangeId_key" ON "LiveExchange" ("boutId", "clientExchangeId");
CREATE UNIQUE INDEX "LiveExchange_boutId_seq_key" ON "LiveExchange" ("boutId", "seq");

CREATE TABLE "LivePushSubscription" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE,
  "endpoint" TEXT NOT NULL UNIQUE,
  "p256dh" TEXT NOT NULL,
  "auth" TEXT NOT NULL,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);
CREATE INDEX "LivePushSubscription_userId_idx" ON "LivePushSubscription" ("userId");

CREATE TABLE "LivePushJob" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "subscriptionId" TEXT NOT NULL REFERENCES "LivePushSubscription" ("id") ON DELETE CASCADE,
  "tournamentId" TEXT NOT NULL REFERENCES "LiveTournament" ("id") ON DELETE CASCADE,
  "boutId" TEXT NOT NULL REFERENCES "LiveBout" ("id") ON DELETE CASCADE,
  "payload" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING', 'SENDING', 'DONE', 'FAILED')),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TEXT NOT NULL,
  "lastError" TEXT,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL,
  UNIQUE ("boutId", "subscriptionId")
);
CREATE INDEX "LivePushJob_status_nextAttemptAt_idx" ON "LivePushJob" ("status", "nextAttemptAt");

-- Competition notifications (bout counted, objection, chat, sign-up decision, board post): one job per event
-- (dedupe key) and device, sent by the same push worker as the live on-deck jobs.
CREATE TABLE "NotificationJob" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "subscriptionId" TEXT NOT NULL REFERENCES "LivePushSubscription" ("id") ON DELETE CASCADE,
  "kind" TEXT NOT NULL,
  "dedupeKey" TEXT NOT NULL,
  "payload" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING', 'SENDING', 'DONE', 'FAILED')),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TEXT NOT NULL,
  "lastError" TEXT,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL,
  UNIQUE ("subscriptionId", "dedupeKey")
);
CREATE INDEX "NotificationJob_status_nextAttemptAt_idx" ON "NotificationJob" ("status", "nextAttemptAt");

-- Display screens (hall scoreboards, OBS overlays) --------------------------------------------------------------

-- An uploaded logo; the file lives under <app data dir>/logos/<id>.
CREATE TABLE "EventLogo" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventId" TEXT NOT NULL REFERENCES "Event" ("id") ON DELETE CASCADE,
  "fileName" TEXT NOT NULL,
  "contentType" TEXT NOT NULL CHECK ("contentType" IN ('image/png', 'image/jpeg', 'image/webp')),
  "bytes" INTEGER NOT NULL,
  "createdAt" TEXT NOT NULL
);
CREATE INDEX "EventLogo_eventId_idx" ON "EventLogo" ("eventId");

-- A named layout (blocks in fixed regions, see @hema/display-domain). Seeded templates carry their templateKey.
CREATE TABLE "DisplayView" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventId" TEXT NOT NULL REFERENCES "Event" ("id") ON DELETE CASCADE,
  "templateKey" TEXT,
  "name" TEXT NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('HALL', 'OVERLAY')),
  "layoutJson" TEXT NOT NULL,
  UNIQUE ("eventId", "name")
);
CREATE UNIQUE INDEX "DisplayView_eventId_templateKey_key" ON "DisplayView" ("eventId", "templateKey") WHERE "templateKey" IS NOT NULL;

-- A rotating set of views: itemsJson is [{ "viewId", "seconds" }].
CREATE TABLE "DisplayCollection" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventId" TEXT NOT NULL REFERENCES "Event" ("id") ON DELETE CASCADE,
  "templateKey" TEXT,
  "name" TEXT NOT NULL,
  "itemsJson" TEXT NOT NULL,
  UNIQUE ("eventId", "name")
);
CREATE UNIQUE INDEX "DisplayCollection_eventId_templateKey_key" ON "DisplayCollection" ("eventId", "templateKey") WHERE "templateKey" IS NOT NULL;

-- A display device. Tied to an Arena (follows its rings) or free (arenaId null). The token is its secret link.
-- overrideViewId is what somebody put up by hand; NULL = automatic (the state rules).
CREATE TABLE "DisplayScreen" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventId" TEXT NOT NULL REFERENCES "Event" ("id") ON DELETE CASCADE,
  "name" TEXT NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('HALL', 'OVERLAY')),
  "arenaId" TEXT REFERENCES "Arena" ("id") ON DELETE SET NULL,
  "token" TEXT NOT NULL UNIQUE,
  "settingsJson" TEXT NOT NULL DEFAULT '{}',
  "lastSeenAt" TEXT,
  "createdAt" TEXT NOT NULL,
  "overrideViewId" TEXT REFERENCES "DisplayView" ("id") ON DELETE SET NULL,
  "overrideAt" TEXT,
  "overrideByUserId" TEXT REFERENCES "User" ("id") ON DELETE SET NULL,
  UNIQUE ("eventId", "name")
);

-- What a screen shows per ring state. The state is an open list (no CHECK); contentId names a DisplayView or a
-- DisplayCollection of the same Event, by contentType.
CREATE TABLE "DisplayScreenRule" (
  "screenId" TEXT NOT NULL REFERENCES "DisplayScreen" ("id") ON DELETE CASCADE,
  "state" TEXT NOT NULL,
  "contentType" TEXT NOT NULL CHECK ("contentType" IN ('VIEW', 'COLLECTION')),
  "contentId" TEXT NOT NULL,
  PRIMARY KEY ("screenId", "state")
);

-- What was changed by hand on the day, by whom and why (spec 2026-12-08 section 3.5c).
CREATE TABLE "EventDayChange" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventId" TEXT NOT NULL REFERENCES "Event" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "tournamentId" TEXT REFERENCES "Tournament" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "matchId" TEXT REFERENCES "Match" ("id") ON DELETE SET NULL,
  "kind" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "detailsJson" TEXT,
  "byUserId" TEXT REFERENCES "User" ("id") ON DELETE SET NULL,
  "at" TEXT NOT NULL
);
CREATE INDEX "EventDayChange_eventId_at_idx" ON "EventDayChange" ("eventId", "at");
CREATE INDEX "EventDayChange_matchId_idx" ON "EventDayChange" ("matchId");

-- Messages on the day (plan 2026-12-23 phase 8): written ones (MESSAGE, QUESTION), requests to confirm a duty and
-- automatic notices. A notice and a duty request hold parameters; their text is made in the reader's language.
CREATE TABLE "EventMessage" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventId" TEXT NOT NULL REFERENCES "Event" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('MESSAGE', 'QUESTION', 'DUTY_REQUEST', 'NOTICE')),
  "notice" TEXT,
  "body" TEXT,
  "paramsJson" TEXT,
  -- An automatic notice is sent once per key.
  "dedupeKey" TEXT,
  "audienceType" TEXT,
  "audienceId" TEXT,
  "audienceName" TEXT,
  "scheduledAssignmentId" TEXT REFERENCES "ScheduledAssignment" ("id") ON DELETE CASCADE,
  "byUserId" TEXT REFERENCES "User" ("id") ON DELETE SET NULL,
  "createdAt" TEXT NOT NULL
);
CREATE UNIQUE INDEX "EventMessage_eventId_dedupeKey_key" ON "EventMessage" ("eventId", "dedupeKey") WHERE "dedupeKey" IS NOT NULL;
CREATE INDEX "EventMessage_eventId_createdAt_idx" ON "EventMessage" ("eventId", "createdAt");
CREATE INDEX "EventMessage_scheduledAssignmentId_idx" ON "EventMessage" ("scheduledAssignmentId");

-- Who a message is for. Not unique per person: linking a placeholder to an account may bring two together.
CREATE TABLE "EventMessageRecipient" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "messageId" TEXT NOT NULL REFERENCES "EventMessage" ("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE,
  "seenAt" TEXT,
  "answer" TEXT CHECK ("answer" IN ('YES', 'NO')),
  "answeredAt" TEXT,
  -- Somebody else when the coordinator recorded it for a person without a phone at hand.
  "answeredByUserId" TEXT REFERENCES "User" ("id") ON DELETE SET NULL
);
CREATE INDEX "EventMessageRecipient_messageId_idx" ON "EventMessageRecipient" ("messageId");
CREATE INDEX "EventMessageRecipient_userId_idx" ON "EventMessageRecipient" ("userId");
`;

/** The database holds data from another schema than this backend's baseline; it must be recreated. */
export class DatabaseSchemaError extends Error {
  constructor(foundVersion: number) {
    super(
      `This database was not created by this version of the backend (schema version ${foundVersion}, expected ${SCHEMA_VERSION}). ` +
        "Old databases are not upgraded: recreate the database. In development run `npm run backend:db:reset` " +
        "(it keeps a backup of the old file); elsewhere move the database file away and start the server again.",
    );
    this.name = "DatabaseSchemaError";
  }
}

export type SchemaState = "created" | "current";

function schemaVersion(database: NativeDatabase): number {
  return database.pragma("user_version", { simple: true }) as number;
}

function hasSchemaObjects(database: NativeDatabase): boolean {
  return database.prepare("SELECT 1 FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get() !== undefined;
}

/**
 * Creates the baseline schema on an empty database (in one transaction, stamped with {@link SCHEMA_VERSION}),
 * accepts a database that already has the current version, and refuses anything else.
 */
export function ensureBaselineSchema(database: NativeDatabase): SchemaState {
  const version = schemaVersion(database);
  if (version === SCHEMA_VERSION) {
    return "current";
  }
  if (version !== 0 || hasSchemaObjects(database)) {
    throw new DatabaseSchemaError(version);
  }
  database.transaction(() => {
    database.exec(BASELINE_SCHEMA_SQL);
    database.pragma(`user_version = ${SCHEMA_VERSION}`);
  })();
  return "created";
}
