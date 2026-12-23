import { describe, expect, it, vi } from "vitest";
import { escapeHtml } from "../../../../packages/ui/src/utils/escape-html";
import { en } from "../../../../packages/ui/src/i18n/messages/en";
import type { PublicEvent, PublicPhase, RankingRow, TournamentResults } from "../api-types";
import { match } from "../mappers/day-fixtures";
import { mapUrl, splitRanking } from "../mappers/results";
import { href, parseRoute } from "../router";

vi.mock("@hema/ui", () => ({
  escapeHtml,
  currentLocale: () => "en-GB",
  t: (key: keyof typeof en, params: Record<string, string | number> = {}) => en[key].replace(/\{(\w+)\}/g, (_match, name: string) => String(params[name])),
}));

const { publicEventHtml, resultsHtml } = await import("./results");

const row = (place: number, name = `F${place}`): RankingRow => ({ place, name, club: null });
const phase: PublicPhase = { id: "p", status: "RUNNING", fought: 1, total: 3, expectedStartTime: "09:30", expectedEndTime: "10:15", endedTime: null, behindMinutes: 0, tournament: "Longsword", stage: "Pools", arena: "Arena A" };

function tournament(overrides: Partial<TournamentResults> = {}): TournamentResults {
  return {
    id: "t", name: "Longsword", ranking: { complete: true, rows: [{ place: 1, name: "<Anna>", club: "Zwaard & Co" }, row(2)] },
    bracket: [{ id: "b", name: "Bracket", type: "ELIMINATION", rounds: [{ round: 0, matches: [{ ...match(), position: 0, kind: "MAIN" }] }] }],
    pools: [{ id: "p1", arena: "Arena A", slot: "Morning", stage: "Pools", status: "DONE", standings: [], matches: [match({ id: "m2" })] }],
    ...overrides,
  };
}

function event(overrides: Partial<PublicEvent> = {}): PublicEvent {
  return {
    id: "e", name: "Open", status: "LIVE", date: "2026-12-21", startTime: "09:00", endTime: "17:00", venueName: "Sporthal", address: "Dorpsstraat 1, Utrecht",
    arenas: [{ id: "a", name: "Arena A", phase, running: match({ status: "RUNNING" }), next: [] }], currentSlotId: "s",
    programme: [{ id: "s", label: "Morning", startTime: "09:30", isBreak: false, isCheckIn: false, phases: [phase] }],
    tournaments: [tournament()], ...overrides,
  };
}

describe("results", () => {
  it("has its own addresses", () => {
    expect(href({ name: "public-event", eventId: "e 1" }, "/app/")).toBe("/app/e/e%201");
    expect(parseRoute("/app/e/e%201", "/app/")).toEqual({ name: "public-event", eventId: "e 1" });
    expect(parseRoute("/app/events/e1/results", "/app/")).toEqual({ name: "day-results", eventId: "e1" });
  });

  it("folds a long ranking after the top, without splitting a shared place", () => {
    const shared = [1, 2, 3, 4, 5, 5, 5, 5, 9, 9, 11].map((place, index) => row(place, `F${index}`));
    expect(splitRanking(shared)).toMatchObject({ top: { length: 8 }, rest: { length: 3 } });
    expect(splitRanking([1, 2, 3, 3, 5, 5, 5, 8, 8, 10].map((place) => row(place))).top).toHaveLength(9);
    expect(splitRanking([row(1), row(2)]).rest).toEqual([]);
  });

  it("shows ranking, bracket and pools; in the Event a bracket match opens its detail", () => {
    const html = resultsHtml({ tournaments: [tournament()] }, "e");
    expect(html).toContain("Final ranking");
    expect(html).toContain("&lt;Anna&gt;");
    expect(html).toContain("Zwaard &amp; Co");
    expect(html).toContain("/events/e/matches/m1");
    expect(html).toContain("Pools · Arena A · Morning");
    const open = resultsHtml({ tournaments: [tournament({ ranking: { complete: false, rows: [row(5)] } })] }, "e");
    expect(open).toContain("Places that are certain so far.");
    expect(resultsHtml({ tournaments: [tournament({ ranking: { complete: false, rows: [] } })] }, "e")).toContain("as soon as they are certain");
  });

  it("shows the public page without links into the app", () => {
    const html = publicEventHtml(event());
    expect(html).not.toContain("data-nav");
    expect(html).toContain("09:00 to 17:00");
    expect(html).toContain("query=Sporthal%2C%20Dorpsstraat%201%2C%20Utrecht");
    expect(html.indexOf("On the arenas now")).toBeLessThan(html.indexOf("Final ranking"));
    expect(html.indexOf("Final ranking")).toBeLessThan(html.indexOf("Programme"));
  });

  it("leads with the programme before the Event, and leaves the arenas out when nothing is on", () => {
    const html = publicEventHtml(event({ status: "PLANNED" }));
    expect(html).not.toContain("On the arenas now");
    expect(html.indexOf("Programme")).toBeLessThan(html.indexOf("Final ranking"));
    expect(mapUrl({ venueName: "Hall", address: null })).toBeNull();
  });
});
