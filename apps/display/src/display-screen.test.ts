import { isScoreboardView } from "@hema/display-domain";
import { describe, expect, it } from "vitest";
import type { ClientSnapshot } from "./display-client";
import { canvasScale, pageStyleFor, screenModel, tickValues, tokenFromPath } from "./display-screen";
import { boutDisplay, sampleData } from "./test-data";

function snapshot(patch: Partial<ClientSnapshot> = {}): ClientSnapshot {
  return { data: sampleData(), receivedAt: 1000, lastSuccess: 1000, invalid: false, ...patch };
}

describe("screen model", () => {
  it("shows invalid link on 404", () => {
    const model = screenModel(snapshot({ invalid: true }), 2000);
    expect(model.message).toBe("display.linkInvalid");
    expect(model.layout).toBeNull();
  });

  it("loads first, then says the connection is lost", () => {
    expect(screenModel(snapshot({ data: null }), 2000).message).toBe("display.loading");
    expect(screenModel(snapshot({ data: null }), 7000).message).toBe("display.connectionLost");
  });

  it("keeps the last data on screen when the connection is lost", () => {
    const model = screenModel(snapshot(), 7000);
    expect(model.lost).toBe(true);
    expect(model.message).toBeNull();
    expect(model.layout).not.toBeNull();
  });

  it("switches to the score view when the state becomes RUNNING", () => {
    const between = screenModel(snapshot(), 1500);
    expect(isScoreboardView(between.layout!)).toBe(false);
    const running = screenModel(snapshot({ data: sampleData("RUNNING"), receivedAt: 1600, lastSuccess: 1600 }), 1700);
    expect(isScoreboardView(running.layout!)).toBe(true);
    expect(running.values!.current!.fighterLeft).toBe("Anna");
  });

  it("a collection shows its first view", () => {
    const model = screenModel(snapshot(), 1500);
    expect(model.layout).toEqual(sampleData().ready[1]!.layout);
  });

  it("clock ticks between polls", () => {
    const data = sampleData("RUNNING");
    expect(tickValues(data.values, 3400).current!.display.remainingSeconds).toBe(87);
    const paused = { ...data.values, current: { ...data.values.current!, display: boutDisplay({ running: false }) } };
    expect(tickValues(paused, 3400).current!.display.remainingSeconds).toBe(90);
    const suddenDeath = { ...data.values, current: { ...data.values.current!, display: boutDisplay({ period: "SUDDEN_DEATH", remainingSeconds: 0, overtimeSeconds: 7, running: false }) } };
    expect(tickValues(suddenDeath, 2100).current!.display.overtimeSeconds).toBe(9);
    const timeout = { ...data.values, current: { ...data.values.current!, timeout: true } };
    expect(tickValues(timeout, 5000).current!.display.remainingSeconds).toBe(90);
    // The model ticks from when the data arrived.
    expect(screenModel(snapshot({ data, receivedAt: 1000, lastSuccess: 1000 }), 3000).values!.current!.display.remainingSeconds).toBe(88);
  });

  it("overlay has a transparent background", () => {
    expect(pageStyleFor("OVERLAY")).toEqual({ className: "display-page display-overlay", background: "transparent" });
    expect(pageStyleFor("HALL").background).not.toBe("transparent");
    expect(canvasScale(960, 540)).toBe(0.5);
    expect(canvasScale(3840, 1080)).toBe(1);
  });

  it("reads the token from the path", () => {
    expect(tokenFromPath("/display/abc-123")).toBe("abc-123");
    expect(tokenFromPath("/display/abc%20d/")).toBe("abc d");
    expect(tokenFromPath("/display/")).toBeNull();
    expect(tokenFromPath("/elsewhere/abc")).toBeNull();
  });
});
