import type { Kysely } from "kysely";
import type { BackendDatabase, DbExecutor } from "../db.js";
import { projectDatabaseTournament } from "./database-mode.js";
import { ringIdsOfTournament } from "./ring-tournament.js";
import { broadcastToRing } from "./websocket.js";

/**
 * Brings the live bouts of these (source) tournaments up to date after a change that may have given a bracket match
 * both fighters or moved a match on the rings (a result, a withdrawal, planning a match by hand), and tells their
 * rings to reload, so the next bout is available at once while the Event is live. Runs after the change has been
 * committed, in its own transaction: when projecting fails, the change itself stands and "Refresh live bouts" (the
 * same projection) remains the way to catch up. Tournaments without a live tournament are skipped.
 */
export async function syncLiveTournaments(
  database: Kysely<BackendDatabase>,
  sourceTournamentIds: Iterable<string>,
  now: string,
): Promise<void> {
  for (const sourceTournamentId of new Set(sourceTournamentIds)) {
    const live = await database
      .selectFrom("LiveTournament")
      .select("id")
      .where("sourceTournamentId", "=", sourceTournamentId)
      .executeTakeFirst();
    if (!live) continue;
    // The rings before and after: a match may have moved to another one.
    const before = await ringIdsOfTournament(database, live.id);
    try {
      await database.transaction().execute((trx) => projectDatabaseTournament(trx, live.id, now));
    } catch {
      // Left for "Refresh live bouts"; the committed change must not fail because the projection could not run.
      continue;
    }
    for (const ringId of new Set([...before, ...(await ringIdsOfTournament(database, live.id))])) {
      broadcastToRing(ringId, JSON.stringify({ type: "reproject" }));
    }
  }
}

/** The tournament a match belongs to. */
export async function tournamentIdOfMatch(executor: DbExecutor, matchId: string): Promise<string | null> {
  const row = await executor
    .selectFrom("Match")
    .innerJoin("Round", "Round.id", "Match.roundId")
    .innerJoin("Stage", "Stage.id", "Round.stageId")
    .select("Stage.tournamentId")
    .where("Match.id", "=", matchId)
    .executeTakeFirst();
  return row?.tournamentId ?? null;
}

/** The source tournament of a live tournament. */
export async function sourceTournamentIdOfLive(executor: DbExecutor, liveTournamentId: string): Promise<string | null> {
  const row = await executor
    .selectFrom("LiveTournament")
    .select("sourceTournamentId")
    .where("id", "=", liveTournamentId)
    .executeTakeFirst();
  return row?.sourceTournamentId ?? null;
}
