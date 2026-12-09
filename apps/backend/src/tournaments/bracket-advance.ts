import { nextBracketSlot } from "@hema/ranking";
import type { DbExecutor } from "../db.js";
import { HttpError } from "../http.js";
import { autoPlaceBracketMatch, refreshLiveBoutForMatch } from "../live/database-mode.js";
import { bracketRanking } from "./bracket-routes.js";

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
    // The withdrawn finalist's side: the one still holding the withdrawn entry. Never put a fighter in twice.
    const side = final.entryAId === final.withdrawnEntryId ? "A" : final.entryBId === final.withdrawnEntryId ? "B" : null;
    if (side === null || winner === final.entryAId || winner === final.entryBId) return;
    await executor.updateTable("Match").set({ awaitsBronzeWinner: 0 }).where("id", "=", final.id).execute();
    await placeInSlot(executor, match.tournamentId, final, side, winner, false);
    return;
  }

  const size = 2 ** (lastRound + 1);
  const loser = winner === null ? null : winner === match.entryAId ? match.entryBId : match.entryAId;

  const next = nextBracketSlot(size, match.bracketRound, match.bracketPosition);
  if (next) {
    const target = bracket.find((item) => item.bracketKind === "MAIN" && item.bracketRound === next.round && item.bracketPosition === next.position);
    // The final's withdrawn places are settled by resolveWithdrawnPlaces, not by a plain walkover.
    if (target) await placeInSlot(executor, match.tournamentId, target, next.side, winner, next.round < lastRound);
  }
  if (match.bracketRound === lastRound - 1) {
    const bronze = bracket.find((item) => item.bracketKind === "BRONZE");
    if (bronze) await placeInSlot(executor, match.tournamentId, bronze, match.bracketPosition % 2 === 0 ? "A" : "B", loser, false);
  }
  // A decided match may complete the round a withdrawn finalist's replacement waits for.
  await resolveWithdrawnPlaces(executor, match.tournamentId);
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
  allowWalkover: boolean,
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
  // A fighter placed against one who withdrew wins that match by walkover (not in the finals: see resolveWithdrawnPlaces).
  if (allowWalkover) await giveWalkoverIfDue(executor, target.id);
}

async function matchStarted(executor: DbExecutor, matchId: string): Promise<boolean> {
  const row = await executor.selectFrom("Match").select(["scoreA", "scoreB", "winnerEntryId"]).where("id", "=", matchId).executeTakeFirstOrThrow();
  if (row.scoreA !== null || row.scoreB !== null || row.winnerEntryId !== null) return true;
  if (await executor.selectFrom("Exchange").select("id").where("matchId", "=", matchId).executeTakeFirst()) return true;
  const live = await executor.selectFrom("LiveBout").select("status").where("sourceMatchId", "=", matchId).executeTakeFirst();
  return live !== undefined && live.status !== "PENDING";
}

/** Decided, or both fighters withdrew (so it never will be). */
async function matchSettled(executor: DbExecutor, match: BracketSlotMatch): Promise<boolean> {
  if (match.winnerEntryId !== null) return true;
  if (match.entryAId === null || match.entryBId === null) return false;
  return (await entryWithdrawn(executor, match.entryAId)) && (await entryWithdrawn(executor, match.entryBId));
}

type LoserSearch = { kind: "wait" } | { kind: "found"; entryId: string } | { kind: "none" };

/**
 * The best-ranked loser of main-bracket round `fromRound` who has not withdrawn and is not in `exclude`, else of the
 * round before it, and so on. With `waitForOpenRounds` the search answers "wait" while a match of the round being
 * searched is still open, so every loser of that round can be compared (plan 2026-12-09 decision 1).
 */
async function searchLosers(
  executor: DbExecutor,
  stageId: string,
  fromRound: number,
  exclude: readonly string[],
  waitForOpenRounds: boolean,
): Promise<LoserSearch> {
  const stage = await executor.selectFrom("Stage").select("tournamentId").where("id", "=", stageId).executeTakeFirstOrThrow();
  const bracket = await loadBracket(executor, stage.tournamentId);
  for (let round = fromRound; round >= 0; round -= 1) {
    const matches = bracket.filter((item) => item.bracketKind === "MAIN" && item.bracketRound === round);
    const losers: string[] = [];
    for (const match of matches) {
      if (match.winnerEntryId === null) {
        if (waitForOpenRounds && !(await matchSettled(executor, match))) return { kind: "wait" };
        continue;
      }
      const loser = match.winnerEntryId === match.entryAId ? match.entryBId : match.entryAId;
      if (loser === null || exclude.includes(loser) || (await entryWithdrawn(executor, loser))) continue;
      losers.push(loser);
    }
    if (losers.length > 0) {
      const ranking = await bracketRanking(executor, stageId);
      const rankOf = (entryId: string) => {
        const index = ranking.indexOf(entryId);
        return index === -1 ? Number.MAX_SAFE_INTEGER : index;
      };
      return { kind: "found", entryId: losers.sort((left, right) => rankOf(left) - rankOf(right) || left.localeCompare(right))[0]! };
    }
  }
  return { kind: "none" };
}

/**
 * The best-ranked loser of main-bracket round `bracketRound` of the elimination stage's bracket who has not withdrawn
 * and is not in `exclude`; when that round has none, the round before it, and so on. Ranking: the pool ranking the
 * bracket was seeded from, or in an elimination-only tournament the entry seed and then the stored draw. Null when no
 * loser is left in any round. Open matches are skipped here; replacements wait for them (resolveWithdrawnPlaces).
 */
export async function bestLoserFrom(executor: DbExecutor, stageId: string, bracketRound: number, exclude: string[]): Promise<string | null> {
  const result = await searchLosers(executor, stageId, bracketRound, exclude, false);
  return result.kind === "found" ? result.entryId : null;
}

/**
 * Settles the withdrawn places of the finals (plan 2026-12-09 decision 1): a gold final without a bronze match takes
 * the best-ranked semi-final loser, a bronze final the best-ranked quarter-final loser (or of an earlier round). The
 * choice waits until every match of the round searched is decided; with no loser left in any round the other
 * finalist wins by walkover (once known). Skipped when both finalists withdrew: nobody advances. Called after a
 * withdrawal and after every decided bracket match.
 */
export async function resolveWithdrawnPlaces(executor: DbExecutor, tournamentId: string): Promise<void> {
  const bracket = await loadBracket(executor, tournamentId);
  const main = bracket.filter((item) => item.bracketKind === "MAIN");
  if (main.length === 0) return;
  const lastRound = Math.max(...main.map((item) => item.bracketRound ?? 0));
  const final = main.find((item) => item.bracketRound === lastRound);
  const bronze = bracket.find((item) => item.bracketKind === "BRONZE");
  const targets: Array<[BracketSlotMatch, number]> = [];
  if (final && !bronze) targets.push([final, lastRound - 1]);
  if (bronze) targets.push([bronze, lastRound - 2]);

  for (const [target, fromRound] of targets) {
    const withdrawn = target.withdrawnEntryId;
    if (withdrawn === null || target.winnerEntryId !== null || target.awaitsBronzeWinner === 1) continue;
    const side = target.entryAId === withdrawn ? "A" : target.entryBId === withdrawn ? "B" : null;
    if (side === null) continue; // already replaced
    const other = side === "A" ? target.entryBId : target.entryAId;
    if (other !== null && (await entryWithdrawn(executor, other))) continue; // both withdrawn: nobody advances
    const stage = await executor
      .selectFrom("Stage")
      .select("id")
      .where("tournamentId", "=", tournamentId)
      .where("type", "=", "ELIMINATION")
      .executeTakeFirst();
    if (!stage) continue;
    const exclude = [withdrawn, ...(other ? [other] : [])];
    const result: LoserSearch = fromRound >= 0 ? await searchLosers(executor, stage.id, fromRound, exclude, true) : { kind: "none" };
    if (result.kind === "wait") continue;
    if (result.kind === "found") {
      await placeReplacement(executor, tournamentId, target.id, side, result.entryId);
      continue;
    }
    if (other === null) continue; // the walkover follows once the opponent is known
    await executor.updateTable("Match").set({ winnerEntryId: other, scoreA: null, scoreB: null }).where("id", "=", target.id).execute();
    await executor.updateTable("LiveBout").set({ status: "DONE" }).where("sourceMatchId", "=", target.id).where("status", "=", "PENDING").execute();
    await advanceBracket(executor, target.id);
  }
}

/**
 * Puts `replacementEntryId` into the withdrawn fighter's side of an unfought bracket match; the withdrawal mark stays
 * as a record. Never places a fighter who is already in the match.
 */
export async function placeReplacement(
  executor: DbExecutor,
  tournamentId: string,
  matchId: string,
  side: "A" | "B",
  replacementEntryId: string,
  now: string = new Date().toISOString(),
): Promise<void> {
  const match = await executor.selectFrom("Match").select(["entryAId", "entryBId"]).where("id", "=", matchId).executeTakeFirstOrThrow();
  if (match.entryAId === replacementEntryId || match.entryBId === replacementEntryId) return;
  await executor
    .updateTable("Match")
    .set({ ...(side === "A" ? { entryAId: replacementEntryId } : { entryBId: replacementEntryId }), awaitsBronzeWinner: 0 })
    .where("id", "=", matchId)
    .execute();
  await autoPlaceBracketMatch(executor, tournamentId, matchId);
  await refreshLiveBoutForMatch(executor, matchId, now);
}
