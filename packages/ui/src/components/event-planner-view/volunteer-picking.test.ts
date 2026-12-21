import { describe, expect, it } from "vitest";
import type { ApiEventParticipant, ApiParticipantSkill } from "@hema/event-admin-api";
import { participantSkillLevel, pickVolunteer, volunteerCandidates, type VolunteerCandidate } from "./volunteer-picking.js";

const noPreferences = { JUDGE: false, JURY: false, TABLE: false, OTHER: false };

const candidate = (username: string, overrides: Partial<VolunteerCandidate> = {}): VolunteerCandidate => ({
  userId: `user-${username}`,
  username,
  preferences: noPreferences,
  judgeLevel: 0,
  juryLevel: 0,
  fightsInTournamentIds: [],
  ...overrides,
});

const skill = (self: number | null, assessed: number | null = null): ApiParticipantSkill => ({
  self,
  assessed: assessed === null ? null : { level: assessed, by: null, at: "2026-12-01T00:00:00.000Z" },
  suggestion: null,
});

const participant = (username: string, overrides: Partial<ApiEventParticipant> = {}): ApiEventParticipant => ({
  id: `participant-${username}`,
  eventId: "event-1",
  userId: `user-${username}`,
  user: { id: `user-${username}`, name: username, username, clubId: null },
  status: "CONFIRMED",
  isVolunteer: true,
  preferences: noPreferences,
  entries: [],
  skills: { JUDGE: skill(null), JURY: skill(null) },
  withdrawnAt: null,
  withdrawnBy: null,
  checkedInAt: null,
  ...overrides,
});

describe("volunteer picking", () => {
  it("takes the assessed level over the self-assessed level, then the self level, then 0", () => {
    expect(participantSkillLevel(skill(4, 1))).toBe(1);
    expect(participantSkillLevel(skill(4))).toBe(4);
    expect(participantSkillLevel(skill(null))).toBe(0);
  });

  it("lets an assessed level beat a higher self-assessed level", () => {
    const candidates = volunteerCandidates([
      participant("anna", { skills: { JUDGE: skill(4, 1), JURY: skill(null) } }),
      participant("bram", { skills: { JUDGE: skill(2), JURY: skill(null) } }),
    ]);
    expect(pickVolunteer(candidates, "JUDGE", () => false)?.username).toBe("bram");
  });

  it("puts a preference for the role before any level", () => {
    const candidates = [
      candidate("anna", { judgeLevel: 5 }),
      candidate("bram", { judgeLevel: 1, preferences: { ...noPreferences, JUDGE: true } }),
    ];
    expect(pickVolunteer(candidates, "JUDGE", () => false)?.username).toBe("bram");
  });

  it("maps the facilitator role to the OTHER preference", () => {
    const candidates = [
      candidate("anna", { preferences: { ...noPreferences, TABLE: true } }),
      candidate("bram", { preferences: { ...noPreferences, OTHER: true } }),
    ];
    expect(pickVolunteer(candidates, "FACILITATOR", () => false)?.username).toBe("bram");
    expect(pickVolunteer(candidates, "TABLE", () => false)?.username).toBe("anna");
  });

  it("skips blocked users and answers undefined when nobody is left", () => {
    const candidates = [candidate("anna", { juryLevel: 5 }), candidate("bram", { juryLevel: 1 })];
    expect(pickVolunteer(candidates, "JURY", (userId) => userId === "user-anna")?.username).toBe("bram");
    expect(pickVolunteer(candidates, "JURY", () => true)).toBeUndefined();
  });

  it("breaks ties by username", () => {
    const candidates = [candidate("casey", { judgeLevel: 2 }), candidate("bram", { judgeLevel: 2 })];
    expect(pickVolunteer(candidates, "JUDGE", () => false)?.username).toBe("bram");
  });

  it("lists only volunteers who have not withdrawn, with the tournaments they fight in", () => {
    const candidates = volunteerCandidates([
      participant("anna", { entries: [{ id: "entry-1", tournamentId: "t1", seed: null }] }),
      participant("bram", { isVolunteer: false }),
      participant("casey", { status: "WITHDRAWN" }),
    ]);
    expect(candidates.map((item) => item.username)).toEqual(["anna"]);
    expect(candidates[0]?.fightsInTournamentIds).toEqual(["t1"]);
  });
});
