import type { PairingRuleName, SeedingRuleName } from "@hema/ranking";
import type BetterSqlite3 from "better-sqlite3";
import { Kysely, SqliteDialect, type Generated, type Transaction } from "kysely";
import type { CheckKind, CheckResult, EventColorPreset, EventRoleName, ProtectionCheckMode, RegistrationStatus, ScheduleRole, ScoreboardTextSize, ScoreboardTheme, StageOfficialRole, StageType } from "./api-types.js";
import { DEFAULT_DATABASE_URL, openNativeDatabase, prepareNativeDatabase } from "./native-database.js";

export { resolveDatabasePath } from "./native-database.js";

export type SqliteBoolean = 0 | 1;

interface UserTable {
  id: string;
  clubId: string | null;
  name: string;
  username: string;
  passwordHash: string | null;
  emailHash: string | null;
  role: string;
  status: string;
  judgeVolunteer: SqliteBoolean;
  juryVolunteer: SqliteBoolean;
  tableVolunteer: SqliteBoolean;
  otherVolunteer: SqliteBoolean;
  language: Generated<string>;
}

interface ClubTable {
  id: string;
  name: string;
  slug: string;
  area: string | null;
  countryCode: string | null;
}

interface UserSessionTable {
  id: string;
  userId: string;
  refreshTokenHash: string;
  expiresAt: string;
  revokedAt: string | null;
  rememberMe: SqliteBoolean;
}

interface EnrollmentTokenTable {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  consumedAt: string | null;
  defaultClubId: string | null;
}

interface PasswordResetTokenTable {
  id: string;
  userId: string;
  emailHash: string;
  tokenHash: string;
  expiresAt: string;
  consumedAt: string | null;
}

interface SkillTable {
  id: string;
  userId: string;
  skillName: string;
  skillLevel: number;
}

export type EventStatus = "DRAFT" | "PLANNED" | "CHECK_IN" | "LIVE" | "FINISHED" | "ARCHIVED";

interface EventTable {
  id: string;
  eventName: string;
  rulesetId: string | null;
  allFightersAreVolunteers: SqliteBoolean;
  isPublic: SqliteBoolean;
  status: Generated<EventStatus>;
  /** ISO date `YYYY-MM-DD`. */
  date: Generated<string | null>;
  venueName: Generated<string | null>;
  address: Generated<string | null>;
  reopenedAt: Generated<string | null>;
  reopenedByUserId: Generated<string | null>;
  reopenReason: Generated<string | null>;
  minJudges: Generated<number>;
  minJury: Generated<number>;
  minTable: Generated<number>;
  minFacilitators: Generated<number>;
  /** Minutes after midnight; also the start of the Event planning. */
  startTimeMinutes: Generated<number>;
  endTimeMinutes: Generated<number | null>;
  /** Participants may be added at the door (each tournament must allow it too). */
  doorAddsAllowed: Generated<SqliteBoolean>;
  protectionCheckMode: Generated<ProtectionCheckMode>;
}

/** One colour of an Event's fighter palette; arena and ring colours pick from it. */
interface EventColorTable {
  id: string;
  eventId: string;
  /** Null for a built-in colour that is still unnamed: the apps show the preset's translated name. */
  name: string | null;
  preset: EventColorPreset | null;
  /** `#rrggbb`, lower case, unique per event. */
  hex: string;
  order: number;
}

interface EventAdminTable {
  eventId: string;
  userId: string;
  addedByUserId: string | null;
  createdAt: string;
}

interface EventScheduleTable {
  id: string;
  eventId: string;
  currentTimeSlotId: string | null;
}

interface ScheduleTimeSlotTable {
  id: string;
  scheduleId: string;
  order: number;
  durationMinutes: number;
  label: string;
  color: string | null;
  isBreak: SqliteBoolean;
  /** The schedule's first slot: check-in, before any fighting (plan decision 8). */
  isCheckIn: Generated<SqliteBoolean>;
  /** Moved on the day: this slot and all later ones start this much later (negative: earlier). */
  shiftMinutes: Generated<number>;
}

interface TournamentTable {
  id: string;
  eventId: string;
  createdByUserId: Generated<string | null>;
  name: string;
  rulesetId: string | null;
  currentStageId: string | null;
  order: number;
  color: string;
  doorAddsAllowed: Generated<SqliteBoolean>;
  /** Used only when the Event's protection check mode is PER_TOURNAMENT. */
  protectionCheck: Generated<SqliteBoolean>;
}

/** A weapon checked for the tournament's fighters (spec 2026-12-08 section 3.8). */
interface TournamentWeaponTable {
  id: string;
  tournamentId: string;
  name: string;
  order: Generated<number>;
}

interface TournamentAdminTable {
  tournamentId: string;
  userId: string;
  addedByUserId: string | null;
  createdAt: string;
}

interface EventParticipantTable {
  id: string;
  eventId: string;
  userId: string;
  status: Generated<RegistrationStatus>;
  isVolunteer: Generated<SqliteBoolean>;
  judgeVolunteer: Generated<SqliteBoolean>;
  juryVolunteer: Generated<SqliteBoolean>;
  tableVolunteer: Generated<SqliteBoolean>;
  otherVolunteer: Generated<SqliteBoolean>;
  createdAt: string;
  withdrawnAt: Generated<string | null>;
  withdrawnByUserId: Generated<string | null>;
  /** Single-use linking code (spec 3.5c); used once linkedAt is set. */
  linkCode: string;
  linkCodeCreatedAt: string;
  linkedAt: Generated<string | null>;
  checkedInAt: Generated<string | null>;
  checkedInByUserId: Generated<string | null>;
}

/** One check tile's result (plan 2026-12-21 phase 5 decision 3); no row = not checked. */
interface ParticipantCheckTable {
  id: string;
  eventParticipantId: string;
  kind: CheckKind;
  /** PROTECTION: null for the Event-wide check. WEAPON: the weapon's tournament. */
  tournamentId: string | null;
  /** Only for WEAPON. */
  weaponId: string | null;
  result: CheckResult;
  note: string | null;
  checkedAt: string;
  checkedByUserId: string | null;
}

interface EventRoleTable {
  id: string;
  eventId: string;
  userId: string;
  role: EventRoleName;
  /** Only for HEAD_REFEREE; null = the whole Event. */
  tournamentId: string | null;
  addedByUserId: string | null;
  createdAt: string;
}

interface EventSkillAssessmentTable {
  id: string;
  eventParticipantId: string;
  skillName: "JUDGE" | "JURY";
  skillLevel: number;
  assessedByUserId: string | null;
  assessedAt: string;
}

interface EntryTable {
  id: string;
  tournamentId: string;
  /** Always the userId of the entry's event participant. */
  userId: string;
  eventParticipantId: string;
  seed: number | null;
  /** Disqualified for the whole tournament; treated as withdrawn from it. */
  disqualifiedAt: Generated<string | null>;
  disqualifiedByUserId: Generated<string | null>;
  disqualificationReason: Generated<string | null>;
}

interface ArenaTable {
  id: string;
  eventId: string;
  name: string;
  order: number;
  leftColor: string;
  rightColor: string;
}

interface StageTable {
  id: string;
  tournamentId: string;
  type: StageType;
  name: string | null;
  rulesetId: string | null;
  minPoolSize: number | null;
  maxPoolSize: number | null;
  preferredPoolSize: number | null;
  eliminationParticipantCount: number | null;
  timeBetweenMatchesMinutes: number;
  /** Bracket settings, ELIMINATION stages only (spec 2026-12-08 section 3.5a); NULL elsewhere. */
  seeding: Generated<SeedingRuleName | null>;
  pairing: Generated<PairingRuleName | null>;
  bronzeMatch: Generated<SqliteBoolean | null>;
  separateFinalStages: Generated<SqliteBoolean | null>;
  /** The stored draw of unseeded entry ids (JSON array) for entry-seed brackets. */
  drawOrderJson: Generated<string | null>;
}

interface ScheduledPhaseTable {
  id: string;
  stageId: string;
  arenaId: string;
  timeSlotId: string;
}

interface ScheduledAssignmentTable {
  id: string;
  scheduledPhaseId: string;
  userId: string;
  role: ScheduleRole;
}

interface StageArenaTable {
  id: string;
  stageId: string;
  arenaId: string;
}

interface StageOfficialTable {
  id: string;
  stageId: string;
  entryId: string;
  role: StageOfficialRole;
}

interface RoundTable {
  id: string;
  stageId: string;
  roundNumber: number;
}

interface MatchTable {
  id: string;
  roundId: string;
  arenaId: string | null;
  entryAId: string | null;
  entryBId: string | null;
  winnerEntryId: string | null;
  scoreA: number | null;
  scoreB: number | null;
  rulesetId: string | null;
  bracketRound: Generated<number | null>;
  bracketPosition: Generated<number | null>;
  bracketKind: Generated<"MAIN" | "BRONZE" | null>;
  withdrawnEntryId: Generated<string | null>;
  awaitsBronzeWinner: Generated<number>;
  /** The fighter disqualified for this match: the opponent wins whatever the score says. */
  disqualifiedEntryId: Generated<string | null>;
}

export type EventDayChangeKind =
  | "RESULT_CORRECTED"
  | "MATCH_RESET"
  | "DISQUALIFIED_MATCH"
  | "DISQUALIFIED_TOURNAMENT"
  | "DISQUALIFICATION_UNDONE"
  | "FIGHTER_REPLACED"
  | "MATCH_MOVED"
  | "POOL_MOVED"
  | "OFFICIAL_REPLACED"
  | "OFFICIAL_ASSIGNED"
  | "NEXT_SLOT"
  | "SLOT_SHIFTED";

interface EventDayChangeTable {
  id: string;
  eventId: string;
  tournamentId: string | null;
  matchId: string | null;
  kind: EventDayChangeKind;
  reason: string;
  detailsJson: string | null;
  byUserId: string | null;
  at: string;
}

export type EventMessageKind = "MESSAGE" | "QUESTION" | "DUTY_REQUEST" | "NOTICE";
export type EventNoticeKind = "PHASE_SOON" | "DUTY_SOON" | "MATCH_NEXT" | "START_MOVED" | "SLOT_SHIFTED" | "DUTY_RELEASED" | "DUTY_REFUSED";
export type MessageAnswer = "YES" | "NO";

interface EventMessageTable {
  id: string;
  eventId: string;
  kind: EventMessageKind;
  notice: EventNoticeKind | null;
  body: string | null;
  paramsJson: string | null;
  dedupeKey: string | null;
  audienceType: string | null;
  audienceId: string | null;
  audienceName: string | null;
  scheduledAssignmentId: string | null;
  byUserId: string | null;
  createdAt: string;
}

interface EventMessageRecipientTable {
  id: string;
  messageId: string;
  userId: string;
  seenAt: string | null;
  answer: MessageAnswer | null;
  answeredAt: string | null;
  answeredByUserId: string | null;
}

interface ScheduledMatchTable {
  matchId: string;
  scheduledPhaseId: string;
  order: number;
}

interface ExchangeTable {
  id: string;
  matchId: string;
  scoreA: number | null;
  scoreB: number | null;
  details: string | null;
}

interface CompetitionTable {
  id: string;
  name: string;
  slug: string;
  status: string;
  date: string;
  rulesetJson: string;
  visibility: string;
  clubId: string | null;
  scopeKind: Generated<string>;
  scopeValuesJson: Generated<string>;
  acceptsOtherBouts: Generated<SqliteBoolean>;
  objectionsEnabled: Generated<SqliteBoolean>;
  signupsNeedApproval: Generated<SqliteBoolean>;
  placeLimit: Generated<number | null>;
  /** Only ever shown to the competition's admins. */
  inviteCode: Generated<string | null>;
  /** When set, this Competition is attached to an Event. Deleting the Event detaches (SET NULL). */
  eventId: string | null;
}

interface CompetitionAdminTable {
  competitionId: string;
  userId: string;
  role: "OWNER" | "CO_ADMIN";
}

interface CompetitionParticipantTable {
  id: string;
  competitionId: string;
  name: string;
  linkedUserEmail: string | null;
  displayName: string | null;
  linkedUserEmailHash: string | null;
  clubId: string | null;
  userId: string | null;
  kind: string;
  status: Generated<ParticipantStatus>;
  joinedAt: Generated<string | null>;
}

/** ACTIVE fighters are in; PENDING ones wait for an admin's approval; LEFT ones keep their row (and bouts) but are out. */
export type ParticipantStatus = "ACTIVE" | "PENDING" | "LEFT";

interface CompetitionBoutTable {
  id: string;
  competitionId: string;
  fighterAId: string;
  fighterBId: string;
  scoreA: number;
  scoreB: number;
  winnerParticipantId: string | null;
  date: string;
  published: SqliteBoolean;
  details: string;
}

interface BoutTable {
  id: string;
  fighterAUserId: string;
  fighterBUserId: string;
  refereeUserId: string;
  ring: string | null;
  startedAt: string;
  scoreA: number;
  scoreB: number;
  winnerSide: "A" | "B" | null;
  warningsA: number;
  warningsB: number;
  exchangesJson: string;
  startedInCompetitionId: string | null;
  createdByUserId: string;
  objectionsEnabled: Generated<SqliteBoolean>;
  status: string;
  revision: number;
  windowStartedAt: string | null;
  fighterApprovedA: SqliteBoolean;
  fighterApprovedB: SqliteBoolean;
  objectionBy: "A" | "B" | null;
  objectionAt: string | null;
  objectionReason: string | null;
  voidReason: string | null;
}

interface BoutJuryTable {
  boutId: string;
  seat: number;
  userId: string;
}

interface BoutTableOfficialTable {
  boutId: string;
  seat: number;
  userId: string;
}

interface BoutCompetitionTable {
  boutId: string;
  competitionId: string;
}

interface BoutRevisionTable {
  boutId: string;
  revision: number;
  scoreA: number;
  scoreB: number;
  winnerSide: "A" | "B" | null;
  warningsA: number;
  warningsB: number;
  exchangesJson: string;
  replacedAt: string;
  replacedByUserId: string;
}

export type BoardAudience = "PARTICIPANTS" | "PUBLIC";

interface CompetitionBoardPostTable {
  id: string;
  competitionId: string;
  authorUserId: string | null;
  audience: BoardAudience;
  body: string;
  pinned: SqliteBoolean;
  createdAt: string;
}

export type BoutChatSystemEvent = "OBJECTION" | "OBJECTION_WITHDRAWN" | "RESTORED" | "CORRECTED" | "VOIDED";

interface BoutChatMessageTable {
  id: Generated<number>;
  boutId: string;
  authorUserId: string | null;
  kind: "USER" | "SYSTEM";
  systemEvent: BoutChatSystemEvent | null;
  body: string;
  detailsJson: string | null;
  mentionedUserIdsJson: string;
  createdAt: string;
}

interface LiveTournamentTable {
  id: string;
  name: string;
  sourceTournamentId: string;
  createdByUserId: string;
  createdAt: string;
  /** Ring-mode match parameters and bout format as JSON (`parseRingRules`); null = the ring defaults. */
  ruleset: Generated<string | null>;
}

interface LiveRingTable {
  id: string;
  eventId: string;
  tournamentId: string | null;
  sourceArenaId: Generated<string | null>;
  name: string;
  order: number;
  /** Secret part of the ring link (24 random bytes, base64url). Set when the ring is created. */
  keeperToken: string;
  /** The one device that may write to this ring's bouts; null until someone claims the ring. */
  activeDeviceId: string | null;
  activeUserId: string | null;
  activeSince: string | null;
  /** Secret part of the scoreboard link (view only, no sign-in). */
  scoreboardToken: string;
  /** The ring's fighter colours (#rrggbb, from the event palette), on the table and the scoreboard. */
  leftColor: Generated<string>;
  rightColor: Generated<string>;
  /** Swap left and right on the scoreboard only (the colours stay with their fighter). */
  scoreboardMirrored: Generated<SqliteBoolean>;
  /** Show the next (on-deck) bout on the scoreboard. */
  scoreboardShowNext: Generated<SqliteBoolean>;
  scoreboardTextSize: Generated<ScoreboardTextSize>;
  scoreboardTheme: Generated<ScoreboardTheme>;
}

interface LiveBoutTable {
  id: string;
  tournamentId: string;
  sourceMatchId: string;
  scheduledPhaseId: Generated<string | null>;
  sourceScheduleSignature: Generated<string | null>;
  sourceResultSignature: Generated<string | null>;
  ringId: string;
  order: number;
  label: string;
  fighterLeft: string;
  fighterRight: string;
  fighterLeftId: Generated<string | null>;
  fighterRightId: Generated<string | null>;
  status: "PENDING" | "RUNNING" | "DONE";
  startedAt: string | null;
  finishedAt: string | null;
  /** The bout clock as the keeper's device last reported it; the server never counts. */
  clockSeconds: Generated<number>;
  clockRunning: Generated<number>;
  clockUpdatedAt: string | null;
  /** Where the bout is, as the keeper's device last reported it (see `BoutPhase`). */
  round: Generated<number>;
  period: Generated<"REGULAR" | "BREAK" | "EXTENSION" | "SUDDEN_DEATH">;
  extension: Generated<number>;
  /** Server time the current period began (the break countdown runs from it). */
  periodStartedAt: string | null;
  warningsLeft: Generated<number>;
  warningsRight: Generated<number>;
  /** Server time the table called a timeout; null when there is none. Screens show "Timeout" while it is set. */
  timeoutStartedAt: Generated<string | null>;
  /** The side whose fighter withdrew from the Event before the bout was fought; the bout cannot be started. */
  withdrawnSide: Generated<"LEFT" | "RIGHT" | null>;
}

interface LiveBoutRevisionTable {
  id: string;
  boutId: string;
  revision: number;
  boutStateJson: string;
  exchangesJson: string;
  replacedAt: string;
  replacedByUserId: string;
}

interface LiveTournamentFighterTable {
  id: string;
  tournamentId: string;
  name: string;
  userId: string;
  createdAt: string;
  updatedAt: string;
}

interface LiveExchangeTable {
  id: string;
  boutId: string;
  seq: number;
  kind: "EXCHANGE" | "DEDUCTION";
  leftPoints: number;
  rightPoints: number;
  isDouble: number;
  firstScorer: "LEFT" | "RIGHT" | null;
  /** The round the exchange was scored in (1 without rounds). */
  round: Generated<number>;
  clientExchangeId: string;
  createdByUserId: string;
  createdAt: string;
  undoneAt: string | null;
}

interface LivePushSubscriptionTable {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  createdAt: string;
  updatedAt: string;
}

interface LivePushJobTable {
  id: string;
  subscriptionId: string;
  tournamentId: string;
  boutId: string;
  payload: string;
  status: "PENDING" | "SENDING" | "DONE" | "FAILED";
  attempts: number;
  nextAttemptAt: string;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export type NotificationKind =
  | "BOUT_COUNTED"
  | "OBJECTION"
  | "CHAT_MESSAGE"
  | "CHAT_MENTION"
  | "BOUT_UPDATE"
  | "SIGNUP_APPROVED"
  | "SIGNUP_DECLINED"
  | "BOARD_POST"
  | "EVENT_MESSAGE"
  | "DUTY_REQUEST"
  | "EVENT_NOTICE";

interface NotificationJobTable {
  id: string;
  subscriptionId: string;
  kind: NotificationKind;
  dedupeKey: string;
  payload: string;
  status: "PENDING" | "SENDING" | "DONE" | "FAILED";
  attempts: number;
  nextAttemptAt: string;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

interface EventLogoTable {
  id: string;
  eventId: string;
  fileName: string;
  contentType: "image/png" | "image/jpeg" | "image/webp";
  bytes: number;
  createdAt: string;
}

interface DisplayViewTable {
  id: string;
  eventId: string;
  templateKey: string | null;
  name: string;
  kind: "HALL" | "OVERLAY";
  layoutJson: string;
}

interface DisplayCollectionTable {
  id: string;
  eventId: string;
  templateKey: string | null;
  name: string;
  itemsJson: string;
}

interface DisplayScreenTable {
  id: string;
  eventId: string;
  name: string;
  kind: "HALL" | "OVERLAY";
  arenaId: string | null;
  token: string;
  settingsJson: Generated<string>;
  lastSeenAt: string | null;
  createdAt: string;
  /** The view somebody put up by hand; null = automatic. */
  overrideViewId: Generated<string | null>;
  overrideAt: Generated<string | null>;
  overrideByUserId: Generated<string | null>;
}

interface DisplayScreenRuleTable {
  screenId: string;
  /** A ring state (open list, stored as text). */
  state: string;
  contentType: "VIEW" | "COLLECTION";
  contentId: string;
}

/** The Kysely view of the baseline schema (`schema.ts`); `BACKEND_TABLES` there must list exactly these tables. */
export interface BackendDatabase {
  Club: ClubTable;
  User: UserTable;
  UserSession: UserSessionTable;
  EnrollmentToken: EnrollmentTokenTable;
  PasswordResetToken: PasswordResetTokenTable;
  Skill: SkillTable;
  Event: EventTable;
  EventColor: EventColorTable;
  EventAdmin: EventAdminTable;
  EventSchedule: EventScheduleTable;
  ScheduleTimeSlot: ScheduleTimeSlotTable;
  Tournament: TournamentTable;
  TournamentAdmin: TournamentAdminTable;
  TournamentWeapon: TournamentWeaponTable;
  EventParticipant: EventParticipantTable;
  EventRole: EventRoleTable;
  EventSkillAssessment: EventSkillAssessmentTable;
  EventDayChange: EventDayChangeTable;
  EventMessage: EventMessageTable;
  EventMessageRecipient: EventMessageRecipientTable;
  ParticipantCheck: ParticipantCheckTable;
  Entry: EntryTable;
  Arena: ArenaTable;
  Stage: StageTable;
  ScheduledPhase: ScheduledPhaseTable;
  ScheduledAssignment: ScheduledAssignmentTable;
  StageArena: StageArenaTable;
  StageOfficial: StageOfficialTable;
  Round: RoundTable;
  Match: MatchTable;
  ScheduledMatch: ScheduledMatchTable;
  Ruleset: {
    id: string;
    eventId: string;
    name: string;
    version: number;
    definition: string | null;
  };
  Exchange: ExchangeTable;
  Competition: CompetitionTable;
  CompetitionParticipant: CompetitionParticipantTable;
  CompetitionBout: CompetitionBoutTable;
  CompetitionAdmin: CompetitionAdminTable;
  CompetitionBoardPost: CompetitionBoardPostTable;
  Bout: BoutTable;
  BoutJury: BoutJuryTable;
  BoutTableOfficial: BoutTableOfficialTable;
  BoutCompetition: BoutCompetitionTable;
  BoutRevision: BoutRevisionTable;
  BoutChatMessage: BoutChatMessageTable;
  LiveTournament: LiveTournamentTable;
  LiveTournamentFighter: LiveTournamentFighterTable;
  LiveRing: LiveRingTable;
  LiveBout: LiveBoutTable;
  LiveBoutRevision: LiveBoutRevisionTable;
  LiveExchange: LiveExchangeTable;
  LivePushSubscription: LivePushSubscriptionTable;
  LivePushJob: LivePushJobTable;
  NotificationJob: NotificationJobTable;
  EventLogo: EventLogoTable;
  DisplayView: DisplayViewTable;
  DisplayCollection: DisplayCollectionTable;
  DisplayScreen: DisplayScreenTable;
  DisplayScreenRule: DisplayScreenRuleTable;
}

export type DbExecutor = Kysely<BackendDatabase> | Transaction<BackendDatabase>;

export function createDatabase(databaseUrl = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL): Kysely<BackendDatabase> {
  return toKysely(openNativeDatabase(databaseUrl));
}

/** Prepares an already opened database (e.g. `:memory:` in tests) exactly like the server's own database. */
export function initializeDatabase(native: BetterSqlite3.Database): Kysely<BackendDatabase> {
  return toKysely(prepareNativeDatabase(native));
}

function toKysely(native: BetterSqlite3.Database): Kysely<BackendDatabase> {
  return new Kysely<BackendDatabase>({
    dialect: new SqliteDialect({ database: native }),
  });
}

export const db = createDatabase();

export function fromSqliteBoolean(value: SqliteBoolean | boolean | number | null | undefined): boolean {
  return value === true || value === 1;
}

export function toSqliteBoolean(value: boolean): SqliteBoolean {
  return value ? 1 : 0;
}
