import type { BoutDisplay } from "@hema/competition-domain";
import { PHASE1_BLOCKS, type BlockPlacement, type DisplayValues } from "@hema/display-domain";
import { beforeEach, describe, expect, it } from "vitest";
import { setLocale, t } from "../../i18n/i18n.js";
import "./blocks.js";
import { blockFor, renderPlacement, type Translate } from "./registry.js";

const translate = t as Translate;

function display(patch: Partial<BoutDisplay> = {}): BoutDisplay {
  return {
    round: null,
    rounds: null,
    roundsWon: null,
    period: "REGULAR",
    extension: null,
    score: { left: 3, right: 1 },
    doubles: 0,
    maxDoublesReached: false,
    pointCapReached: false,
    warnings: { left: 1, right: 0 },
    remainingSeconds: 83,
    running: true,
    tone: "NORMAL",
    overtimeSeconds: null,
    ...patch,
  };
}

function values(patch: Partial<DisplayValues> = {}, current: Partial<NonNullable<DisplayValues["current"]>> = {}): DisplayValues {
  return {
    event: { name: "Open <Cup>", logos: [{ id: "l1", url: "/api/v1/logos/l1" }, { id: "l2", url: "/api/v1/logos/l2" }] },
    ring: { leftColor: "#d62828", rightColor: "#ffffff" },
    current: { label: "Bout 3", phaseLabel: "Pools · Slot 1", phaseKind: "POOL", fighterLeft: "Anna", fighterRight: "Bram", display: display(), timeout: false, ...current },
    onCall: [{ label: "Bout 4", fighterLeft: "Carla", fighterRight: "Dirk" }],
    lastResult: { fighterLeft: "Anna", fighterRight: "Bram", score: { left: 5, right: 2 } },
    schedule: [{ time: "09:00", label: "Longsword · Pools", arenaName: "Ring 1" }],
    ...patch,
  };
}

const hall = (block: string, options?: Record<string, unknown>): BlockPlacement => (options ? { block, style: "hall", options } : { block, style: "hall" });

function rendered(html: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = html;
  return host;
}

describe("display blocks", () => {
  beforeEach(() => setLocale("en"));

  it("every phase 1 block is registered with both styles", () => {
    for (const id of PHASE1_BLOCKS) {
      const block = blockFor(id);
      expect(block, id).toBeDefined();
      expect(block!.styles).toEqual(expect.arrayContaining(["hall", "overlay"]));
    }
  });

  it("renders nothing for an unregistered block", () => {
    expect(blockFor("sponsor-wall")).toBeUndefined();
    expect(renderPlacement({ block: "sponsor-wall", style: "hall" }, values(), translate)).toBe("");
  });

  it("clock shows negative overtime in red", () => {
    const html = renderPlacement(hall("clock"), values({}, { display: display({ period: "SUDDEN_DEATH", remainingSeconds: 0, overtimeSeconds: 7 }) }), translate);
    const clock = rendered(html).querySelector(".clock-time")!;
    expect(clock.textContent).toBe("−0:07");
    expect(clock.classList.contains("clock-red")).toBe(true);
  });

  it("clock counts down in regular time", () => {
    const clock = rendered(renderPlacement(hall("clock"), values(), translate)).querySelector(".clock-time")!;
    expect(clock.textContent).toBe("1:23");
    expect(clock.classList.contains("clock-red")).toBe(false);
  });

  it("clock shows Timeout without time", () => {
    const host = rendered(renderPlacement(hall("clock"), values({}, { timeout: true }), translate));
    expect(host.querySelector(".clock-time")).toBeNull();
    expect(host.querySelector(".clock-label")!.textContent).toBe("Timeout");
    setLocale("nl");
    expect(rendered(renderPlacement(hall("clock"), values({}, { timeout: true }), translate)).querySelector(".clock-label")!.textContent).toBe("Time-out");
  });

  it("banner renders each logo url", () => {
    const host = rendered(renderPlacement(hall("banner"), values(), translate));
    expect([...host.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual(["/api/v1/logos/l1", "/api/v1/logos/l2"]);
    expect(host.querySelector(".banner-name")!.textContent).toBe("Open <Cup>");
    // A banner that names its logos shows only those that still exist.
    const chosen = rendered(renderPlacement(hall("banner", { logoIds: ["gone", "l2"] }), values(), translate));
    expect([...chosen.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual(["/api/v1/logos/l2"]);
  });

  it("long names get the fit class", () => {
    const short = rendered(renderPlacement(hall("nameplate-left"), values(), translate)).querySelector(".nameplate-name")!;
    expect(short.classList.contains("fit")).toBe(false);
    const long = rendered(renderPlacement(hall("nameplate-right"), values({}, { fighterRight: "Maximiliaan van Oldenbarnevelt-Huygens" }), translate)).querySelector(".nameplate-name")!;
    expect(long.classList.contains("fit")).toBe(true);
    expect(long.getAttribute("title")).toBe("Maximiliaan van Oldenbarnevelt-Huygens");
  });

  it("nameplates and score use the ring colours with readable text", () => {
    const right = rendered(renderPlacement(hall("nameplate-right"), values(), translate)).querySelector<HTMLElement>(".blk")!;
    expect(right.style.getPropertyValue("--side")).toBe("#ffffff");
    expect(right.style.getPropertyValue("--side-text")).toBe("#0b0d10");
    const score = rendered(renderPlacement(hall("score"), values(), translate));
    expect([...score.querySelectorAll(".score-value")].map((cell) => cell.textContent)).toEqual(["3", "1"]);
  });

  it("phase names finals and shows the pool otherwise", () => {
    expect(rendered(renderPlacement(hall("phase"), values(), translate)).textContent).toContain("Pools · Slot 1");
    expect(rendered(renderPlacement(hall("phase"), values({}, { phaseKind: "SEMI_FINAL" }), translate)).textContent).toContain("Semi-final");
  });

  it("blocks about the current bout render nothing without one", () => {
    for (const id of ["nameplate-left", "nameplate-right", "score", "warnings", "clock", "phase"]) {
      expect(renderPlacement(hall(id), values({ current: null }), translate), id).toBe("");
    }
  });

  it("on call, result and schedule show their values", () => {
    expect(rendered(renderPlacement(hall("on-call"), values(), translate)).textContent).toContain("Carla");
    expect(rendered(renderPlacement(hall("result"), values(), translate)).querySelector(".result-winner")!.textContent).toContain("Anna");
    expect(rendered(renderPlacement(hall("schedule"), values(), translate)).textContent).toContain("09:00");
  });

  it("overlay warnings disappear when nobody has one; hall keeps the row", () => {
    const none = values({}, { display: display({ warnings: { left: 0, right: 0 } }) });
    expect(renderPlacement({ block: "warnings", style: "overlay" }, none, translate)).toBe("");
    expect(renderPlacement(hall("warnings"), none, translate)).not.toBe("");
  });

  it("escapes every value", () => {
    const html = renderPlacement(hall("nameplate-left"), values({}, { fighterLeft: "<img src=x onerror=alert(1)>" }), translate);
    expect(rendered(html).querySelector("img")).toBeNull();
  });
});
