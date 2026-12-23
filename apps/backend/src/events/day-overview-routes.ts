import { poolStandings } from "@hema/ranking";
import type { FastifyInstance } from "fastify";
import type { Kysely } from "kysely";
import { requirePathParam } from "../access-user.js";
import type { AccessUser } from "../access-user.js";
import type { ScheduleRole } from "../api-types.js";
import { requireUser } from "../bouts/bout-routes.js";
import type { BackendDatabase, DbExecutor, EventDayChangeKind } from "../db.js";
import { HttpError, type JsonValue } from "../http.js";
import { scoreOf, type ScoredExchange } from "../live/bout-score.js";
import { activeKeeperOf, type ActiveKeeper } from "../live/ring-keeper.js";
import { SCORING_ROLES } from "../live/ring-access.js";
import { isEventTournamentAdmin } from "../tournaments/access.js";
import { requireEventDayAccess } from "./access.js";
import { clockTime, currentPhaseOf, currentSlotOf, loadDayModel, type DayMatch, type DayModel, type DayPhase } from "./day-overview.js";
import type { PhaseStatus } from "./day-progress.js";
import { hasEventRole } from "./event-roles.js";
import { loadMatchControl, mayControlMatch, type ApiDayMatchControl } from "./match-control.js";
import { loadDutyAnswers, type ConfirmationState } from "./event-messages.js";
import { loadOfficials, mayReplaceOfficials, type ApiDayOfficial } from "./officials.js";

/**
 * Event-day overviews (plan 2026-12-21 phase 4, task 2): arenas side by side, the timeline, one arena in detail, a
 * tournament's bracket, the signed-in person's own pools, matches and duties, and one match. Read-only, for everyone
 * with a place in the Event (decision 1). Times are ISO plus `HH:MM` in the server's local time; minutes are whole.
 */

export const NEXT_COUNT = 2;

export interface ApiDayFighter {
  entryId: string;
  name: string;
}

export type ApiDayMatchStatus = "UPCOMING" | "RUNNING" | "DONE" | "VOID";

export interface ApiDayMatch {
  id: string;
  /** Bout order on its arena and time slot; null before one was given. */
  order: number | null;
  fighterA: ApiDayFighter | null;
  fighterB: ApiDayFighter | null;
  status: ApiDayMatchStatus;
  /** The result, or the live score of a running bout. */
  scoreA: number | null;
  scoreB: number | null;
  winnerEntryId: string | null;
  withdrawnEntryId: string | null;
  /** Disqualified for this match: the opponent won whatever the score says. */
  disqualifiedEntryId: string | null;
  /** The signed-in person fights in it. */
  mine: boolean;
  /** For a match not fought yet: when it is expected to start (a running one: when it started). */
  expectedStart: string | null;
  expectedStartTime: string | null;
}

export interface ApiDayPhase {
  id: string;
  /** `<stage> · <arena> · <slot label>`. */
  name: string;
  tournament: { id: string; name: string };
  stage: { id: string; name: string; type: string };
  arena: { id: string; name: string };
  slot: { id: string; label: string };
  status: PhaseStatus;
  /** Fought or void. */
  fought: number;
  toGo: number;
  total: number;
  plannedStart: string;
  plannedStartTime: string;
  /** Actual start once started. */
  expectedStart: string;
  expectedStartTime: string;
  /** ETA of the end; for a done phase its end. */
  expectedEnd: string;
  expectedEndTime: string;
  /** Positive = behind, negative = ahead (minutes); null when unknown. */
  /** When a done phase ended ("HH:MM"); null while not done or when it was decided without live scoring. */
  endedTime: string | null;
  behindMinutes: number | null;
  paceMinutes: number;
  plannedPaceMinutes: number;
}

export interface ApiDayStanding {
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

export interface ApiDaySlot {
  id: string;
  label: string;
  plannedStart: string;
  plannedStartTime: string;
}

export interface ApiDayArenas {
  now: string;
  currentSlot: ApiDaySlot | null;
  arenas: Array<{
    id: string;
    name: string;
    phase: ApiDayPhase | null;
    running: ApiDayMatch | null;
    next: ApiDayMatch[];
    /** Who confirmed for the phase the arena is on, or the one after it once that runs; only for people who may replace them. */
    officials: { slot: string; confirmed: number; total: number } | null;
  }>;
}

export interface ApiDayTimeline {
  now: string;
  currentSlotId: string | null;
  slots: Array<ApiDaySlot & { durationMinutes: number; shiftMinutes: number; isBreak: boolean; isCheckIn: boolean; phases: ApiDayPhase[] }>;
}

export interface ApiDayArena {
  now: string;
  arena: { id: string; name: string };
  phases: Array<ApiDayPhase & {
    matches: ApiDayMatch[];
    standings: ApiDayStanding[] | null;
    /** The officials on duty, for people who may replace them; otherwise null. */
    officials: ApiDayOfficial[] | null;
  }>;
}

export interface ApiDayBracket {
  tournament: { id: string; name: string };
  stages: Array<{
    id: string;
    name: string;
    type: string;
    rounds: Array<{ round: number; matches: Array<ApiDayMatch & { position: number | null; kind: "MAIN" | "BRONZE" | null }> }>;
  }>;
}

export interface ApiDayMyMatch extends ApiDayMatch {
  tournament: { id: string; name: string };
  stage: { id: string; name: string; type: string };
  phaseId: string | null;
  arena: { id: string; name: string } | null;
  side: "A" | "B";
  opponent: ApiDayFighter | null;
}

export interface ApiDayMe {
  now: string;
  /** Phases (pools and bracket phases) the person fights in. */
  phases: ApiDayPhase[];
  matches: ApiDayMyMatch[];
  /** Official duties (not FIGHTER); FACILITATOR is shown as Ringmaster. */
  duties: Array<{
    id: string;
    role: Exclude<ScheduleRole, "FIGHTER">;
    phase: ApiDayPhase;
    /** `requestId`: the inbox message to answer; null while not asked. */
    confirmation: { state: ConfirmationState; requestId: string | null };
  }>;
  /** Arena of the current or next ringmaster (FACILITATOR) duty, for the read-only arena view. */
  ringmasterArenaId: string | null;
}

export interface ApiDayExchange {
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
  /** Undone at the table; shown struck through. */
  undone: boolean;
}

export interface ApiDayCorrection {
  revision: number;
  at: string;
  time: string;
  byName: string;
  /** The score before this correction. */
  oldScoreA: number;
  oldScoreB: number;
}

export interface ApiDayChange {
  kind: EventDayChangeKind;
  reason: string;
  details: JsonValue;
  byName: string | null;
  at: string;
  time: string;
}

export interface ApiDayMatchDetail {
  match: ApiDayMatch;
  tournament: { id: string; name: string };
  stage: { id: string; name: string; type: string };
  phaseId: string | null;
  phaseName: string | null;
  arena: { id: string; name: string } | null;
  /** FULL for the match's own fighters, Event/tournament admins and head referees (decision 7); otherwise RESULT. */
  detail: "FULL" | "RESULT";
  full: {
    startedAt: string | null;
    finishedAt: string | null;
    warningsA: number;
    warningsB: number;
    exchanges: ApiDayExchange[];
    corrections: ApiDayCorrection[];
    /** What was changed by hand on the day, latest first. */
    changes: ApiDayChange[];
  } | null;
  /** For people who may change the match while the Event is live; otherwise null. */
  control: ApiDayMatchControl | null;
}

/** A ring the signed-in person may keep score on (plan 2026-12-23 phase 6). */
export interface ApiDayRing {
  id: string;
  arena: { id: string; name: string };
  tournament: { id: string; name: string };
  /** The secret of the ring link: only given to people who may open the ring. */
  keeperToken: string;
  /** The person is TABLE, JUDGE or JURY there; false for admins and head referees who may open any ring. */
  assigned: boolean;
  /** Their own running or next phase on it when assigned, otherwise the ring's. */
  phase: ApiDayPhase;
  activeKeeper: ActiveKeeper | null;
}

const iso = (ms: number) => new Date(ms).toISOString();

function fighterOf(entry: DayMatch["entryA"]): ApiDayFighter | null {
  return entry ? { entryId: entry.id, name: entry.name } : null;
}

function statusOf(match: DayMatch): ApiDayMatchStatus {
  if (match.void) return "VOID";
  if (match.done) return "DONE";
  return match.running ? "RUNNING" : "UPCOMING";
}

export function apiMatch(model: DayModel, match: DayMatch, userId: string): ApiDayMatch {
  const start = match.done ? undefined : model.progress.matchStarts.get(match.id);
  return {
    id: match.id,
    order: match.order,
    fighterA: fighterOf(match.entryA),
    fighterB: fighterOf(match.entryB),
    status: statusOf(match),
    scoreA: match.liveScore?.a ?? match.scoreA,
    scoreB: match.liveScore?.b ?? match.scoreB,
    winnerEntryId: match.winnerEntryId,
    withdrawnEntryId: match.withdrawnEntryId,
    disqualifiedEntryId: match.disqualifiedEntryId,
    mine: match.entryA?.userId === userId || match.entryB?.userId === userId,
    expectedStart: start === undefined ? null : iso(start),
    expectedStartTime: start === undefined ? null : clockTime(start),
  };
}

export function apiPhase(model: DayModel, phase: DayPhase): ApiDayPhase {
  const progress = model.progress.phases.get(phase.id)!;
  return {
    id: phase.id,
    name: phase.name,
    tournament: { id: phase.tournament.id, name: phase.tournament.name },
    stage: phase.stage,
    arena: { id: phase.arena.id, name: phase.arena.name },
    slot: { id: phase.slot.id, label: phase.slot.label },
    status: progress.status,
    fought: progress.fought,
    toGo: progress.toGo,
    total: progress.total,
    plannedStart: iso(phase.slot.start),
    plannedStartTime: clockTime(phase.slot.start),
    expectedStart: iso(progress.expectedStart),
    expectedStartTime: clockTime(progress.expectedStart),
    expectedEnd: iso(progress.expectedEnd),
    expectedEndTime: clockTime(progress.expectedEnd),
    endedTime: progress.endedAt === null ? null : clockTime(progress.endedAt),
    behindMinutes: progress.behindMinutes,
    paceMinutes: Math.round(progress.paceMinutes),
    plannedPaceMinutes: progress.plannedPaceMinutes,
  };
}

export function apiSlot(slot: DayModel["slots"][number]): ApiDaySlot {
  return { id: slot.id, label: slot.label, plannedStart: iso(slot.start), plannedStartTime: clockTime(slot.start) };
}

export function standingsOf(phase: DayPhase): ApiDayStanding[] | null {
  if (phase.stage.type !== "POOL") return null;
  const names = new Map<string, string>();
  const seeds = new Map<string, number | null>();
  for (const match of phase.matches) {
    for (const entry of [match.entryA, match.entryB]) {
      if (!entry) continue;
      names.set(entry.id, entry.name);
      seeds.set(entry.id, entry.seed);
    }
  }
  const standings = poolStandings(
    [...seeds].map(([entryId, seed]) => ({ entryId, seed })),
    phase.matches.map((match) => ({
      id: match.id,
      entryAId: match.entryA?.id ?? null,
      entryBId: match.entryB?.id ?? null,
      winnerEntryId: match.winnerEntryId,
      scoreA: match.scoreA,
      scoreB: match.scoreB,
      withdrawn: match.withdrawnEntryId !== null,
    })),
  );
  return standings.map(({ seed: _seed, ...row }) => ({ ...row, name: names.get(row.entryId) ?? "" }));
}

async function arenasView(db: DbExecutor, model: DayModel, user: AccessUser): Promise<ApiDayArenas> {
  const userId = user.id;
  // The first phase of each arena that has not started: there the confirmations still matter.
  const coming = (await mayReplaceOfficials(db, model.eventId, user))
    ? model.arenas.flatMap((arena) => model.phases.find((phase) => phase.arena.id === arena.id && model.progress.phases.get(phase.id)!.status === "NOT_STARTED") ?? [])
    : [];
  const officials = await loadOfficials(db, model, coming);
  const current = currentSlotOf(model);
  return {
    now: iso(model.now),
    currentSlot: current ? apiSlot(current) : null,
    arenas: model.arenas.map((arena) => {
      const phases = model.phases.filter((phase) => phase.arena.id === arena.id);
      const phase = currentPhaseOf(model, phases);
      const comingPhase = coming.find((candidate) => candidate.arena.id === arena.id);
      const comingOfficials = comingPhase && officials.get(comingPhase.id);
      const matches = phases.flatMap((candidate) => candidate.matches);
      // With two bouts running at once, the most recently started.
      const running = matches
        .filter((match) => match.running)
        .sort((a, b) => Date.parse(b.live?.startedAt ?? "") - Date.parse(a.live?.startedAt ?? ""))[0] ?? null;
      const from = phase ? phases.indexOf(phase) : 0;
      const next = phases
        .slice(from)
        .flatMap((candidate) => candidate.matches)
        .filter((match) => !match.done && !match.running)
        .slice(0, NEXT_COUNT);
      return {
        id: arena.id,
        name: arena.name,
        phase: phase ? apiPhase(model, phase) : null,
        running: running ? apiMatch(model, running, userId) : null,
        next: next.map((match) => apiMatch(model, match, userId)),
        officials: comingOfficials && comingOfficials.length > 0
          ? { slot: comingPhase!.slot.label, confirmed: comingOfficials.filter((official) => official.confirmation.state === "YES").length, total: comingOfficials.length }
          : null,
      };
    }),
  };
}

function timelineView(model: DayModel): ApiDayTimeline {
  return {
    now: iso(model.now),
    currentSlotId: currentSlotOf(model)?.id ?? null,
    slots: model.slots.map((slot) => ({
      ...apiSlot(slot),
      durationMinutes: slot.durationMinutes,
      shiftMinutes: slot.shiftMinutes,
      isBreak: slot.isBreak,
      isCheckIn: slot.isCheckIn,
      phases: model.phases.filter((phase) => phase.slot.id === slot.id).map((phase) => apiPhase(model, phase)),
    })),
  };
}

async function arenaView(db: DbExecutor, model: DayModel, arenaId: string, user: AccessUser): Promise<ApiDayArena> {
  const arena = model.arenas.find((candidate) => candidate.id === arenaId);
  if (!arena) throw new HttpError(404, "Arena not found.");
  const phases = model.phases.filter((phase) => phase.arena.id === arenaId);
  const officials = (await mayReplaceOfficials(db, model.eventId, user)) ? await loadOfficials(db, model, phases) : null;
  return {
    now: iso(model.now),
    arena: { id: arena.id, name: arena.name },
    phases: phases.map((phase) => ({
      ...apiPhase(model, phase),
      matches: phase.matches.map((match) => apiMatch(model, match, user.id)),
      standings: standingsOf(phase),
      officials: officials?.get(phase.id) ?? null,
    })),
  };
}

const STAGE_ORDER = ["POOL", "ELIMINATION", "SEMI_FINAL", "BRONZE_FINAL", "FINAL"];

export function bracketView(model: DayModel, tournamentId: string, userId: string): ApiDayBracket {
  const tournament = model.tournaments.get(tournamentId);
  if (!tournament) throw new HttpError(404, "Tournament not found.");
  const stages = [...model.stages.values()]
    .filter((stage) => stage.tournamentId === tournamentId && stage.type !== "POOL")
    .sort((a, b) => STAGE_ORDER.indexOf(a.type) - STAGE_ORDER.indexOf(b.type) || a.id.localeCompare(b.id));
  return {
    tournament: { id: tournament.id, name: tournament.name },
    stages: stages.map((stage) => {
      const rounds = new Map<number, DayMatch[]>();
      for (const match of model.matches.values()) {
        if (match.stageId !== stage.id) continue;
        const round = match.bracketRound ?? 0;
        rounds.set(round, [...(rounds.get(round) ?? []), match]);
      }
      return {
        id: stage.id,
        name: stage.name,
        type: stage.type,
        rounds: [...rounds.entries()]
          .sort(([a], [b]) => a - b)
          .map(([round, matches]) => ({
            round,
            matches: matches
              // Main matches top to bottom, the bronze match last.
              .sort((a, b) => Number(a.bracketKind === "BRONZE") - Number(b.bracketKind === "BRONZE")
                || (a.bracketPosition ?? Number.MAX_SAFE_INTEGER) - (b.bracketPosition ?? Number.MAX_SAFE_INTEGER)
                || a.id.localeCompare(b.id))
              .map((match) => ({ ...apiMatch(model, match, userId), position: match.bracketPosition, kind: match.bracketKind })),
          })),
      };
    }),
  };
}

async function meView(db: DbExecutor, model: DayModel, userId: string): Promise<ApiDayMe> {
  const phaseById = new Map(model.phases.map((phase) => [phase.id, phase] as const));
  const phaseIndex = new Map(model.phases.map((phase, index) => [phase.id, index] as const));
  const mine = [...model.matches.values()].filter((match) => match.entryA?.userId === userId || match.entryB?.userId === userId);
  const startOf = (match: DayMatch) => {
    const phase = match.phaseId ? phaseById.get(match.phaseId) : undefined;
    return phase ? model.progress.phases.get(phase.id)!.expectedStart : Number.MAX_SAFE_INTEGER;
  };
  mine.sort((a, b) =>
    (a.phaseId ? (phaseIndex.get(a.phaseId) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER)
      - (b.phaseId ? (phaseIndex.get(b.phaseId) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER)
    || startOf(a) - startOf(b)
    || (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER)
    || a.id.localeCompare(b.id));
  const myPhaseIds = new Set(mine.flatMap((match) => (match.phaseId ? [match.phaseId] : [])));

  const assignments = model.phases.length === 0
    ? []
    : await db
        .selectFrom("ScheduledAssignment")
        .select(["id", "scheduledPhaseId", "role"])
        .where("userId", "=", userId)
        .where("role", "!=", "FIGHTER")
        .where("scheduledPhaseId", "in", model.phases.map((phase) => phase.id))
        .execute();
  assignments.sort((a, b) => phaseIndex.get(a.scheduledPhaseId)! - phaseIndex.get(b.scheduledPhaseId)! || a.role.localeCompare(b.role));

  const answers = await loadDutyAnswers(db, assignments.map((assignment) => ({ id: assignment.id, userId })));

  // Ringmaster (decision 9): the arena of the running FACILITATOR duty, else of the next one to start.
  const ringmasterPhases = assignments
    .filter((assignment) => assignment.role === "FACILITATOR")
    .map((assignment) => phaseById.get(assignment.scheduledPhaseId)!)
    .filter((phase) => model.progress.phases.get(phase.id)!.status !== "DONE");
  const ringmasterPhase = ringmasterPhases.find((phase) => model.progress.phases.get(phase.id)!.status === "RUNNING")
    ?? [...ringmasterPhases].sort((a, b) => model.progress.phases.get(a.id)!.expectedStart - model.progress.phases.get(b.id)!.expectedStart)[0];

  return {
    now: iso(model.now),
    phases: model.phases.filter((phase) => myPhaseIds.has(phase.id)).map((phase) => apiPhase(model, phase)),
    matches: mine.map((match) => {
      const side = match.entryA?.userId === userId ? "A" : "B";
      const phase = match.phaseId ? phaseById.get(match.phaseId) : undefined;
      const stage = model.stages.get(match.stageId)!;
      const tournament = model.tournaments.get(match.tournamentId)!;
      return {
        ...apiMatch(model, match, userId),
        tournament: { id: tournament.id, name: tournament.name },
        stage: { id: stage.id, name: stage.name, type: stage.type },
        phaseId: match.phaseId,
        arena: phase ? { id: phase.arena.id, name: phase.arena.name } : null,
        side,
        opponent: fighterOf(side === "A" ? match.entryB : match.entryA),
      };
    }),
    duties: assignments.map((assignment) => ({
      id: assignment.id,
      role: assignment.role as Exclude<ScheduleRole, "FIGHTER">,
      phase: apiPhase(model, phaseById.get(assignment.scheduledPhaseId)!),
      confirmation: { state: answers.get(assignment.id)!.confirmation.state, requestId: answers.get(assignment.id)!.confirmation.requestId },
    })),
    ringmasterArenaId: ringmasterPhase?.arena.id ?? null,
  };
}

/** Full detail (decision 7): the match's own fighters, Event/tournament admins and head referees. */
async function seesFullDetail(db: DbExecutor, eventId: string, match: DayMatch, user: AccessUser): Promise<boolean> {
  if (match.entryA?.userId === user.id || match.entryB?.userId === user.id) return true;
  if (await isEventTournamentAdmin(db, match.tournamentId, user)) return true;
  return hasEventRole(db, eventId, user.id, ["HEAD_REFEREE"], match.tournamentId);
}

interface StoredExchange extends ScoredExchange {
  undoneAt?: string | null;
}

export async function matchDetailView(db: DbExecutor, model: DayModel, matchId: string, user: AccessUser): Promise<ApiDayMatchDetail> {
  const match = model.matches.get(matchId);
  if (!match) throw new HttpError(404, "Match not found.");
  const phase = match.phaseId ? model.phases.find((candidate) => candidate.id === match.phaseId) : undefined;
  const stage = model.stages.get(match.stageId)!;
  const tournament = model.tournaments.get(match.tournamentId)!;
  const full = await seesFullDetail(db, model.eventId, match, user);
  const base = {
    match: apiMatch(model, match, user.id),
    tournament: { id: tournament.id, name: tournament.name },
    stage: { id: stage.id, name: stage.name, type: stage.type },
    phaseId: match.phaseId,
    phaseName: phase?.name ?? null,
    arena: phase ? { id: phase.arena.id, name: phase.arena.name } : null,
  };
  if (!full) return { ...base, detail: "RESULT", full: null, control: null };

  const event = await db.selectFrom("Event").select("status").where("id", "=", model.eventId).executeTakeFirstOrThrow();
  const control = event.status === "LIVE" && (await mayControlMatch(db, model.eventId, match.tournamentId, user))
    ? await loadMatchControl(db, model, match)
    : null;
  const changes = await db
    .selectFrom("EventDayChange")
    .leftJoin("User", "User.id", "EventDayChange.byUserId")
    .select(["EventDayChange.kind as kind", "EventDayChange.reason as reason", "EventDayChange.detailsJson as detailsJson", "EventDayChange.at as at", "User.name as byName"])
    .where("EventDayChange.matchId", "=", match.id)
    .orderBy("EventDayChange.at", "desc")
    .execute();
  const bout = match.live;
  const exchanges = bout
    ? await db.selectFrom("LiveExchange").selectAll().where("boutId", "=", bout.id).orderBy("seq").execute()
    : [];
  const revisions = bout
    ? await db
        .selectFrom("LiveBoutRevision")
        .innerJoin("User", "User.id", "LiveBoutRevision.replacedByUserId")
        .select(["LiveBoutRevision.revision as revision", "LiveBoutRevision.replacedAt as replacedAt", "LiveBoutRevision.exchangesJson as exchangesJson", "User.name as byName"])
        .where("LiveBoutRevision.boutId", "=", bout.id)
        .orderBy("LiveBoutRevision.revision")
        .execute()
    : [];
  const side = (value: "LEFT" | "RIGHT" | null) => (value === "LEFT" ? "A" : value === "RIGHT" ? "B" : null);
  return {
    ...base,
    detail: "FULL",
    full: {
      startedAt: bout?.startedAt ?? null,
      finishedAt: bout?.finishedAt ?? null,
      warningsA: bout?.warningsLeft ?? 0,
      warningsB: bout?.warningsRight ?? 0,
      exchanges: exchanges.map((exchange) => ({
        seq: exchange.seq,
        clientExchangeId: exchange.clientExchangeId,
        kind: exchange.kind,
        pointsA: exchange.leftPoints,
        pointsB: exchange.rightPoints,
        isDouble: exchange.isDouble === 1,
        firstScorer: side(exchange.firstScorer),
        round: exchange.round,
        at: exchange.createdAt,
        time: clockTime(Date.parse(exchange.createdAt), true),
        undone: exchange.undoneAt !== null,
      })),
      corrections: revisions.map((revision) => {
        let old: StoredExchange[] = [];
        try {
          old = JSON.parse(revision.exchangesJson) as StoredExchange[];
        } catch {
          old = [];
        }
        const score = scoreOf(old.filter((exchange) => !exchange.undoneAt));
        return {
          revision: revision.revision,
          at: revision.replacedAt,
          time: clockTime(Date.parse(revision.replacedAt)),
          byName: revision.byName,
          oldScoreA: score.left,
          oldScoreB: score.right,
        };
      }),
      changes: changes.map((change) => ({
        kind: change.kind,
        reason: change.reason,
        details: change.detailsJson === null ? null : (JSON.parse(change.detailsJson) as JsonValue),
        byName: change.byName,
        at: change.at,
        time: clockTime(Date.parse(change.at)),
      })),
    },
    control,
  };
}

const PHASE_STATUS_ORDER: readonly PhaseStatus[] = ["RUNNING", "NOT_STARTED", "DONE"];

/** The rings the person may open, while the Event is live: own rings first, then what runs or starts soonest. */
async function ringsView(db: DbExecutor, model: DayModel, user: AccessUser): Promise<{ rings: ApiDayRing[] }> {
  const event = await db.selectFrom("Event").select("status").where("id", "=", model.eventId).executeTakeFirstOrThrow();
  if (event.status !== "LIVE" || model.phases.length === 0) return { rings: [] };
  const rows = await db
    .selectFrom("LiveRing")
    .innerJoin("LiveTournament", "LiveTournament.id", "LiveRing.tournamentId")
    .selectAll("LiveRing")
    .select("LiveTournament.sourceTournamentId")
    .where("LiveRing.eventId", "=", model.eventId)
    .where("LiveRing.sourceArenaId", "is not", null)
    .execute();
  const assignments = await db
    .selectFrom("ScheduledAssignment")
    .select(["id", "scheduledPhaseId"])
    .where("userId", "=", user.id)
    .where("role", "in", [...SCORING_ROLES])
    .where("scheduledPhaseId", "in", model.phases.map((phase) => phase.id))
    .execute();
  const assignedPhases = new Set(assignments.map((row) => row.scheduledPhaseId));
  // Whoever said no keeps access until replaced, without the large button (plan 2026-12-23 phase 8 decision 4).
  const answers = await loadDutyAnswers(db, assignments.map((row) => ({ id: row.id, userId: user.id })));
  const refusedPhases = new Set(assignments.filter((row) => answers.get(row.id)!.confirmation.state === "NO").map((row) => row.scheduledPhaseId));
  const mayOpenAll = new Map<string, boolean>();
  for (const tournamentId of new Set(rows.map((row) => row.sourceTournamentId))) {
    mayOpenAll.set(tournamentId, (await isEventTournamentAdmin(db, tournamentId, user))
      || (await hasEventRole(db, model.eventId, user.id, ["HEAD_REFEREE"], tournamentId)));
  }

  const rings: ApiDayRing[] = [];
  for (const row of rows) {
    const phases = model.phases.filter((phase) => phase.arena.id === row.sourceArenaId && phase.tournament.id === row.sourceTournamentId);
    const own = phases.filter((phase) => assignedPhases.has(phase.id));
    if (own.length === 0 && !mayOpenAll.get(row.sourceTournamentId)) continue;
    const agreed = own.filter((candidate) => !refusedPhases.has(candidate.id));
    const phase = currentPhaseOf(model, agreed.length > 0 ? agreed : own.length > 0 ? own : phases);
    if (!phase) continue;
    rings.push({
      id: row.id,
      arena: { id: phase.arena.id, name: phase.arena.name },
      tournament: { id: phase.tournament.id, name: phase.tournament.name },
      keeperToken: row.keeperToken,
      assigned: own.some((candidate) => !refusedPhases.has(candidate.id)),
      phase: apiPhase(model, phase),
      activeKeeper: await activeKeeperOf(db, row),
    });
  }
  rings.sort((a, b) =>
    Number(b.assigned) - Number(a.assigned)
    || PHASE_STATUS_ORDER.indexOf(a.phase.status) - PHASE_STATUS_ORDER.indexOf(b.phase.status)
    || a.phase.expectedStart.localeCompare(b.phase.expectedStart)
    || a.arena.name.localeCompare(b.arena.name));
  return { rings };
}

export function registerDayOverviewRoutes(app: FastifyInstance, database: Kysely<BackendDatabase>): void {
  async function prepare(request: Parameters<typeof requireUser>[0]): Promise<{ user: AccessUser; model: DayModel }> {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    await requireEventDayAccess(database, eventId, user);
    return { user, model: await loadDayModel(database, eventId, app.now()) };
  }

  app.get("/api/v1/events/:id/day/arenas", async (request): Promise<ApiDayArenas> => {
    const { user, model } = await prepare(request);
    return arenasView(database, model, user);
  });

  app.get("/api/v1/events/:id/day/timeline", async (request): Promise<ApiDayTimeline> => {
    const { model } = await prepare(request);
    return timelineView(model);
  });

  app.get("/api/v1/events/:id/day/arenas/:arenaId", async (request): Promise<ApiDayArena> => {
    const { user, model } = await prepare(request);
    return arenaView(database, model, requirePathParam(request, "arenaId"), user);
  });

  app.get("/api/v1/events/:id/day/tournaments/:tournamentId/bracket", async (request): Promise<ApiDayBracket> => {
    const { user, model } = await prepare(request);
    return bracketView(model, requirePathParam(request, "tournamentId"), user.id);
  });

  app.get("/api/v1/events/:id/day/me", async (request): Promise<ApiDayMe> => {
    const { user, model } = await prepare(request);
    return meView(database, model, user.id);
  });

  app.get("/api/v1/events/:id/rings", async (request): Promise<{ rings: ApiDayRing[] }> => {
    const { user, model } = await prepare(request);
    return ringsView(database, model, user);
  });

  app.get("/api/v1/events/:id/day/matches/:matchId", async (request): Promise<ApiDayMatchDetail> => {
    const { user, model } = await prepare(request);
    return matchDetailView(database, model, requirePathParam(request, "matchId"), user);
  });
}
