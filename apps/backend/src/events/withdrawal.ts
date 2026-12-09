import type { DbExecutor } from "../db.js";
import { HttpError } from "../http.js";
import { projectDatabaseTournament, refreshLiveBoutForMatch } from "../live/database-mode.js";
import { syncStageArtifacts } from "../read-model.js";
import { placeReplacement, resolveWithdrawnPlaces, walkover } from "../tournaments/bracket-advance.js";
import { fillBracket } from "../tournaments/bracket-routes.js";

export { bestLoserFrom } from "../tournaments/bracket-advance.js";

/**
 * Withdrawal from an Event (plan 2026-12-09 decisions 1–5). Event-wide: it applies to every tournament entry and
 * volunteer duty of the person. Callers run it inside one transaction, so a refusal changes nothing.
 *
 * - A running bout of the fighter blocks it (409 BOUT_RUNNING).
 * - Places in scheduled phases that have not started (pool places and official duties) are removed; pool matches
 *   regenerate without the fighter. Entries stay.
 * - Per tournament: during the pools the unfought pool matches are marked (void); after the pools, while no bracket
 *   match has started, the bracket is filled again without the fighter; during the elimination the opponent wins by
 *   walkover; a withdrawn gold finalist is replaced by the bronze final's winner (or, without a bronze match, by the
 *   best-ranked semi-final loser); a withdrawn bronze finalist by the best-ranked loser of an earlier round.
 */
export async function withdrawParticipant(executor: DbExecutor, participantId: string, byUserId: string, now: string): Promise<void> {
  const participant = await executor.selectFrom("EventParticipant").selectAll().where("id", "=", participantId).executeTakeFirst();
  if (!participant) throw new HttpError(404, `Event participant "${participantId}" not found.`);
  if (participant.status === "WITHDRAWN") return;

  const entries = await executor.selectFrom("Entry").select(["id", "tournamentId"]).where("eventParticipantId", "=", participantId).execute();
  const entryIds = entries.map((entry) => entry.id);
  await requireNoRunningBout(executor, entryIds);

  // The status first: everything below (seeding, replacements, walkovers) then sees the fighter as withdrawn.
  await executor
    .updateTable("EventParticipant")
    .set({ status: "WITHDRAWN", withdrawnAt: now, withdrawnByUserId: byUserId })
    .where("id", "=", participantId)
    .execute();

  await removeUnstartedAssignments(executor, participant.eventId, participant.userId);

  for (const entry of entries) {
    await withdrawFromTournament(executor, entry.id, entry.tournamentId, now);
  }
}

/**
 * Undoes a withdrawal (back to CONFIRMED) while none of the person's matches carries the withdrawal mark
 * (409 WITHDRAWAL_APPLIED otherwise). Removed phase places are not restored.
 */
export async function undoWithdrawal(executor: DbExecutor, participantId: string): Promise<void> {
  const participant = await executor.selectFrom("EventParticipant").select(["id", "status"]).where("id", "=", participantId).executeTakeFirst();
  if (!participant) throw new HttpError(404, `Event participant "${participantId}" not found.`);
  if (participant.status !== "WITHDRAWN") return;
  const marked = await executor
    .selectFrom("Match")
    .innerJoin("Entry", "Entry.id", "Match.withdrawnEntryId")
    .select("Match.id")
    .where("Entry.eventParticipantId", "=", participantId)
    .executeTakeFirst();
  if (marked) {
    throw new HttpError(409, "The withdrawal has already changed matches and can no longer be undone.", undefined, { reason: "WITHDRAWAL_APPLIED" });
  }
  await executor
    .updateTable("EventParticipant")
    .set({ status: "CONFIRMED", withdrawnAt: null, withdrawnByUserId: null })
    .where("id", "=", participantId)
    .execute();
}

interface BracketMatch {
  id: string;
  stageId: string;
  entryAId: string | null;
  entryBId: string | null;
  winnerEntryId: string | null;
  withdrawnEntryId: string | null;
  bracketRound: number | null;
  bracketPosition: number | null;
  bracketKind: "MAIN" | "BRONZE" | null;
}

async function loadBracket(executor: DbExecutor, tournamentId: string): Promise<BracketMatch[]> {
  return executor
    .selectFrom("Match")
    .innerJoin("Round", "Round.id", "Match.roundId")
    .innerJoin("Stage", "Stage.id", "Round.stageId")
    .select([
      "Match.id as id",
      "Round.stageId as stageId",
      "Match.entryAId as entryAId",
      "Match.entryBId as entryBId",
      "Match.winnerEntryId as winnerEntryId",
      "Match.withdrawnEntryId as withdrawnEntryId",
      "Match.bracketRound as bracketRound",
      "Match.bracketPosition as bracketPosition",
      "Match.bracketKind as bracketKind",
    ])
    .where("Stage.tournamentId", "=", tournamentId)
    .where("Match.bracketKind", "is not", null)
    .execute();
}

async function requireNoRunningBout(executor: DbExecutor, entryIds: string[]): Promise<void> {
  if (entryIds.length === 0) return;
  const running = await executor
    .selectFrom("LiveBout")
    .innerJoin("Match", "Match.id", "LiveBout.sourceMatchId")
    .select("LiveBout.id")
    .where("LiveBout.status", "=", "RUNNING")
    .where((eb) => eb.or([eb("Match.entryAId", "in", entryIds), eb("Match.entryBId", "in", entryIds)]))
    .executeTakeFirst();
  if (running) {
    throw new HttpError(409, "A bout of this fighter is running; finish or correct it first.", undefined, { reason: "BOUT_RUNNING" });
  }
}

/** The ids among `matchIds` that have started: a result, exchanges, or a live bout that is running, done or has exchanges. */
async function startedMatchIds(executor: DbExecutor, matchIds: string[]): Promise<Set<string>> {
  const started = new Set<string>();
  if (matchIds.length === 0) return started;
  const matches = await executor.selectFrom("Match").select(["id", "scoreA", "scoreB", "winnerEntryId"]).where("id", "in", matchIds).execute();
  for (const match of matches) {
    if (match.scoreA !== null || match.scoreB !== null || match.winnerEntryId !== null) started.add(match.id);
  }
  for (const row of await executor.selectFrom("Exchange").select("matchId").where("matchId", "in", matchIds).execute()) started.add(row.matchId);
  const bouts = await executor.selectFrom("LiveBout").select(["id", "status", "sourceMatchId"]).where("sourceMatchId", "in", matchIds).execute();
  for (const bout of bouts) {
    if (bout.status !== "PENDING") started.add(bout.sourceMatchId);
  }
  if (bouts.length > 0) {
    const withExchanges = await executor
      .selectFrom("LiveExchange")
      .innerJoin("LiveBout", "LiveBout.id", "LiveExchange.boutId")
      .select("LiveBout.sourceMatchId as matchId")
      .where("LiveExchange.boutId", "in", bouts.map((bout) => bout.id))
      .execute();
    for (const row of withExchanges) started.add(row.matchId);
  }
  return started;
}

/**
 * Removes the person's places in the Event's scheduled phases that have not started (none of their matches has
 * started), then regenerates the touched stages' pool matches (plan 2026-12-09 decision 3).
 */
async function removeUnstartedAssignments(executor: DbExecutor, eventId: string, userId: string): Promise<void> {
  const assignments = await executor
    .selectFrom("ScheduledAssignment")
    .innerJoin("ScheduledPhase", "ScheduledPhase.id", "ScheduledAssignment.scheduledPhaseId")
    .innerJoin("Stage", "Stage.id", "ScheduledPhase.stageId")
    .innerJoin("Tournament", "Tournament.id", "Stage.tournamentId")
    .select(["ScheduledAssignment.id as id", "ScheduledAssignment.scheduledPhaseId as phaseId", "ScheduledPhase.stageId as stageId"])
    .where("Tournament.eventId", "=", eventId)
    .where("ScheduledAssignment.userId", "=", userId)
    .execute();
  const touchedStages = new Set<string>();
  for (const assignment of assignments) {
    const phaseMatches = await executor.selectFrom("ScheduledMatch").select("matchId").where("scheduledPhaseId", "=", assignment.phaseId).execute();
    if ((await startedMatchIds(executor, phaseMatches.map((row) => row.matchId))).size > 0) continue;
    await executor.deleteFrom("ScheduledAssignment").where("id", "=", assignment.id).execute();
    touchedStages.add(assignment.stageId);
  }
  await syncStageArtifacts(executor, [...touchedStages]);
}

/** Applies the withdrawal of `entryId` to its tournament: the case of plan 2026-12-09 decision 1 that fits now. */
async function withdrawFromTournament(executor: DbExecutor, entryId: string, tournamentId: string, now: string): Promise<void> {
  const bracket = await loadBracket(executor, tournamentId);
  if (bracket.length > 0) {
    const eliminationStarted = (await startedMatchIds(executor, bracket.map((match) => match.id))).size > 0;
    if (!eliminationStarted) {
      // After the pools, before any elimination match: fill the bracket again without the fighter.
      if (bracket.some((match) => match.entryAId === entryId || match.entryBId === entryId)) {
        await reseedBracket(executor, tournamentId, bracket, now);
      }
      return;
    }
    await withdrawFromRunningElimination(executor, entryId, tournamentId, now);
    return;
  }

  // Pools (and any other unbracketed match): the fighter's unfought matches are void.
  const matchIds = (
    await executor
      .selectFrom("Match")
      .select("id")
      .where((eb) => eb.or([eb("entryAId", "=", entryId), eb("entryBId", "=", entryId)]))
      .where("withdrawnEntryId", "is", null)
      .execute()
  ).map((row) => row.id);
  const started = await startedMatchIds(executor, matchIds);
  for (const matchId of matchIds.filter((id) => !started.has(id))) {
    await executor.updateTable("Match").set({ withdrawnEntryId: entryId }).where("id", "=", matchId).execute();
    await refreshLiveBoutForMatch(executor, matchId, now);
  }
}

async function reseedBracket(executor: DbExecutor, tournamentId: string, bracket: BracketMatch[], now: string): Promise<void> {
  const eliminationStage = await executor
    .selectFrom("Stage")
    .select("id")
    .where("tournamentId", "=", tournamentId)
    .where("type", "=", "ELIMINATION")
    .where("id", "in", [...new Set(bracket.map((match) => match.stageId))])
    .executeTakeFirst();
  if (!eliminationStage) return;
  // The bracket's waiting live bouts go with its matches; the projection below makes the new ones.
  await executor.deleteFrom("LiveBout").where("sourceMatchId", "in", bracket.map((match) => match.id)).where("status", "=", "PENDING").execute();
  await fillBracket(executor, eliminationStage.id);
  const live = await executor.selectFrom("LiveTournament").select("id").where("sourceTournamentId", "=", tournamentId).executeTakeFirst();
  if (live) await projectDatabaseTournament(executor, live.id, now);
}

/**
 * During the elimination: each undecided bracket match of the fighter is resolved by walkover or replacement. A
 * walkover in a semi-final sends the withdrawn fighter into the bronze match as its loser, so this repeats until
 * nothing of the fighter is left to resolve. A final that already carries a withdrawal (the other finalist withdrew
 * earlier) gets no replacement: both withdrew, nobody advances.
 */
async function withdrawFromRunningElimination(executor: DbExecutor, entryId: string, tournamentId: string, now: string): Promise<void> {
  const handled = new Set<string>();
  for (;;) {
    const bracket = await loadBracket(executor, tournamentId);
    const match = bracket.find(
      (item) =>
        !handled.has(item.id) &&
        item.winnerEntryId === null &&
        item.withdrawnEntryId !== entryId &&
        (item.entryAId === entryId || item.entryBId === entryId),
    );
    if (!match) return;
    handled.add(match.id);

    const lastRound = Math.max(...bracket.filter((item) => item.bracketKind === "MAIN").map((item) => item.bracketRound ?? 0));
    const side = match.entryAId === entryId ? "A" : "B";
    const isFinal = match.bracketKind === "MAIN" && match.bracketRound === lastRound;

    if (isFinal || match.bracketKind === "BRONZE") {
      if (match.withdrawnEntryId !== null) {
        // The other finalist withdrew before: both withdrew, nobody advances (a waiting bronze winner no longer moves up).
        await executor.updateTable("Match").set({ awaitsBronzeWinner: 0 }).where("id", "=", match.id).execute();
        await refreshLiveBoutForMatch(executor, match.id, now);
        continue;
      }
      const bronze = isFinal ? bracket.find((item) => item.bracketKind === "BRONZE") : undefined;
      if (bronze && bronze.winnerEntryId !== null) {
        // The gold final after the bronze final: its winner moves up at once.
        await executor.updateTable("Match").set({ withdrawnEntryId: entryId }).where("id", "=", match.id).execute();
        await placeReplacement(executor, tournamentId, match.id, side, bronze.winnerEntryId, now);
        continue;
      }
      // The gold final before the bronze final waits for its winner; otherwise (no bronze match, or the bronze final)
      // the best-ranked loser of the semi-finals or quarter-finals takes the place once that round is decided.
      await executor
        .updateTable("Match")
        .set({ withdrawnEntryId: entryId, awaitsBronzeWinner: bronze ? 1 : 0 })
        .where("id", "=", match.id)
        .execute();
      await refreshLiveBoutForMatch(executor, match.id, now);
      await resolveWithdrawnPlaces(executor, tournamentId);
      continue;
    }

    // Any earlier round: the opponent wins by walkover and the bracket advances.
    await walkover(executor, match.id, entryId);
  }
}
