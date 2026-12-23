import { personName } from "../../person-name.js";
import type { ApiEventParticipant, ApiParticipantSkill, ParticipantPreferenceRole } from "@hema/event-admin-api";

/** The official roles the planner fills with volunteers. */
export type VolunteerRole = "JUDGE" | "JURY" | "TABLE" | "FACILITATOR";

/** A volunteer as auto-assign weighs them: their wishes, their judge and jury levels and the tournaments they fight in. */
export interface VolunteerCandidate {
  userId: string;
  name: string;
  preferences: ApiEventParticipant["preferences"];
  judgeLevel: number;
  juryLevel: number;
  fightsInTournamentIds: string[];
}

const PREFERENCE_FOR_ROLE: Record<VolunteerRole, ParticipantPreferenceRole> = {
  JUDGE: "JUDGE",
  JURY: "JURY",
  TABLE: "TABLE",
  FACILITATOR: "OTHER",
};

/** The level that counts for planning: this Event's assessed level, else the self-assessed level, else 0. */
export function participantSkillLevel(skill: ApiParticipantSkill | undefined): number {
  return skill?.assessed?.level ?? skill?.self ?? 0;
}

/** The Event's volunteers who have not withdrawn, as auto-assign candidates. */
export function volunteerCandidates(participants: readonly ApiEventParticipant[]): VolunteerCandidate[] {
  return participants
    .filter((participant) => participant.isVolunteer && participant.status !== "WITHDRAWN")
    .map((participant) => ({
      userId: participant.userId,
      name: personName(participant.user),
      preferences: participant.preferences,
      judgeLevel: participantSkillLevel(participant.skills.JUDGE),
      juryLevel: participantSkillLevel(participant.skills.JURY),
      fightsInTournamentIds: [...new Set(participant.entries.map((entry) => entry.tournamentId))],
    }));
}

function score(candidate: VolunteerCandidate, role: VolunteerRole): number {
  const preference = candidate.preferences[PREFERENCE_FOR_ROLE[role]] ? 100 : 0;
  const level = role === "JUDGE" ? candidate.judgeLevel : role === "JURY" ? candidate.juryLevel : 0;
  return preference + level;
}

/**
 * The best free volunteer for a role: a wish for the role (+100) plus the level for it, then by name.
 * `blocked` leaves out whoever cannot take the place (already on this phase, busy in this time slot, …).
 */
export function pickVolunteer(
  candidates: readonly VolunteerCandidate[],
  role: VolunteerRole,
  blocked: (userId: string) => boolean,
): VolunteerCandidate | undefined {
  return candidates
    .filter((candidate) => !blocked(candidate.userId))
    .sort((left, right) => score(right, role) - score(left, role) || left.name.localeCompare(right.name))[0];
}
