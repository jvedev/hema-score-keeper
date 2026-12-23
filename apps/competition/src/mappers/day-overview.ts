import type { DayBracket, DayDutyRole, DayExchange, DayMatch, DayMatchStatus, DayPhase, DayPhaseStatus, DayTimeline } from "../api-types";
import type { Translate } from "./translate";

/**
 * Texts and shapes for the Event-day overviews (plan phase 4, task 3). Pure: the screens only put these into HTML.
 * Times arrive from the server as `HH:MM` in the venue's time; nothing here formats clock times itself.
 */

export type Tone = "neutral" | "good" | "warn" | "bad" | "live";

export interface Chip {
  text: string;
  tone: Tone;
}

/** Within this many minutes either way a phase is "on schedule". */
export const ON_SCHEDULE_MINUTES = 2;

/** "5 min behind" (bad), "3 min ahead" (good) or "on schedule" (neutral); null when unknown. */
export function behindChip(behindMinutes: number | null, translate: Translate): Chip | null {
  if (behindMinutes === null) return null;
  if (Math.abs(behindMinutes) <= ON_SCHEDULE_MINUTES) {
    return { text: translate("app.eventDay.pace.onSchedule"), tone: "neutral" };
  }
  return behindMinutes > 0
    ? { text: translate("app.eventDay.pace.behind", { minutes: behindMinutes }), tone: "bad" }
    : { text: translate("app.eventDay.pace.ahead", { minutes: -behindMinutes }), tone: "good" };
}

const PHASE_TONE: Record<DayPhaseStatus, Tone> = { NOT_STARTED: "neutral", RUNNING: "live", DONE: "good" };

export function phaseStatusChip(status: DayPhaseStatus, translate: Translate): Chip {
  return { text: translate(`app.eventDay.phaseStatus.${status}`), tone: PHASE_TONE[status] };
}

const MATCH_TONE: Record<DayMatchStatus, Tone> = { UPCOMING: "neutral", RUNNING: "live", DONE: "good", VOID: "warn" };

export function matchStatusChip(status: DayMatchStatus, translate: Translate): Chip {
  return { text: translate(`app.eventDay.matchStatus.${status}`), tone: MATCH_TONE[status] };
}

/** "12 of 20 fought". */
export function progressText(phase: Pick<DayPhase, "fought" | "total">, translate: Translate): string {
  return translate("app.eventDay.progress", { fought: phase.fought, total: phase.total });
}

/** What the clock says about a phase: when it ends (running), ended (done) or is expected to start (not started). */
export function phaseTimeText(
  phase: Pick<DayPhase, "status" | "expectedStartTime" | "expectedEndTime" | "endedTime">,
  translate: Translate,
): string {
  switch (phase.status) {
    case "RUNNING":
      return translate("app.eventDay.time.endsAbout", { time: phase.expectedEndTime });
    case "DONE":
      return phase.endedTime === null ? translate("app.eventDay.time.done") : translate("app.eventDay.time.ended", { time: phase.endedTime });
    case "NOT_STARTED":
      return translate("app.eventDay.time.startsAbout", { time: phase.expectedStartTime });
  }
}

export interface ExpectedStart {
  /** "expected 10:40". */
  expected: string;
  /** "planned 10:30" in small text; null when the expectation is the plan. */
  planned: string | null;
}

/** A fighter's or volunteer's expected start, with the planned time when it differs. */
export function expectedStartText(expectedTime: string, plannedTime: string | null, translate: Translate): ExpectedStart {
  return {
    expected: translate("app.eventDay.time.expected", { time: expectedTime }),
    planned: plannedTime && plannedTime !== expectedTime ? translate("app.eventDay.time.planned", { time: plannedTime }) : null,
  };
}

/** "3 : 2", or an en dash before anything is scored. */
export function scoreText(match: Pick<DayMatch, "scoreA" | "scoreB">): string {
  return match.scoreA === null || match.scoreB === null ? "–" : `${match.scoreA} : ${match.scoreB}`;
}

export function fighterName(fighter: DayMatch["fighterA"], translate: Translate): string {
  return fighter?.name ?? translate("app.eventDay.match.toBeDecided");
}

/** FACILITATOR is shown as Ringmaster (spec 3.5). */
export function dutyRoleText(role: DayDutyRole, translate: Translate): string {
  return translate(`app.eventDay.duty.${role}`);
}

/** The tournaments with a bracket phase on the timeline, in order of first appearance. */
export function bracketTournaments(timeline: Pick<DayTimeline, "slots">): Array<{ id: string; name: string }> {
  const seen = new Map<string, string>();
  for (const slot of timeline.slots) {
    for (const phase of slot.phases) {
      if (phase.stage.type !== "POOL" && !seen.has(phase.tournament.id)) seen.set(phase.tournament.id, phase.tournament.name);
    }
  }
  return [...seen].map(([id, name]) => ({ id, name }));
}

export interface BracketCard {
  id: string;
  fighterA: string;
  fighterB: string;
  /** Null before the fighter is known. */
  winner: "A" | "B" | null;
  scoreA: string;
  scoreB: string;
  status: DayMatchStatus;
  bronze: boolean;
  mine: boolean;
}

export interface BracketColumn {
  title: string;
  cards: BracketCard[];
}

export interface BracketStageView {
  id: string;
  name: string;
  columns: BracketColumn[];
}

/** A bracket stage as columns per round, titled by how many main matches the round has (decision 11). */
export function bracketColumns(stage: DayBracket["stages"][number], translate: Translate): BracketColumn[] {
  return stage.rounds.map((round) => {
    const main = round.matches.filter((match) => match.kind !== "BRONZE").length;
    return {
      title: roundTitle(stage.type, main, translate),
      cards: round.matches.map((match) => ({
        id: match.id,
        fighterA: fighterName(match.fighterA, translate),
        fighterB: fighterName(match.fighterB, translate),
        winner:
          match.winnerEntryId === null
            ? null
            : match.winnerEntryId === match.fighterA?.entryId
              ? "A"
              : match.winnerEntryId === match.fighterB?.entryId
                ? "B"
                : null,
        scoreA: match.scoreA === null ? "" : String(match.scoreA),
        scoreB: match.scoreB === null ? "" : String(match.scoreB),
        status: match.status,
        bronze: match.kind === "BRONZE" || stage.type === "BRONZE_FINAL",
        mine: match.mine,
      })),
    };
  });
}

function roundTitle(stageType: string, mainMatches: number, translate: Translate): string {
  if (stageType === "BRONZE_FINAL") return translate("app.eventDay.bracket.bronze");
  if (mainMatches <= 1) return translate("app.eventDay.bracket.final");
  if (mainMatches === 2) return translate("app.eventDay.bracket.semiFinals");
  if (mainMatches === 4) return translate("app.eventDay.bracket.quarterFinals");
  return translate("app.eventDay.bracket.roundOf", { count: mainMatches * 2 });
}

export function bracketView(bracket: Pick<DayBracket, "stages">, translate: Translate): BracketStageView[] {
  return bracket.stages.map((stage) => ({ id: stage.id, name: stage.name, columns: bracketColumns(stage, translate) }));
}

export interface ExchangeRow {
  time: string;
  pointsA: string;
  pointsB: string;
  /** "Double", "Deduction" (comma-separated); empty for a plain exchange. */
  note: string;
  undone: boolean;
}

/** One line per exchange or deduction, with wall-clock time; undone ones stay listed (struck through on screen). */
export function exchangeRows(exchanges: DayExchange[], translate: Translate): ExchangeRow[] {
  return exchanges.map((exchange) => {
    const notes: string[] = [];
    if (exchange.kind === "DEDUCTION") notes.push(translate("app.eventDay.exchange.deduction"));
    if (exchange.isDouble) notes.push(translate("app.eventDay.exchange.double"));
    if (exchange.undone) notes.push(translate("app.eventDay.exchange.undone"));
    return {
      time: exchange.time,
      pointsA: signedPoints(exchange.pointsA),
      pointsB: signedPoints(exchange.pointsB),
      note: notes.join(", "),
      undone: exchange.undone,
    };
  });
}

function signedPoints(points: number): string {
  if (points > 0) return `+${points}`;
  if (points < 0) return `−${-points}`;
  return "0";
}
