import { describe, expect, it } from "vitest";
import { blendedPace, dayProgress, measuredPace, type ProgressMatchInput, type ProgressPhaseInput } from "../src/events/day-progress.js";

/**
 * The pure event-day progress computation (plan 2026-12-21 phase 4, decisions 2–6): status, fought/to go, pace,
 * ETA, ahead/behind and expected starts per scheduled phase. Times are epoch milliseconds; `at(m)` is m minutes after
 * a fixed 09:00.
 */
const BASE = Date.UTC(2026, 11, 21, 9, 0);
const at = (minutes: number) => BASE + minutes * 60_000;

function pending(id: string): ProgressMatchInput {
  return { id, done: false, void: false, running: false, startedAt: null, finishedAt: null };
}
function fought(id: string, startedAt: number | null, finishedAt: number | null): ProgressMatchInput {
  return { id, done: true, void: false, running: false, startedAt, finishedAt };
}
function running(id: string, startedAt: number): ProgressMatchInput {
  return { id, done: false, void: false, running: true, startedAt, finishedAt: null };
}
function voided(id: string): ProgressMatchInput {
  return { id, done: true, void: true, running: false, startedAt: null, finishedAt: null };
}
function phase(id: string, arenaId: string, plannedStart: number, matches: ProgressMatchInput[], plannedMatchMinutes = 5): ProgressPhaseInput {
  return { id, arenaId, plannedStart, plannedMatchMinutes, matches };
}

describe("measuredPace", () => {
  it("is the median of the intervals between finishes, the first measured from its start", () => {
    const result = measuredPace([
      fought("a", at(0), at(4)),
      fought("b", at(4), at(10)),
      fought("c", at(10), at(15)),
    ]);
    // Intervals 4, 6, 5 minutes.
    expect(result).toEqual({ minutes: 5, count: 3 });
  });

  it("skips results without a finish time, void matches, and a first match without a start", () => {
    expect(measuredPace([fought("a", null, null), voided("v"), pending("p")])).toEqual({ minutes: null, count: 0 });
    // No start for the first: only the interval between the two finishes counts.
    expect(measuredPace([fought("a", null, at(4)), fought("b", at(4), at(12))])).toEqual({ minutes: 8, count: 1 });
  });

  it("averages the two middle intervals for an even count", () => {
    expect(measuredPace([fought("a", at(0), at(4)), fought("b", at(4), at(10))]).minutes).toBe(5);
  });
});

describe("blendedPace", () => {
  it("moves from the planned pace to the measured pace over six measured matches", () => {
    expect(blendedPace(6, null, 0)).toBe(6);
    expect(blendedPace(6, 3, 0)).toBe(6);
    expect(blendedPace(6, 3, 3)).toBe(4.5);
    expect(blendedPace(6, 3, 6)).toBe(3);
    expect(blendedPace(6, 3, 10)).toBe(3);
  });
});

describe("dayProgress", () => {
  it("plans a phase that has not started from its planned start and the planned pace", () => {
    const result = dayProgress([phase("p1", "ring", at(30), [pending("a"), pending("b"), pending("c")])], at(0));
    expect(result.phases.get("p1")).toMatchObject({
      status: "NOT_STARTED",
      fought: 0,
      toGo: 3,
      total: 3,
      plannedPaceMinutes: 5,
      paceMinutes: 5,
      measuredPaceMinutes: null,
      startedAt: null,
      expectedStart: at(30),
      expectedEnd: at(45),
      endedAt: null,
      behindMinutes: 0,
    });
    expect(result.matchStarts.get("a")).toBe(at(30));
    expect(result.matchStarts.get("c")).toBe(at(40));
  });

  it("counts a phase whose planned start has passed as behind, and never expects it to start in the past", () => {
    const result = dayProgress([phase("p1", "ring", at(0), [pending("a"), pending("b")])], at(12));
    expect(result.phases.get("p1")).toMatchObject({ status: "NOT_STARTED", behindMinutes: 12, expectedStart: at(12), expectedEnd: at(22) });
  });

  it("gives a running phase fought/to go, ETA from the running match and ahead/behind against the plan", () => {
    const matches = [fought("a", at(0), at(5)), fought("b", at(5), at(11)), running("c", at(11)), pending("d"), pending("e")];
    const result = dayProgress([phase("p1", "ring", at(0), matches)], at(13));
    const progress = result.phases.get("p1")!;
    // Measured intervals 5 and 6 → median 5.5 with weight 2/6: 5 × 4/6 + 5.5 × 2/6.
    expect(progress.measuredPaceMinutes).toBe(5.5);
    expect(progress.measuredCount).toBe(2);
    expect(progress.paceMinutes).toBeCloseTo(5 + 1 / 6, 5);
    expect(progress).toMatchObject({ status: "RUNNING", fought: 2, toGo: 3, total: 5, startedAt: at(0), expectedStart: at(0) });
    // Two fought at the planned 5 minutes each: planned at 10, now 13 → 3 behind.
    expect(progress.behindMinutes).toBe(3);
    // 3 to go × pace minus the 2 minutes already fought of "c".
    const pace = progress.paceMinutes;
    expect(progress.expectedEnd).toBeCloseTo(at(13) + (3 * pace - 2) * 60_000, -1);
    expect(result.matchStarts.get("c")).toBe(at(11));
    expect(result.matchStarts.get("d")).toBeCloseTo(at(13) + (pace - 2) * 60_000, -1);
    expect(result.matchStarts.get("e")).toBeCloseTo(at(13) + (2 * pace - 2) * 60_000, -1);
    expect(result.matchStarts.has("a")).toBe(false);
  });

  it("is ahead (negative) when matches go faster than planned", () => {
    const matches = [fought("a", at(0), at(3)), fought("b", at(3), at(6)), pending("c")];
    expect(dayProgress([phase("p1", "ring", at(0), matches)], at(6)).phases.get("p1")!.behindMinutes).toBe(-4);
  });

  it("does not let a running match that runs long count below zero", () => {
    const result = dayProgress([phase("p1", "ring", at(0), [running("a", at(0)), pending("b")])], at(9));
    // "a" has used more than its share: only "b" remains.
    expect(result.phases.get("p1")!.expectedEnd).toBe(at(14));
    expect(result.matchStarts.get("b")).toBe(at(9));
  });

  it("starts a later phase on the same arena after the expected end of the one before it", () => {
    const first = phase("p1", "ring", at(0), [fought("a", at(0), at(10)), pending("b"), pending("c")]);
    const second = phase("p2", "ring", at(15), [pending("d"), pending("e")]);
    const other = phase("p3", "other", at(15), [pending("f")]);
    const result = dayProgress([first, second, other], at(10));
    const end = result.phases.get("p1")!.expectedEnd;
    expect(end).toBeGreaterThan(at(15));
    expect(result.phases.get("p2")).toMatchObject({ status: "NOT_STARTED", expectedStart: end, behindMinutes: 0 });
    expect(result.phases.get("p2")!.expectedEnd).toBe(end + 10 * 60_000);
    // Another arena is not held up.
    expect(result.phases.get("p3")!.expectedStart).toBe(at(15));
  });

  it("marks a phase done when every match is fought or void, ending at its last finish", () => {
    const matches = [fought("a", at(0), at(6)), voided("v"), fought("b", at(6), at(13))];
    const progress = dayProgress([phase("p1", "ring", at(0), matches)], at(20)).phases.get("p1")!;
    expect(progress).toMatchObject({ status: "DONE", fought: 3, toGo: 0, total: 3, endedAt: at(13), expectedEnd: at(13) });
    // Two played matches planned at 5 minutes: planned end 10, ended 13.
    expect(progress.behindMinutes).toBe(3);
  });

  it("leaves void matches out of the planned time and does not start a phase because of them", () => {
    const progress = dayProgress([phase("p1", "ring", at(0), [voided("v"), pending("a")])], at(0)).phases.get("p1")!;
    expect(progress).toMatchObject({ status: "NOT_STARTED", fought: 1, toGo: 1, expectedEnd: at(5) });
  });

  it("treats a phase without matches as not started", () => {
    expect(dayProgress([phase("p1", "ring", at(0), [])], at(0)).phases.get("p1")).toMatchObject({ status: "NOT_STARTED", total: 0, expectedEnd: at(0) });
  });

  it("knows a done phase entered outside live scoring ended, without a time (the planned end stands in for the ETA chain)", () => {
    const progress = dayProgress([phase("p1", "ring", at(0), [fought("a", null, null)])], at(30)).phases.get("p1")!;
    expect(progress).toMatchObject({ status: "DONE", endedAt: null, behindMinutes: null, expectedEnd: at(5) });
  });
});
