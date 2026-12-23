import type { DbExecutor } from "../db.js";
import { HttpError } from "../http.js";

/**
 * A FINISHED or ARCHIVED Event is read-only (spec 2026-12-08 section 3.2): every change to it, its tournaments and
 * its live scoring is refused with 409 EVENT_READ_ONLY. Exempt: lifecycle transitions, deleting the Event, the
 * isPublic flag and the competition routes.
 */
function readOnlyError(): HttpError {
  return new HttpError(409, "This event is finished and read-only.", undefined, { reason: "EVENT_READ_ONLY" });
}

function requireWritableStatus(status: string): void {
  if (status === "FINISHED" || status === "ARCHIVED") throw readOnlyError();
}

export async function requireEventWritable(executor: DbExecutor, eventId: string): Promise<void> {
  const event = await executor.selectFrom("Event").select("status").where("id", "=", eventId).executeTakeFirst();
  if (!event) throw new HttpError(404, `Event "${eventId}" not found.`);
  requireWritableStatus(event.status);
}

export async function requireTournamentWritable(executor: DbExecutor, tournamentId: string): Promise<void> {
  const row = await executor
    .selectFrom("Tournament")
    .innerJoin("Event", "Event.id", "Tournament.eventId")
    .select("Event.status as status")
    .where("Tournament.id", "=", tournamentId)
    .executeTakeFirst();
  if (!row) throw new HttpError(404, "Tournament not found.");
  requireWritableStatus(row.status);
}

export async function requireLiveTournamentWritable(executor: DbExecutor, liveTournamentId: string): Promise<void> {
  const row = await executor
    .selectFrom("LiveTournament")
    .innerJoin("Tournament", "Tournament.id", "LiveTournament.sourceTournamentId")
    .innerJoin("Event", "Event.id", "Tournament.eventId")
    .select("Event.status as status")
    .where("LiveTournament.id", "=", liveTournamentId)
    .executeTakeFirst();
  if (!row) throw new HttpError(404, "Live tournament not found.");
  requireWritableStatus(row.status);
}

/**
 * Refuses (409 FIGHTER_WITHDRAWN) starting, scoring or finishing a live bout whose fighter withdrew from the Event
 * before it was fought (plan 2026-12-09 decision 1): the bout is void or decided by walkover.
 */
export function requireBoutNotWithdrawn(bout: { withdrawnSide: "LEFT" | "RIGHT" | null }): void {
  if (bout.withdrawnSide !== null) {
    throw new HttpError(409, "A fighter of this bout has withdrawn from the event.", undefined, { reason: "FIGHTER_WITHDRAWN" });
  }
}

/**
 * Refuses (409 FIGHTER_WITHDRAWN) writing a result into a match touched by a withdrawal (plan 2026-12-09 decision 1):
 * it carries the withdrawal mark (void, walkover or a final place to be replaced), a gold final waits for the bronze
 * winner, or a fighter in it has withdrawn from the Event.
 */
export async function requireMatchNotWithdrawn(executor: DbExecutor, matchId: string): Promise<void> {
  const match = await executor
    .selectFrom("Match")
    .select(["entryAId", "entryBId", "withdrawnEntryId", "awaitsBronzeWinner"])
    .where("id", "=", matchId)
    .executeTakeFirstOrThrow();
  const entryIds = [match.entryAId, match.entryBId].filter((id): id is string => id !== null);
  const withdrawnFighter =
    entryIds.length > 0 &&
    (await executor
      .selectFrom("Entry")
      .innerJoin("EventParticipant", "EventParticipant.id", "Entry.eventParticipantId")
      .select("Entry.id")
      .where("Entry.id", "in", entryIds)
      .where((eb) => eb.or([eb("EventParticipant.status", "=", "WITHDRAWN"), eb("Entry.disqualifiedAt", "is not", null)]))
      .executeTakeFirst()) !== undefined;
  // The mark stays on a final after a replacement as a record; it only blocks while it names a fighter still in the match.
  const markedFighterInMatch = match.withdrawnEntryId !== null && entryIds.includes(match.withdrawnEntryId);
  if (markedFighterInMatch || match.awaitsBronzeWinner === 1 || withdrawnFighter) {
    throw new HttpError(409, "A fighter of this match has withdrawn from the event.", undefined, { reason: "FIGHTER_WITHDRAWN" });
  }
}

/**
 * Refuses (409 ALREADY_FOUGHT) when any of these matches has started: a result, a winner or exchanges on the match,
 * or a live bout of it that is running, done or has exchanges (spec 2026-12-08 section 3.2: while LIVE, nothing that
 * was already fought changes). The same notion as `loadEventFacts`' `boutsStarted`, per match.
 */
export async function requireMatchesNotStarted(executor: DbExecutor, matchIds: string[]): Promise<void> {
  if (matchIds.length === 0) return;
  const matches = await executor.selectFrom("Match").select(["id", "scoreA", "scoreB", "winnerEntryId"]).where("id", "in", matchIds).execute();
  let started = matches.some((match) => match.scoreA !== null || match.scoreB !== null || match.winnerEntryId !== null);
  if (!started) {
    started = (await executor.selectFrom("Exchange").select("id").where("matchId", "in", matchIds).executeTakeFirst()) !== undefined;
  }
  if (!started) {
    const bouts = await executor.selectFrom("LiveBout").select(["id", "status"]).where("sourceMatchId", "in", matchIds).execute();
    started = bouts.some((bout) => bout.status !== "PENDING");
    if (!started && bouts.length > 0) {
      started = (await executor.selectFrom("LiveExchange").select("id").where("boutId", "in", bouts.map((bout) => bout.id)).executeTakeFirst()) !== undefined;
    }
  }
  if (started) {
    throw new HttpError(409, "A match here has already been fought; it can no longer change.", undefined, { reason: "ALREADY_FOUGHT" });
  }
}

export async function matchIdsOfEntry(executor: DbExecutor, entryId: string): Promise<string[]> {
  const rows = await executor.selectFrom("Match").select("id")
    .where((eb) => eb.or([eb("entryAId", "=", entryId), eb("entryBId", "=", entryId)]))
    .execute();
  return rows.map((row) => row.id);
}

export async function matchIdsOfPhase(executor: DbExecutor, scheduledPhaseId: string): Promise<string[]> {
  const rows = await executor.selectFrom("ScheduledMatch").select("matchId").where("scheduledPhaseId", "=", scheduledPhaseId).execute();
  return rows.map((row) => row.matchId);
}

export async function matchIdsOfTournament(executor: DbExecutor, tournamentId: string): Promise<string[]> {
  const rows = await executor.selectFrom("Match")
    .innerJoin("Round", "Round.id", "Match.roundId")
    .innerJoin("Stage", "Stage.id", "Round.stageId")
    .select("Match.id as id")
    .where("Stage.tournamentId", "=", tournamentId)
    .execute();
  return rows.map((row) => row.id);
}

/**
 * Refuses (409 EVENT_LIVE) moving a tournament into or out of a LIVE Event: live scoring is switched per Event
 * (spec 2026-12-08 section 3.3), so a tournament may not change Events while either one is live.
 */
export function requireNotLiveForMove(sourceStatus: string, targetStatus: string): void {
  if (sourceStatus === "LIVE" || targetStatus === "LIVE") {
    throw new HttpError(409, "A tournament cannot move into or out of a live event.", undefined, { reason: "EVENT_LIVE" });
  }
}

export async function matchIdsOfStage(executor: DbExecutor, stageId: string): Promise<string[]> {
  const rows = await executor.selectFrom("Match").innerJoin("Round", "Round.id", "Match.roundId").select("Match.id as id").where("Round.stageId", "=", stageId).execute();
  return rows.map((row) => row.id);
}
