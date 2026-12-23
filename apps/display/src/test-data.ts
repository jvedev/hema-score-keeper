import type { BoutDisplay } from "@hema/competition-domain";
import { DEFAULTS, type DisplayData, type RingState } from "@hema/display-domain";

/** Test data: what the backend answers for a hall screen. */
export function boutDisplay(patch: Partial<BoutDisplay> = {}): BoutDisplay {
  return {
    round: null,
    rounds: null,
    roundsWon: null,
    period: "REGULAR",
    extension: null,
    score: { left: 2, right: 1 },
    doubles: 0,
    maxDoublesReached: false,
    pointCapReached: false,
    warnings: { left: 0, right: 0 },
    remainingSeconds: 90,
    running: true,
    tone: "NORMAL",
    overtimeSeconds: null,
    ...patch,
  };
}

export function sampleData(state: RingState = "BETWEEN", patch: Partial<DisplayData> = {}): DisplayData {
  const onCall = { id: "v-on-call", name: "On call", layout: DEFAULTS.views["on-call"]!.layout };
  const scoreboard = { id: "v-scoreboard", name: "Scoreboard", layout: DEFAULTS.views.scoreboard!.layout };
  const running = state === "RUNNING" || state === "TIMEOUT";
  return {
    serverTime: "2026-11-21T10:00:00.000Z",
    screen: { id: "s1", name: "Ring 1 board", kind: "HALL", arenaName: "Ring 1", settings: {} },
    state,
    content: running ? { type: "VIEW", view: scoreboard } : { type: "COLLECTION", items: [{ view: onCall, seconds: 20 }] },
    ready: [scoreboard, onCall].map((view) => ({ id: view.id, layout: view.layout })),
    values: {
      event: { name: "Cup", logos: [] },
      ring: { leftColor: "#d62828", rightColor: "#2f7dfa" },
      current: running
        ? { label: "1", phaseLabel: "Pools", phaseKind: "POOL", fighterLeft: "Anna", fighterRight: "Bram", display: boutDisplay(), timeout: state === "TIMEOUT" }
        : null,
      onCall: [{ label: "2", fighterLeft: "Carla", fighterRight: "Dirk" }],
      lastResult: null,
      schedule: null,
      overview: null,
    },
    ...patch,
  };
}
