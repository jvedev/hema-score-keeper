import { describe, expect, it } from "vitest";
import type { ApiEventParticipant } from "@hema/event-admin-api";
import { participantLinkUrl, participantsCsv, participantsCsvFileName, type ParticipantsCsvLabels } from "./participants-csv.js";

const labels: ParticipantsCsvLabels = {
  name: "name",
  username: "username",
  club: "club",
  status: "status",
  link: "link",
  statusLabel: (status) => ({ REGISTERED: "Registered", CONFIRMED: "Confirmed", WITHDRAWN: "Withdrawn" })[status],
};

function participant(id: string, name: string, extra: Partial<ApiEventParticipant> = {}): ApiEventParticipant {
  return {
    id,
    eventId: "evt-1",
    userId: `u-${id}`,
    user: { id: `u-${id}`, name, username: name.toLowerCase(), clubId: null },
    status: "CONFIRMED",
    isVolunteer: false,
    preferences: { JUDGE: false, JURY: false, TABLE: false, OTHER: false },
    entries: [],
    skills: { JUDGE: { self: null, assessed: null, suggestion: null }, JURY: { self: null, assessed: null, suggestion: null } },
    withdrawnAt: null,
    withdrawnBy: null,
    checkedInAt: null,
    ...extra,
  };
}

describe("participantsCsv", () => {
  it("writes a BOM, a quoted header and one quoted row per participant, withdrawn ones included", () => {
    const csv = participantsCsv(
      [
        participant("p1", "Anna", { linkCode: "abc123", user: { id: "u-p1", name: "Anna", username: "anna", clubId: "c1" } }),
        participant("p2", "Bram", { status: "WITHDRAWN", linkCode: null }),
      ],
      { linkBase: "http://localhost:5173/hema-score-keeper/competition/", clubs: new Map([["c1", "Zwaard & Schild"]]), labels },
    );
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv.slice(1).split("\r\n")).toEqual([
      '"name","username","club","status","link"',
      '"Anna","anna","Zwaard & Schild","Confirmed","http://localhost:5173/hema-score-keeper/competition/link/abc123"',
      '"Bram","bram","","Withdrawn",""',
      "",
    ]);
  });

  it("doubles quotes and keeps commas and line breaks inside the quoted field", () => {
    const csv = participantsCsv([participant("p1", 'Jan "de Zwaard", jr.')], { linkBase: "x", clubs: new Map(), labels });
    expect(csv).toContain('"Jan ""de Zwaard"", jr."');
  });

  it("falls back to the username when the person has no name", () => {
    const csv = participantsCsv([participant("p1", "", { user: { id: "u", name: "", username: "solo", clubId: null } })], {
      linkBase: "x",
      clubs: new Map(),
      labels,
    });
    expect(csv).toContain('"solo","solo"');
  });
});

describe("participantLinkUrl", () => {
  it("joins the base and the code with /link/", () => {
    expect(participantLinkUrl("https://example.org/app", "c0de")).toBe("https://example.org/app/link/c0de");
    expect(participantLinkUrl("https://example.org/app//", "c0de")).toBe("https://example.org/app/link/c0de");
  });

  it("is empty without a code", () => {
    expect(participantLinkUrl("https://example.org/app", null)).toBe("");
    expect(participantLinkUrl("https://example.org/app", undefined)).toBe("");
  });
});

describe("participantsCsvFileName", () => {
  it("makes a file name from the event name", () => {
    expect(participantsCsvFileName("HEMA Open 2026")).toBe("HEMA-Open-2026-participants.csv");
    expect(participantsCsvFileName('Cup: A/B "final"')).toBe("Cup-A-B-final-participants.csv");
    expect(participantsCsvFileName("  ")).toBe("event-participants.csv");
  });
});
