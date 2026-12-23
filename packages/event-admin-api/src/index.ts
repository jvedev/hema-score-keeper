import { ApiError, ApiSession, type AuthResponse, type AuthUser, type Session, SessionExpiredError } from "@hema/api-session";

export { ApiError };

export type StageType = "POOL" | "ELIMINATION" | "SEMI_FINAL" | "BRONZE_FINAL" | "FINAL";
export type RegistrationStatus = "REGISTERED" | "CONFIRMED" | "WITHDRAWN";
export type ParticipantSkillName = "JUDGE" | "JURY";
export type ParticipantPreferenceRole = "JUDGE" | "JURY" | "TABLE" | "OTHER";
export type StageOfficialRole = "JUDGE" | "JURY" | "TABLE";
export type ScheduleRole = "JUDGE" | "JURY" | "TABLE" | "FACILITATOR" | "FIGHTER";

export interface ApiPenaltyRule {
  description: string;
  penalties: number[];
  disqualify: boolean;
}

export interface ApiMatchParameters {
  maxDurationSeconds: number;
  stopOnTimeOut: boolean;
  maxPointsCap: number;
  pointSpreadVictory: number;
  scores: number[];
  maxDoubles: number;
  allowAfterBlow: boolean;
  countDoubles: boolean;
  useNetScore: boolean;
  penalties: ApiPenaltyRule[];
}

export interface ApiRulesetDefinition {
  weaponClass: string;
  matchParameters: ApiMatchParameters;
}

export interface ApiRuleset {
  id: string;
  eventId: string;
  name: string;
  version: number;
  definition: ApiRulesetDefinition | null;
}

export interface ApiUser {
  id: string;
  /** What people are called; `username` is only for signing in. */
  name: string;
  username: string;
  judgeVolunteer: boolean;
  juryVolunteer: boolean;
  tableVolunteer: boolean;
  otherVolunteer: boolean;
  skills?: ApiSkill[];
}

export interface EventAdminSessionUser {
  id: string;
  name: string;
  language: "en" | "nl";
  role: "USER" | "COMPETITION_ADMIN" | "SYSTEM_ADMIN";
}

export type EventAdminSession = Session<EventAdminSessionUser>;

const SESSION_KEY = "hema-event-admin.session";
const sessionsByBaseUrl = new Map<string, ApiSession<EventAdminSessionUser>>();
const fallbackStorage = new Map<string, string>();
const memoryStorage: Storage = {
  get length() { return fallbackStorage.size; },
  clear: () => fallbackStorage.clear(),
  getItem: (key) => fallbackStorage.get(key) ?? null,
  key: (index) => [...fallbackStorage.keys()][index] ?? null,
  removeItem: (key) => fallbackStorage.delete(key),
  setItem: (key, value) => fallbackStorage.set(key, String(value)),
};

export interface ApiSkill {
  id: string;
  userId: string;
  skillName: string;
  skillLevel: number;
}

export interface ApiArena {
  id: string;
  eventId: string;
  name: string;
  order: number;
  leftColor?: string;
  rightColor?: string;
}

export interface ApiEntry {
  id: string;
  tournamentId: string;
  userId: string;
  eventParticipantId: string;
  /** The event participant's registration status. */
  participantStatus: RegistrationStatus;
  /** Whether the event participant volunteers at this Event (volunteering is Event-level). */
  isVolunteer: boolean;
  /** Whether the event participant has checked in at the desk (the planner assigns checked-in fighters). */
  checkedIn: boolean;
  seed: number | null;
  user: ApiUser;
}

/** One skill of a person as the admins of an Event see it: self-assessed level, this Event's assessed level, and a suggestion. */
export interface ApiParticipantSkill {
  self: number | null;
  assessed: { level: number; by: { id: string; name: string } | null; at: string } | null;
  suggestion: { level: number; eventId: string; eventName: string; eventDate: string | null; assessedAt: string } | null;
}

export type ApiParticipantSkills = Record<ParticipantSkillName, ApiParticipantSkill>;

/** A self-assessed skill level, as `GET/PUT /me/skills` carry it. */
export interface ApiSelfAssessedSkill {
  skillName: ParticipantSkillName;
  skillLevel: number;
}

/** A skill level to set (a whole number of at least 1) or clear (null). */
export interface ApiSkillLevelChange {
  skillName: ParticipantSkillName;
  skillLevel: number | null;
}

/** A person taking part in an Event: status, Event-level volunteering and preferences, tournament entries and skills. */
export interface ApiEventParticipant {
  id: string;
  eventId: string;
  userId: string;
  user: { id: string; name: string; username: string; clubId: string | null };
  status: RegistrationStatus;
  isVolunteer: boolean;
  preferences: Record<ParticipantPreferenceRole, boolean>;
  entries: Array<{ id: string; tournamentId: string; seed: number | null }>;
  skills: ApiParticipantSkills;
  withdrawnAt: string | null;
  withdrawnBy: { id: string; name: string } | null;
  /** Single-use linking code (spec 3.5c); only Event admins get it (null otherwise). Link: `<participant app>/link/<code>`. */
  linkCode?: string | null;
  /** When the link was used (null: not linked yet, or not an Event admin). */
  linkedAt?: string | null;
  /** Whether the person has a password (null when the caller is not an Event admin). */
  hasAccount?: boolean | null;
  /** When the person checked in at the desk; null when not checked in. */
  checkedInAt: string | null;
}

export interface ApiStageOfficial {
  id: string;
  stageId: string;
  entryId: string;
  role: StageOfficialRole;
}

export interface ApiStageArena {
  id: string;
  stageId: string;
  arenaId: string;
  arena: ApiArena;
}

export interface ApiMatch {
  id: string;
  roundId: string;
  arenaId: string | null;
  entryAId: string | null;
  entryBId: string | null;
  winnerEntryId: string | null;
  scoreA: number | null;
  scoreB: number | null;
  ruleset: ApiRuleset | null;
  scheduledMatch: ApiScheduledMatch | null;
  /** Elimination brackets only: round (0 = first), position in that round and kind; null for pool matches. */
  bracketRound: number | null;
  bracketPosition: number | null;
  bracketKind: "MAIN" | "BRONZE" | null;
  /** The entry that withdrew from the Event before this match was fought, or null (void in a pool; walkover or replacement in the elimination). */
  withdrawnEntryId: string | null;
  /** Gold final only: true while a withdrawn finalist's place waits for the bronze final's winner. */
  awaitsBronzeWinner: boolean;
}

export interface ApiScheduledMatch {
  scheduledPhaseId: string;
  order: number;
}

export interface ApiMatchExchangeInput {
  scoreA: number;
  scoreB: number;
  details: unknown;
}

export interface ApiMatchCompletionInput {
  winnerEntryId?: string | null;
  scoreA: number;
  scoreB: number;
  exchanges: readonly ApiMatchExchangeInput[];
}

export interface ApiRound {
  id: string;
  stageId: string;
  roundNumber: number;
  matches: ApiMatch[];
}

/** The stage set a new tournament gets (spec 2026-12-08 section 3.5a). */
export type TournamentStructure =
  | "POOLS_ELIMINATION_FINALS"
  | "POOLS_ELIMINATION"
  | "POOLS_FINALS"
  | "POOLS_SEMI_FINALS"
  | "POOLS_ONLY"
  | "ELIMINATION_ONLY";

export type StageSeeding = "by-pool-place" | "by-entry-seed";
export type StagePairing = "standard" | "standard-pools-apart";

/** Bracket settings an ELIMINATION stage accepts on create and update. */
export interface StageBracketInput {
  seeding?: StageSeeding;
  pairing?: StagePairing;
  bronzeMatch?: boolean;
  separateFinalStages?: boolean;
}

export interface ApiStage {
  id: string;
  tournamentId: string;
  type: StageType;
  name: string | null;
  ruleset: ApiRuleset | null;
  minPoolSize: number | null;
  maxPoolSize: number | null;
  preferredPoolSize: number | null;
  eliminationParticipantCount: number | null;
  timeBetweenMatchesMinutes: number;
  /** Bracket settings of an ELIMINATION stage (null for other types). */
  seeding: StageSeeding | null;
  pairing: StagePairing | null;
  bronzeMatch: boolean | null;
  separateFinalStages: boolean | null;
  rounds: ApiRound[];
  arenas: ApiStageArena[];
  officials: ApiStageOfficial[];
}

export interface ApiScheduledPhase {
  id: string;
  stageId: string;
  arenaId: string;
  timeSlotId: string;
  stage: ApiStage & {
    tournament: Pick<ApiTournament, "id" | "eventId" | "name" | "color">;
  };
  arena: ApiArena;
  assignments: ApiScheduledAssignment[];
}

export interface ApiScheduledAssignment {
  id: string;
  scheduledPhaseId: string;
  userId: string;
  role: ScheduleRole;
  user: ApiUser;
}

export interface ApiScheduleTimeSlot {
  id: string;
  scheduleId: string;
  order: number;
  durationMinutes: number;
  /** Moved on the day in the event-day app: this slot and all later ones start this much later (negative: earlier). */
  shiftMinutes?: number;
  label: string;
  color: string | null;
  isBreak: boolean;
  /** The check-in slot that opens every schedule; no phases, cannot move or be deleted. */
  isCheckIn: boolean;
  scheduledPhases: ApiScheduledPhase[];
}

export interface ApiEventSchedule {
  id: string;
  eventId: string;
  startTimeMinutes: number;
  currentTimeSlotId: string | null;
  timeSlots: ApiScheduleTimeSlot[];
}

export interface ApiEventScheduleResponse {
  event: ApiEvent;
  schedule: ApiEventSchedule;
}

export interface ApiEventAdmin {
  userId: string;
  addedByUserId: string | null;
  createdAt: string;
  user: { id: string; name: string; username: string };
}

export interface ApiEventAdminCandidate {
  id: string;
  name: string;
  username: string;
}

/** A per-Event role on the day (spec 2026-12-08 section 3.5). Event admins are separate (`eventAdmins`). */
export type EventRoleName = "HEAD_REFEREE" | "VOLUNTEER_COORDINATOR" | "DIRECTOR" | "CHECK_IN_DESK" | "GEAR_CHECKER";

/** One role of a person in an Event; `tournament` is set only for a head referee of one tournament (null = whole Event). */
export interface ApiEventRole {
  id: string;
  eventId: string;
  role: EventRoleName;
  user: { id: string; name: string; username: string };
  tournament: { id: string; name: string } | null;
  addedBy: { id: string; name: string } | null;
  createdAt: string;
}

/** A participant's single-use linking code after `newParticipantLinkCode`. */
export interface ApiParticipantLinkCode {
  linkCode: string;
  linkCodeCreatedAt: string;
  linkedAt: string | null;
}

export interface ApiTournament {
  id: string;
  eventId: string;
  name: string;
  ruleset: ApiRuleset | null;
  currentStageId?: string | null;
  order: number;
  color: string;
  /** Participants may be added at the door (also needs the Event switch; closes when the tournament starts). */
  doorAddsAllowed: boolean;
  /** The tournament's own protection check; used only when the Event's mode is PER_TOURNAMENT. */
  protectionCheck: boolean;
  /** Weapons checked for this tournament's fighters, in order; empty = the tournament supplies its own. */
  weapons: ApiTournamentWeapon[];
  entries: ApiEntry[];
  stages: ApiStage[];
}

export interface ApiTournamentWeapon {
  id: string;
  tournamentId: string;
  name: string;
  order: number;
}

export interface ApiTournamentAdmin {
  userId: string;
  addedByUserId: string | null;
  createdAt: string;
  user: { id: string; name: string; username: string };
}

export interface ApiTournamentAdminCandidate {
  id: string;
  name: string;
  username: string;
}

export interface ApiDatabaseLiveStatus {
  active: boolean;
  liveTournamentId: string | null;
  rings: number;
  bouts: number;
}

export interface ApiDatabaseLiveExchange {
  clientExchangeId: string;
  kind: "EXCHANGE" | "DEDUCTION";
  leftPoints: number;
  rightPoints: number;
  isDouble: boolean;
  firstScorer: "LEFT" | "RIGHT" | null;
  round: number;
}

export interface ApiDatabaseLiveResult {
  boutId: string;
  sourceMatchId: string;
  label: string;
  fighterLeft: string;
  fighterRight: string;
  score: { left: number; right: number; doubles: number };
  exchanges: ApiDatabaseLiveExchange[];
}

export interface ApiDatabaseLiveCorrectionInput {
  exchanges: readonly Omit<ApiDatabaseLiveExchange, "isDouble">[];
}

/** Who holds a live ring's keeper link right now (never the device id). */
export interface ApiLiveRingKeeper {
  userName: string;
  /** ISO timestamp of the claim. */
  since: string;
}

/** A live ring as its tournament admins see it, with the secret keeper and scoreboard tokens. */
export interface ApiLiveRing {
  id: string;
  tournamentId: string;
  name: string;
  order: number;
  leftColor: string;
  rightColor: string;
  scoreboard: ApiScoreboardSettings;
  keeperToken: string;
  scoreboardToken: string;
  activeKeeper: ApiLiveRingKeeper | null;
}

export type ApiScoreboardTextSize = "SMALL" | "MEDIUM" | "LARGE";
export type ApiScoreboardTheme = "DARK" | "LIGHT";

/** How a ring's scoreboard looks; set at the table or by tournament admins. */
export interface ApiScoreboardSettings {
  /** Left and right swapped on the scoreboard only (the colours stay with their fighter). */
  mirrored: boolean;
  showNext: boolean;
  textSize: ApiScoreboardTextSize;
  theme: ApiScoreboardTheme;
}

/** Colours a ring shows for the left and right fighter, as `#rrggbb` from the event palette. */
export interface ApiLiveRingColors {
  leftColor: string;
  rightColor: string;
}

export type ApiRingOvertimeAfter = "EVERY_ROUND" | "LAST_ROUND";

/** Mirrors `BoutFormat` in `@hema/competition-domain`. */
export interface ApiRingBoutFormat {
  rounds: number;
  breakSeconds: number;
  lastExchangeSeconds: number;
  overtimeAfter: ApiRingOvertimeAfter;
  extensions: number;
  extensionSeconds: number;
  suddenDeath: boolean;
}

export interface ApiRingPenalty {
  description: string;
  penalties: number[];
  disqualify: boolean;
}

/** Mirrors `RingRules` in `@hema/competition-domain`: what the tables of a live tournament score with. */
export interface ApiExportBout {
  date: string | null;
  event: string;
  tournament: string;
  stage: string;
  ruleset: string | null;
  fighterAId: string;
  fighterA: string;
  clubA: string | null;
  fighterBId: string;
  fighterB: string;
  clubB: string | null;
  scoreA: number | null;
  scoreB: number | null;
  result: "A" | "B" | "DRAW";
  decidedBy: "SCORE" | "DISQUALIFICATION";
  finishedAt: string | null;
}

export interface ApiRingRules {
  maxDurationSeconds: number;
  scores: number[];
  maxDoubles: number;
  maxPointsCap: number;
  penalties: ApiRingPenalty[];
  format: ApiRingBoutFormat;
}

/** A built-in palette colour; its name is translated until an admin renames it. */
export type ApiEventColorPreset = "RED" | "BLUE";

/** One colour of an Event's fighter palette; arena and ring colours pick from it. */
export interface ApiEventColor {
  id: string;
  eventId: string;
  /** Null: show the preset's translated name. */
  name: string | null;
  preset: ApiEventColorPreset | null;
  /** `#rrggbb`, lower case. */
  hex: string;
  order: number;
}

export type EventStatus = "DRAFT" | "PLANNED" | "CHECK_IN" | "LIVE" | "FINISHED" | "ARCHIVED";

/** Whether and how the protection check is recorded at the desk (spec 2026-12-08 section 3.8). */
export type ProtectionCheckMode = "NONE" | "EVENT" | "PER_TOURNAMENT";

/** Minimum number of officials per role on every scheduled phase (go-live checklist). */
export interface ApiMinimumOfficials {
  JUDGE: number;
  JURY: number;
  TABLE: number;
  FACILITATOR: number;
}

/** The Event's lifecycle and place (spec 2026-12-08 section 3.1). */
export interface ApiEventLifecycleFields {
  status: EventStatus;
  /** ISO date `YYYY-MM-DD`. */
  date: string | null;
  venueName: string | null;
  address: string | null;
  minimumOfficials: ApiMinimumOfficials;
  /** Minutes after midnight; the Event planning starts here. */
  startTimeMinutes: number;
  /** Minutes after midnight; null = open end. */
  endTimeMinutes: number | null;
  /** Participants may be added at the door (each tournament must allow it too). */
  doorAddsAllowed: boolean;
  protectionCheckMode: ProtectionCheckMode;
}

/** The lifecycle actions (spec 2026-12-08 section 3.2); `ApiEvent.allowedActions` lists those that would succeed now. */
export type EventAction =
  | "PUBLISH"
  | "UNPUBLISH"
  | "OPEN_CHECK_IN"
  | "CLOSE_CHECK_IN"
  | "GO_LIVE"
  | "BACK_TO_CHECK_IN"
  | "FINISH"
  | "REOPEN"
  | "ARCHIVE"
  | "RESTORE";

export type OfficialRole = "JUDGE" | "JURY" | "TABLE" | "FACILITATOR";

/** What the go-live dialog warns about; only `scheduledPhaseCount === 0` blocks GO_LIVE. */
export interface ApiGoLiveChecklist {
  tournamentsWithoutFighters: { id: string; name: string }[];
  unscheduledStages: { tournamentId: string; tournamentName: string; stageId: string; stageName: string }[];
  scheduleOverrunsEnd: boolean;
  understaffedPhases: {
    scheduledPhaseId: string;
    tournamentName: string;
    stageName: string;
    arenaName: string;
    startTime: string;
    role: OfficialRole;
    assigned: number;
    required: number;
  }[];
  scheduledPhaseCount: number;
  /** Participants (fighters and volunteers) who have not withdrawn and have not checked in; a warning only. */
  notCheckedIn: { participantId: string; userId: string; name: string }[];
}

/** Checked-in fighters in no pool of a tournament whose pools were already assigned; nothing is re-assigned automatically. */
export interface ApiPoolNotices {
  tournaments: Array<{
    tournamentId: string;
    tournamentName: string;
    fighters: Array<{ participantId: string; userId: string; name: string }>;
  }>;
}

/** Date, venue and address as a create or update body accepts them (`null` clears a field). */
export interface ApiEventPlaceInput {
  date?: string | null;
  venueName?: string | null;
  address?: string | null;
}

export interface ApiEvent extends ApiEventLifecycleFields {
  id: string;
  eventName: string;
  ruleset: ApiRuleset | null;
  allFightersAreVolunteers: boolean;
  isPublic: boolean;
  schedule?: ApiEventSchedule | null;
  tournaments: ApiTournament[];
  arenas: ApiArena[];
  rulesets: ApiRuleset[];
  /** The event's fighter colour palette, in order (at least two). */
  colors: ApiEventColor[];
  /** Lifecycle actions that would succeed now; filled by `getEvent` and `transitionEvent`, empty in `listEvents`. */
  allowedActions: EventAction[];
}

export type ApiDisplayKind = "HALL" | "OVERLAY";

/** A display screen (hall scoreboard or OBS overlay); `token` is its secret link. */
export interface ApiDisplayScreen {
  id: string;
  eventId: string;
  name: string;
  kind: ApiDisplayKind;
  /** The arena (ring) it follows; null for a free screen. */
  arenaId: string | null;
  arenaName: string | null;
  token: string;
  settings: Record<string, unknown>;
  lastSeenAt: string | null;
  createdAt: string;
  /** Per ring state: the view or collection shown. */
  rules: Record<string, { type: "VIEW" | "COLLECTION"; id: string }>;
}

export interface ApiDisplayView {
  id: string;
  templateKey: string | null;
  name: string;
  kind: ApiDisplayKind;
  layout: unknown;
}

export interface ApiDisplayCollection {
  id: string;
  templateKey: string | null;
  name: string;
  items: { viewId: string; seconds: number }[];
}

export interface ApiEventLogo {
  id: string;
  fileName: string;
  contentType: string;
  bytes: number;
  createdAt: string;
  /** Public URL (no sign-in), relative to the site. */
  url: string;
}

export interface ApiDisplays {
  screens: ApiDisplayScreen[];
  views: ApiDisplayView[];
  collections: ApiDisplayCollection[];
  logos: ApiEventLogo[];
}

export interface ApiDisplayScreenUpdate {
  name?: string;
  arenaId?: string | null;
  rules?: Record<string, { type: "VIEW" | "COLLECTION"; id: string }>;
}

export interface ApiEventMutationResult extends ApiEventLifecycleFields {
  id: string;
  eventName: string;
  ruleset: ApiRuleset | null;
  allFightersAreVolunteers: boolean;
  isPublic: boolean;
}

export interface ApiEventCompetition {
  id: string;
  name: string;
  slug: string;
  status: string;
  date: string;
  visibility: string;
  clubId: string | null;
  eventId: string | null;
}

export interface ApiClub {
  id: string;
  name: string;
  slug: string;
}

export interface ApiRulesetDetail extends ApiRuleset {
  matchCount: number;
  locked: boolean;
}

export interface ApiClient {
  currentSession(): EventAdminSession | null;
  login(username: string, password: string): Promise<EventAdminSession>;
  logout(): Promise<void>;
  listUsers(): Promise<ApiUser[]>;
  createUser(body: { username: string }): Promise<ApiUser>;
  /** All clubs (public), for showing a person's club by name. */
  listClubs(): Promise<ApiClub[]>;
  updateUser(
    id: string,
    body: {
      name?: string;
      judgeVolunteer?: boolean;
      juryVolunteer?: boolean;
      tableVolunteer?: boolean;
      otherVolunteer?: boolean;
    },
  ): Promise<ApiUser>;
  createSkill(body: { userId: string; skillName: string; skillLevel: number }): Promise<ApiSkill>;
  updateSkill(id: string, body: { skillName?: string; skillLevel?: number }): Promise<ApiSkill>;
  deleteSkill(id: string): Promise<void>;
  listEvents(options?: { includeArchived?: boolean }): Promise<ApiEvent[]>;
  getEvent(id: string): Promise<ApiEvent>;
  createEvent(body: { eventName: string; rulesetId?: string | null; allFightersAreVolunteers?: boolean } & ApiEventPlaceInput): Promise<ApiEventMutationResult>;
  /** The fought tournament bouts, for a rating outside this system; 409 EVENT_NOT_FINISHED before the Event is finished. */
  exportEventBouts(eventId: string): Promise<{ bouts: ApiExportBout[] }>;
  updateEvent(
    id: string,
    body: {
      eventName?: string;
      rulesetId?: string | null;
      allFightersAreVolunteers?: boolean;
      isPublic?: boolean;
      minimumOfficials?: Partial<ApiMinimumOfficials>;
      startTimeMinutes?: number;
      endTimeMinutes?: number | null;
      doorAddsAllowed?: boolean;
      protectionCheckMode?: ProtectionCheckMode;
    } & ApiEventPlaceInput,
  ): Promise<ApiEventMutationResult>;
  deleteEvent(id: string): Promise<void>;
  /** Moves the Event through its lifecycle; `reason` is required for REOPEN. Refusals carry `body.reason`. */
  transitionEvent(id: string, action: EventAction, reason?: string): Promise<ApiEvent>;
  goLiveChecklist(id: string): Promise<ApiGoLiveChecklist>;
  /** New checked-in fighters who are in no pool yet (Event admins). */
  poolNotices(eventId: string): Promise<ApiPoolNotices>;
  listEventCompetitions(eventId: string): Promise<ApiEventCompetition[]>;
  /** The rating Competitions the signed-in user manages (needs a Competition- or system-admin account). */
  listManagedCompetitions(): Promise<ApiEventCompetition[]>;
  createEventCompetition(
    eventId: string,
    body: {
      name: string;
      slug: string;
      date: string;
      visibility?: string;
      clubId?: string | null;
      rulesetJson?: unknown;
    },
  ): Promise<ApiEventCompetition>;
  setCompetitionEvent(competitionId: string, eventId: string | null): Promise<ApiEventCompetition>;
  eventAdmins(id: string): Promise<ApiEventAdmin[]>;
  eventAdminCandidates(id: string): Promise<ApiEventAdminCandidate[]>;
  addEventAdmin(id: string, userId: string): Promise<ApiEventAdmin[]>;
  removeEventAdmin(id: string, userId: string): Promise<void>;
  /** The Event's roles (Event admins only), sorted by role, person and tournament. */
  eventRoles(eventId: string): Promise<ApiEventRole[]>;
  /**
   * Gives a participant (not withdrawn) or Event admin a role. `tournamentId` only for HEAD_REFEREE. Refusals carry
   * `body.reason`: 409 `ROLE_EXISTS`, 409 `NOT_IN_EVENT`.
   */
  addEventRole(eventId: string, body: { userId: string; role: EventRoleName; tournamentId?: string | null }): Promise<ApiEventRole>;
  removeEventRole(roleId: string): Promise<void>;
  getEventSchedule(eventId: string): Promise<ApiEventScheduleResponse>;
  updateEventSchedule(eventId: string, body: { startTimeMinutes?: number; currentTimeSlotId?: string | null }): Promise<ApiEventSchedule>;
  createScheduleTimeSlot(
    eventId: string,
    body: { durationMinutes: number; label: string; color?: string | null; isBreak?: boolean; order?: number },
  ): Promise<ApiScheduleTimeSlot>;
  updateScheduleTimeSlot(
    id: string,
    body: { durationMinutes?: number; label?: string; color?: string | null; isBreak?: boolean; order?: number },
  ): Promise<ApiScheduleTimeSlot>;
  deleteScheduleTimeSlot(id: string): Promise<void>;
  listRulesets(eventId: string): Promise<ApiRulesetDetail[]>;
  getRuleset(id: string): Promise<ApiRulesetDetail>;
  createRuleset(
    eventId: string,
    body: {
      name: string;
      baseRulesetId?: string;
      definition?: ApiRulesetDefinition | null;
    },
  ): Promise<ApiRulesetDetail>;
  updateRuleset(
    id: string,
    body: {
      name?: string;
      definition?: ApiRulesetDefinition | null;
    },
  ): Promise<ApiRulesetDetail>;
  createScheduledPhase(body: {
    stageId: string;
    arenaId: string;
    timeSlotId: string;
  }): Promise<ApiScheduledPhase>;
  updateScheduledPhase(
    id: string,
    body: { stageId?: string; arenaId?: string; timeSlotId?: string },
  ): Promise<ApiScheduledPhase>;
  deleteScheduledPhase(id: string): Promise<void>;
  scheduleMatch(
    id: string,
    body: { scheduledPhaseId: string; order: number },
  ): Promise<ApiMatch>;
  unscheduleMatch(id: string): Promise<void>;
  /** Fills an elimination stage's bracket from the finished pools before it (again, while nothing was fought). */
  fillBracket(stageId: string): Promise<ApiStage>;
  createScheduledAssignment(
    scheduledPhaseId: string,
    body: { userId: string; role: ScheduleRole },
  ): Promise<ApiScheduledAssignment>;
  deleteScheduledAssignment(id: string): Promise<void>;
  createTournament(body: {
    eventId: string;
    name: string;
    order?: number;
    rulesetId?: string | null;
    structure?: TournamentStructure;
    eliminationParticipantCount?: number | null;
    bronzeMatch?: boolean;
    separateFinalStages?: boolean;
  }): Promise<ApiTournament>;
  updateTournament(
    id: string,
    body: {
      eventId?: string;
      name?: string;
      order?: number;
      rulesetId?: string | null;
      currentStageId?: string | null;
      doorAddsAllowed?: boolean;
      protectionCheck?: boolean;
    },
  ): Promise<ApiTournament>;
  /** Adds a weapon to the tournament's weapon check list (409 `WEAPON_EXISTS` for a name it has). */
  addTournamentWeapon(tournamentId: string, body: { name: string; order?: number }): Promise<ApiTournamentWeapon>;
  updateTournamentWeapon(id: string, body: { name?: string; order?: number }): Promise<ApiTournamentWeapon>;
  /** Removes the weapon and its check results. */
  deleteTournamentWeapon(id: string): Promise<void>;
  listTournaments(): Promise<ApiTournament[]>;
  getTournament(id: string): Promise<ApiTournament>;
  deleteTournament(id: string): Promise<void>;
  tournamentAdmins(id: string): Promise<ApiTournamentAdmin[]>;
  tournamentAdminCandidates(id: string): Promise<ApiTournamentAdminCandidate[]>;
  addTournamentAdmin(id: string, userId: string): Promise<ApiTournamentAdmin[]>;
  removeTournamentAdmin(id: string, userId: string): Promise<void>;
  databaseLiveStatus(id: string): Promise<ApiDatabaseLiveStatus>;
  databaseLiveResults(id: string): Promise<ApiDatabaseLiveResult[]>;
  arenaRings(eventId: string): Promise<{ rings: ApiLiveRing[] }>;
  projectDatabaseLive(id: string): Promise<{ rings: number; bouts: number; removedBouts: number }>;
  correctDatabaseLiveResult(id: string, body: ApiDatabaseLiveCorrectionInput): Promise<{ revision: number }>;
  /** The rings of a live tournament with their keeper and scoreboard tokens (tournament admins only). */
  liveRings(liveTournamentId: string): Promise<ApiLiveRing[]>;
  /** The ring rules of a live tournament (the stored rules, or the defaults). */
  liveRingRules(liveTournamentId: string): Promise<ApiRingRules>;
  saveLiveRingRules(liveTournamentId: string, rules: ApiRingRules): Promise<ApiRingRules>;
  /** A new keeper link: the old one stops working and whoever keeps the ring is stopped. */
  rotateLiveRingKeeperToken(ringId: string): Promise<void>;
  /** A new scoreboard link: screens showing the old one stop updating. */
  rotateLiveRingScoreboardToken(ringId: string): Promise<void>;
  setLiveRingColors(ringId: string, colors: ApiLiveRingColors): Promise<ApiLiveRingColors>;
  setLiveRingScoreboardSettings(ringId: string, settings: ApiScoreboardSettings): Promise<ApiScoreboardSettings>;
  /** Event palette (event admins): each call answers the whole palette, in order. */
  addEventColor(eventId: string, body: { name: string; hex: string }): Promise<ApiEventColor[]>;
  updateEventColor(colorId: string, body: { name?: string; hex?: string }): Promise<ApiEventColor[]>;
  /** Refused (409) for the last two colours or a colour an arena or ring uses. */
  deleteEventColor(colorId: string): Promise<ApiEventColor[]>;
  /** Every colour of the event once, in the new order. */
  reorderEventColors(eventId: string, colorIds: string[]): Promise<ApiEventColor[]>;
  createArena(body: { eventId: string; name: string; order?: number; leftColor?: string; rightColor?: string }): Promise<ApiArena>;
  updateArena(
    id: string,
    body: { eventId?: string; name?: string; order?: number; leftColor?: string; rightColor?: string },
  ): Promise<ApiArena>;
  listArenas(): Promise<ApiArena[]>;
  deleteArena(id: string): Promise<void>;
  createEntry(body: {
    tournamentId: string;
    userId: string;
    seed?: number;
      rating?: number;
  }): Promise<ApiEntry>;
  updateEntry(
    id: string,
    body: {
      tournamentId?: string;
      userId?: string;
      seed?: number | null;
      rating?: number | null;
    },
  ): Promise<ApiEntry>;
  listEntries(): Promise<ApiEntry[]>;
  deleteEntry(id: string): Promise<void>;
  /** The Event's participants (all for Event admins; those with an entry in their tournaments for tournament admins). */
  listEventParticipants(eventId: string): Promise<ApiEventParticipant[]>;
  /**
   * Adds a person to the Event (409 `PARTICIPANT_EXISTS` when already in), optionally with entries in tournaments,
   * role preferences overriding the person's defaults and this Event's assessed Judge/Jury levels.
   */
  addEventParticipant(
    eventId: string,
    body: {
      userId: string;
      isVolunteer?: boolean;
      tournamentIds?: string[];
      preferences?: Partial<Record<ParticipantPreferenceRole, boolean>>;
      assessedSkills?: ApiSkillLevelChange[];
    },
  ): Promise<ApiEventParticipant>;
  /** `status` is for Event admins; WITHDRAWN and its undo have Event-wide effects. Refusals carry `body.reason`. */
  updateEventParticipant(
    id: string,
    body: {
      status?: RegistrationStatus;
      /** Renames the person (trimmed, not empty). Somebody with an account keeps their username. */
      name?: string;
      isVolunteer?: boolean;
      preferences?: Partial<Record<ParticipantPreferenceRole, boolean>>;
      assessedSkills?: ApiSkillLevelChange[];
    },
  ): Promise<ApiEventParticipant>;
  deleteEventParticipant(id: string): Promise<void>;
  /** Replaces the participant's linking code (Event admin): the old link stops working and the new one can be used once. */
  newParticipantLinkCode(id: string): Promise<ApiParticipantLinkCode>;
  /** Checks the participant in (Event CHECK_IN or LIVE; 409 `CHECK_IN_CLOSED` / `PARTICIPANT_WITHDRAWN`). */
  checkInParticipant(id: string): Promise<void>;
  undoCheckIn(id: string): Promise<void>;
  /** The caller's own self-assessed judge and jury levels. */
  getMySkills(): Promise<ApiSelfAssessedSkill[]>;
  /** Replaces the given self-assessed levels (null clears one) and returns the caller's levels. */
  setMySkills(skills: ApiSkillLevelChange[]): Promise<ApiSelfAssessedSkill[]>;
  createStage(body: {
    tournamentId: string;
    type: StageType;
    name?: string | null;
    rulesetId?: string | null;
    minPoolSize?: number | null;
    maxPoolSize?: number | null;
    preferredPoolSize?: number | null;
    eliminationParticipantCount?: number | null;
      seeding?: StageSeeding;
      pairing?: StagePairing;
      bronzeMatch?: boolean;
      separateFinalStages?: boolean;
    timeBetweenMatchesMinutes?: number | null;
  }): Promise<ApiStage>;
  updateStage(
    id: string,
    body: {
      tournamentId?: string;
      type?: StageType;
      name?: string | null;
      rulesetId?: string | null;
      minPoolSize?: number | null;
      maxPoolSize?: number | null;
      preferredPoolSize?: number | null;
      eliminationParticipantCount?: number | null;
      seeding?: StageSeeding;
      pairing?: StagePairing;
      bronzeMatch?: boolean;
      separateFinalStages?: boolean;
      timeBetweenMatchesMinutes?: number | null;
    },
  ): Promise<ApiStage>;
  listStages(): Promise<ApiStage[]>;
  deleteStage(id: string): Promise<void>;
  createStageArena(stageId: string, body: { arenaId: string }): Promise<ApiStageArena>;
  deleteStageArena(stageId: string, arenaId: string): Promise<void>;
  createStageOfficial(
    stageId: string,
    body: { entryId: string; role: StageOfficialRole },
  ): Promise<ApiStageOfficial>;
  deleteStageOfficial(id: string): Promise<void>;
  listRounds(): Promise<ApiRound[]>;
  listMatches(): Promise<ApiMatch[]>;
  completeMatch(id: string, body: ApiMatchCompletionInput): Promise<ApiMatch>;
  /** The Event's screens, views, collections and logos (the first call seeds the default views). */
  getDisplays(eventId: string): Promise<ApiDisplays>;
  createDisplayScreen(eventId: string, body: { name: string; kind: ApiDisplayKind; arenaId: string | null }): Promise<ApiDisplayScreen>;
  updateDisplayScreen(id: string, body: ApiDisplayScreenUpdate): Promise<ApiDisplayScreen>;
  deleteDisplayScreen(id: string): Promise<void>;
  /** A new secret link; the old one stops working. */
  rotateDisplayScreenToken(id: string): Promise<ApiDisplayScreen>;
  /** Sends the file as it is (PNG, JPEG or WebP, at most 2 MB). */
  uploadLogo(eventId: string, file: Blob, fileName: string): Promise<ApiEventLogo>;
  deleteLogo(id: string): Promise<void>;
}

const defaultBaseUrl = import.meta.env.VITE_API_BASE_URL ?? "/api/v1";

/**
 * The one Event-admin session per API base URL. Other admin screens hosted inside the Event-admin shell
 * (such as the rating Competition workspace) send their requests through it, so they share the sign-in and
 * its single-use refresh token instead of keeping a second, competing session.
 */
export function getEventAdminApiSession(baseUrl = defaultBaseUrl): ApiSession<EventAdminSessionUser> {
  const normalizedBaseUrl = baseUrl.replace(/\/$/, "");
  let session = sessionsByBaseUrl.get(normalizedBaseUrl);
  if (!session) {
    session = new ApiSession<EventAdminSessionUser>({
      baseUrl: normalizedBaseUrl,
      storage: typeof localStorage === "undefined" ? memoryStorage : localStorage,
      storageKey: SESSION_KEY,
      toUser: (user: AuthUser) => ({
        id: user.id,
        name: user.name,
        language: user.language === "nl" ? "nl" : "en",
        role: user.role === "SYSTEM_ADMIN" || user.role === "COMPETITION_ADMIN" ? user.role : "USER",
      }),
    });
    sessionsByBaseUrl.set(normalizedBaseUrl, session);
  }
  return session;
}

export function createApiClient(baseUrl = defaultBaseUrl): ApiClient {
  const apiSession = getEventAdminApiSession(baseUrl);
  return {
    currentSession: () => apiSession.current(),
    login: async (username, password) =>
      apiSession.store(await apiSession.send<AuthResponse>("POST", "/auth/login", { username, password, rememberMe: true }, false)),
    logout: () => apiSession.logout(),
    listUsers: () => requestJson<ApiUser[]>(baseUrl, "/users"),
    listClubs: () => requestJson<ApiClub[]>(baseUrl, "/clubs"),
    createUser: (body) => requestJson<ApiUser>(baseUrl, "/users", { method: "POST", body: { ...body, name: body.username } }),
    updateUser: (id, body) => requestJson<ApiUser>(baseUrl, `/users/${id}`, { method: "PATCH", body }),
    createSkill: (body) => requestJson<ApiSkill>(baseUrl, "/skills", { method: "POST", body }),
    updateSkill: (id, body) => requestJson<ApiSkill>(baseUrl, `/skills/${id}`, { method: "PATCH", body }),
    deleteSkill: (id) => requestJson<void>(baseUrl, `/skills/${id}`, { method: "DELETE" }),
    listEvents: (options) => requestJson<ApiEvent[]>(baseUrl, options?.includeArchived ? "/events?includeArchived=true" : "/events"),
    getEvent: (id) => requestJson<ApiEvent>(baseUrl, `/events/${id}`),
    transitionEvent: (id, action, reason) => requestJson<ApiEvent>(baseUrl, `/events/${id}/transitions`, {
      method: "POST",
      body: reason === undefined ? { action } : { action, reason },
    }),
    goLiveChecklist: (id) => requestJson<ApiGoLiveChecklist>(baseUrl, `/events/${id}/go-live-checklist`),
    poolNotices: (eventId) => requestJson<ApiPoolNotices>(baseUrl, `/events/${encodeURIComponent(eventId)}/pool-notices`),
    createEvent: (body) => requestJson<ApiEventMutationResult>(baseUrl, "/events", {
      method: "POST",
      body,
    }),
    exportEventBouts: (eventId) => requestJson<{ bouts: ApiExportBout[] }>(baseUrl, `/events/${eventId}/bout-export`),
    updateEvent: (id, body) => requestJson<ApiEventMutationResult>(baseUrl, `/events/${id}`, {
      method: "PATCH",
      body,
    }),
    deleteEvent: (id) => requestJson<void>(baseUrl, `/events/${id}`, { method: "DELETE" }),
    listEventCompetitions: (eventId) =>
      requestJson<ApiEventCompetition[]>(baseUrl, `/events/${eventId}/competitions`),
    listManagedCompetitions: () => requestJson<ApiEventCompetition[]>(baseUrl, "/competitions/admin"),
    createEventCompetition: (eventId, body) =>
      requestJson<ApiEventCompetition>(baseUrl, `/events/${eventId}/competitions`, {
        method: "POST",
        body,
      }),
    setCompetitionEvent: (competitionId, eventId) =>
      requestJson<ApiEventCompetition>(baseUrl, `/competitions/${competitionId}/event`, {
        method: "PATCH",
        body: { eventId },
      }),
    eventAdmins: async (id) =>
      (await requestJson<{ admins: ApiEventAdmin[] }>(baseUrl, `/events/${id}/admins`)).admins,
    eventAdminCandidates: async (id) =>
      (await requestJson<{ candidates: ApiEventAdminCandidate[] }>(baseUrl, `/events/${id}/admin-candidates`)).candidates,
    addEventAdmin: async (id, userId) =>
      (await requestJson<{ admins: ApiEventAdmin[] }>(baseUrl, `/events/${id}/admins`, {
        method: "POST",
        body: { userId },
      })).admins,
    removeEventAdmin: (id, userId) =>
      requestJson<void>(baseUrl, `/events/${id}/admins/${userId}`, { method: "DELETE" }),
    eventRoles: async (eventId) =>
      (await requestJson<{ roles: ApiEventRole[] }>(baseUrl, `/events/${encodeURIComponent(eventId)}/roles`)).roles,
    addEventRole: (eventId, body) =>
      requestJson<ApiEventRole>(baseUrl, `/events/${encodeURIComponent(eventId)}/roles`, { method: "POST", body }),
    removeEventRole: (roleId) => requestJson<void>(baseUrl, `/event-roles/${encodeURIComponent(roleId)}`, { method: "DELETE" }),
    listRulesets: (eventId) => requestJson<ApiRulesetDetail[]>(baseUrl, `/events/${eventId}/rulesets`),
    getRuleset: (id) => requestJson<ApiRulesetDetail>(baseUrl, `/rulesets/${id}`),
    createRuleset: (eventId, body) =>
      requestJson<ApiRulesetDetail>(baseUrl, `/events/${eventId}/rulesets`, { method: "POST", body }),
    updateRuleset: (id, body) =>
      requestJson<ApiRulesetDetail>(baseUrl, `/rulesets/${id}`, { method: "PATCH", body }),
    getEventSchedule: (eventId) =>
      requestJson<ApiEventScheduleResponse>(baseUrl, `/events/${eventId}/schedule`),
    updateEventSchedule: (eventId, body) =>
      requestJson<ApiEventSchedule>(baseUrl, `/events/${eventId}/schedule`, {
        method: "PATCH",
        body,
      }),
    createScheduleTimeSlot: (eventId, body) =>
      requestJson<ApiScheduleTimeSlot>(baseUrl, `/events/${eventId}/schedule/slots`, {
        method: "POST",
        body,
      }),
    updateScheduleTimeSlot: (id, body) =>
      requestJson<ApiScheduleTimeSlot>(baseUrl, `/schedule-time-slots/${id}`, {
        method: "PATCH",
        body,
      }),
    deleteScheduleTimeSlot: (id) =>
      requestJson<void>(baseUrl, `/schedule-time-slots/${id}`, { method: "DELETE" }),
    createScheduledPhase: (body) =>
      requestJson<ApiScheduledPhase>(baseUrl, "/scheduled-phases", { method: "POST", body }),
    updateScheduledPhase: (id, body) =>
      requestJson<ApiScheduledPhase>(baseUrl, `/scheduled-phases/${id}`, {
        method: "PATCH",
        body,
      }),
    deleteScheduledPhase: (id) =>
      requestJson<void>(baseUrl, `/scheduled-phases/${id}`, { method: "DELETE" }),
    scheduleMatch: (id, body) =>
      requestJson<ApiMatch>(baseUrl, `/matches/${id}/schedule`, { method: "PUT", body }),
    unscheduleMatch: (id) =>
      requestJson<void>(baseUrl, `/matches/${id}/schedule`, { method: "DELETE" }),
    fillBracket: (stageId) => requestJson<ApiStage>(baseUrl, `/stages/${stageId}/bracket`, { method: "POST" }),
    createScheduledAssignment: (scheduledPhaseId, body) =>
      requestJson<ApiScheduledAssignment>(baseUrl, `/scheduled-phases/${scheduledPhaseId}/assignments`, {
        method: "POST",
        body,
      }),
    deleteScheduledAssignment: (id) =>
      requestJson<void>(baseUrl, `/scheduled-assignments/${id}`, { method: "DELETE" }),
    createTournament: (body) => requestJson<ApiTournament>(baseUrl, "/tournaments", { method: "POST", body }),
    updateTournament: (id, body) =>
      requestJson<ApiTournament>(baseUrl, `/tournaments/${id}`, { method: "PATCH", body }),
    addTournamentWeapon: (tournamentId, body) =>
      requestJson<ApiTournamentWeapon>(baseUrl, `/tournaments/${encodeURIComponent(tournamentId)}/weapons`, { method: "POST", body }),
    updateTournamentWeapon: (id, body) =>
      requestJson<ApiTournamentWeapon>(baseUrl, `/tournament-weapons/${encodeURIComponent(id)}`, { method: "PATCH", body }),
    deleteTournamentWeapon: (id) => requestJson<void>(baseUrl, `/tournament-weapons/${encodeURIComponent(id)}`, { method: "DELETE" }),
    listTournaments: () => requestJson<ApiTournament[]>(baseUrl, "/tournaments"),
    getTournament: (id) => requestJson<ApiTournament>(baseUrl, `/tournaments/${id}`),
    deleteTournament: (id) => requestJson<void>(baseUrl, `/tournaments/${id}`, { method: "DELETE" }),
    tournamentAdmins: async (id) =>
      (await requestJson<{ admins: ApiTournamentAdmin[] }>(baseUrl, `/tournaments/${id}/admins`)).admins,
    tournamentAdminCandidates: async (id) =>
      (await requestJson<{ candidates: ApiTournamentAdminCandidate[] }>(baseUrl, `/tournaments/${id}/admin-candidates`)).candidates,
    addTournamentAdmin: async (id, userId) =>
      (await requestJson<{ admins: ApiTournamentAdmin[] }>(baseUrl, `/tournaments/${id}/admins`, {
        method: "POST",
        body: { userId },
      })).admins,
    removeTournamentAdmin: (id, userId) =>
      requestJson<void>(baseUrl, `/tournaments/${id}/admins/${encodeURIComponent(userId)}`, { method: "DELETE" }),
    databaseLiveStatus: (id) => requestJson<ApiDatabaseLiveStatus>(baseUrl, `/tournaments/${id}/live`),
    arenaRings: (eventId) => requestJson<{ rings: ApiLiveRing[] }>(baseUrl, `/events/${eventId}/arena-rings`),
    databaseLiveResults: async (id) =>
      (await requestJson<{ results: ApiDatabaseLiveResult[] }>(baseUrl, `/tournaments/${id}/live/results`)).results,
    projectDatabaseLive: async (id) => {
      const result = await requestJson<{ rings: number; bouts: number; removedBouts: number }>(
        baseUrl,
        `/live-tournaments/${id}/project`,
        { method: "POST" },
      );
      return result;
    },
    correctDatabaseLiveResult: (id, body) =>
      requestJson<{ revision: number }>(baseUrl, `/live-bouts/${id}/correction`, { method: "POST", body }),
    liveRings: async (liveTournamentId) =>
      (await requestJson<{ rings: ApiLiveRing[] }>(baseUrl, `/live-tournaments/${encodeURIComponent(liveTournamentId)}/rings`)).rings,
    liveRingRules: async (liveTournamentId) =>
      (await requestJson<{ rules: ApiRingRules }>(baseUrl, `/live-tournaments/${encodeURIComponent(liveTournamentId)}`)).rules,
    saveLiveRingRules: async (liveTournamentId, rules) =>
      (await requestJson<{ rules: ApiRingRules }>(baseUrl, `/live-tournaments/${encodeURIComponent(liveTournamentId)}/rules`, {
        method: "PUT",
        body: rules,
      })).rules,
    rotateLiveRingKeeperToken: async (ringId) => {
      await requestJson<unknown>(baseUrl, `/live-rings/${encodeURIComponent(ringId)}/rotate-token`, { method: "POST" });
    },
    rotateLiveRingScoreboardToken: async (ringId) => {
      await requestJson<unknown>(baseUrl, `/live-rings/${encodeURIComponent(ringId)}/rotate-scoreboard-token`, { method: "POST" });
    },
    setLiveRingColors: async (ringId, colors) => {
      const { ring } = await requestJson<{ ring: ApiLiveRingColors }>(baseUrl, `/live-rings/${encodeURIComponent(ringId)}/colors`, {
        method: "PUT",
        body: colors,
      });
      return { leftColor: ring.leftColor, rightColor: ring.rightColor };
    },
    setLiveRingScoreboardSettings: async (ringId, settings) =>
      (await requestJson<{ ring: { scoreboard: ApiScoreboardSettings } }>(baseUrl, `/live-rings/${encodeURIComponent(ringId)}/scoreboard-settings`, {
        method: "PUT",
        body: settings,
      })).ring.scoreboard,
    addEventColor: async (eventId, body) =>
      (await requestJson<{ colors: ApiEventColor[] }>(baseUrl, `/events/${encodeURIComponent(eventId)}/colors`, { method: "POST", body })).colors,
    updateEventColor: async (colorId, body) =>
      (await requestJson<{ colors: ApiEventColor[] }>(baseUrl, `/event-colors/${encodeURIComponent(colorId)}`, { method: "PATCH", body })).colors,
    deleteEventColor: async (colorId) =>
      (await requestJson<{ colors: ApiEventColor[] }>(baseUrl, `/event-colors/${encodeURIComponent(colorId)}`, { method: "DELETE" })).colors,
    reorderEventColors: async (eventId, colorIds) =>
      (await requestJson<{ colors: ApiEventColor[] }>(baseUrl, `/events/${encodeURIComponent(eventId)}/colors/order`, { method: "PUT", body: { colorIds } })).colors,
    createArena: (body) => requestJson<ApiArena>(baseUrl, "/arenas", { method: "POST", body }),
    updateArena: (id, body) => requestJson<ApiArena>(baseUrl, `/arenas/${id}`, { method: "PATCH", body }),
    listArenas: () => requestJson<ApiArena[]>(baseUrl, "/arenas"),
    deleteArena: (id) => requestJson<void>(baseUrl, `/arenas/${id}`, { method: "DELETE" }),
    createEntry: (body) => requestJson<ApiEntry>(baseUrl, "/entries", { method: "POST", body }),
    updateEntry: (id, body) => requestJson<ApiEntry>(baseUrl, `/entries/${id}`, { method: "PATCH", body }),
    listEntries: () => requestJson<ApiEntry[]>(baseUrl, "/entries"),
    deleteEntry: (id) => requestJson<void>(baseUrl, `/entries/${id}`, { method: "DELETE" }),
    listEventParticipants: (eventId) => requestJson<ApiEventParticipant[]>(baseUrl, `/events/${encodeURIComponent(eventId)}/participants`),
    addEventParticipant: (eventId, body) =>
      requestJson<ApiEventParticipant>(baseUrl, `/events/${encodeURIComponent(eventId)}/participants`, { method: "POST", body }),
    updateEventParticipant: (id, body) =>
      requestJson<ApiEventParticipant>(baseUrl, `/event-participants/${encodeURIComponent(id)}`, { method: "PATCH", body }),
    deleteEventParticipant: (id) => requestJson<void>(baseUrl, `/event-participants/${encodeURIComponent(id)}`, { method: "DELETE" }),
    newParticipantLinkCode: (id) =>
      requestJson<ApiParticipantLinkCode>(baseUrl, `/event-participants/${encodeURIComponent(id)}/link-code`, { method: "POST" }),
    checkInParticipant: async (id) => {
      await requestJson<unknown>(baseUrl, `/event-participants/${encodeURIComponent(id)}/check-in`, { method: "POST" });
    },
    undoCheckIn: async (id) => {
      await requestJson<unknown>(baseUrl, `/event-participants/${encodeURIComponent(id)}/check-in`, { method: "DELETE" });
    },
    getMySkills: () => requestJson<ApiSelfAssessedSkill[]>(baseUrl, "/me/skills"),
    setMySkills: (skills) => requestJson<ApiSelfAssessedSkill[]>(baseUrl, "/me/skills", { method: "PUT", body: skills }),
    createStage: (body) => requestJson<ApiStage>(baseUrl, "/stages", { method: "POST", body }),
    updateStage: (id, body) => requestJson<ApiStage>(baseUrl, `/stages/${id}`, { method: "PATCH", body }),
    listStages: () => requestJson<ApiStage[]>(baseUrl, "/stages"),
    deleteStage: (id) => requestJson<void>(baseUrl, `/stages/${id}`, { method: "DELETE" }),
    createStageArena: (stageId, body) =>
      requestJson<ApiStageArena>(baseUrl, `/stages/${stageId}/arenas`, { method: "POST", body }),
    deleteStageArena: (stageId, arenaId) =>
      requestJson<void>(baseUrl, `/stages/${stageId}/arenas/${arenaId}`, { method: "DELETE" }),
    createStageOfficial: (stageId, body) =>
      requestJson<ApiStageOfficial>(baseUrl, `/stages/${stageId}/officials`, { method: "POST", body }),
    deleteStageOfficial: (id) => requestJson<void>(baseUrl, `/stage-officials/${id}`, { method: "DELETE" }),
    listRounds: () => requestJson<ApiRound[]>(baseUrl, "/rounds"),
    listMatches: () => requestJson<ApiMatch[]>(baseUrl, "/matches"),
    completeMatch: (id, body) =>
      requestJson<ApiMatch>(baseUrl, `/matches/${id}/complete`, {
        method: "POST",
        body,
      }),
    getDisplays: (eventId) => requestJson<ApiDisplays>(baseUrl, `/events/${encodeURIComponent(eventId)}/displays`),
    createDisplayScreen: (eventId, body) =>
      requestJson<ApiDisplayScreen>(baseUrl, `/events/${encodeURIComponent(eventId)}/display-screens`, { method: "POST", body }),
    updateDisplayScreen: (id, body) => requestJson<ApiDisplayScreen>(baseUrl, `/display-screens/${encodeURIComponent(id)}`, { method: "PATCH", body }),
    deleteDisplayScreen: (id) => requestJson<void>(baseUrl, `/display-screens/${encodeURIComponent(id)}`, { method: "DELETE" }),
    rotateDisplayScreenToken: (id) => requestJson<ApiDisplayScreen>(baseUrl, `/display-screens/${encodeURIComponent(id)}/rotate-token`, { method: "POST", body: {} }),
    uploadLogo: (eventId, file, fileName) =>
      apiSession.send<ApiEventLogo>("POST", `/events/${encodeURIComponent(eventId)}/logos?fileName=${encodeURIComponent(fileName)}`, file, true, {
        headers: { "Content-Type": file.type },
      }),
    deleteLogo: (id) => requestJson<void>(baseUrl, `/logos/${encodeURIComponent(id)}`, { method: "DELETE" }),
  };
}

async function requestJson<T>(
  baseUrl: string,
  path: string,
  options?: { method?: string; body?: unknown },
): Promise<T> {
  const session = sessionsByBaseUrl.get(baseUrl.replace(/\/$/, ""));
  if (session) {
    try {
      return await session.send<T>(options?.method ?? "GET", path, options?.body);
    } catch (error) {
      if (error instanceof SessionExpiredError && typeof window !== "undefined") {
        window.dispatchEvent(new Event("event-admin-session-expired"));
      }
      throw error;
    }
  }

  const requestInit: RequestInit = {
    method: options?.method ?? "GET",
    headers: {
      Accept: "application/json",
      ...(options?.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
  };

  if (options?.body !== undefined) {
    requestInit.body = JSON.stringify(options.body);
  }

  const response = await fetch(buildUrl(baseUrl, path), requestInit);

  if (!response.ok) {
    throw await readError(response);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

function buildUrl(baseUrl: string, path: string): string {
  const normalizedBase = baseUrl.replace(/\/$/, "");
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${normalizedBase}${normalizedPath}`;
}

/** The refusal as an `ApiError`, keeping the JSON body so callers can act on extra fields such as `reason`. */
async function readError(response: Response): Promise<ApiError> {
  const fallback = `Request failed with status ${response.status}.`;
  const contentType = response.headers.get("content-type") ?? "";

  if (contentType.includes("application/json")) {
    const parsed: unknown = await response.json().catch(() => undefined);
    const body = (typeof parsed === "object" && parsed !== null ? parsed : {}) as Record<string, unknown>;
    const message = typeof body.error === "string" && body.error ? body.error : fallback;
    return new ApiError(message, response.status, body.details, body);
  }

  const text = await response.text();
  return new ApiError(text.trim().length > 0 ? text : fallback, response.status, undefined);
}
