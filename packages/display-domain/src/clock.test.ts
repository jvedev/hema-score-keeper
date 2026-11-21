import { describe, expect, it } from "vitest";
import { clockFace } from "./clock.js";

describe("clockFace", () => {
  it("regular time counts down", () => {
    expect(clockFace({ period: "REGULAR", remainingSeconds: 83, overtimeSeconds: null, timeout: false })).toEqual({ text: "1:23", negative: false, red: false, label: null });
  });

  it("the break counts down, not red", () => {
    expect(clockFace({ period: "BREAK", remainingSeconds: 45, overtimeSeconds: null, timeout: false })).toEqual({ text: "0:45", negative: false, red: false, label: null });
  });

  it("sudden death shows negative time in red", () => {
    expect(clockFace({ period: "SUDDEN_DEATH", remainingSeconds: 0, overtimeSeconds: 7, timeout: false })).toEqual({ text: "−0:07", negative: true, red: true, label: null });
  });

  it("an extension counts down in red", () => {
    expect(clockFace({ period: "EXTENSION", remainingSeconds: 30, overtimeSeconds: null, timeout: false })).toEqual({ text: "0:30", negative: false, red: true, label: null });
  });

  it("a timeout shows only the label", () => {
    expect(clockFace({ period: "REGULAR", remainingSeconds: 83, overtimeSeconds: null, timeout: true })).toEqual({ text: "", negative: false, red: false, label: "TIMEOUT" });
  });
});
