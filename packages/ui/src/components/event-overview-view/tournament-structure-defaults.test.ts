import { describe, expect, it } from "vitest";
import type { ApiStage, ApiTournament } from "@hema/event-admin-api";
import { DEFAULT_STRUCTURE_CHOICE, previousTournament, structureChoiceFrom } from "./tournament-structure-defaults.js";

const stage = (type: ApiStage["type"], extra: Partial<ApiStage> = {}): ApiStage => ({
  id: `${type}-id`,
  tournamentId: "t",
  type,
  name: null,
  ruleset: null,
  minPoolSize: null,
  maxPoolSize: null,
  preferredPoolSize: null,
  eliminationParticipantCount: null,
  timeBetweenMatchesMinutes: 2,
  seeding: null,
  pairing: null,
  bronzeMatch: null,
  separateFinalStages: null,
  rounds: [],
  arenas: [],
  officials: [],
  ...extra,
});

const tournament = (order: number, stages: ApiStage[]) => ({ id: `t${order}`, order, stages }) as unknown as ApiTournament;

describe("structureChoiceFrom", () => {
  it("uses the spec defaults for an Event's first tournament", () => {
    expect(structureChoiceFrom(undefined)).toEqual({
      structure: "POOLS_ELIMINATION_FINALS",
      eliminationParticipantCount: 16,
      bronzeMatch: true,
      separateFinalStages: true,
    });
    expect(DEFAULT_STRUCTURE_CHOICE.eliminationParticipantCount).toBe(16);
  });

  it("copies pools then elimination with its count and finals choices", () => {
    const previous = tournament(1, [stage("POOL"), stage("ELIMINATION", { eliminationParticipantCount: 8, bronzeMatch: false, separateFinalStages: false })]);
    expect(structureChoiceFrom(previous)).toEqual({
      structure: "POOLS_ELIMINATION",
      eliminationParticipantCount: 8,
      bronzeMatch: false,
      separateFinalStages: false,
    });
  });

  it("recognises pools then finals and pools then semi-finals", () => {
    const finals = structureChoiceFrom(tournament(1, [
      stage("POOL"),
      stage("FINAL", { bronzeMatch: true, separateFinalStages: true }),
      stage("BRONZE_FINAL"),
    ]));
    expect(finals).toEqual({
      structure: "POOLS_FINALS",
      eliminationParticipantCount: null,
      bronzeMatch: true,
      separateFinalStages: true,
    });
    const semiFinals = structureChoiceFrom(tournament(1, [
      stage("POOL"),
      stage("SEMI_FINAL", { bronzeMatch: false, separateFinalStages: true }),
      stage("FINAL"),
    ]));
    expect(semiFinals).toEqual({
      structure: "POOLS_SEMI_FINALS",
      eliminationParticipantCount: null,
      bronzeMatch: false,
      separateFinalStages: true,
    });
  });

  it("recognises pools only and elimination only", () => {
    expect(structureChoiceFrom(tournament(1, [stage("POOL")])).structure).toBe("POOLS_ONLY");
    expect(structureChoiceFrom(tournament(1, [stage("ELIMINATION", { separateFinalStages: true }), stage("FINAL")])).structure).toBe("ELIMINATION_ONLY");
  });

  it("picks the tournament with the highest order as the previous one", () => {
    expect(previousTournament([tournament(1, []), tournament(3, []), tournament(2, [])])?.order).toBe(3);
    expect(previousTournament([])).toBeUndefined();
    const [first, second] = [tournament(0, []), { ...tournament(0, []), id: "later" } as ApiTournament];
    expect(previousTournament([first!, second!])?.id).toBe("later");
  });
});
