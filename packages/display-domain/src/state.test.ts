import { describe, expect, it } from "vitest";
import { DEFAULTS } from "./defaults.js";
import { contentFor, RING_STATES } from "./state.js";
import { isScoreboardView, SCREEN_KINDS, viewProblems } from "./views.js";

describe("DEFAULTS", () => {
  it("DEFAULTS has a rule for every state and both kinds", () => {
    for (const kind of SCREEN_KINDS) {
      for (const state of RING_STATES) expect(DEFAULTS.rules[kind][state], `${kind} ${state}`).toBeDefined();
    }
  });

  it("every default rule points to an existing template", () => {
    for (const kind of SCREEN_KINDS) {
      for (const state of RING_STATES) {
        const ref = DEFAULTS.rules[kind][state];
        const templates = ref.type === "VIEW" ? DEFAULTS.views : DEFAULTS.collections;
        expect(templates[ref.key], `${kind} ${state} → ${ref.key}`).toBeDefined();
      }
    }
    for (const collection of Object.values(DEFAULTS.collections)) {
      for (const item of collection.items) expect(DEFAULTS.views[item.view]).toBeDefined();
    }
  });

  it("no default collection contains a scoreboard view", () => {
    for (const collection of Object.values(DEFAULTS.collections)) {
      for (const item of collection.items) expect(isScoreboardView(DEFAULTS.views[item.view]!.layout)).toBe(false);
    }
  });

  it("every default view is valid for its kind", () => {
    for (const [key, view] of Object.entries(DEFAULTS.views)) expect(viewProblems(view.layout, view.kind), key).toEqual([]);
  });
});

describe("contentFor", () => {
  it("contentFor falls back per state", () => {
    const fallback = DEFAULTS.rules.HALL;
    const own = { type: "VIEW" as const, key: "mine" };
    expect(contentFor({ RUNNING: own }, "RUNNING", fallback)).toEqual(own);
    expect(contentFor({ RUNNING: own }, "IDLE", fallback)).toEqual(fallback.IDLE);
  });
});
