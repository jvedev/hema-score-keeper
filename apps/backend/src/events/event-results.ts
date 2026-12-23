import { finalRanking, groupPools, poolMatchFinished, poolStandings, SEEDING_RULES } from "@hema/ranking";
import type { DbExecutor } from "../db.js";
import type { DayMatch, DayModel } from "./day-overview.js";
import { apiMatch, bracketView, standingsOf, type ApiDayBracket, type ApiDayMatch, type ApiDayStanding } from "./day-overview-routes.js";
import type { PhaseStatus } from "./day-progress.js";

/**
 * The results of an Event per tournament (plan 2026-12-23 phase 10): the final ranking, the bracket and the pools. The
 * same content for the public page and for people with a place in the Event, so it holds names and clubs of fighters
 * only and never says that somebody withdrew or was disqualified.
 */

export interface ApiRankingRow {
  place: number;
  name: string;
  club: string | null;
}

export interface ApiResultPool {
  id: string;
  arena: string;
  slot: string;
  stage: string;
  status: PhaseStatus;
  standings: Array<ApiDayStanding & { club: string | null }>;
  matches: ApiDayMatch[];
}

export interface ApiTournamentResults {
  id: string;
  name: string;
  /** The ranking so far; places that are not certain yet are missing. */
  ranking: { complete: boolean; rows: ApiRankingRow[] };
  bracket: ApiDayBracket["stages"];
  pools: ApiResultPool[];
}

export interface ApiEventResults {
  tournaments: ApiTournamentResults[];
}

/** A match as everybody may see it: without who withdrew or was disqualified, and nobody's own. */
export function openMatch(model: DayModel, match: DayMatch): ApiDayMatch {
  return { ...apiMatch(model, match, ""), withdrawnEntryId: null, disqualifiedEntryId: null };
}

interface EntryRow {
  id: string;
  tournamentId: string;
  seed: number | null;
  name: string;
  club: string | null;
  status: string;
  disqualifiedAt: string | null;
}

export async function loadEventResults(db: DbExecutor, model: DayModel): Promise<ApiEventResults> {
  const tournaments = [...model.tournaments.values()].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  if (tournaments.length === 0) return { tournaments: [] };
  const entries: EntryRow[] = await db
    .selectFrom("Entry")
    .innerJoin("EventParticipant", "EventParticipant.id", "Entry.eventParticipantId")
    .innerJoin("User", "User.id", "Entry.userId")
    .leftJoin("Club", "Club.id", "User.clubId")
    .select([
      "Entry.id as id", "Entry.tournamentId as tournamentId", "Entry.seed as seed", "Entry.disqualifiedAt as disqualifiedAt",
      "EventParticipant.status as status", "User.name as name", "Club.name as club",
    ])
    .where("Entry.tournamentId", "in", tournaments.map((tournament) => tournament.id))
    .execute();
  const entryById = new Map(entries.map((entry) => [entry.id, entry] as const));
  // Where a pool match is fought: the grouping the bracket is seeded from.
  const poolPlaces = new Map(
    (await db
      .selectFrom("Match")
      .innerJoin("Round", "Round.id", "Match.roundId")
      .innerJoin("Stage", "Stage.id", "Round.stageId")
      .innerJoin("Tournament", "Tournament.id", "Stage.tournamentId")
      .select(["Match.id as id", "Match.arenaId as arenaId", "Round.roundNumber as roundNumber"])
      .where("Tournament.eventId", "=", model.eventId)
      .where("Stage.type", "=", "POOL")
      .execute()).map((row) => [row.id, row] as const),
  );

  return {
    tournaments: tournaments.map((tournament) => {
      const matches = [...model.matches.values()].filter((match) => match.tournamentId === tournament.id);
      const own = entries.filter((entry) => entry.tournamentId === tournament.id);
      const ranking = rankingOf(model, tournament.id, matches, own, poolPlaces);
      const pools = model.phases.filter((phase) => phase.tournament.id === tournament.id && phase.stage.type === "POOL" && phase.matches.length > 0);
      return {
        id: tournament.id,
        name: tournament.name,
        ranking: {
          complete: ranking.complete,
          rows: ranking.rows.map((row) => ({ place: row.place, name: entryById.get(row.entryId)?.name ?? "", club: entryById.get(row.entryId)?.club ?? null })),
        },
        bracket: bracketView(model, tournament.id, "").stages.map((stage) => ({
          ...stage,
          rounds: stage.rounds.map((round) => ({
            ...round,
            matches: round.matches.map((match) => ({ ...match, withdrawnEntryId: null, disqualifiedEntryId: null })),
          })),
        })),
        pools: pools.map((phase) => ({
          id: phase.id,
          arena: phase.arena.name,
          slot: phase.slot.label,
          stage: phase.stage.name,
          status: model.progress.phases.get(phase.id)!.status,
          standings: (standingsOf(phase) ?? []).map((row) => ({ ...row, club: entryById.get(row.entryId)?.club ?? null })),
          matches: phase.matches.map((match) => openMatch(model, match)),
        })),
      };
    }),
  };
}

function rankingOf(
  model: DayModel,
  tournamentId: string,
  matches: readonly DayMatch[],
  entries: readonly EntryRow[],
  poolPlaces: ReadonlyMap<string, { arenaId: string | null; roundNumber: number }>,
) {
  const seedOf = new Map(entries.map((entry) => [entry.id, entry.seed] as const));
  const arenaOrder = new Map(model.arenas.map((arena) => [arena.id, arena.order] as const));
  const stages = [...model.stages.values()].filter((stage) => stage.tournamentId === tournamentId);
  const poolStages = stages
    .filter((stage) => stage.type === "POOL")
    .map((stage) => {
      const inStage = matches
        .filter((match) => match.stageId === stage.id)
        .map((match) => ({
          id: match.id,
          arenaId: poolPlaces.get(match.id)?.arenaId ?? null,
          roundNumber: poolPlaces.get(match.id)?.roundNumber ?? 0,
          entryAId: match.entryA?.id ?? null,
          entryBId: match.entryB?.id ?? null,
          winnerEntryId: match.winnerEntryId,
          scoreA: match.scoreA,
          scoreB: match.scoreB,
          withdrawn: match.withdrawnEntryId !== null,
        }));
      const pools = groupPools(inStage, arenaOrder).map((pool) => {
        const fighters = new Set(pool.matches.flatMap((match) => [match.entryAId, match.entryBId]).filter((id): id is string => id !== null));
        return { number: pool.number, standings: poolStandings([...fighters].map((entryId) => ({ entryId, seed: seedOf.get(entryId) ?? null })), pool.matches) };
      });
      return {
        // Later stages are fought in later rounds.
        round: Math.max(-1, ...inStage.map((match) => match.roundNumber)),
        finished: inStage.length > 0 && inStage.every(poolMatchFinished),
        order: SEEDING_RULES["by-pool-place"]!(pools).map((seed) => seed.entryId),
      };
    })
    .sort((a, b) => b.round - a.round);

  // Somebody who left without one fought match has nothing to be ranked on.
  const fought = new Set(
    matches
      .filter((match) => match.withdrawnEntryId === null && (match.winnerEntryId !== null || match.scoreA !== null))
      .flatMap((match) => [match.entryA?.id, match.entryB?.id]),
  );
  const gone = new Set(entries.filter((entry) => entry.status === "WITHDRAWN" || entry.disqualifiedAt !== null).map((entry) => entry.id));
  const unplaced = new Set(entries.filter((entry) => entry.disqualifiedAt !== null || (gone.has(entry.id) && !fought.has(entry.id))).map((entry) => entry.id));
  return finalRanking({
    hasBracket: stages.some((stage) => stage.type !== "POOL"),
    bracket: matches.flatMap((match) =>
      match.bracketKind === null || match.bracketRound === null
        ? []
        : [{ round: match.bracketRound, kind: match.bracketKind, entryAId: match.entryA?.id ?? null, entryBId: match.entryB?.id ?? null, winnerEntryId: match.winnerEntryId }],
    ),
    pools: poolStages,
    gone,
    unplaced,
  });
}
