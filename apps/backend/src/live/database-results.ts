import { createHash, randomUUID } from "node:crypto";
import { advanceBracket } from "../tournaments/bracket-advance.js";
import type { DbExecutor } from "../db.js";
import { HttpError, type JsonValue, stringifyJsonValue } from "../http.js";
import { requireMatchRow } from "../read-model.js";
import { displayOf, rulesOf, type RoundExchange } from "./bout-display.js";
import { scoreOf } from "./bout-score.js";
import type { ExchangeInput } from "./bout-routes.js";

type SourceRoundExchange = RoundExchange & {
  isDouble: number;
  firstScorer: "LEFT" | "RIGHT" | null;
};

function resultSignature(
  bout: { id: string; sourceMatchId: string | null; round: number },
  ruleset: string | null,
  match: { entryAId: string | null; entryBId: string | null },
  exchanges: readonly SourceRoundExchange[],
): string {
  const content = {
    matchId: bout.sourceMatchId,
    round: bout.round,
    ruleset,
    entryAId: match.entryAId,
    entryBId: match.entryBId,
    exchanges: exchanges.map(({ kind, leftPoints, rightPoints, isDouble, firstScorer, round }) => ({
      kind,
      leftPoints,
      rightPoints,
      isDouble,
      firstScorer,
      round,
    })),
  };
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

function winnerEntryId(
  ruleset: string | null,
  bout: Parameters<typeof displayOf>[1],
  match: { entryAId: string | null; entryBId: string | null },
  exchanges: readonly RoundExchange[],
  score: { left: number; right: number },
): string | null {
  const rules = rulesOf(ruleset);
  if (rules.format.rounds > 1) {
    const outcome = displayOf(rules, bout, exchanges, new Date(0)).roundsWon;
    if (!outcome || outcome.left === outcome.right) return null;
    return outcome.left > outcome.right ? match.entryAId : match.entryBId;
  }
  if (score.left === score.right) return null;
  return score.left > score.right ? match.entryAId : match.entryBId;
}

function requireLiveProjection(details: string | null, boutId: string): void {
  let value: unknown;
  try {
    value = JSON.parse(details ?? "");
  } catch {
    throw new HttpError(409, "Event-admin exchanges changed outside live scoring; correction was not applied.");
  }
  if (
    typeof value !== "object" ||
    value === null ||
    !("source" in value) ||
    value.source !== "LIVE" ||
    !("liveBoutId" in value) ||
    value.liveBoutId !== boutId
  ) {
    throw new HttpError(409, "Event-admin exchanges changed outside live scoring; correction was not applied.");
  }
}

async function writeMatchResult(
  executor: DbExecutor,
  boutId: string,
  replaceExisting: boolean,
  onTheDay = false,
): Promise<void> {
  const bout = await executor.selectFrom("LiveBout").selectAll().where("id", "=", boutId).executeTakeFirst();
  if (!bout) throw new HttpError(404, "Bout not found.");
  const tournament = await executor
    .selectFrom("LiveTournament")
    .select("ruleset")
    .where("id", "=", bout.tournamentId)
    .executeTakeFirstOrThrow();
  if (!bout.sourceMatchId) {
    throw new HttpError(409, "This live bout is missing its source match.");
  }

  const match = await requireMatchRow(executor, bout.sourceMatchId);
  const liveExchanges = await executor
    .selectFrom("LiveExchange")
    .selectAll()
    .where("boutId", "=", bout.id)
    .where("undoneAt", "is", null)
    .orderBy("seq")
    .execute();
  const roundExchanges: SourceRoundExchange[] = liveExchanges.map((exchange) => ({
    kind: exchange.kind,
    leftPoints: exchange.leftPoints,
    rightPoints: exchange.rightPoints,
    round: exchange.round,
    isDouble: exchange.isDouble,
    firstScorer: exchange.firstScorer,
  }));
  const signature = resultSignature(bout, tournament.ruleset, match, roundExchanges);
  if (bout.sourceResultSignature === signature && !replaceExisting) return;
  // Allow correcting a bout that was never projected: writeMatchResult projects it below.

  const existingExchanges = await executor
    .selectFrom("Exchange")
    .select(["id", "details"])
    .where("matchId", "=", match.id)
    .execute();
  if (bout.sourceResultSignature === null) {
    if (!replaceExisting && (match.scoreA !== null || match.scoreB !== null || match.winnerEntryId !== null || existingExchanges.length > 0)) {
      throw new HttpError(409, "The Event-admin match already has a result outside live scoring.");
    }
  } else if (!replaceExisting) {
    throw new HttpError(409, "The live result changed after projection; an admin correction is required.");
  } else {
    for (const exchange of onTheDay ? [] : existingExchanges) {
      requireLiveProjection(exchange.details, bout.id);
    }
  }

  const score = scoreOf(roundExchanges);
  const winner = opponentOfDisqualified(match) ?? winnerEntryId(tournament.ruleset, bout, match, roundExchanges, score);

  if (replaceExisting) {
    await executor.deleteFrom("Exchange").where("matchId", "=", match.id).execute();
  }
  const runningScore = { left: 0, right: 0 };
  for (const exchange of liveExchanges) {
    if (!(exchange.kind === "EXCHANGE" && exchange.leftPoints > 0 && exchange.rightPoints > 0)) {
      runningScore.left += exchange.leftPoints;
      runningScore.right += exchange.rightPoints;
    }
    const details: JsonValue = {
      source: "LIVE",
      liveBoutId: bout.id,
      liveExchangeId: exchange.id,
      seq: exchange.seq,
      round: exchange.round,
      kind: exchange.kind,
      leftPoints: exchange.leftPoints,
      rightPoints: exchange.rightPoints,
      isDouble: exchange.isDouble === 1,
      firstScorer: exchange.firstScorer,
    };
    await executor.insertInto("Exchange").values({
      id: randomUUID(),
      matchId: match.id,
      scoreA: runningScore.left,
      scoreB: runningScore.right,
      details: stringifyJsonValue(details),
    }).execute();
  }

  await executor.updateTable("Match").set({
    scoreA: score.left,
    scoreB: score.right,
    winnerEntryId: winner,
  }).where("id", "=", match.id).execute();
  await advanceBracket(executor, match.id, { keepStarted: onTheDay });
  await executor.updateTable("LiveBout")
    .set({ sourceResultSignature: signature })
    .where("id", "=", bout.id)
    .execute();
}

export async function projectDatabaseBoutResult(executor: DbExecutor, boutId: string): Promise<void> {
  await writeMatchResult(executor, boutId, false);
}

/** The winner of a match with a fighter disqualified for it; null without one. */
export function opponentOfDisqualified(match: { entryAId: string | null; entryBId: string | null; disqualifiedEntryId: string | null }): string | null {
  if (match.disqualifiedEntryId === null) return null;
  if (match.disqualifiedEntryId === match.entryAId) return match.entryBId;
  return match.disqualifiedEntryId === match.entryBId ? match.entryAId : null;
}

/** Writes the result of a finished live bout into its match again, whatever is there now (a change made on the day). */
export async function rewriteMatchResult(executor: DbExecutor, boutId: string): Promise<void> {
  await writeMatchResult(executor, boutId, true, true);
}

export interface DayCorrection {
  warningsLeft: number;
  warningsRight: number;
}

/**
 * Replaces a bout's exchanges and projects the result. With `day` (a correction on the day, plan 2026-12-23 phase 7) it
 * also takes a bout that was never fought live, sets the warnings, and leaves a next bracket match that has started.
 */
export async function correctDatabaseBoutResult(
  executor: DbExecutor,
  boutId: string,
  userId: string,
  exchanges: readonly ExchangeInput[],
  now: string,
  day: DayCorrection | null = null,
): Promise<number> {
  const bout = await executor.selectFrom("LiveBout").selectAll().where("id", "=", boutId).executeTakeFirst();
  if (!bout) throw new HttpError(404, "Bout not found.");
  if (!bout.sourceMatchId) {
    throw new HttpError(409, "Only a bout linked to a source match can be corrected.");
  }
  if (day ? bout.status === "RUNNING" : bout.status !== "DONE") {
    throw new HttpError(409, "Only a completed bout can be corrected.", undefined, { reason: "BOUT_RUNNING" });
  }
  // An unprojected bout (no exchanges were saved, or projection never ran) can still be corrected by
  // an admin: writeMatchResult projects it on the first correction instead of refusing outright.

  const previousExchanges = await executor.selectFrom("LiveExchange")
    .selectAll()
    .where("boutId", "=", bout.id)
    .orderBy("seq")
    .execute();
  const previousRevision = await executor.selectFrom("LiveBoutRevision")
    .select((expressionBuilder) => expressionBuilder.fn.max("revision").as("revision"))
    .where("boutId", "=", bout.id)
    .executeTakeFirst();
  const alreadyApplied = previousExchanges.length === exchanges.length &&
    previousExchanges.every((current, index) => {
      const corrected = exchanges[index];
      return current.undoneAt === null &&
        current.seq === index + 1 &&
        corrected !== undefined &&
        current.clientExchangeId === corrected.clientExchangeId &&
        current.kind === corrected.kind &&
        current.leftPoints === corrected.leftPoints &&
        current.rightPoints === corrected.rightPoints &&
        current.isDouble === (corrected.isDouble ? 1 : 0) &&
        current.firstScorer === corrected.firstScorer &&
        current.round === corrected.round;
    });
  const sameWarnings = day === null || (day.warningsLeft === bout.warningsLeft && day.warningsRight === bout.warningsRight);
  if (alreadyApplied && sameWarnings && bout.status === "DONE" && (day === null || bout.sourceResultSignature !== null)) return previousRevision?.revision ?? 0;

  const revision = await archiveBout(executor, bout.id, userId, now);
  await executor.deleteFrom("LiveExchange").where("boutId", "=", bout.id).execute();

  if (day) {
    await executor.updateTable("LiveBout")
      .set({ status: "DONE", warningsLeft: day.warningsLeft, warningsRight: day.warningsRight, clockRunning: 0, timeoutStartedAt: null })
      .where("id", "=", bout.id)
      .execute();
  }
  // An exchange that stays keeps its time and its table.
  const previousByClientId = new Map(previousExchanges.map((exchange) => [exchange.clientExchangeId, exchange] as const));
  for (const [index, exchange] of exchanges.entries()) {
    const previous = previousByClientId.get(exchange.clientExchangeId);
    await executor.insertInto("LiveExchange").values({
      id: randomUUID(),
      boutId: bout.id,
      seq: index + 1,
      kind: exchange.kind,
      leftPoints: exchange.leftPoints,
      rightPoints: exchange.rightPoints,
      isDouble: exchange.isDouble ? 1 : 0,
      firstScorer: exchange.firstScorer,
      round: exchange.round,
      clientExchangeId: exchange.clientExchangeId,
      createdByUserId: previous?.createdByUserId ?? userId,
      createdAt: previous?.createdAt ?? now,
      undoneAt: null,
    }).execute();
  }

  await writeMatchResult(executor, bout.id, true, day !== null);
  return revision;
}

/** Keeps the bout as it is now as its next revision, before it is corrected or fought again. */
export async function archiveBout(executor: DbExecutor, boutId: string, userId: string, now: string): Promise<number> {
  const bout = await executor.selectFrom("LiveBout").selectAll().where("id", "=", boutId).executeTakeFirstOrThrow();
  const exchanges = await executor.selectFrom("LiveExchange").selectAll().where("boutId", "=", boutId).orderBy("seq").execute();
  const last = await executor.selectFrom("LiveBoutRevision")
    .select((eb) => eb.fn.max("revision").as("revision"))
    .where("boutId", "=", boutId)
    .executeTakeFirst();
  const revision = (last?.revision ?? 0) + 1;
  await executor.insertInto("LiveBoutRevision").values({
    id: randomUUID(),
    boutId,
    revision,
    boutStateJson: JSON.stringify(bout),
    exchangesJson: JSON.stringify(exchanges),
    replacedAt: now,
    replacedByUserId: userId,
  }).execute();
  return revision;
}
