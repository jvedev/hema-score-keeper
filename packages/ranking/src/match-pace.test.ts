import { describe, expect, it } from "vitest";
import { plannedMatchMinutes } from "./match-pace.js";

describe("plannedMatchMinutes", () => {
  it("rounds the maximum duration up to whole minutes and adds the time between matches", () => {
    expect(plannedMatchMinutes(150, 2)).toBe(5);
    expect(plannedMatchMinutes(180, 3)).toBe(6);
  });

  it("uses 180 seconds and 2 minutes when nothing is set, and at least one minute per match", () => {
    expect(plannedMatchMinutes(null, undefined)).toBe(5);
    expect(plannedMatchMinutes(10, 0)).toBe(1);
  });
});
