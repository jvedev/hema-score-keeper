import { describe, expect, it, vi } from "vitest";
import { escapeHtml } from "../../../../packages/ui/src/utils/escape-html";
import type { DayEvent, DayMatchControl, DayMatchDetail, DayTimeline } from "../api-types";
import { match } from "../mappers/day-fixtures";
import { controlRefusal, correctionExchange, correctionRows, dayActions, matchActions } from "../mappers/match-control";

vi.mock("@hema/ui", () => ({
  escapeHtml,
  currentLocale: () => "en-GB",
  qrSvg: () => "",
  t: (key: string, params?: Record<string, string | number>) => (params ? `${key} ${JSON.stringify(params)}` : key),
}));

const { actionFormHtml, correctionFormHtml, correctionTotal, matchControlHtml } = await import("./match-control");
const { checklistHtml, manageHtml, nextSlotOf } = await import("./day-manage");
const translate = (key: string, params?: Record<string, string | number>) => (params ? `${key} ${JSON.stringify(params)}` : key);

function detail(overrides: { match?: Parameters<typeof match>[0]; control?: Partial<DayMatchControl> | null; full?: DayMatchDetail["full"] } = {}): DayMatchDetail {
  return {
    match: match(overrides.match),
    tournament: { id: "t1", name: "Longsword" },
    stage: { id: "s1", name: "Elimination", type: "ELIMINATION" },
    phaseId: null,
    phaseName: null,
    arena: null,
    detail: "FULL",
    full: overrides.full ?? null,
    control:
      overrides.control === null
        ? null
        : { disqualified: { A: null, B: null }, dependents: [], fighters: [{ entryId: "eC", name: "<Cor>" }], moves: "MATCH", rounds: 1, arenas: [{ id: "a2", name: "Arena 2" }], ...overrides.control },
  };
}

describe("match actions", () => {
  it("none without control", () => {
    expect(matchActions(detail({ control: null }))).toEqual([]);
    expect(matchControlHtml(detail({ control: null }))).toBe("");
  });

  it("a fought match; a running one can only be ended by a disqualification", () => {
    expect(matchActions(detail({ control: { arenas: [] } }))).toEqual(["correct", "reset", "disqualify", "fighter"]);
    expect(matchActions(detail({ match: { status: "RUNNING", winnerEntryId: null } }))).toEqual(["disqualify"]);
  });

  it("a coming match can be entered by hand and moved, not fought again", () => {
    const upcoming = { status: "UPCOMING", scoreA: null, scoreB: null, winnerEntryId: null } as const;
    expect(matchActions(detail({ match: upcoming }))).toEqual(["correct", "disqualify", "fighter", "move"]);
    expect(matchActions(detail({ match: { ...upcoming, fighterB: null } }))).toEqual(["fighter", "move"]);
  });

  it("after a disqualification it can be undone", () => {
    expect(matchActions(detail({ control: { disqualified: { A: "TOURNAMENT", B: null }, arenas: [], fighters: [] } }))).toEqual(["correct", "undo-disqualification"]);
  });

  it("warns about a next match that has started", () => {
    const html = matchControlHtml(detail({ control: { dependents: [{ kind: "NEXT_MATCH_STARTED", matchId: "m9", names: "A – B", differs: true }] } }));
    expect(html).toContain("app.control.dependent.differs");
  });
});

describe("correction", () => {
  const exchange = { seq: 1, clientExchangeId: "x1", kind: "EXCHANGE", pointsA: 2, pointsB: 0, isDouble: false, firstScorer: "A", round: 1, at: "", time: "", undone: false } as const;
  const full = { startedAt: null, finishedAt: null, warningsA: 1, warningsB: 0, exchanges: [exchange, { ...exchange, clientExchangeId: "x2", undone: true }], corrections: [], changes: [] };

  it("starts from the table's lines without undone ones, or from the bare score", () => {
    expect(correctionRows(detail({ full }), () => "new")).toEqual([{ id: "x1", pointsA: 2, pointsB: 0, round: 1, firstScorer: "A" }]);
    expect(correctionRows(detail(), () => "new").map((row) => [row.pointsA, row.pointsB])).toEqual([[3, 0], [0, 2]]);
  });

  it("a line becomes an exchange or a deduction, or says what is wrong", () => {
    const row = { id: "x", pointsA: 0, pointsB: -1, round: 2, firstScorer: null };
    expect(correctionExchange(row)).toEqual({ exchange: { clientExchangeId: "x", kind: "DEDUCTION", leftPoints: 0, rightPoints: -1, firstScorer: null, round: 2 } });
    expect(correctionExchange({ ...row, pointsA: 1 })).toEqual({ problem: "app.control.correct.problem.deduction" });
    expect(correctionExchange({ ...row, pointsB: 0 })).toEqual({ problem: "app.control.correct.problem.empty" });
    expect(correctionExchange({ ...row, pointsB: 11 })).toEqual({ problem: "app.control.correct.problem.points" });
  });

  it("a double counts for who hit first, or for nobody", () => {
    const row = { id: "x", pointsA: 2, pointsB: 1, round: 1, firstScorer: null };
    expect(correctionTotal([row, { ...row, firstScorer: "B" }, { ...row, pointsB: 0 }, { ...row, pointsA: 0, pointsB: -1 }])).toBe("2 : 0");
  });

  it("the round only shows in matches of several rounds", () => {
    const rows = correctionRows(detail({ full }), () => "new");
    expect(correctionFormHtml(detail({ full }), rows)).not.toContain('name="round"');
    expect(correctionFormHtml(detail({ full, control: { rounds: 3 } }), rows)).toContain('name="round"');
  });
});

describe("action forms", () => {
  it("offers only the fighter who is not disqualified yet, and escapes names", () => {
    const html = actionFormHtml(detail({ control: { disqualified: { A: "MATCH", B: null } } }), "disqualify");
    expect(html).not.toContain('value="eA"');
    expect(html).toContain('value="eB" checked');
    expect(actionFormHtml(detail(), "fighter")).toContain("&lt;Cor&gt;");
  });
});

describe("refusals", () => {
  it("known reasons get their own text, the rest the message", () => {
    expect(controlRefusal({ body: { reason: "SAME_ARENA" } }, translate)).toBe("app.control.refusal.SAME_ARENA");
    expect(controlRefusal({ body: { reason: "BOUTS_STARTED" } }, translate)).toBe("events.refusal.BOUTS_STARTED");
    expect(controlRefusal(new Error("x"), translate)).toBe('app.control.failed {"message":"x"}');
  });
});

describe("running the day", () => {
  const slot = (id: string, shiftMinutes = 0) => ({ id, label: id, plannedStart: "", plannedStartTime: "09:00", durationMinutes: 60, shiftMinutes, isBreak: false, isCheckIn: false, phases: [] });
  const timeline: DayTimeline = { now: "", currentSlotId: "s1", slots: [slot("s1"), slot("s2", 15)] };
  const event: DayEvent = { id: "e1", eventName: "Cup", status: "LIVE", allowedActions: ["ARCHIVE", "FINISH", "BACK_TO_CHECK_IN"] };

  it("the next slot, or the first when none is current", () => {
    expect(nextSlotOf(timeline)?.id).toBe("s2");
    expect(nextSlotOf({ ...timeline, currentSlotId: null })?.id).toBe("s1");
    expect(nextSlotOf({ ...timeline, currentSlotId: "s2" })).toBeNull();
  });

  it("slot buttons only while live; the status steps of the day only", () => {
    const html = manageHtml({ event, timeline });
    expect(html).toContain('data-next-slot="s2"');
    expect(html).toContain('data-unshift-slot="s2"');
    expect(html).toContain("app.manage.shiftedLater");
    expect(html).not.toContain('data-transition="ARCHIVE"');
    expect(manageHtml({ event: { ...event, status: "CHECK_IN" }, timeline })).not.toContain("data-next-slot");
    expect(dayActions(event.allowedActions)).toEqual(["BACK_TO_CHECK_IN", "FINISH"]);
  });

  it("the go-live checklist: all clear, or what to look at", () => {
    const clear = { tournamentsWithoutFighters: [], unscheduledStages: [], scheduleOverrunsEnd: false, understaffedPhases: [], notCheckedIn: [] };
    expect(checklistHtml(clear)).toContain("events.goLiveChecklist.allClear");
    expect(checklistHtml({ ...clear, notCheckedIn: [{ name: "<Jan>" }] })).toContain("&lt;Jan&gt;");
  });
});
