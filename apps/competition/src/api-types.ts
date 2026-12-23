/**
 * The backend responses this app reads, kept in step with apps/backend by hand
 * (`competitions/participant-routes.ts`, `competitions/signup-routes.ts`, `api-types.ts`).
 */

export type Language = "en" | "nl";
export type ParticipantStatus = "ACTIVE" | "PENDING" | "LEFT";

/** The signed-in fighter as this app remembers them. */
export interface ParticipantUser {
  id: string;
  name: string;
  language: Language;
  clubId: string | null;
}

/** `GET /auth/me` (ApiUser), the fields this app uses. */
export interface Account {
  id: string;
  clubId: string | null;
  name: string;
  username: string;
  role: "USER" | "COMPETITION_ADMIN" | "SYSTEM_ADMIN";
  language: string;
}

export interface Club {
  id: string;
  name: string;
  slug: string;
  area: string | null;
  countryCode: string | null;
}

export interface PersonRef {
  userId: string;
  name: string;
}

export interface TodoBout {
  boutId: string;
  competitionId: string | null;
  competitionName: string | null;
  startedAt: string;
  ring: string | null;
  /** The viewer's side; null when they only refereed. */
  side: "A" | "B" | null;
  fighterA: PersonRef;
  fighterB: PersonRef;
  scoreA: number;
  scoreB: number;
  winnerSide: "A" | "B" | null;
  windowEndsAt: string | null;
}

export interface MyCompetition {
  id: string;
  name: string;
  status: string;
  date: string;
  myStatus: ParticipantStatus;
  rank: number | null;
  rating: number | null;
  lastChange: number | null;
  bouts: number;
}

export interface LiveTournamentSummary {
  id: string;
  name: string;
  fighterId: string;
  fighterName: string;
}

export interface LiveTournamentBout {
  id: string;
  label: string;
  /** The bout's pool, "stage · time slot" (the same name as its entry in `pools`). */
  poolName: string;
  order: number;
  status: "PENDING" | "RUNNING" | "DONE";
  fighterLeft: string;
  fighterRight: string;
  ringName: string;
  score: { left: number; right: number; doubles: number } | null;
  display: { roundsWon: { left: number; right: number } | null } | null;
}

export interface LiveTournamentFighterView {
  tournament: { id: string; name: string };
  fighter: { id: string; name: string };
  schedule: Array<LiveTournamentBout & { mySide: "LEFT" | "RIGHT"; isOnDeck: boolean }>;
  pools: Array<{ name: string; bouts: LiveTournamentBout[] }>;
}

/** `GET /me/home`. Every to-do list is oldest first. */
export interface MeHome {
  todo: {
    toApprove: TodoBout[];
    myObjections: TodoBout[];
    toReferee: TodoBout[];
  };
  competitions: MyCompetition[];
}

/** `GET /invites/:code` (no login needed). 404 for an unknown or replaced code. */
export interface InvitePreview {
  competitionId: string;
  name: string;
  status: string;
  date: string;
  /** Open or running and not full (scope doesn't matter with an invite). */
  joinable: boolean;
}

/** `POST /competitions/:id/signup`. */
export interface SignupResult {
  status: "ACTIVE" | "PENDING";
}

/** Why the server refused a sign-up (`details.reason` of a 403/409). */
export type JoinRefusal = "NOT_OPEN" | "ALREADY_IN" | "OUT_OF_SCOPE" | "FULL";

export interface SignUpInput {
  name: string;
  username: string;
  password: string;
  clubSlug: string;
  language: Language;
}

export type LifecycleStatus = "DRAFT" | "REGISTRATION_OPEN" | "RUNNING" | "CLOSED" | "ARCHIVED";
export type ScopeKind = "CLUB" | "CLUBS" | "AREA" | "COUNTRY" | "OPEN";
export type BoutStatus = "SCORED" | "COUNTED" | "OBJECTED" | "FINAL" | "VOIDED";

/** Who may join: CLUB/CLUBS values are club ids or slugs, AREA/COUNTRY values are names or codes. */
export interface CompetitionScope {
  kind: ScopeKind;
  values: string[];
}

/** `GET /me/joinable`: a competition the fighter may sign up for right now. */
export interface JoinableCompetition {
  id: string;
  name: string;
  status: string;
  date: string;
  scope: CompetitionScope;
  signupsNeedApproval: boolean;
  placeLimit: number | null;
  /** Null when there is no limit. */
  placesLeft: number | null;
}

/** `DELETE /competitions/:id/signup`: LEFT, or null when a pending sign-up without bouts was removed. */
export interface LeaveResult {
  status: "LEFT" | null;
}

/** `GET /competitions/:id`, the fields this app uses. */
export interface CompetitionDetail {
  id: string;
  name: string;
  status: string;
  date: string;
  scope: CompetitionScope;
  signupsNeedApproval: boolean;
  /** Counts active and pending fighters; null means no limit. */
  placeLimit: number | null;
}

/** `GET /competitions/:id/participants`, the fields this app uses. */
export interface CompetitionParticipant {
  id: string;
  name: string;
  clubId: string | null;
  userId: string | null;
  status: ParticipantStatus;
}

/** `GET /competitions/:id/standings`. `warnings` is only filled on the viewer's own row (null elsewhere). */
export interface StandingRow {
  participantId: string;
  position: number;
  name: string;
  clubId: string | null;
  userId: string | null;
  rating: number;
  lastChange: number | null;
  bouts: number;
  wins: number;
  draws: number;
  losses: number;
  warnings: number | null;
  provisional: boolean;
  /** Left (or waiting to come back); the row stays because their bouts still count. */
  left: boolean;
}

export interface RatingChange {
  boutId: string;
  beforeA: number;
  afterA: number;
  beforeB: number;
  afterB: number;
}

/** `GET /competitions/:id/bout-history`, newest first. */
export interface HistoryBout {
  id: string;
  source: "LEGACY" | "BOUT";
  foughtAt: string;
  fighterAParticipantId: string;
  fighterBParticipantId: string;
  scoreA: number;
  scoreB: number;
  winnerSide: "A" | "B" | null;
  status: BoutStatus;
  ratingChange: RatingChange | null;
  approvals: { referee: boolean; A: boolean; B: boolean };
  ring: string | null;
  startedInCompetitionId: string | null;
}

export interface ApiExchange {
  atSeconds: number;
  kind: "SCORE" | "DOUBLE" | "WARNING" | "TIME" | "ADJUSTMENT" | "DISQUALIFICATION";
  side: "A" | "B" | null;
  points: number;
  reason: string | null;
}

/**
 * `GET /competitions/:id/bouts/:boutId/view`. People in the bout get everything; everyone else gets
 * no warnings (null, WARNING exchanges removed) and no objection reason (null).
 */
export interface BoutView {
  id: string;
  status: BoutStatus;
  startedAt: string;
  ring: string | null;
  fighterA: PersonRef;
  fighterB: PersonRef;
  referee: PersonRef;
  jury: Array<PersonRef & { seat: number }>;
  table: Array<PersonRef & { seat: number }>;
  scoreA: number;
  scoreB: number;
  winnerSide: "A" | "B" | null;
  warningsA: number | null;
  warningsB: number | null;
  exchanges: ApiExchange[];
  windowEndsAt: string | null;
  fighterApproved: { A: boolean; B: boolean };
  objection: { by: "A" | "B"; at: string; reason: string | null } | null;
  voidReason: string | null;
  competitionIds: string[];
}

/** `GET /participant-links/:code` (public): the person and Event behind a single-use linking code. */
export interface ParticipantLink {
  eventId: string;
  eventName: string;
  eventDate: string | null;
  name: string;
  username: string;
  /** The person has a password already: "Sign in and link" instead of "Choose a password". */
  hasAccount: boolean;
  /** Used already: "already linked, sign in in the app". */
  used: boolean;
}

/** `POST /participant-links/:code/link`: the signed-in account now is this event participant. */
export interface ParticipantLinkResult {
  eventId: string;
  eventName: string;
  eventParticipantId: string;
  linkedAt: string;
  /** An admin-made placeholder was merged into the account. */
  merged: boolean;
}

export type EventRoleName = "HEAD_REFEREE" | "VOLUNTEER_COORDINATOR" | "DIRECTOR" | "CHECK_IN_DESK" | "GEAR_CHECKER";

/** One Event of `GET /me/event-day` (backend `events/event-day-routes.ts`). */
export interface EventDayEvent {
  id: string;
  name: string;
  date: string | null;
  /** `HH:MM`. */
  startTime: string;
  /** FINISHED: only its results and overviews are left. */
  status: "PLANNED" | "CHECK_IN" | "LIVE" | "FINISHED";
  venueName: string | null;
  participantId: string | null;
  fights: boolean;
  volunteers: boolean;
  isEventAdmin: boolean;
  /** `tournamentId`/`tournamentName` only for a head referee of one tournament. */
  roles: Array<{ role: EventRoleName; tournamentId: string | null; tournamentName: string | null }>;
  /** Has a ringmaster (FACILITATOR) duty in this Event. */
  ringmaster: boolean;
}

// Event-day overviews, `GET /events/:id/day/...` (backend `events/day-overview-routes.ts`). Times are ISO plus
// `HH:MM` in the server's (venue's) local time; minutes are whole numbers.

export interface DayFighter {
  entryId: string;
  name: string;
}

export type DayMatchStatus = "UPCOMING" | "RUNNING" | "DONE" | "VOID";

/** A match as everyone may see it. */
export interface DayMatch {
  id: string;
  order: number | null;
  fighterA: DayFighter | null;
  fighterB: DayFighter | null;
  /** VOID: a pool match voided by a withdrawal. */
  status: DayMatchStatus;
  /** The result, or the live score of a running bout. */
  scoreA: number | null;
  scoreB: number | null;
  winnerEntryId: string | null;
  withdrawnEntryId: string | null;
  /** Disqualified for this match: the opponent won whatever the score says. */
  disqualifiedEntryId: string | null;
  /** The signed-in person fights in it. */
  mine: boolean;
  expectedStart: string | null;
  expectedStartTime: string | null;
}

export type DayPhaseStatus = "NOT_STARTED" | "RUNNING" | "DONE";

/** A scheduled phase (stage × arena × time slot; a pool is one phase) with its progress. */
export interface DayPhase {
  id: string;
  /** `<stage> · <arena> · <slot label>`. */
  name: string;
  tournament: { id: string; name: string };
  stage: { id: string; name: string; type: string };
  arena: { id: string; name: string };
  slot: { id: string; label: string };
  status: DayPhaseStatus;
  /** Fought or void. */
  fought: number;
  toGo: number;
  total: number;
  plannedStart: string;
  plannedStartTime: string;
  /** The actual start once started. */
  expectedStart: string;
  expectedStartTime: string;
  /** ETA of the end; for a done phase its end. */
  expectedEnd: string;
  expectedEndTime: string;
  /** Positive = behind, negative = ahead (minutes); null when unknown. */
  /** When a done phase ended ("HH:MM"); null while not done or when decided without live scoring. */
  endedTime: string | null;
  behindMinutes: number | null;
  paceMinutes: number;
  plannedPaceMinutes: number;
}

export interface DayStanding {
  rank: number;
  entryId: string;
  name: string;
  matchesPlayed: number;
  wins: number;
  losses: number;
  ties: number;
  pointsScored: number;
  pointsConceded: number;
  netPoints: number;
  matchPoints: number;
}

export interface DaySlot {
  id: string;
  label: string;
  plannedStart: string;
  plannedStartTime: string;
}

/** A ring the person may open (`GET /events/:id/rings`). */
export interface DayRing {
  id: string;
  arena: { id: string; name: string };
  tournament: { id: string; name: string };
  keeperToken: string;
  /** Table, judge or jury there; false for admins and head referees. */
  assigned: boolean;
  phase: DayPhase;
  activeKeeper: { userName: string; since: string } | null;
}

export interface DayArenas {
  now: string;
  currentSlot: DaySlot | null;
  arenas: Array<{ id: string; name: string; phase: DayPhase | null; running: DayMatch | null; next: DayMatch[];
    /** Who confirmed for the first phase there that has not started; only for people who may replace them. */
    officials: { slot: string; confirmed: number; total: number } | null;
  }>;
}

export interface DayTimeline {
  now: string;
  currentSlotId: string | null;
  /** `shiftMinutes`: moved on the day, with all later slots. */
  slots: Array<DaySlot & { durationMinutes: number; shiftMinutes: number; isBreak: boolean; isCheckIn: boolean; phases: DayPhase[] }>;
}

export interface DayArena {
  now: string;
  arena: { id: string; name: string };
  /** Pool phases carry standings, others null; officials only for people who may replace them. */
  phases: Array<DayPhase & {
    matches: DayMatch[];
    standings: DayStanding[] | null;
    officials: DayOfficial[] | null;
  }>;
}

export interface DayBracket {
  tournament: { id: string; name: string };
  stages: Array<{
    id: string;
    name: string;
    type: string;
    rounds: Array<{ round: number; matches: Array<DayMatch & { position: number | null; kind: "MAIN" | "BRONZE" | null }> }>;
  }>;
}

export interface RankingRow {
  /** Shared by fighters who lost in the same round. */
  place: number;
  name: string;
  club: string | null;
}

export interface TournamentResults {
  id: string;
  name: string;
  /** Places that are certain; `complete` once everybody has theirs. */
  ranking: { complete: boolean; rows: RankingRow[] };
  bracket: DayBracket["stages"];
  pools: Array<{
    id: string;
    arena: string;
    slot: string;
    stage: string;
    status: DayPhaseStatus;
    standings: Array<DayStanding & { club: string | null }>;
    matches: DayMatch[];
  }>;
}

export interface EventResults {
  tournaments: TournamentResults[];
}

export type PublicPhase = Pick<DayPhase, "id" | "status" | "fought" | "total" | "expectedStartTime" | "expectedEndTime" | "endedTime" | "behindMinutes"> & {
  tournament: string;
  stage: string;
  arena: string;
};

/** The public page of an Event: names and clubs of fighters only. */
export interface PublicEvent extends EventResults {
  id: string;
  name: string;
  status: "PLANNED" | "CHECK_IN" | "LIVE" | "FINISHED" | "ARCHIVED";
  date: string | null;
  startTime: string;
  endTime: string | null;
  venueName: string | null;
  address: string | null;
  arenas: Array<{ id: string; name: string; phase: PublicPhase | null; running: DayMatch | null; next: DayMatch[] }>;
  currentSlotId: string | null;
  programme: Array<{ id: string; label: string; startTime: string; isBreak: boolean; isCheckIn: boolean; phases: PublicPhase[] }>;
}

export interface DayMyMatch extends DayMatch {
  tournament: { id: string; name: string };
  stage: { id: string; name: string; type: string };
  phaseId: string | null;
  arena: { id: string; name: string } | null;
  side: "A" | "B";
  opponent: DayFighter | null;
}

export type DayDutyRole = "JUDGE" | "JURY" | "TABLE" | "FACILITATOR";

export interface DayMe {
  now: string;
  /** Pools and bracket phases the person fights in. */
  phases: DayPhase[];
  matches: DayMyMatch[];
  /** FACILITATOR is shown as Ringmaster. */
  duties: Array<{
    id: string;
    role: DayDutyRole;
    phase: DayPhase;
    /** `requestId`: the message to answer; null while not asked. */
    confirmation: { state: ConfirmationState; requestId: string | null };
  }>;
  /** Arena of the current or next ringmaster duty. */
  ringmasterArenaId: string | null;
}

export interface DayExchange {
  seq: number;
  /** Its id at the table, sent back in a correction. */
  clientExchangeId: string;
  kind: "EXCHANGE" | "DEDUCTION";
  pointsA: number;
  pointsB: number;
  isDouble: boolean;
  firstScorer: "A" | "B" | null;
  round: number;
  at: string;
  /** `HH:MM:SS`. */
  time: string;
  undone: boolean;
}

export interface DayCorrection {
  revision: number;
  at: string;
  time: string;
  byName: string;
  /** The score before this correction. */
  oldScoreA: number;
  oldScoreB: number;
}

export interface DayMatchDetail {
  match: DayMatch;
  tournament: { id: string; name: string };
  stage: { id: string; name: string; type: string };
  phaseId: string | null;
  phaseName: string | null;
  arena: { id: string; name: string } | null;
  /** FULL for its own fighters, Event/tournament admins and head referees; otherwise RESULT (full is null). */
  detail: "FULL" | "RESULT";
  full: {
    startedAt: string | null;
    finishedAt: string | null;
    warningsA: number;
    warningsB: number;
    exchanges: DayExchange[];
    corrections: DayCorrection[];
    /** Changed by hand on the day, latest first. */
    changes: DayChange[];
  } | null;
  /** For head referees and admins while the Event is live; otherwise null. */
  control: DayMatchControl | null;
}

export interface DayChange {
  kind: string;
  reason: string;
  details: Record<string, string | number | null> | null;
  byName: string | null;
  at: string;
  time: string;
}

export interface DayDependent {
  kind: "NEXT_MATCH_STARTED" | "BRACKET_FILLED";
  matchId: string | null;
  names: string | null;
  /** The next match has another fighter than this result says. */
  differs: boolean;
}

export interface DayMatchControl {
  disqualified: { A: "MATCH" | "TOURNAMENT" | null; B: "MATCH" | "TOURNAMENT" | null };
  dependents: DayDependent[];
  /** Who can be put into this bracket match; empty for a pool match. */
  fighters: DayFighter[];
  /** What moves to another arena: the match, or its whole pool. */
  moves: "MATCH" | "POOL";
  rounds: number;
  arenas: Array<{ id: string; name: string }>;
}

export type EventAction =
  | "PUBLISH" | "UNPUBLISH" | "OPEN_CHECK_IN" | "CLOSE_CHECK_IN" | "GO_LIVE" | "BACK_TO_CHECK_IN" | "FINISH" | "REOPEN" | "ARCHIVE" | "RESTORE";

/** The part of `GET /events/:id` the day management page needs. */
export interface DayEvent {
  id: string;
  eventName: string;
  status: string;
  allowedActions: EventAction[];
}

export interface GoLiveChecklist {
  tournamentsWithoutFighters: Array<{ id: string; name: string }>;
  unscheduledStages: Array<{ tournamentName: string; stageName: string }>;
  scheduleOverrunsEnd: boolean;
  understaffedPhases: Array<{ tournamentName: string; stageName: string; arenaName: string; startTime: string; role: DayDutyRole; assigned: number; required: number }>;
  notCheckedIn: Array<{ name: string }>;
}

/** A volunteer who is free in the duty's time slot. */
export interface DutyCandidate {
  userId: string;
  name: string;
  checkedIn: boolean;
  prefers: boolean;
  /** Their duties in this Event so far. */
  duties: number;
}

export type ConfirmationState = "NOT_ASKED" | "ASKED" | "YES" | "NO";
export type MessageAnswer = "YES" | "NO";

/** Somebody on a duty, for the people who may replace them (plan 2026-12-23 phase 8). */
export interface DayOfficial {
  id: string;
  role: DayDutyRole;
  userId: string;
  name: string;
  checkedIn: boolean;
  /** Without an account they can only be asked in person. */
  hasAccount: boolean;
  confirmation: { state: ConfirmationState; openMinutes: number | null; seen: boolean; answeredTime: string | null; recordedBy: string | null };
  problem: "DECLINED" | "NOT_HERE" | null;
  proposal: { userId: string; name: string } | null;
}

export interface DayVolunteers {
  now: string;
  phases: Array<DayPhase & { officials: DayOfficial[] }>;
}

export interface InboxMessage {
  id: string;
  eventId: string;
  eventName: string;
  kind: "MESSAGE" | "QUESTION" | "DUTY_REQUEST" | "NOTICE";
  title: string;
  body: string;
  at: string;
  time: string;
  seen: boolean;
  answer: MessageAnswer | null;
  canAnswer: boolean;
  recordedBy: string | null;
  arenaId: string | null;
}

export interface Inbox {
  /** The person has an Event coming up or running: show the Messages tab. */
  active: boolean;
  unseen: number;
  messages: InboxMessage[];
}

export type AudienceType = "EVERYONE" | "VOLUNTEERS" | "ROLE" | "ARENA" | "TOURNAMENT" | "PERSON";

export interface MessageAudience {
  type: AudienceType;
  id: string | null;
  name: string | null;
  count: number;
}

export interface SentMessage {
  id: string;
  question: boolean;
  body: string;
  audience: Omit<MessageAudience, "count">;
  byName: string | null;
  at: string;
  time: string;
  total: number;
  seen: number;
  yes: number;
  no: number;
}

export interface SentMessageDetail extends SentMessage {
  recipients: Array<{ id: string; name: string; hasAccount: boolean; seen: boolean; answer: MessageAnswer | null; recordedBy: string | null }>;
}

/** Check-in desk and gear check (plan 2026-12-21 phase 5 decisions 3, 4 and 10). */
export type ProtectionCheckMode = "NONE" | "EVENT" | "PER_TOURNAMENT";
export type CheckKind = "PROTECTION" | "WEAPON";
export type CheckResult = "PASSED" | "FAILED";

/** Identifies one check tile: the Event-wide Gear tile has no tournament; a weapon tile names its weapon. */
export interface CheckTileKey {
  kind: CheckKind;
  tournamentId: string | null;
  weaponId: string | null;
}

/** Grey (NONE), green (PASSED) or red (FAILED); a tap cycles grey → green → red → grey. */
export interface CheckTile extends CheckTileKey {
  /** Shown in the label when not null ("Gear · Sabre", "Longsword · Buckler"). */
  tournamentName: string | null;
  weaponName: string | null;
  state: CheckResult | "NONE";
  note: string | null;
  checkedAt: string | null;
  checkedBy: { id: string; name: string } | null;
  /** Whether this user may record it (a head referee only within their tournament(s)). */
  editable: boolean;
}

export interface DeskParticipant {
  id: string;
  userId: string;
  name: string;
  username: string;
  club: { id: string; name: string } | null;
  status: "REGISTERED" | "CONFIRMED" | "WITHDRAWN";
  isVolunteer: boolean;
  checkedInAt: string | null;
  checkedInBy: { id: string; name: string } | null;
  tournaments: Array<{ id: string; name: string }>;
  tiles: CheckTile[];
  /** The signed-in person may withdraw them (a no-show), or undo that. */
  mayWithdraw: boolean;
}

export interface Desk {
  event: { id: string; name: string; status: string; doorAddsAllowed: boolean; protectionCheckMode: ProtectionCheckMode };
  /** Check-in, checks and door adds work now (Event CHECK_IN or LIVE). */
  open: boolean;
  rights: { checkIn: boolean; checks: boolean; addAtDoor: boolean };
  /** Over participants who have not withdrawn; checksOpen = people with at least one grey tile. */
  counts: { checkedIn: number; total: number; checksOpen: number };
  /** Tournaments a participant can be added to at the door now (empty when the Event does not allow door adds). */
  doorTournaments: Array<{ id: string; name: string }>;
  participants: DeskParticipant[];
}

/** A new person (name, optional club) or an existing one (`userId`) not yet in the Event. */
export interface DoorParticipantInput {
  name?: string;
  clubId?: string | null;
  userId?: string;
  tournamentIds: string[];
  /** Left out: the Event's "all fighters are volunteers" default applies. */
  isVolunteer?: boolean;
}

export interface DoorParticipantResult {
  participant: DeskParticipant;
  /** The single-use linking code; the link is `<app>/link/<code>`. */
  linkCode: string;
}

export interface PersonSearchResult {
  userId: string;
  name: string;
  username: string;
  clubName: string | null;
}

/** The director panel (plan phase 9). */
export type ScreenKind = "HALL" | "OVERLAY";
export type ScreenMode = "AUTOMATIC" | "LIVE" | "OVERVIEW" | "VIEW";

export interface ControlView {
  id: string;
  name: string;
  /** Set for a built-in layout. */
  templateKey: string | null;
  kind: ScreenKind;
}

export interface ControlScreen {
  id: string;
  name: string;
  kind: ScreenKind;
  arena: { id: string; name: string } | null;
  connected: boolean;
  lastSeenAt: string | null;
  state: "RUNNING" | "TIMEOUT" | "ENDED" | "BETWEEN" | "IDLE";
  current: { fighterLeft: string; fighterRight: string } | null;
  mode: ScreenMode;
  showing: { name: string; templateKey: string | null } | null;
  /** Who put it up by hand; null when automatic. */
  chosen: { at: string; byName: string | null } | null;
  /** False on a hall screen while a match runs: the score stays up. */
  canChoose: boolean;
}

export interface ScreenControl {
  screens: ControlScreen[];
  /** The other layouts to choose from; Live and Overview have their own mode. */
  views: ControlView[];
}

export type ScreenChoice = { mode: Exclude<ScreenMode, "VIEW"> } | { mode: "VIEW"; viewId: string };

export interface ScreenShowResult extends ScreenControl {
  skipped: Array<{ id: string; name: string; reason: "BOUT_RUNNING" | "OTHER_KIND" }>;
}
