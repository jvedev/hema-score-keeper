import type { Overview, OverviewMatch, PhaseKind } from "@hema/display-domain";
import { poolStandings } from "@hema/ranking";
import type { Selectable } from "kysely";
import type { BackendDatabase, DbExecutor } from "../db.js";
import { poolNameIn, poolNamesOf } from "../live/bout-pools.js";

type LiveBoutRow = Selectable<BackendDatabase["LiveBout"]>;

/** More matches than this do not fit on a screen; a larger round shows the part around the ring's match. */
const MATCH_LIMIT = 8;
/** A round of at most this many matches leaves room for the next one. */
const SHORT_ROUND = 4;

/** What a bracket round is, counted back from the last one. */
export function bracketPhaseKind(roundsFromEnd: number): PhaseKind {
  return roundsFromEnd === 0 ? "FINAL" : roundsFromEnd === 1 ? "SEMI_FINAL" : roundsFromEnd === 2 ? "QUARTER_FINAL" : "BRACKET";
}

function matchRows(db: DbExecutor) {
  return db
    .selectFrom("Match")
    .innerJoin("Round", "Round.id", "Match.roundId")
    .leftJoin("Entry as EntryA", "EntryA.id", "Match.entryAId")
    .leftJoin("User as UserA", "UserA.id", "EntryA.userId")
    .leftJoin("Entry as EntryB", "EntryB.id", "Match.entryBId")
    .leftJoin("User as UserB", "UserB.id", "EntryB.userId")
    .leftJoin("LiveBout", "LiveBout.sourceMatchId", "Match.id")
    .select([
      "Match.id as id",
      "Match.entryAId as entryAId",
      "Match.entryBId as entryBId",
      "UserA.name as nameA",
      "UserB.name as nameB",
      "EntryA.seed as seedA",
      "EntryB.seed as seedB",
      "Match.scoreA as scoreA",
      "Match.scoreB as scoreB",
      "Match.winnerEntryId as winnerEntryId",
      "Match.withdrawnEntryId as withdrawnEntryId",
      "Match.bracketRound as bracketRound",
      "Match.bracketPosition as bracketPosition",
      "Match.bracketKind as bracketKind",
      "LiveBout.status as liveStatus",
    ]);
}

type MatchRow = Awaited<ReturnType<ReturnType<typeof matchRows>["execute"]>>[number];

function overviewMatch(row: MatchRow): OverviewMatch {
  const winner = row.winnerEntryId === null ? null : row.winnerEntryId === row.entryAId ? "left" : row.winnerEntryId === row.entryBId ? "right" : null;
  return {
    fighterLeft: row.nameA,
    fighterRight: row.nameB,
    score: row.scoreA !== null && row.scoreB !== null ? { left: row.scoreA, right: row.scoreB } : null,
    winner,
    running: row.liveStatus === "RUNNING",
  };
}

/** The part of a long round around the ring's match. */
function around(rows: MatchRow[], matchId: string): MatchRow[] {
  if (rows.length <= MATCH_LIMIT) return rows;
  const at = Math.max(0, rows.findIndex((row) => row.id === matchId));
  const from = Math.min(Math.max(0, at - MATCH_LIMIT / 2), rows.length - MATCH_LIMIT);
  return rows.slice(from, from + MATCH_LIMIT);
}

/**
 * How the tournament of `bout` stands: the standings of its pool, or the matches of its elimination round and the
 * next one (for the last round: the one before it).
 */
export async function overviewOf(db: DbExecutor, bout: LiveBoutRow): Promise<Overview | null> {
  const source = await db
    .selectFrom("Match")
    .innerJoin("Round", "Round.id", "Match.roundId")
    .innerJoin("Stage", "Stage.id", "Round.stageId")
    .innerJoin("Tournament", "Tournament.id", "Stage.tournamentId")
    .select(["Stage.id as stageId", "Stage.type as stageType", "Stage.name as stageName", "Tournament.name as tournamentName", "Match.bracketRound as bracketRound"])
    .where("Match.id", "=", bout.sourceMatchId)
    .executeTakeFirst();
  if (!source) return null;

  if (source.stageType === "POOL") {
    if (bout.scheduledPhaseId === null) return null;
    const rows = await matchRows(db).where("Round.stageId", "=", source.stageId).where("LiveBout.scheduledPhaseId", "=", bout.scheduledPhaseId).execute();
    const names = new Map<string, string>();
    const seeds = new Map<string, number | null>();
    for (const row of rows) {
      for (const [entryId, name, seed] of [[row.entryAId, row.nameA, row.seedA], [row.entryBId, row.nameB, row.seedB]] as const) {
        if (entryId === null) continue;
        names.set(entryId, name ?? "");
        seeds.set(entryId, seed);
      }
    }
    const standings = poolStandings(
      [...seeds].map(([entryId, seed]) => ({ entryId, seed })),
      rows.map((row) => ({ ...row, withdrawn: row.withdrawnEntryId !== null })),
    );
    return {
      type: "STANDINGS",
      title: `${source.tournamentName} · ${poolNameIn(await poolNamesOf(db, [bout]), bout)}`,
      rows: standings.map(({ rank, entryId, wins, ties, losses, netPoints, matchPoints }) => ({ rank, name: names.get(entryId) ?? "", wins, ties, losses, netPoints, matchPoints })),
    };
  }

  const stageName = source.stageName ?? source.stageType;
  const title = `${source.tournamentName} · ${stageName}`;
  const rows = await matchRows(db).where("Round.stageId", "=", source.stageId).orderBy("Match.bracketRound").orderBy("Match.bracketPosition").orderBy("Match.id").execute();
  if (source.bracketRound === null) {
    return { type: "MATCHES", title, groups: [{ phaseKind: "BRACKET", label: stageName, matches: around(rows, bout.sourceMatchId).map(overviewMatch) }] };
  }
  const main = rows.filter((row) => row.bracketKind !== "BRONZE");
  const last = Math.max(source.bracketRound, ...main.map((row) => row.bracketRound ?? 0));
  const inRound = (round: number) => main.filter((row) => row.bracketRound === round);
  const own = source.bracketRound;
  const rounds = own === last ? [own - 1, own] : inRound(own).length <= SHORT_ROUND ? [own, own + 1] : [own];
  const groups = rounds
    .filter((round) => round >= 0 && inRound(round).length > 0)
    .map((round) => ({ phaseKind: bracketPhaseKind(last - round), label: `${stageName} · ${round + 1}`, matches: around(inRound(round), bout.sourceMatchId).map(overviewMatch) }));
  const bronze = rows.filter((row) => row.bracketKind === "BRONZE");
  if (bronze.length > 0 && rounds.includes(last)) groups.push({ phaseKind: "BRONZE_FINAL", label: stageName, matches: bronze.map(overviewMatch) });
  return { type: "MATCHES", title, groups };
}
