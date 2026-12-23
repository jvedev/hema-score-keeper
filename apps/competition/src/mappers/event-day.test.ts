import { describe, expect, it } from "vitest";
import type { EventDayEvent } from "../api-types";
import { eventDaySections, eventDaySummary, eventRoleChips, eventWhen, participantQrText } from "./event-day";
import type { Translate } from "./translate";

const translate: Translate = (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key);

function event(overrides: Partial<EventDayEvent> = {}): EventDayEvent {
  return {
    id: "e1",
    name: "Spring Open",
    date: "2026-12-19",
    startTime: "09:00",
    status: "CHECK_IN",
    venueName: null,
    participantId: null,
    fights: false,
    volunteers: false,
    isEventAdmin: false,
    roles: [],
    ringmaster: false,
    ...overrides,
  };
}

describe("event-day sections", () => {
  const OVERVIEWS = ["arenas", "timeline", "brackets"];

  it("a fighter gets My code, My matches and the overviews, all live", () => {
    const sections = eventDaySections(event({ participantId: "p1", fights: true }), translate);
    expect(sections.map((section) => [section.kind, section.later])).toEqual([
      ["my-code", false],
      ["my-matches", false],
      ["arenas", false],
      ["timeline", false],
      ["brackets", false],
    ]);
    expect(sections[0]!.title).toBe("app.eventDay.section.my-code");
    expect(sections[0]!.description).toBe("app.eventDay.section.my-code.description");
    expect(sections.every((section) => section.note === null)).toBe(true);
  });

  it("no My code without an event participant (an Event admin only); the admin gets the match-detail note", () => {
    const sections = eventDaySections(event({ isEventAdmin: true }), translate);
    expect(sections.map((section) => section.kind)).toEqual([...OVERVIEWS, "event-admin", "check-in-desk", "gear-check"]);
    const admin = sections.find((section) => section.kind === "event-admin")!;
    expect(admin.later).toBe(true);
    expect(admin.note).toBe("app.eventDay.section.matchDetailNote");
  });

  it("a ringmaster gets My duties and Ringmaster, also without the volunteer flag", () => {
    const sections = eventDaySections(event({ participantId: "p1", ringmaster: true }), translate);
    expect(sections.map((section) => section.kind)).toEqual(["my-code", "my-duties", "ringmaster", ...OVERVIEWS]);
    expect(sections.every((section) => !section.later)).toBe(true);
  });

  it("the desk sections: both for head referees and Event admins, check-in for the coordinator, live", () => {
    const kinds = (overrides: Partial<EventDayEvent>) =>
      eventDaySections(event(overrides), translate)
        .filter((section) => section.kind === "check-in-desk" || section.kind === "gear-check")
        .map((section) => [section.kind, section.later]);
    const both = [
      ["check-in-desk", false],
      ["gear-check", false],
    ];
    expect(kinds({ isEventAdmin: true })).toEqual(both);
    expect(kinds({ roles: [{ role: "HEAD_REFEREE", tournamentId: "t1", tournamentName: "Longsword" }] })).toEqual(both);
    expect(kinds({ roles: [{ role: "VOLUNTEER_COORDINATOR", tournamentId: null, tournamentName: null }] })).toEqual([["check-in-desk", false]]);
    expect(kinds({ roles: [{ role: "CHECK_IN_DESK", tournamentId: null, tournamentName: null }] })).toEqual([["check-in-desk", false]]);
    expect(kinds({ roles: [{ role: "GEAR_CHECKER", tournamentId: null, tournamentName: null }] })).toEqual([["gear-check", false]]);
    expect(kinds({ roles: [{ role: "DIRECTOR", tournamentId: null, tournamentName: null }] })).toEqual([]);
  });

  it("orders every role's section, one each; the other role sections stay for later", () => {
    const sections = eventDaySections(
      event({
        participantId: "p1",
        volunteers: true,
        isEventAdmin: true,
        roles: [
          { role: "GEAR_CHECKER", tournamentId: null, tournamentName: null },
          { role: "CHECK_IN_DESK", tournamentId: null, tournamentName: null },
          { role: "DIRECTOR", tournamentId: null, tournamentName: null },
          { role: "VOLUNTEER_COORDINATOR", tournamentId: null, tournamentName: null },
          { role: "HEAD_REFEREE", tournamentId: "t1", tournamentName: "Longsword" },
          { role: "HEAD_REFEREE", tournamentId: "t2", tournamentName: "Sabre" },
        ],
      }),
      translate,
    );
    expect(sections.map((section) => section.kind)).toEqual([
      "my-code",
      "my-duties",
      ...OVERVIEWS,
      "event-admin",
      "head-referee",
      "volunteer-coordinator",
      "director",
      "check-in-desk",
      "gear-check",
    ]);
    expect(sections.filter((section) => section.later).map((section) => section.kind)).toEqual([
      "event-admin",
      "head-referee",
      "volunteer-coordinator",
      "director",
    ]);
    expect(sections.filter((section) => section.note !== null).map((section) => section.kind)).toEqual(["event-admin", "head-referee"]);
    expect(sections.find((section) => section.kind === "head-referee")!.description).toBe(
      'app.eventDay.section.head-referee.description {"scope":"Longsword, Sabre"}',
    );
  });

  it("a head referee for the whole Event covers every tournament", () => {
    const sections = eventDaySections(
      event({
        roles: [
          { role: "HEAD_REFEREE", tournamentId: "t1", tournamentName: "Longsword" },
          { role: "HEAD_REFEREE", tournamentId: null, tournamentName: null },
        ],
      }),
      translate,
    );
    expect(sections.find((section) => section.kind === "head-referee")!.description).toBe(
      'app.eventDay.section.head-referee.description {"scope":"app.eventDay.wholeEvent"}',
    );
  });
});

describe("role chips", () => {
  it("fighter, volunteer and admin first, then the Event roles; head referee names its tournament", () => {
    const chips = eventRoleChips(
      event({
        fights: true,
        volunteers: true,
        isEventAdmin: true,
        roles: [
          { role: "CHECK_IN_DESK", tournamentId: null, tournamentName: null },
          { role: "HEAD_REFEREE", tournamentId: "t1", tournamentName: "Longsword" },
        ],
      }),
      translate,
    );
    expect(chips).toEqual([
      "app.eventDay.role.FIGHTER",
      "app.eventDay.role.VOLUNTEER",
      "app.eventDay.role.EVENT_ADMIN",
      'app.eventDay.role.HEAD_REFEREE.scoped {"scope":"Longsword"}',
      "app.eventDay.role.CHECK_IN_DESK",
    ]);
  });

  it("none for a participant who neither fights nor volunteers", () => {
    expect(eventRoleChips(event({ participantId: "p1" }), translate)).toEqual([]);
  });
});

describe("summary", () => {
  it("has the date and start time in the app's language, and the status label", () => {
    const summary = eventDaySummary(event({ fights: true }), translate, "en-GB");
    expect(summary).toEqual({
      id: "e1",
      name: "Spring Open",
      when: "Sat 19 December · 09:00",
      status: "events.status.CHECK_IN",
      chips: ["app.eventDay.role.FIGHTER"],
    });
  });

  it("no date, no when", () => {
    expect(eventWhen({ date: null, startTime: "09:00" }, "en")).toBe("");
    expect(eventWhen({ date: "2026-12-19", startTime: "" }, "nl")).toBe("za 19 december");
  });
});

it("the own QR code holds the event participant id (decision 9)", () => {
  expect(participantQrText("ep-42")).toBe("hema-ep:ep-42");
});
