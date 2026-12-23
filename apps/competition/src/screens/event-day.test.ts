import { describe, expect, it, vi } from "vitest";
import { escapeHtml } from "../../../../packages/ui/src/utils/escape-html";
import type { DayRing } from "../api-types";
import { phase } from "../mappers/day-fixtures";

// The real @hema/ui defines custom elements, which need a browser; the builder only needs these.
vi.mock("@hema/ui", () => ({
  escapeHtml,
  currentLocale: () => "en-GB",
  qrSvg: () => "",
  t: (key: string, params?: Record<string, string | number>) => (params ? `${key} ${Object.values(params).join(",")}` : key),
}));

const { ringsHtml } = await import("./event-day");

function ring(id: string, overrides: Partial<DayRing> = {}): DayRing {
  return { id, arena: { id, name: `Arena ${id}` }, tournament: { id: "t", name: "Longsword" }, keeperToken: `token/${id}`, assigned: true, phase: phase({ status: "RUNNING" }), activeKeeper: null, ...overrides };
}

describe("rings on the Event-day page", () => {
  it("shows nothing without a ring to open", () => {
    expect(ringsHtml([])).toBe("");
  });

  it("gives the person's own ring a large button to ring mode", () => {
    const html = ringsHtml([ring("A")]);
    expect(html).toContain("ring-open");
    expect(html).toContain('/ring/token%2FA"');
    expect(html).toContain("app.eventDay.rings.open Arena A");
    expect(html).not.toContain("other-rings");
  });

  it("lists finished duties and rings of others compactly, with who keeps them", () => {
    const html = ringsHtml([
      ring("A", { phase: phase({ status: "DONE" }) }),
      ring("B", { assigned: false, activeKeeper: { userName: "<Olaf>", since: "2026-12-21T09:00:00.000Z" } }),
    ]);
    expect(html).not.toContain("ring-open");
    expect(html.match(/<li>/g)).toHaveLength(2);
    expect(html).toContain("app.eventDay.rings.keeper &lt;Olaf&gt;");
  });
});
