import type { DayChange, DayDependent, DayMatchDetail, EventAction } from "../api-types";
import type { Translate } from "./translate";

/** Putting a match right on the day (plan 2026-12-23 phase 7): which buttons show, the correction form, texts. */

export type MatchAction = "correct" | "reset" | "disqualify" | "undo-disqualification" | "fighter" | "move";

/** The actions that make sense for the match now, in page order; the server checks again. */
export function matchActions(data: DayMatchDetail): MatchAction[] {
  const { control, match } = data;
  if (!control) return [];
  const actions: MatchAction[] = [];
  const running = match.status === "RUNNING";
  const known = match.fighterA !== null && match.fighterB !== null;
  // Void or decided by a withdrawal: there is no result to change.
  const settled = match.status === "VOID" || match.withdrawnEntryId !== null;
  const { A, B } = control.disqualified;
  if (!running && known && !settled) actions.push("correct");
  if (match.status === "DONE" && !settled && A === null && B === null) actions.push("reset");
  if (known && (A === null || B === null) && !(A === "TOURNAMENT" || B === "TOURNAMENT")) actions.push("disqualify");
  if (!running && (A !== null || B !== null)) actions.push("undo-disqualification");
  if (!running && control.fighters.length > 0) actions.push("fighter");
  if (!running && !settled && control.arenas.length > 0) actions.push("move");
  return actions;
}

/** One line of the correction form. */
export interface CorrectionRow {
  id: string;
  pointsA: number;
  pointsB: number;
  round: number;
  firstScorer: "A" | "B" | null;
}

/** The lines to start from: what the table recorded, or the bare score when it was entered elsewhere. */
export function correctionRows(data: DayMatchDetail, newId: () => string): CorrectionRow[] {
  const rows = (data.full?.exchanges ?? [])
    .filter((exchange) => !exchange.undone)
    .map(({ clientExchangeId, pointsA, pointsB, round, firstScorer }) => ({ id: clientExchangeId, pointsA, pointsB, round, firstScorer }));
  if (rows.length > 0 || data.match.status === "RUNNING") return rows;
  const { scoreA, scoreB } = data.match;
  return [
    ...(scoreA ? [{ id: newId(), pointsA: scoreA, pointsB: 0, round: 1, firstScorer: null }] : []),
    ...(scoreB ? [{ id: newId(), pointsA: 0, pointsB: scoreB, round: 1, firstScorer: null }] : []),
  ];
}

/** A line's exchange for the API, or the key of what is wrong with it. */
export function correctionExchange(row: CorrectionRow): { exchange: CorrectionExchange } | { problem: string } {
  const { pointsA: a, pointsB: b } = row;
  if (!Number.isInteger(a) || !Number.isInteger(b) || Math.abs(a) > 10 || Math.abs(b) > 10) return { problem: "app.control.correct.problem.points" };
  if (a === 0 && b === 0) return { problem: "app.control.correct.problem.empty" };
  const deduction = a < 0 || b < 0;
  if (deduction && a !== 0 && b !== 0) return { problem: "app.control.correct.problem.deduction" };
  return {
    exchange: {
      clientExchangeId: row.id,
      kind: deduction ? "DEDUCTION" : "EXCHANGE",
      leftPoints: a,
      rightPoints: b,
      firstScorer: row.firstScorer === "A" ? "LEFT" : row.firstScorer === "B" ? "RIGHT" : null,
      round: row.round,
    },
  };
}

export interface CorrectionExchange {
  clientExchangeId: string;
  kind: "EXCHANGE" | "DEDUCTION";
  leftPoints: number;
  rightPoints: number;
  firstScorer: "LEFT" | "RIGHT" | null;
  round: number;
}

export function dependentText(dependent: DayDependent, translate: Translate): string {
  if (dependent.kind === "BRACKET_FILLED") return translate("app.control.dependent.BRACKET_FILLED");
  return translate(dependent.differs ? "app.control.dependent.differs" : "app.control.dependent.NEXT_MATCH_STARTED", { names: dependent.names ?? "" });
}

/** "14:05 · Disqualified for the match: Anna · by Rik · reason". */
export function changeText(change: DayChange, translate: Translate): string {
  const details: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(change.details ?? {})) details[key] = value ?? "–";
  return [
    change.time,
    translate(`app.control.change.${change.kind}`, details),
    change.byName ? translate("app.control.change.by", { name: change.byName }) : "",
    change.reason,
  ].filter(Boolean).join(" · ");
}

const REFUSALS = new Set([
  "REASON_REQUIRED", "NO_MATCH_CONTROL", "EVENT_NOT_LIVE", "BOUT_RUNNING", "FIGHTER_WITHDRAWN", "FIGHTERS_UNKNOWN", "NO_ARENA", "NOT_FOUGHT",
  "ALREADY_DISQUALIFIED", "OPPONENT_DISQUALIFIED", "NOT_DISQUALIFIED", "DISQUALIFICATION_APPLIED", "POOL_MATCH", "ALREADY_IN_MATCH", "ALREADY_FOUGHT",
  "POOL_STARTED", "STAGE_NOT_PLANNED", "SAME_ARENA", "ARENA_TAKEN", "SLOT_STARTED", "NOT_EVENT_DAY", "NOT_AVAILABLE", "NO_OFFICIAL_CONTROL",
  "NO_WITHDRAW_RIGHT", "WITHDRAWAL_APPLIED", "EVENT_READ_ONLY", "PHASE_DONE", "DUTY_CHANGED", "NO_RECIPIENTS", "BODY_REQUIRED", "EVENT_DRAFT",
  "NO_SCREEN_CONTROL", "SCREEN_GONE",
]);
/** The lifecycle's refusals already have a text in the Event admin. */
const LIFECYCLE_REFUSALS = new Set(["TRANSITION_NOT_ALLOWED", "PLACE_AND_DATE_REQUIRED", "NO_SCHEDULED_PHASE", "BOUTS_STARTED"]);

/** A readable message for a refused change. */
export function controlRefusal(error: unknown, translate: Translate): string {
  const body = typeof error === "object" && error !== null ? (error as { body?: unknown }).body : undefined;
  const reason = typeof body === "object" && body !== null ? (body as { reason?: unknown }).reason : undefined;
  if (typeof reason === "string" && REFUSALS.has(reason)) return translate(`app.control.refusal.${reason}`);
  if (typeof reason === "string" && LIFECYCLE_REFUSALS.has(reason)) return translate(`events.refusal.${reason}`);
  return translate("app.control.failed", { message: error instanceof Error ? error.message : String(error) });
}

/** The status steps that belong to the day; publishing and archiving stay in the Event admin. */
const DAY_ACTIONS: readonly EventAction[] = ["OPEN_CHECK_IN", "CLOSE_CHECK_IN", "GO_LIVE", "BACK_TO_CHECK_IN", "FINISH", "REOPEN"];

export function dayActions(allowed: readonly EventAction[]): EventAction[] {
  return DAY_ACTIONS.filter((action) => allowed.includes(action));
}
