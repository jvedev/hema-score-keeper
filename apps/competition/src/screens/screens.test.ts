import { describe, expect, it, vi } from "vitest";
import { escapeHtml } from "../../../../packages/ui/src/utils/escape-html";
import type { ControlScreen, ScreenControl } from "../api-types";

vi.mock("@hema/ui", () => ({
  escapeHtml,
  currentLocale: () => "en-GB",
  qrSvg: () => "",
  t: (key: string, params?: Record<string, string | number>) => (params ? `${key} ${JSON.stringify(params)}` : key),
}));

const { layoutName, parseChoice, resultText, screensHtml, severalHtml } = await import("./screens");
const plain = (html: string) => html.replaceAll("&quot;", '"');

function screen(overrides: Partial<ControlScreen> = {}): ControlScreen {
  return {
    id: "s1", name: "OBS <1>", kind: "OVERLAY", arena: { id: "a1", name: "Arena A" }, connected: true, lastSeenAt: null, state: "BETWEEN", current: null,
    mode: "AUTOMATIC", showing: { name: "Live bars", templateKey: "live-bars" }, chosen: null, canChoose: true, ...overrides,
  };
}
const hall = (overrides: Partial<ControlScreen> = {}) => screen({ id: "s2", name: "Hall", kind: "HALL", showing: { name: "Mine", templateKey: null }, ...overrides });
const control = (...screens: ControlScreen[]): ScreenControl => ({
  screens,
  views: [{ id: "v1", name: "Scoreboard", templateKey: "scoreboard", kind: "HALL" }, { id: "v2", name: "My bar", templateKey: null, kind: "OVERLAY" }],
});

describe("director panel", () => {
  it("an overlay has live, overview, another layout and automatic", () => {
    const html = screensHtml(control(screen()));
    expect(html).toContain("OBS &lt;1&gt;");
    expect(html).toContain('data-mode="LIVE" aria-pressed="false"');
    expect(html).toContain('data-mode="OVERVIEW" aria-pressed="false"');
    expect(html).toContain('data-other="s1"');
    expect(html).toContain('data-mode="AUTOMATIC" aria-pressed="true"');
    expect(html).not.toContain("data-several");
  });

  it("overview pressed again goes back to live on an overlay, to automatic in the hall", () => {
    const chosen = { at: "2026-12-23T10:00:00.000Z", byName: "Dora" };
    const overlay = screensHtml(control(screen({ mode: "OVERVIEW", chosen })));
    expect(overlay).toContain('data-mode="LIVE" aria-pressed="true">app.screens.hideOverview');
    expect(plain(overlay)).toContain('app.screens.chosenBy {"name":"Dora"}');
    expect(screensHtml(control(hall({ mode: "OVERVIEW", chosen })))).toContain('data-mode="AUTOMATIC" aria-pressed="true">app.screens.hideOverview');
  });

  it("a hall screen has no live button and nothing to choose while a match runs, except automatic", () => {
    const html = screensHtml(control(hall({ state: "RUNNING", current: { fighterLeft: "Anna", fighterRight: "Bram" }, canChoose: false })));
    expect(html).not.toContain('data-mode="LIVE"');
    expect(html).toContain("Anna – Bram");
    expect(html).toContain("app.screens.matchWins");
    expect(html.match(/ disabled>/g)).toHaveLength(2);
    expect(html).toContain('data-mode="AUTOMATIC" aria-pressed="true">');
  });

  it("offers several screens at once from two screens on", () => {
    const data = control(screen(), hall());
    expect(screensHtml(data)).toContain("data-several");
    expect(screensHtml(data)).toContain("data-all-automatic disabled");
    expect(screensHtml(control(screen({ mode: "LIVE" }), hall()))).not.toContain("data-all-automatic disabled");
    const dialog = severalHtml(data);
    expect(dialog).toContain('value="VIEW:v1" data-kind="HALL"');
    expect(dialog).toContain('value="LIVE" data-kind="OVERLAY"');
    expect(dialog.match(/type="checkbox"/g)).toHaveLength(2);
  });

  it("names layouts, reads choices and says which screens were left alone", () => {
    expect(layoutName({ name: "Scoreboard", templateKey: "scoreboard" })).toBe("app.screens.layout.scoreboard");
    expect(layoutName({ name: "Mine", templateKey: null })).toBe("Mine");
    expect(parseChoice("VIEW:v1")).toEqual({ mode: "VIEW", viewId: "v1" });
    expect(parseChoice("LIVE")).toEqual({ mode: "LIVE" });
    expect(resultText({ skipped: [] })).toBe("app.screens.done");
    expect(resultText({ skipped: [{ id: "s2", name: "Hall", reason: "BOUT_RUNNING" }] })).toBe('app.screens.skipped {"screens":"Hall (app.screens.skipped.BOUT_RUNNING)"}');
  });

  it("says so when there are no screens", () => {
    expect(screensHtml(control())).toContain("app.screens.empty");
  });
});
