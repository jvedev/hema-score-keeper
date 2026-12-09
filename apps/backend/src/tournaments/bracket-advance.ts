import { nextBracketSlot } from "@hema/ranking";
import type { DbExecutor } from "../db.js";
import { HttpError } from "../http.js";
import { autoPlaceBracketMatch, refreshLiveBoutForMatch } from "../live/database-mode.js";

/**
 * Moves the result of a bracket match on: its winner into the next round, and for a semi-final its loser into
 * the bronze match. A decided bronze match puts its winner into the gold final when that final waits for it (a
 * finalist withdrew, plan 2026-12-09 decision 1). Called in the same transaction as every write of a match result
 * (the complete route and the live-result projection and correction), so a correction re-places the fighters too.
 * Refuses, rolling the result back with the transaction, when the slot would change in a match that has already
 * started. Does nothing for pool matches. Assumes one bracket per tournament (bracket matches are found per tournament).
 */
export async function advanceBracket(executor: DbExecutor, matchId: string): Promise<void> {
  const match = await executor
    .selectFrom("Match")
    .innerJoin("Round", "Round.id", "Match.roundId")
    .innerJoin("Stage", "Stage.id", "Round.stageId")
    .select([
      "Match.id",
      "Match.entryAId",
      "Match.entryBId",
      "Match.winnerEntryId",
      "Match.bracketRound",
      "Match.bracketPosition",
      "Match.bracketKind",
      "Stage.tournamentId",
    ])
    .where("Match.id", "=", matchId)
    .executeTakeFirst();
  if (!match || match.bracketKind === null || match.bracketRound === null || match.bracketPosition === null) return;

  const bracket = await loadBracket(executor, match.tournamentId);
  const lastRound = Math.max(...bracket.filter((item) => item.bracketKind === "MAIN").map((item) => item.bracketRound ?? 0));
  const winner = match.winnerEntryId;

  if (match.bracketKind === "BRONZE") {
    const final = bracket.find((item) => item.bracketKind === "MAIN" && item.bracketRound === lastRound);
    if (winner === null || !final || final.awaitsBronzeWinner !== 1) return;
    // The withdrawn finalist's side: the one still holding the withdrawn entry.
    const side = final.entryAId === final.withdrawnEntryId ? "A" : "B";
    await executor.updateTable("Match").set({ awaitsBronzeWinner: 0 }).where("id", "=", final.id).execute();
    await placeInSlot(executor, match.tournamentId, final, side, winner);
    return;
  }

  const size = 2 ** (lastRound + 1);
  const loser = winner === null ? null : winner === match.entryAId ? match.entryBId : match.entryAId;

  const next = nextBracketSlot(size, match.bracketRound, match.bracketPosition);
  if (next) {
    const target = bracket.find((item) => item.bracketKind === "MAIN" && item.bracketRound === next.round && item.bracketPosition === next.position);
    if (target) await placeInSlot(executor, match.tournamentId, target, next.side, winner);
  }
  if (match.bracketRound === lastRound - 1) {
    const bronze = bracket.find((item) => item.bracketKind === "BRONZE");
    if (bronze) await placeInSlot(executor, match.tournamentId, bronze, match.bracketPosition % 2 === 0 ? "A" : "B", loser);
  }
}

interface BracketSlotMatch {
  id: string;
  entryAId: string | null;
  entryBId: string | null;
  winnerEntryId: string | null;
  withdrawnEntryId: string | null;
  awaitsBronzeWinner: number;
  bracketRound: number | null;
  bracketPosition: number | null;
  bracketKind: "MAIN" | "BRONZE" | null;
}

async function loadBracket(executor: DbExecutor, tournamentId: string): Promise<BracketSlotMatch[]> {
  return executor
    .selectFrom("Match")
    .innerJoin("Round", "Round.id", "Match.roundId")
    .innerJoin("Stage", "Stage.id", "Round.stageId")
    .select([
      "Match.id",
      "Match.entryAId",
      "Match.entryBId",
      "Match.winnerEntryId",
      "Match.withdrawnEntryId",
      "Match.awaitsBronzeWinner",
      "Match.bracketRound",
      "Match.bracketPosition",
      "Match.bracketKind",
    ])
    .where("Stage.tournamentId", "=", tournamentId)
    .where("Match.bracketKind", "is not", null)
    .execute();
}

/**
 * The walkover of a bracket match whose fighter `withdrawnEntryId` withdrew (plan 2026-12-09 decision 1): marks the
 * match and, once the opponent is known and has not withdrawn too, makes them the winner without scores and
 * advances the bracket as after a normal win. With both fighters withdrawn nobody advances. A match whose opponent
 * is still unknown keeps the mark; the walkover follows when a fighter is placed against it.
 */
export async function walkover(executor: DbExecutor, matchId: string, withdrawnEntryId: string): Promise<void> {
  const match = await executor.selectFrom("Match").selectAll().where("id", "=", matchId).executeTakeFirstOrThrow();
  if (match.withdrawnEntryId === null) {
    await executor.updateTable("Match").set({ withdrawnEntryId }).where("id", "=", matchId).execute();
  }
  await refreshLiveBoutForMatch(executor, matchId, new Date().toISOString());
  await giveWalkoverIfDue(executor, matchId);
}

/** Gives the walkover of a marked, undecided match once its opponent is known and has not withdrawn. */
async function giveWalkoverIfDue(executor: DbExecutor, matchId: string): Promise<void> {
  const match = await executor.selectFrom("Match").selectAll().where("id", "=", matchId).executeTakeFirstOrThrow();
  if (match.withdrawnEntryId === null || match.winnerEntryId !== null || match.awaitsBronzeWinner === 1) return;
  const opponent = match.entryAId === match.withdrawnEntryId ? match.entryBId : match.entryBId === match.withdrawnEntryId ? match.entryAId : null;
  if (opponent === null || (await entryWithdrawn(executor, opponent))) return;
  await executor.updateTable("Match").set({ winnerEntryId: opponent, scoreA: null, scoreB: null }).where("id", "=", matchId).execute();
  // A walkover is decided: its waiting live bout is not offered for fighting.
  await executor.updateTable("LiveBout").set({ status: "DONE" }).where("sourceMatchId", "=", matchId).where("status", "=", "PENDING").execute();
  await advanceBracket(executor, matchId);
}

/** True when the entry's event participant has withdrawn from the Event. */
export async function entryWithdrawn(executor: DbExecutor, entryId: string): Promise<boolean> {
  const row = await executor
    .selectFrom("Entry")
    .innerJoin("EventParticipant", "EventParticipant.id", "Entry.eventParticipantId")
    .select("EventParticipant.status as status")
    .where("Entry.id", "=", entryId)
    .executeTakeFirst();
  return row?.status === "WITHDRAWN";
}

async function placeInSlot(
  executor: DbExecutor,
  tournamentId: string,
  target: { id: string; entryAId: string | null; entryBId: string | null },
  side: "A" | "B",
  entryId: string | null,
): Promise<void> {
  const current = side === "A" ? target.entryAId : target.entryBId;
  if (current === entryId) return;
  if (await matchStarted(executor, target.id)) {
    throw new HttpError(409, "The next bracket match has already started, so this result can no longer change who plays in it.");
  }
  await executor
    .updateTable("Match")
    .set(side === "A" ? { entryAId: entryId } : { entryBId: entryId })
    .where("id", "=", target.id)
    .execute();
  // The match may now have both fighters: give it a ring placement so a waiting live bout
  // (refreshed right after) can show the new fighter there.
  await autoPlaceBracketMatch(executor, tournamentId, target.id);
  await refreshLiveBoutForMatch(executor, target.id, new Date().toISOString());
  // A fighter placed against one who withdrew wins that match by walkover.
  await giveWalkoverIfDue(executor, target.id);
}

async function matchStarted(executor: DbExecutor, matchId: string): Promise<boolean> {
  const row = await executor.selectFrom("Match").select(["scoreA", "scoreB", "winnerEntryId"]).where("id", "=", matchId).executeTakeFirstOrThrow();
  if (row.scoreA !== null || row.scoreB !== null || row.winnerEntryId !== null) return true;
  if (await executor.selectFrom("Exchange").select("id").where("matchId", "=", matchId).executeTakeFirst()) return true;
  const live = await executor.selectFrom("LiveBout").select("status").where("sourceMatchId", "=", matchId).executeTakeFirst();
  return live !== undefined && live.status !== "PENDING";
}
