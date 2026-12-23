import type { DayMatch, DayOfficial, DayPhase } from "../api-types";

/** Test fixtures for the Event-day overview mappers and screens (not used by the app). */

export function phase(overrides: Partial<DayPhase> = {}): DayPhase {
  return {
    id: "ph1",
    name: "Pools · Arena 1 · Morning",
    tournament: { id: "t1", name: "Longsword" },
    stage: { id: "s1", name: "Pools", type: "POOL" },
    arena: { id: "a1", name: "Arena 1" },
    slot: { id: "sl1", label: "Morning" },
    status: "RUNNING",
    fought: 12,
    toGo: 8,
    total: 20,
    plannedStart: "2026-12-21T09:30:00.000Z",
    plannedStartTime: "10:30",
    expectedStart: "2026-12-21T09:30:00.000Z",
    expectedStartTime: "10:30",
    expectedEnd: "2026-12-21T11:20:00.000Z",
    expectedEndTime: "12:20",
    endedTime: null,
    behindMinutes: 5,
    paceMinutes: 6,
    plannedPaceMinutes: 5,
    ...overrides,
  };
}

export function match(overrides: Partial<DayMatch> = {}): DayMatch {
  return {
    id: "m1",
    order: 1,
    fighterA: { entryId: "eA", name: "Anna" },
    fighterB: { entryId: "eB", name: "Bram" },
    status: "DONE",
    scoreA: 3,
    scoreB: 2,
    winnerEntryId: "eA",
    withdrawnEntryId: null,
    disqualifiedEntryId: null,
    mine: false,
    expectedStart: null,
    expectedStartTime: null,
    ...overrides,
  };
}

export function official(overrides: Partial<Omit<DayOfficial, "confirmation">> & { confirmation?: Partial<DayOfficial["confirmation"]> } = {}): DayOfficial {
  return {
    id: "d1",
    role: "JUDGE",
    userId: "u7",
    name: "Olaf",
    checkedIn: true,
    hasAccount: true,
    problem: null,
    proposal: null,
    ...overrides,
    confirmation: { state: "NOT_ASKED", openMinutes: null, seen: false, answeredTime: null, recordedBy: null, ...overrides.confirmation },
  };
}
