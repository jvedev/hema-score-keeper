import { describe, expect, it, vi } from "vitest";
import { escapeHtml } from "../../../../packages/ui/src/utils/escape-html";
import type { Desk } from "../api-types";
import { person, tile } from "../mappers/desk-fixtures";

// The real @hema/ui defines custom elements, which need a browser; the builders only need these.
vi.mock("@hema/ui", () => ({
  escapeHtml,
  currentLocale: () => "en-GB",
  t: (key: string, params?: Record<string, string | number>) => (params ? `${key} ${JSON.stringify(params)}` : key),
}));

const screen = await import("./desk");
// The mocked t() puts its params in as JSON; the builders escape its quotes. Read them back as plain quotes.
const plain =
  <A extends unknown[]>(build: (...args: A) => string) =>
  (...args: A): string =>
    build(...args).replaceAll("&quot;", '"');
const deskHeadHtml = plain(screen.deskHeadHtml);
const deskFiltersHtml = plain(screen.deskFiltersHtml);
const deskListHtml = plain(screen.deskListHtml);
const personHtml = plain(screen.personHtml);
const doorFormHtml = plain(screen.doorFormHtml);
const peopleResultsHtml = plain(screen.peopleResultsHtml);

function desk(overrides: Partial<Desk> = {}): Desk {
  return {
    event: { id: "e1", name: "Spring Open", status: "CHECK_IN", doorAddsAllowed: true, protectionCheckMode: "EVENT" },
    open: true,
    rights: { checkIn: true, checks: true, addAtDoor: true },
    counts: { checkedIn: 0, total: 0, checksOpen: 0 },
    doorTournaments: [{ id: "t1", name: "Longsword" }],
    participants: [
      person({ id: "p1", name: "Anna", club: { id: "c1", name: "Nord" }, isVolunteer: true, tiles: [tile()] }),
      person({ id: "p2", name: "Bram", checkedInAt: "2026-12-21T09:05:00.000Z", tiles: [tile({ state: "PASSED" })] }),
    ],
    ...overrides,
  };
}

describe("desk head", () => {
  it("title per mode, counts from the participants, door and scan actions", () => {
    const html = deskHeadHtml(desk(), "check-in", true);
    expect(html).toContain("app.desk.mode.check-in");
    expect(html).toContain("Spring Open");
    expect(html).toContain('app.desk.counts.checkedIn {"checkedIn":1,"total":2} · app.desk.counts.checksOpen {"count":1}');
    expect(html).toContain("data-door");
    expect(html).toContain("data-scan");
    expect(html).not.toContain("app.desk.closed");
  });

  it("no scan without BarcodeDetector, no door add without the switch or right, closed notice", () => {
    const html = deskHeadHtml(desk({ open: false }), "checks", false);
    expect(html).toContain("app.desk.mode.checks");
    expect(html).toContain("app.desk.closed");
    expect(html).not.toContain("data-scan");
    expect(html).not.toContain("data-door");
    expect(deskHeadHtml(desk({ rights: { checkIn: true, checks: true, addAtDoor: false } }), "check-in", false)).not.toContain("data-door");
  });

  it("checks mode says when no checks are set up", () => {
    const none = desk({ participants: [person()] });
    expect(deskHeadHtml(none, "checks", false)).toContain("app.desk.checks.noneSetUp");
    expect(deskHeadHtml(none, "check-in", false)).not.toContain("checksOpen");
  });
});

describe("desk list", () => {
  it("filter chips with counts; the current one pressed unless searching", () => {
    const html = deskFiltersHtml(desk(), "not-checked-in", false);
    expect(html).toContain('data-filter="not-checked-in" aria-pressed="true"');
    expect(html).toContain('data-filter="checks-open" aria-pressed="false"');
    expect(deskFiltersHtml(desk(), "not-checked-in", true)).toContain("app.desk.searchAll");
    expect(deskFiltersHtml(desk(), "not-checked-in", true)).not.toContain('aria-pressed="true"');
  });

  it("check-in mode: a Check in button for who is not in, the time for who is", () => {
    const html = deskListHtml(desk(), "all", "", "check-in");
    expect(html).toContain('data-quick-check-in="p1"');
    expect(html).not.toContain('data-quick-check-in="p2"');
    expect(html).toContain("app.desk.checkedInAt");
    expect(html).toContain("Nord · Longsword");
    expect(html).toContain("app.desk.volunteer");
    expect(html).toContain('data-person="p1"');
  });

  it("checks mode and no check-in right: no quick button", () => {
    expect(deskListHtml(desk(), "all", "", "checks")).not.toContain("data-quick-check-in");
    expect(deskListHtml(desk({ rights: { checkIn: false, checks: true, addAtDoor: false } }), "all", "", "check-in")).not.toContain(
      "data-quick-check-in",
    );
  });

  it("empty list and no match", () => {
    expect(deskListHtml(desk({ participants: [] }), "all", "", "check-in")).toContain("app.desk.empty");
    expect(deskListHtml(desk(), "all", "zz", "check-in")).toContain('app.desk.noMatch {"query":"zz"}');
  });

  it("escapes names", () => {
    expect(deskListHtml(desk({ participants: [person({ name: "<img src=x>" })] }), "all", "", "check-in")).not.toContain("<img");
  });
});

describe("person", () => {
  const weapon = tile({ kind: "WEAPON", tournamentId: "t1", weaponId: "w1", weaponName: "Buckler", state: "FAILED", note: "bent" });

  it("Check in button and tappable tiles; a red tile gets a note field", () => {
    const data = desk({ participants: [person({ tiles: [tile(), weapon] })] });
    const html = personHtml(data, data.participants[0]!, "check-in", null);
    expect(html).toContain("data-check-in");
    expect(html).toContain('data-tile="PROTECTION||"');
    expect(html).toContain('data-tile="WEAPON|t1|w1" data-state="FAILED"');
    expect(html).toContain('data-save-note="WEAPON|t1|w1"');
    expect(html).toContain(">bent</textarea>");
    expect(html.indexOf("desk-check-in-block")).toBeLessThan(html.indexOf("desk-checks"));
  });

  it("checks mode puts the tiles first; checked in shows Undo and who", () => {
    const data = desk({ participants: [person({ checkedInAt: "2026-12-21T09:05:00.000Z", checkedInBy: { id: "u9", name: "Kim" }, tiles: [tile()] })] });
    const html = personHtml(data, data.participants[0]!, "checks", null);
    expect(html.indexOf("desk-checks")).toBeLessThan(html.indexOf("desk-check-in-block"));
    expect(html).toContain("data-undo-check-in");
    expect(html).toContain('"name":"Kim"');
  });

  it("tiles outside the user's tournaments are not tappable; no rights, no buttons", () => {
    const data = desk({ participants: [person({ tiles: [tile(), tile({ kind: "WEAPON", weaponId: "w2", weaponName: "Sabre", editable: false })] })] });
    const html = personHtml(data, data.participants[0]!, "checks", null);
    expect(html).toContain("data-readonly");
    expect(html).toContain("app.desk.checks.someReadOnly");
    const gearOnly = desk({ rights: { checkIn: false, checks: true, addAtDoor: false }, participants: [person({ tiles: [tile()] })] });
    expect(personHtml(gearOnly, gearOnly.participants[0]!, "checks", null)).not.toContain("data-check-in");
    const deskOnly = desk({ rights: { checkIn: true, checks: false, addAtDoor: true } });
    expect(personHtml(deskOnly, deskOnly.participants[0]!, "check-in", null)).not.toContain("data-tile");
  });

  it("closed desk or withdrawn person: nothing to tap", () => {
    const closed = desk({ open: false });
    const html = personHtml(closed, closed.participants[0]!, "check-in", null);
    expect(html).not.toContain("data-check-in");
    expect(html).not.toContain("data-tile=");
    const withdrawn = desk({ participants: [person({ status: "WITHDRAWN", tiles: [tile()] })] });
    expect(personHtml(withdrawn, withdrawn.participants[0]!, "check-in", null)).toContain("app.desk.withdrawn");
    expect(personHtml(withdrawn, withdrawn.participants[0]!, "check-in", null)).not.toContain("data-check-in");
  });

  it("after a door add: added line and the linking link with Copy, no QR", () => {
    const data = desk();
    const html = personHtml(data, data.participants[1]!, "check-in", "https://host/app/link/ABC");
    expect(html).toContain('app.desk.door.added {"name":"Bram"}');
    expect(html).toContain('value="https://host/app/link/ABC"');
    expect(html).toContain("data-copy");
    expect(html).toContain("app.desk.door.linkHint");
    expect(html).not.toContain("<svg");
  });

  it("a volunteer who does not fight", () => {
    const data = desk({ participants: [person({ tournaments: [], isVolunteer: true })] });
    expect(personHtml(data, data.participants[0]!, "check-in", null)).toContain("app.desk.person.noTournaments");
  });
});

describe("door form", () => {
  it("tournaments open for door adds, volunteer, optional club", () => {
    const html = doorFormHtml(desk(), [{ id: "c1", name: "Nord", slug: "nord", area: null, countryCode: null }]);
    expect(html).toContain('name="tournamentIds" value="t1"');
    expect(html).toContain('name="isVolunteer"');
    expect(html).toContain('<option value="c1">Nord</option>');
    expect(html).toContain('name="people"');
    expect(doorFormHtml(desk(), null)).not.toContain('name="clubId"');
  });

  it("without open tournaments: volunteers only", () => {
    const html = doorFormHtml(desk({ doorTournaments: [] }), null);
    expect(html).toContain("app.desk.door.noTournaments");
    expect(html).not.toContain("tournamentIds");
  });

  it("people search results to pick", () => {
    const html = peopleResultsHtml([{ userId: "u7", name: "Eva", username: "eva", clubName: "Nord" }]);
    expect(html).toContain('data-pick-user="u7"');
    expect(html).toContain("eva · Nord");
    expect(peopleResultsHtml([])).toContain("app.desk.door.searchNone");
  });
});
