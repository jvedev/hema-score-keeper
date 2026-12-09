import type { ApiTournament, TournamentStructure } from "@hema/event-admin-api";

/** What the "New tournament" dialog asks (spec 2026-12-08 section 3.5a). */
export interface TournamentStructureChoice {
  structure: TournamentStructure;
  /** null = everyone goes to the elimination. */
  eliminationParticipantCount: number | null;
  bronzeMatch: boolean;
  separateFinalStages: boolean;
}

export const DEFAULT_STRUCTURE_CHOICE: Readonly<TournamentStructureChoice> = {
  structure: "POOLS_ELIMINATION_FINALS",
  eliminationParticipantCount: 16,
  bronzeMatch: true,
  separateFinalStages: true,
};

/** The Event's previously created tournament: the one with the highest order. */
export function previousTournament(tournaments: readonly ApiTournament[]): ApiTournament | undefined {
  return [...tournaments].sort((left, right) => right.order - left.order)[0];
}

/** Prefills the dialog with the structure of `previous`, or the defaults when there is none. */
export function structureChoiceFrom(previous: ApiTournament | undefined): TournamentStructureChoice {
  if (!previous) return { ...DEFAULT_STRUCTURE_CHOICE };
  const pool = previous.stages.some((stage) => stage.type === "POOL");
  const elimination = previous.stages.find((stage) => stage.type === "ELIMINATION");
  if (!elimination) {
    return pool ? { ...DEFAULT_STRUCTURE_CHOICE, structure: "POOLS_ONLY" } : { ...DEFAULT_STRUCTURE_CHOICE };
  }
  const separateFinalStages = elimination.separateFinalStages ?? false;
  const structure: TournamentStructure = !pool ? "ELIMINATION_ONLY" : separateFinalStages ? "POOLS_ELIMINATION_FINALS" : "POOLS_ELIMINATION";
  return {
    structure,
    eliminationParticipantCount: elimination.eliminationParticipantCount,
    bronzeMatch: elimination.bronzeMatch ?? true,
    separateFinalStages,
  };
}
