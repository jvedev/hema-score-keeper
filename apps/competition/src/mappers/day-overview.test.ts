import { describe, expect, it } from "vitest";
import type { DayBracket, DayExchange, DayMatch, DayTimeline } from "../api-types";
import {
  behindChip,
  bracketColumns,
  bracketTournaments,
  dutyRoleText,
  exchangeRows,
  expectedStartText,
  matchStatusChip,
  phaseStatusChip,
  phaseTimeText,
  progressText,
  scoreText,
} from "./day-overview";
import { match, phase } from "./day-fixtures";
import type { Translate } from "./translate";

const translate: Translate = (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key);

describe("ahead / behind", () => {
  it("behind is bad, ahead is good", () => {
    expect(behindChip(5, translate)).toEqual({ text: 'app.eventDay.pace.behind {"minutes":5}', tone: "bad" });
    expect(behindChip(-3, translate)).toEqual({ text: 'app.eventDay.pace.ahead {"minutes":3}', tone: "good" });
  });

  it("within two minutes either way is on schedule", () => {
    for (const minutes of [-2, -1, 0, 1, 2]) {
      expect(behindChip(minutes, translate)).toEqual({ text: "app.eventDay.pace.onSchedule", tone: "neutral" });
    }
  });

  it("nothing when unknown", () => {
    expect(behindChip(null, translate)).toBeNull();
  });
});

describe("status chips", () => {
  it("phase status", () => {
    expect(phaseStatusChip("NOT_STARTED", translate)).toEqual({ text: "app.eventDay.phaseStatus.NOT_STARTED", tone: "neutral" });
    expect(phaseStatusChip("RUNNING", translate).tone).toBe("live");
    expect(phaseStatusChip("DONE", translate).tone).toBe("good");
  });

  it("match status", () => {
    expect(matchStatusChip("RUNNING", translate)).toEqual({ text: "app.eventDay.matchStatus.RUNNING", tone: "live" });
    expect(matchStatusChip("VOID", translate).tone).toBe("warn");
    expect(matchStatusChip("UPCOMING", translate).tone).toBe("neutral");
  });
});

describe("progress and time", () => {
  it("fought of total", () => {
    expect(progressText(phase(), translate)).toBe('app.eventDay.progress {"fought":12,"total":20}');
  });

  it("running: ends about; done: ended; not started: starts about", () => {
    expect(phaseTimeText(phase(), translate)).toBe('app.eventDay.time.endsAbout {"time":"12:20"}');
    expect(phaseTimeText(phase({ status: "DONE", endedTime: "12:18" }), translate)).toBe('app.eventDay.time.ended {"time":"12:18"}');
    expect(phaseTimeText(phase({ status: "DONE", endedTime: null }), translate)).toBe("app.eventDay.time.done");
    expect(phaseTimeText(phase({ status: "NOT_STARTED", expectedStartTime: "13:05" }), translate)).toBe(
      'app.eventDay.time.startsAbout {"time":"13:05"}',
    );
  });

  it("expected start with the planned time only when it differs", () => {
    expect(expectedStartText("10:40", "10:30", translate)).toEqual({
      expected: 'app.eventDay.time.expected {"time":"10:40"}',
      planned: 'app.eventDay.time.planned {"time":"10:30"}',
    });
    expect(expectedStartText("10:30", "10:30", translate).planned).toBeNull();
    expect(expectedStartText("10:30", null, translate).planned).toBeNull();
  });
});

describe("matches", () => {
  it("score, or a dash before anything is scored", () => {
    expect(scoreText(match())).toBe("3 : 2");
    expect(scoreText(match({ scoreA: null, scoreB: null }))).toBe("–");
  });

  it("ringmaster for FACILITATOR", () => {
    expect(dutyRoleText("FACILITATOR", translate)).toBe("app.eventDay.duty.FACILITATOR");
  });

  it("exchange rows: signed points per side, notes, undone kept", () => {
    const exchanges: DayExchange[] = [
      { seq: 1, clientExchangeId: "x1", kind: "EXCHANGE", pointsA: 2, pointsB: 0, isDouble: false, firstScorer: "A", round: 1, at: "x", time: "10:31:05", undone: false },
      { seq: 2, clientExchangeId: "x2", kind: "EXCHANGE", pointsA: 1, pointsB: 1, isDouble: true, firstScorer: null, round: 1, at: "x", time: "10:31:40", undone: true },
      { seq: 3, clientExchangeId: "x3", kind: "DEDUCTION", pointsA: 0, pointsB: -1, isDouble: false, firstScorer: null, round: 1, at: "x", time: "10:32:10", undone: false },
    ];
    expect(exchangeRows(exchanges, translate)).toEqual([
      { time: "10:31:05", pointsA: "+2", pointsB: "0", note: "", undone: false },
      { time: "10:31:40", pointsA: "+1", pointsB: "+1", note: "app.eventDay.exchange.double, app.eventDay.exchange.undone", undone: true },
      { time: "10:32:10", pointsA: "0", pointsB: "−1", note: "app.eventDay.exchange.deduction", undone: false },
    ]);
  });
});

describe("brackets", () => {
  it("tournaments with a bracket phase on the timeline, once each", () => {
    const timeline: Pick<DayTimeline, "slots"> = {
      slots: [
        { id: "s1", label: "Morning", plannedStart: "", plannedStartTime: "", durationMinutes: 60, shiftMinutes: 0, isBreak: false, isCheckIn: false, phases: [phase()] },
        {
          id: "s2",
          label: "Afternoon",
          plannedStart: "",
          plannedStartTime: "",
          durationMinutes: 60, shiftMinutes: 0,
          isBreak: false,
          isCheckIn: false,
          phases: [
            phase({ stage: { id: "s2", name: "Elimination", type: "ELIMINATION" } }),
            phase({ tournament: { id: "t2", name: "Sabre" }, stage: { id: "s3", name: "Final", type: "FINAL" } }),
            phase({ stage: { id: "s4", name: "Final", type: "FINAL" } }),
          ],
        },
      ],
    };
    expect(bracketTournaments(timeline)).toEqual([
      { id: "t1", name: "Longsword" },
      { id: "t2", name: "Sabre" },
    ]);
    expect(bracketTournaments({ slots: [] })).toEqual([]);
  });

  it("columns per round titled by size, winner marked, bronze last", () => {
    const bm = (id: string, overrides: Partial<DayMatch> = {}, kind: "MAIN" | "BRONZE" = "MAIN") => ({
      ...match({ id, ...overrides }),
      position: 1,
      kind,
    });
    const stage: DayBracket["stages"][number] = {
      id: "st",
      name: "Elimination",
      type: "ELIMINATION",
      rounds: [
        { round: 1, matches: [bm("q1"), bm("q2"), bm("q3"), bm("q4", { winnerEntryId: "eB", mine: true })] },
        { round: 2, matches: [bm("s1"), bm("s2", { fighterB: null, status: "UPCOMING", scoreA: null, scoreB: null, winnerEntryId: null })] },
        { round: 3, matches: [bm("f"), bm("b", {}, "BRONZE")] },
      ],
    };
    const columns = bracketColumns(stage, translate);
    expect(columns.map((column) => column.title)).toEqual([
      "app.eventDay.bracket.quarterFinals",
      "app.eventDay.bracket.semiFinals",
      "app.eventDay.bracket.final",
    ]);
    expect(columns[0]!.cards[0]).toEqual({
      id: "q1",
      fighterA: "Anna",
      fighterB: "Bram",
      winner: "A",
      scoreA: "3",
      scoreB: "2",
      status: "DONE",
      bronze: false,
      mine: false,
    });
    expect(columns[0]!.cards[3]).toMatchObject({ winner: "B", mine: true });
    expect(columns[1]!.cards[1]).toMatchObject({ fighterB: "app.eventDay.match.toBeDecided", winner: null, scoreA: "", scoreB: "" });
    expect(columns[2]!.cards.map((card) => card.bronze)).toEqual([false, true]);
  });

  it("a big first round is a round of N; a separate bronze stage is titled bronze", () => {
    const eight = Array.from({ length: 8 }, (_, index) => ({ ...match({ id: `r${index}` }), position: index, kind: "MAIN" as const }));
    expect(bracketColumns({ id: "s", name: "E", type: "ELIMINATION", rounds: [{ round: 1, matches: eight }] }, translate)[0]!.title).toBe(
      'app.eventDay.bracket.roundOf {"count":16}',
    );
    const bronze = bracketColumns(
      { id: "b", name: "Bronze", type: "BRONZE_FINAL", rounds: [{ round: 1, matches: [{ ...match(), position: 1, kind: null }] }] },
      translate,
    );
    expect(bronze[0]!.title).toBe("app.eventDay.bracket.bronze");
    expect(bronze[0]!.cards[0]!.bronze).toBe(true);
  });
});
