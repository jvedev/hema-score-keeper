import { describe, expect, it } from "vitest";
import { isScoreboardView, parseView, viewProblems, type ViewLayout } from "./views.js";

const full: ViewLayout = {
  version: 1,
  type: "FULL",
  regions: {
    top: [{ block: "banner", style: "hall" }],
    left: [{ block: "nameplate-left", style: "hall", size: "L" }],
    centre: [{ block: "score", style: "hall" }, { block: "warnings", style: "hall", options: { compact: true } }],
    right: [{ block: "nameplate-right", style: "hall" }],
    bottom: [{ block: "clock", style: "hall" }],
  },
};

describe("parseView", () => {
  it("parseView round-trips a FULL layout", () => {
    expect(parseView(JSON.parse(JSON.stringify(full)))).toEqual(full);
  });

  it("parseView keeps known regions of an unknown block", () => {
    const parsed = parseView({
      version: 2,
      type: "FULL",
      regions: { top: [{ block: "sponsor-wall", style: "hall", options: { speed: 3 } }], centre: [{ block: "score", style: "hall" }] },
    });
    expect(parsed.version).toBe(2);
    expect(parsed.regions.top).toEqual([{ block: "sponsor-wall", style: "hall", options: { speed: 3 } }]);
    expect(parsed.regions.centre).toEqual([{ block: "score", style: "hall" }]);
  });

  it("parseView throws on a missing type", () => {
    expect(() => parseView({ version: 1, regions: {} })).toThrow();
  });

  it("parseView throws on a placement without a block id", () => {
    expect(() => parseView({ version: 1, type: "FULL", regions: { top: [{ style: "hall" }] } })).toThrow();
  });
});

describe("viewProblems", () => {
  it("viewProblems flags a region that BARS does not have", () => {
    const layout: ViewLayout = { version: 1, type: "BARS", regions: { centre: [{ block: "score", style: "overlay" }] } };
    expect(viewProblems(layout, "OVERLAY").join(" ")).toMatch(/centre/);
  });

  it("viewProblems flags two score blocks", () => {
    const layout: ViewLayout = {
      version: 1,
      type: "FULL",
      regions: { centre: [{ block: "score", style: "hall" }], bottom: [{ block: "score", style: "hall" }] },
    };
    expect(viewProblems(layout, "HALL").length).toBeGreaterThan(0);
  });

  it("a valid layout has no problems", () => {
    expect(viewProblems(full, "HALL")).toEqual([]);
  });
});

describe("isScoreboardView", () => {
  it("isScoreboardView is true only with a score block", () => {
    expect(isScoreboardView(full)).toBe(true);
    expect(isScoreboardView({ version: 1, type: "FULL", regions: { top: [{ block: "banner", style: "hall" }] } })).toBe(false);
  });
});
