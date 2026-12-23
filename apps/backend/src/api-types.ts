import type { EventAction } from "./events/event-lifecycle.js";
export type StageType = "POOL" | "ELIMINATION" | "SEMI_FINAL" | "BRONZE_FINAL" | "FINAL";
export type RegistrationStatus = "REGISTERED" | "CONFIRMED" | "WITHDRAWN";
export type StageOfficialRole = "JUDGE" | "JURY" | "TABLE";
export type ScheduleRole = "JUDGE" | "JURY" | "TABLE" | "FACILITATOR" | "FIGHTER";
export type AccessVisibility = "PUBLIC" | "CLUB_ONLY";
export type AccountRole = "USER" | "COMPETITION_ADMIN" | "SYSTEM_ADMIN";
export type ParticipantKind = "MEMBER" | "GUEST";
/** Whether and how the protection check is recorded (spec 2026-12-08 section 3.8). */
export type ProtectionCheckMode = "NONE" | "EVENT" | "PER_TOURNAMENT";
export const PROTECTION_CHECK_MODES: readonly ProtectionCheckMode[] = ["NONE", "EVENT", "PER_TOURNAMENT"];
export type CheckKind = "PROTECTION" | "WEAPON";
export type CheckResult = "PASSED" | "FAILED";

export interface ApiClub {
  id: string;
  name: string;
  slug: string;
  area: string | null;
  countryCode: string | null;
}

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

export interface ApiSkill {
  id: string;
  userId: string;
  skillName: string;
  skillLevel: number;
}

export interface ApiUser {
  id: string;
  clubId: string | null;
  name: string;
  username: string;
  role: AccountRole;
  status: string;
  judgeVolunteer: boolean;
  juryVolunteer: boolean;
  tableVolunteer: boolean;
  otherVolunteer: boolean;
  language: string;
  skills?: ApiSkill[];
}

/** A built-in palette colour; its name is translated by the apps until an admin renames it. */
export type EventColorPreset = "RED" | "BLUE";

/** One colour of an Event's fighter palette. */
export interface ApiEventColor {
  id: string;
  eventId: string;
  /** Null: show the preset's translated name. */
  name: string | null;
  preset: EventColorPreset | null;
  /** `#rrggbb`, lower case. */
  hex: string;
  order: number;
}

export type ScoreboardTextSize = "SMALL" | "MEDIUM" | "LARGE";
export type ScoreboardTheme = "DARK" | "LIGHT";

/** How a ring's scoreboard looks; set from the table or by tournament admins. */
export interface ApiScoreboardSettings {
  mirrored: boolean;
  showNext: boolean;
  textSize: ScoreboardTextSize;
  theme: ScoreboardTheme;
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
  /** Whether the event participant has checked in at the desk. */
  checkedIn: boolean;
  seed: number | null;
  user: ApiUser;
}

export type ParticipantSkillName = "JUDGE" | "JURY";

/**
 * One skill of a person as the admins of an Event see it (spec 2026-12-08 section 3.7): the person's self-assessed
 * level, this Event's assessed level (seen only by this Event's admins), and, when this Event has no assessment yet,
 * a suggestion from the person's latest assessment in another Event.
 */
export interface ApiParticipantSkill {
  self: number | null;
  assessed: { level: number; by: { id: string; name: string } | null; at: string } | null;
  suggestion: { level: number; eventId: string; eventName: string; eventDate: string | null; assessedAt: string } | null;
}

export type ApiParticipantSkills = Record<ParticipantSkillName, ApiParticipantSkill>;

/** A self-assessed skill level, as `GET/PUT /api/v1/me/skills` carry it. */
export interface ApiSelfAssessedSkill {
  skillName: ParticipantSkillName;
  skillLevel: number;
}

export type ParticipantPreferenceRole = "JUDGE" | "JURY" | "TABLE" | "OTHER";

/** A per-Event role on the day (spec 2026-12-08 section 3.5). Event admins are listed in EventAdmin, not here. */
export type EventRoleName = "HEAD_REFEREE" | "VOLUNTEER_COORDINATOR" | "DIRECTOR" | "CHECK_IN_DESK" | "GEAR_CHECKER";

export const EVENT_ROLE_NAMES: readonly EventRoleName[] = ["HEAD_REFEREE", "VOLUNTEER_COORDINATOR", "DIRECTOR", "CHECK_IN_DESK", "GEAR_CHECKER"];

/** One role of a person in an Event; `tournament` is set only for a head referee of one tournament. */
export interface ApiEventRole {
  id: string;
  eventId: string;
  role: EventRoleName;
  user: { id: string; name: string; username: string };
  tournament: { id: string; name: string } | null;
  addedBy: { id: string; name: string } | null;
  createdAt: string;
}

/** A person taking part in an Event: their status, Event-level volunteering and preferences, and tournament entries. */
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
  /** Single-use linking code (spec 3.5c); only Event admins get it, null for other callers. */
  linkCode: string | null;
  /** When the link was used; null when not linked yet or the caller is not an Event admin. */
  linkedAt: string | null;
  /** Whether the person has a password; null when the caller is not an Event admin. */
  hasAccount: boolean | null;
  /** When the person checked in at the desk; null when not checked in. */
  checkedInAt: string | null;
}

export interface ApiParticipant {
  id: string;
  competitionId: string;
  name: string;
  displayName: string | null;
  linkedUserEmail: string | null;
  linkedUserEmailHash?: string | null;
  clubId?: string | null;
  userId?: string | null;
  kind: ParticipantKind;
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
  /**
   * The entry that withdrew from the Event before this match was fought, or null. In a pool the match is void (pass
   * `withdrawn: true` to the pool standings); in the elimination the opponent won by walkover or a replacement took
   * the place.
   */
  withdrawnEntryId: string | null;
  /** Gold final only: true while a withdrawn finalist's place waits for the bronze final's winner. */
  awaitsBronzeWinner: boolean;
}

export interface ApiScheduledMatch {
  scheduledPhaseId: string;
  order: number;
}

export interface ApiRound {
  id: string;
  stageId: string;
  roundNumber: number;
  matches: ApiMatch[];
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
  seeding: "by-pool-place" | "by-entry-seed" | null;
  pairing: "standard" | "standard-pools-apart" | null;
  bronzeMatch: boolean | null;
  separateFinalStages: boolean | null;
  rounds: ApiRound[];
  arenas: ApiStageArena[];
  officials: ApiStageOfficial[];
}

export interface ApiTournament {
  id: string;
  eventId: string;
  name: string;
  ruleset: ApiRuleset | null;
  currentStageId?: string | null;
  order: number;
  color: string;
  /** Participants may be added at the door (also needs the Event switch, and closes when the tournament starts). */
  doorAddsAllowed: boolean;
  /** The protection check per tournament; used only when the Event's mode is PER_TOURNAMENT. */
  protectionCheck: boolean;
  /** Weapons to check, in order; empty = the tournament supplies its own weapons. */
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

export interface ApiScheduledAssignment {
  id: string;
  scheduledPhaseId: string;
  userId: string;
  role: ScheduleRole;
  user: ApiUser;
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

export interface ApiScheduleTimeSlot {
  id: string;
  scheduleId: string;
  order: number;
  durationMinutes: number;
  /** Moved on the day: this slot and all later ones start this much later (negative: earlier). */
  shiftMinutes: number;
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

export interface ApiEventCompetition {
  id: string;
  name: string;
  slug: string;
  status: string;
  date: string;
  visibility: string;
}

export type EventStatus = "DRAFT" | "PLANNED" | "CHECK_IN" | "LIVE" | "FINISHED" | "ARCHIVED";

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
  /** The event's fighter colour palette, in order. */
  colors: ApiEventColor[];
  /** Competitions attached to this Event. */
  competitions: ApiEventCompetition[];
  /** Lifecycle actions that would succeed now; only filled on the Event detail and transition responses. */
  allowedActions: EventAction[];
}

export interface ApiEventMutationResult extends ApiEventLifecycleFields {
  id: string;
  eventName: string;
  ruleset: ApiRuleset | null;
  allFightersAreVolunteers: boolean;
  isPublic: boolean;
}

export interface ApiRulesetDetail extends ApiRuleset {
  matchCount: number;
  locked: boolean;
}

/** The key of one check tile (plan 2026-12-21 phase 5 decision 4). */
export interface ApiCheckTileKey {
  kind: CheckKind;
  /** PROTECTION: null for the Event-wide Gear tile, else its tournament. WEAPON: the weapon's tournament. */
  tournamentId: string | null;
  /** Only for WEAPON. */
  weaponId: string | null;
}

/** One check tile of a person at the desk: grey (state NONE), green (PASSED) or red (FAILED). */
export interface ApiCheckTile extends ApiCheckTileKey {
  /** Shown in the label: always for a per-tournament Gear tile, for weapons only when the person fights in more than one tournament with weapons. */
  tournamentName: string | null;
  weaponName: string | null;
  state: CheckResult | "NONE";
  note: string | null;
  checkedAt: string | null;
  checkedBy: { id: string; name: string } | null;
  /** Whether the caller may record this check (a head referee only within their tournament(s)). */
  editable: boolean;
}

export interface ApiDeskParticipant {
  id: string;
  userId: string;
  name: string;
  username: string;
  club: { id: string; name: string } | null;
  status: RegistrationStatus;
  isVolunteer: boolean;
  checkedInAt: string | null;
  checkedInBy: { id: string; name: string } | null;
  /** The tournaments the person fights in, in tournament order. */
  tournaments: Array<{ id: string; name: string }>;
  tiles: ApiCheckTile[];
  /** The signed-in person may withdraw this participant (a no-show), or undo that. */
  mayWithdraw: boolean;
}

export interface ApiDeskRights {
  checkIn: boolean;
  checks: boolean;
  addAtDoor: boolean;
}

/** Everything the check-in desk and gear check screens need (plan 2026-12-21 phase 5 decision 10). */
export interface ApiDesk {
  event: { id: string; name: string; status: EventStatus; doorAddsAllowed: boolean; protectionCheckMode: ProtectionCheckMode };
  /** Check-in, checks and door adds are possible now (Event CHECK_IN or LIVE). */
  open: boolean;
  rights: ApiDeskRights;
  /** Over participants who have not withdrawn; checksOpen counts people with at least one grey tile. */
  counts: { checkedIn: number; total: number; checksOpen: number };
  /** Tournaments a participant can be added to at the door now; empty when the Event switch is off. */
  doorTournaments: Array<{ id: string; name: string }>;
  participants: ApiDeskParticipant[];
}

export interface ApiDoorParticipantResult {
  participant: ApiDeskParticipant;
  /** The new participant's single-use linking code (shown as a link, no QR at the desk). */
  linkCode: string;
}

/** Checked-in fighters not in any pool of a tournament whose pools were already assigned (decision 7). */
export interface ApiPoolNotices {
  tournaments: Array<{
    tournamentId: string;
    tournamentName: string;
    fighters: Array<{ participantId: string; userId: string; name: string }>;
  }>;
}
