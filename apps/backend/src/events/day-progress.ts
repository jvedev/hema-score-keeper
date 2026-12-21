/**
 * How the day is going, per scheduled phase (plan 2026-12-21 event-day phase 4, decisions 2–6). Pure: it takes the
 * phases with their matches and `now`, and returns status, fought/to go, pace, expected start and end (ETA) and
 * ahead/behind. All times are epoch milliseconds; paces and ahead/behind are minutes.
 */

const MINUTE = 60_000;
/** After this many measured matches the measured pace counts fully (decision 3). */
const FULL_WEIGHT_AFTER = 6;

export interface ProgressMatchInput {
  id: string;
  /** Fought (a result) or void (a withdrawal). */
  done: boolean;
  /** Void because a fighter withdrew: done, but it takes no time. */
  void: boolean;
  /** A live bout is being fought now. */
  running: boolean;
  startedAt: number | null;
  /** Null for a result decided outside live scoring. */
  finishedAt: number | null;
}

export interface ProgressPhaseInput {
  id: string;
  arenaId: string;
  /** The planned start: the time slot's start (later: the shifted slot start). */
  plannedStart: number;
  /** Planned minutes per match (decision 2). */
  plannedMatchMinutes: number;
  /** In bout order. */
  matches: readonly ProgressMatchInput[];
}

export type PhaseStatus = "NOT_STARTED" | "RUNNING" | "DONE";

export interface PhaseProgress {
  status: PhaseStatus;
  /** Fought or void. */
  fought: number;
  toGo: number;
  total: number;
  plannedPaceMinutes: number;
  /** Median measured minutes per match in this phase, or null before anything was measured. */
  measuredPaceMinutes: number | null;
  measuredCount: number;
  /** The blend of planned and measured pace used for the ETA. */
  paceMinutes: number;
  /** When its first bout started (live scoring), or null. */
  startedAt: number | null;
  /** Actual start when started, otherwise the expected start. */
  expectedStart: number;
  /** ETA of the phase's end; for a done phase the end itself. */
  expectedEnd: number;
  /** The last finish of a done phase, or null. */
  endedAt: number | null;
  /** Positive = behind schedule, negative = ahead, in whole minutes; null when unknown (done without times). */
  behindMinutes: number | null;
}

export interface DayProgress {
  phases: Map<string, PhaseProgress>;
  /** Expected start of every match not fought yet (a running one: its actual start). */
  matchStarts: Map<string, number>;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/**
 * Measured pace (decision 3): the median interval between consecutive finishes of live-scored matches, the first
 * one measured from its start. Results without a finish time and void matches are skipped.
 */
export function measuredPace(matches: readonly ProgressMatchInput[]): { minutes: number | null; count: number } {
  const finished = matches
    .filter((match) => !match.void && match.done && match.finishedAt !== null)
    .sort((a, b) => a.finishedAt! - b.finishedAt!);
  const intervals: number[] = [];
  for (const [index, match] of finished.entries()) {
    const from = index === 0 ? match.startedAt : finished[index - 1]!.finishedAt;
    if (from !== null && match.finishedAt! >= from) intervals.push((match.finishedAt! - from) / MINUTE);
  }
  return intervals.length === 0 ? { minutes: null, count: 0 } : { minutes: median(intervals), count: intervals.length };
}

/** `planned × (1 − w) + measured × w` with `w = min(count, 6) / 6` (decision 3). */
export function blendedPace(plannedMinutes: number, measuredMinutes: number | null, measuredCount: number): number {
  if (measuredMinutes === null || measuredCount <= 0) return plannedMinutes;
  const weight = Math.min(measuredCount, FULL_WEIGHT_AFTER) / FULL_WEIGHT_AFTER;
  return plannedMinutes * (1 - weight) + measuredMinutes * weight;
}

function wholeMinutes(ms: number): number {
  const minutes = Math.round(ms / MINUTE);
  return minutes === 0 ? 0 : minutes;
}

/**
 * The progress of every phase. Phases on one arena are taken in the order given (time slot, then bout order): a
 * phase that has not started is expected at the latest of its planned start, the ETA of the phase before it on the
 * same arena, and now (decision 4).
 */
export function dayProgress(phases: readonly ProgressPhaseInput[], now: number): DayProgress {
  const result: DayProgress = { phases: new Map(), matchStarts: new Map() };
  const previousEnd = new Map<string, number>();

  for (const phase of phases) {
    const matches = phase.matches;
    const total = matches.length;
    const fought = matches.filter((match) => match.done).length;
    const played = matches.filter((match) => match.done && !match.void).length;
    const timed = matches.filter((match) => !match.void).length;
    const anyRunning = matches.some((match) => match.running && !match.done);
    const status: PhaseStatus = total > 0 && fought === total ? "DONE" : played > 0 || anyRunning ? "RUNNING" : "NOT_STARTED";
    const startTimes = matches.flatMap((match) => (match.startedAt !== null ? [match.startedAt] : []));
    const startedAt = startTimes.length === 0 ? null : Math.min(...startTimes);
    const planned = phase.plannedMatchMinutes;
    const measured = status === "NOT_STARTED" ? { minutes: null, count: 0 } : measuredPace(matches);
    const pace = blendedPace(planned, measured.minutes, measured.count);

    let expectedStart: number;
    let expectedEnd: number;
    let endedAt: number | null = null;
    let behindMinutes: number | null;

    if (status === "DONE") {
      const finishes = matches.flatMap((match) => (match.finishedAt !== null ? [match.finishedAt] : []));
      endedAt = finishes.length === 0 ? null : Math.max(...finishes);
      expectedStart = startedAt ?? phase.plannedStart;
      // Decided without live scoring (no finish times): chain on from the planned end, not from now.
      expectedEnd = endedAt ?? phase.plannedStart + timed * planned * MINUTE;
      behindMinutes = endedAt === null ? null : wholeMinutes(endedAt - (phase.plannedStart + timed * planned * MINUTE));
    } else {
      // Running matches first: their remaining share (never below zero), then the rest in bout order.
      let cursor: number;
      if (status === "RUNNING") {
        expectedStart = startedAt ?? phase.plannedStart;
        cursor = now;
        for (const match of matches) {
          if (!match.running || match.done) continue;
          const elapsed = match.startedAt === null ? 0 : Math.max(0, now - match.startedAt);
          result.matchStarts.set(match.id, match.startedAt ?? now);
          cursor += Math.max(0, pace * MINUTE - elapsed);
        }
        behindMinutes = wholeMinutes(now - (phase.plannedStart + played * planned * MINUTE));
      } else {
        expectedStart = Math.max(phase.plannedStart, previousEnd.get(phase.arenaId) ?? Number.NEGATIVE_INFINITY, now);
        cursor = expectedStart;
        behindMinutes = now > phase.plannedStart ? wholeMinutes(now - phase.plannedStart) : 0;
      }
      for (const match of matches) {
        if (match.done || (match.running && status === "RUNNING")) continue;
        result.matchStarts.set(match.id, cursor);
        cursor += pace * MINUTE;
      }
      expectedEnd = cursor;
    }

    previousEnd.set(phase.arenaId, Math.max(previousEnd.get(phase.arenaId) ?? Number.NEGATIVE_INFINITY, expectedEnd));
    result.phases.set(phase.id, {
      status,
      fought,
      toGo: total - fought,
      total,
      plannedPaceMinutes: planned,
      measuredPaceMinutes: measured.minutes,
      measuredCount: measured.count,
      paceMinutes: pace,
      startedAt,
      expectedStart,
      expectedEnd,
      endedAt,
      behindMinutes,
    });
  }
  return result;
}
