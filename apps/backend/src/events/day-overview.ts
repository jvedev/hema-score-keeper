import { plannedMatchMinutes } from "@hema/ranking";
import { sql, type Selectable } from "kysely";
import type { BackendDatabase, DbExecutor } from "../db.js";
import { HttpError } from "../http.js";
import { scoreOf } from "../live/bout-score.js";
import { slotStartMinutes } from "./slot-times.js";
import { dayProgress, type DayProgress } from "./day-progress.js";

/**
 * Loads one Event's day for the overviews (plan 2026-12-21 phase 4): time slots, arenas, scheduled phases with their
 * matches in bout order, live bouts and the progress per phase. Everything the overview routes show comes from this
 * one model, built per request.
 *
 * Wall-clock: the Event's date and minutes-of-day are read in the server's local time zone (the server runs at the
 * venue), as are the `HH:MM` texts in the responses.
 */

type LiveBoutRow = Selectable<BackendDatabase["LiveBout"]>;

export const STAGE_LABELS: Record<string, string> = {
  POOL: "Pools",
  ELIMINATION: "Elimination",
  SEMI_FINAL: "Semi-final",
  FINAL: "Final",
  BRONZE_FINAL: "Bronze final",
};

export interface DayEntry {
  id: string;
  name: string;
  userId: string;
  seed: number | null;
}

export interface DayMatch {
  id: string;
  tournamentId: string;
  stageId: string;
  stageType: string;
  /** The scheduled phase it is fought in, or null (no arena / not scheduled). */
  phaseId: string | null;
  /** Bout order on its arena and time slot (`ScheduledMatch.order`), or null before it was given one. */
  order: number | null;
  entryA: DayEntry | null;
  entryB: DayEntry | null;
  scoreA: number | null;
  scoreB: number | null;
  winnerEntryId: string | null;
  withdrawnEntryId: string | null;
  disqualifiedEntryId: string | null;
  bracketRound: number | null;
  bracketPosition: number | null;
  bracketKind: "MAIN" | "BRONZE" | null;
  /** Fought (a result), decided by live scoring, or void/walkover by withdrawal. */
  done: boolean;
  /** A pool match voided by a withdrawal. */
  void: boolean;
  running: boolean;
  live: LiveBoutRow | null;
  /** The live score of a running bout (A = left). */
  liveScore: { a: number; b: number } | null;
}

export interface DaySlot {
  id: string;
  label: string;
  order: number;
  durationMinutes: number;
  isBreak: boolean;
  isCheckIn: boolean;
  /** Planned start (with the shifts made on the day), epoch ms. */
  start: number;
  shiftMinutes: number;
}

export interface DayPhase {
  id: string;
  tournament: { id: string; name: string; order: number };
  stage: { id: string; name: string; type: string };
  arena: { id: string; name: string; order: number };
  slot: DaySlot;
  name: string;
  plannedMatchMinutes: number;
  matches: DayMatch[];
}

export interface DayModel {
  eventId: string;
  now: number;
  currentSlotId: string | null;
  slots: DaySlot[];
  arenas: Array<{ id: string; name: string; order: number }>;
  tournaments: Map<string, { id: string; name: string; order: number }>;
  stages: Map<string, { id: string; name: string; type: string; tournamentId: string }>;
  /** In arena-chain order: time slot, arena, first bout order, tournament. */
  phases: DayPhase[];
  /** Every match of the Event's tournaments, also those not scheduled. */
  matches: Map<string, DayMatch>;
  progress: DayProgress;
}

/** `HH:MM` (or `HH:MM:SS`) in the server's local time. */
export function clockTime(ms: number, seconds = false): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const date = new Date(ms);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}${seconds ? `:${pad(date.getSeconds())}` : ""}`;
}

/** The phase an arena is on: the running one, else the next not started, else its last. */
export function currentPhaseOf(model: DayModel, phases: readonly DayPhase[]): DayPhase | null {
  const status = (phase: DayPhase) => model.progress.phases.get(phase.id)!.status;
  return phases.find((phase) => status(phase) === "RUNNING")
    ?? phases.find((phase) => status(phase) === "NOT_STARTED")
    ?? phases.at(-1)
    ?? null;
}

/** Midnight + `minutes` on the Event's date (today when it has none), in the server's local time. */
export function localTime(date: string | null, minutes: number, now: number): number {
  const match = date ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(date) : null;
  const day = match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : new Date(now);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes).getTime();
}

function maxDurationSecondsOf(definition: string | null | undefined): number | null {
  if (!definition) return null;
  try {
    const parsed = JSON.parse(definition) as { matchParameters?: { maxDurationSeconds?: unknown } };
    const seconds = parsed?.matchParameters?.maxDurationSeconds;
    return typeof seconds === "number" && Number.isFinite(seconds) ? seconds : null;
  } catch {
    return null;
  }
}

function compareSeeded(a: DayEntry | null, b: DayEntry | null): number {
  return (a?.seed ?? Number.MAX_SAFE_INTEGER) - (b?.seed ?? Number.MAX_SAFE_INTEGER) || (a?.id ?? "").localeCompare(b?.id ?? "");
}

/** Bout order: the stored order first; matches without one (pools before going live) by seed, as going live orders them. */
export function compareMatchOrder(a: DayMatch, b: DayMatch): number {
  if (a.order !== null && b.order !== null) return a.order - b.order;
  if (a.order !== null) return -1;
  if (b.order !== null) return 1;
  const sides = (match: DayMatch) => [match.entryA, match.entryB].sort(compareSeeded);
  const [a1, a2] = sides(a);
  const [b1, b2] = sides(b);
  return compareSeeded(a1!, b1!) || compareSeeded(a2!, b2!) || a.id.localeCompare(b.id);
}

export async function loadDayModel(db: DbExecutor, eventId: string, now: Date): Promise<DayModel> {
  const nowMs = now.getTime();
  const event = await db.selectFrom("Event").select(["id", "date", "startTimeMinutes", "rulesetId"]).where("id", "=", eventId).executeTakeFirst();
  if (!event) throw new HttpError(404, "Event not found.");

  const schedule = await db.selectFrom("EventSchedule").select(["id", "currentTimeSlotId"]).where("eventId", "=", eventId).executeTakeFirst();
  const slotRows = schedule
    ? await db.selectFrom("ScheduleTimeSlot").selectAll().where("scheduleId", "=", schedule.id).orderBy("order").execute()
    : [];
  const slots: DaySlot[] = [];
  const slotStarts = slotStartMinutes(slotRows, event.startTimeMinutes);
  for (const row of slotRows) {
    slots.push({
      id: row.id,
      label: row.label,
      order: row.order,
      durationMinutes: row.durationMinutes,
      isBreak: row.isBreak === 1,
      isCheckIn: row.isCheckIn === 1,
      start: localTime(event.date, slotStarts.get(row.id)!, nowMs),
      shiftMinutes: row.shiftMinutes,
    });
  }
  const slotById = new Map(slots.map((slot) => [slot.id, slot] as const));

  const arenas = await db.selectFrom("Arena").select(["id", "name", "order"]).where("eventId", "=", eventId).orderBy("order").orderBy("name").execute();
  const arenaById = new Map(arenas.map((arena) => [arena.id, arena] as const));
  const tournamentRows = await db.selectFrom("Tournament").select(["id", "name", "order", "rulesetId"]).where("eventId", "=", eventId).execute();
  const tournaments = new Map(tournamentRows.map((row) => [row.id, { id: row.id, name: row.name, order: row.order }] as const));
  const tournamentIds = tournamentRows.map((row) => row.id);
  const stageRows = tournamentIds.length === 0
    ? []
    : await db.selectFrom("Stage").select(["id", "tournamentId", "type", "name", "rulesetId", "timeBetweenMatchesMinutes"]).where("tournamentId", "in", tournamentIds).execute();
  const stages = new Map(stageRows.map((row) => [row.id, { id: row.id, name: row.name ?? STAGE_LABELS[row.type] ?? row.type, type: row.type, tournamentId: row.tournamentId }] as const));
  const rulesets = new Map(
    (await db.selectFrom("Ruleset").select(["id", "definition"]).where("eventId", "=", eventId).execute()).map((row) => [row.id, row.definition] as const),
  );
  const tournamentRuleset = new Map(tournamentRows.map((row) => [row.id, row.rulesetId] as const));
  const plannedMinutesOfStage = new Map(stageRows.map((stage) => {
    // Ruleset resolution stage → tournament → Event, as for live bouts.
    const rulesetId = stage.rulesetId ?? tournamentRuleset.get(stage.tournamentId) ?? event.rulesetId;
    const seconds = rulesetId ? maxDurationSecondsOf(rulesets.get(rulesetId)) : null;
    return [stage.id, plannedMatchMinutes(seconds, stage.timeBetweenMatchesMinutes)] as const;
  }));

  const phaseRows = stageRows.length === 0
    ? []
    : await db.selectFrom("ScheduledPhase").select(["id", "stageId", "arenaId", "timeSlotId"]).where("stageId", "in", stageRows.map((stage) => stage.id)).execute();

  // Matches.
  const matchRows = stageRows.length === 0
    ? []
    : await db
        .selectFrom("Match")
        .innerJoin("Round", "Round.id", "Match.roundId")
        .innerJoin("Stage", "Stage.id", "Round.stageId")
        .leftJoin("Entry as EntryA", "EntryA.id", "Match.entryAId")
        .leftJoin("User as UserA", "UserA.id", "EntryA.userId")
        .leftJoin("Entry as EntryB", "EntryB.id", "Match.entryBId")
        .leftJoin("User as UserB", "UserB.id", "EntryB.userId")
        .leftJoin("ScheduledMatch", "ScheduledMatch.matchId", "Match.id")
        .select([
          "Match.id as id",
          "Match.arenaId as arenaId",
          "Round.roundNumber as roundNumber",
          "Stage.id as stageId",
          "Stage.type as stageType",
          "Stage.tournamentId as tournamentId",
          "EntryA.id as entryAId",
          "EntryA.userId as entryAUserId",
          "EntryA.seed as entryASeed",
          "UserA.name as entryAName",
          "EntryB.id as entryBId",
          "EntryB.userId as entryBUserId",
          "EntryB.seed as entryBSeed",
          "UserB.name as entryBName",
          "Match.scoreA as scoreA",
          "Match.scoreB as scoreB",
          "Match.winnerEntryId as winnerEntryId",
          "Match.withdrawnEntryId as withdrawnEntryId",
          "Match.disqualifiedEntryId as disqualifiedEntryId",
          "Match.bracketRound as bracketRound",
          "Match.bracketPosition as bracketPosition",
          "Match.bracketKind as bracketKind",
          "ScheduledMatch.scheduledPhaseId as scheduledPhaseId",
          "ScheduledMatch.order as scheduledOrder",
          sql<number>`(CASE WHEN EXISTS (SELECT 1 FROM "Exchange" WHERE "Exchange"."matchId" = "Match"."id") THEN 1 ELSE 0 END)`.as("hasExchanges"),
        ])
        .where("Stage.tournamentId", "in", tournamentIds)
        .execute();
  const matchIds = matchRows.map((row) => row.id);
  const liveBouts = matchIds.length === 0 ? [] : await db.selectFrom("LiveBout").selectAll().where("sourceMatchId", "in", matchIds).execute();
  const liveByMatch = new Map(liveBouts.map((bout) => [bout.sourceMatchId, bout] as const));
  const runningIds = liveBouts.filter((bout) => bout.status === "RUNNING").map((bout) => bout.id);
  const runningExchanges = runningIds.length === 0
    ? []
    : await db.selectFrom("LiveExchange").select(["boutId", "kind", "leftPoints", "rightPoints", "firstScorer"]).where("boutId", "in", runningIds).where("undoneAt", "is", null).execute();

  // Which phase each match belongs to: pools by stage + arena + round (= slot order), brackets by ScheduledMatch.
  const phaseByPoolKey = new Map<string, string>();
  for (const phase of phaseRows) {
    const slot = slotById.get(phase.timeSlotId);
    if (slot && stages.get(phase.stageId)?.type === "POOL") phaseByPoolKey.set(`${phase.stageId}\0${phase.arenaId}\0${slot.order}`, phase.id);
  }
  const phaseIds = new Set(phaseRows.map((phase) => phase.id));

  const entry = (id: string | null, userId: string | null, name: string | null, seed: number | null): DayEntry | null =>
    id !== null && userId !== null ? { id, userId, name: name ?? "", seed } : null;
  const matches = new Map<string, DayMatch>();
  for (const row of matchRows) {
    const live = liveByMatch.get(row.id) ?? null;
    const isPool = row.stageType === "POOL";
    const phaseId = isPool
      ? row.arenaId === null ? null : (phaseByPoolKey.get(`${row.stageId}\0${row.arenaId}\0${row.roundNumber}`) ?? null)
      : row.scheduledPhaseId !== null && phaseIds.has(row.scheduledPhaseId) ? row.scheduledPhaseId : null;
    const hasResult = row.scoreA !== null || row.scoreB !== null || row.winnerEntryId !== null || row.hasExchanges === 1;
    // The mark stays on a final as a record after a replacement; it only counts while it names a fighter still in it.
    const withdrawnEntryId = row.withdrawnEntryId !== null && (row.withdrawnEntryId === row.entryAId || row.withdrawnEntryId === row.entryBId) ? row.withdrawnEntryId : null;
    const done = hasResult || withdrawnEntryId !== null || live?.status === "DONE";
    const running = !done && live?.status === "RUNNING";
    const score = running ? scoreOf(runningExchanges.filter((exchange) => exchange.boutId === live!.id)) : null;
    matches.set(row.id, {
      id: row.id,
      tournamentId: row.tournamentId,
      stageId: row.stageId,
      stageType: row.stageType,
      phaseId,
      order: phaseId !== null && row.scheduledPhaseId === phaseId ? row.scheduledOrder : null,
      entryA: entry(row.entryAId, row.entryAUserId, row.entryAName, row.entryASeed),
      entryB: entry(row.entryBId, row.entryBUserId, row.entryBName, row.entryBSeed),
      scoreA: row.scoreA,
      scoreB: row.scoreB,
      winnerEntryId: row.winnerEntryId,
      withdrawnEntryId,
      disqualifiedEntryId: row.disqualifiedEntryId,
      bracketRound: row.bracketRound,
      bracketPosition: row.bracketPosition,
      bracketKind: row.bracketKind,
      done,
      // A withdrawal voids a pool match; in a bracket it is a walkover, still no time on the arena.
      void: withdrawnEntryId !== null && isPool,
      running,
      live,
      liveScore: score ? { a: score.left, b: score.right } : null,
    });
  }

  const phases: DayPhase[] = [];
  for (const row of phaseRows) {
    const stage = stages.get(row.stageId);
    const slot = slotById.get(row.timeSlotId);
    const arena = arenaById.get(row.arenaId);
    const tournament = stage ? tournaments.get(stage.tournamentId) : undefined;
    if (!stage || !slot || !arena || !tournament) continue;
    phases.push({
      id: row.id,
      tournament,
      stage: { id: stage.id, name: stage.name, type: stage.type },
      arena,
      slot,
      name: `${stage.name} · ${arena.name} · ${slot.label}`,
      plannedMatchMinutes: plannedMinutesOfStage.get(stage.id)!,
      matches: [...matches.values()].filter((match) => match.phaseId === row.id).sort(compareMatchOrder),
    });
  }
  const firstOrder = (phase: DayPhase) => phase.matches.find((match) => match.order !== null)?.order ?? Number.MAX_SAFE_INTEGER;
  phases.sort((a, b) =>
    a.slot.order - b.slot.order
    || a.arena.order - b.arena.order
    || a.arena.id.localeCompare(b.arena.id)
    || firstOrder(a) - firstOrder(b)
    || a.tournament.order - b.tournament.order
    || a.stage.id.localeCompare(b.stage.id));

  const progress = dayProgress(
    phases.map((phase) => ({
      id: phase.id,
      arenaId: phase.arena.id,
      plannedStart: phase.slot.start,
      plannedMatchMinutes: phase.plannedMatchMinutes,
      matches: phase.matches.map((match) => ({
        id: match.id,
        done: match.done,
        void: match.withdrawnEntryId !== null,
        running: match.running,
        startedAt: match.live?.startedAt ? Date.parse(match.live.startedAt) : null,
        finishedAt: match.live?.finishedAt ? Date.parse(match.live.finishedAt) : null,
      })),
    })),
    nowMs,
  );

  return {
    eventId,
    now: nowMs,
    currentSlotId: schedule?.currentTimeSlotId ?? null,
    slots,
    arenas,
    tournaments,
    stages,
    phases,
    matches,
    progress,
  };
}

/** The slot the admin marked current, otherwise the one whose planned window holds now, otherwise null. */
export function currentSlotOf(model: DayModel): DaySlot | null {
  const marked = model.currentSlotId ? model.slots.find((slot) => slot.id === model.currentSlotId) : undefined;
  if (marked) return marked;
  return model.slots.find((slot) => slot.start <= model.now && model.now < slot.start + slot.durationMinutes * 60_000) ?? null;
}
