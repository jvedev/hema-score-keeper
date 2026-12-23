import type { DbExecutor } from "../db.js";
import { HttpError } from "../http.js";
import { projectDatabaseTournament, refreshLiveBoutForMatch } from "../live/database-mode.js";
import { syncStageArtifacts } from "../read-model.js";
import { resolveWithdrawnPlaces, walkover } from "../tournaments/bracket-advance.js";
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
 *   best-ranked semi-final loser); a withdrawn bronze finalist by the best-ranked loser of an earlier round. A
 *   replacement who withdraws too is replaced by the next in line (decision 14).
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
 * Undoes a withdrawal (back to CONFIRMED) while it has not changed any match (409 WITHDRAWAL_APPLIED otherwise): none
 * of the person's matches carries the withdrawal mark, and they are not in a bracket whose gold or bronze final carries
 * one. The finals' mark moves to the latest withdrawn fighter in the match (decision 14), so a fighter whose place
 * there was taken may no longer hold a mark; refusing for the whole bracket keeps such a place from being claimed
 * twice. Removed phase places are not restored.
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
  if (marked || (await inBracketWithMarkedFinals(executor, participantId))) {
    throw new HttpError(409, "The withdrawal has already changed matches and can no longer be undone.", undefined, { reason: "WITHDRAWAL_APPLIED" });
  }
  await executor
    .updateTable("EventParticipant")
    .set({ status: "CONFIRMED", withdrawnAt: null, withdrawnByUserId: null })
    .where("id", "=", participantId)
    .execute();
}

/** True when an entry of the participant is in a bracket whose gold final or bronze final carries a withdrawal mark. */
async function inBracketWithMarkedFinals(executor: DbExecutor, participantId: string, onlyTournamentId?: string): Promise<boolean> {
  const entries = await executor.selectFrom("Entry").select(["id", "tournamentId"]).where("eventParticipantId", "=", participantId).execute();
  for (const entry of entries) {
    if (onlyTournamentId !== undefined && entry.tournamentId !== onlyTournamentId) continue;
    const bracket = await loadBracket(executor, entry.tournamentId);
    if (!bracket.some((match) => match.entryAId === entry.id || match.entryBId === entry.id)) continue;
    const lastRound = Math.max(...bracket.filter((match) => match.bracketKind === "MAIN").map((match) => match.bracketRound ?? 0));
    const finals = bracket.filter((match) => match.bracketKind === "BRONZE" || (match.bracketKind === "MAIN" && match.bracketRound === lastRound));
    if (finals.some((match) => match.withdrawnEntryId !== null)) return true;
  }
  return false;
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

/**
 * The ids among `matchIds` that have started: a result, exchanges, or a live bout that is running, done or has
 * exchanges. A PENDING live bout without exchanges (as GO_LIVE projects them) has not started.
 */
export async function startedMatchIds(executor: DbExecutor, matchIds: string[]): Promise<Set<string>> {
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
 * started; with `onlyFighterIn` only the pool places of that tournament), then regenerates the touched stages' pool matches (plan 2026-12-09 decision 3).
 */
export async function removeUnstartedAssignments(executor: DbExecutor, eventId: string, userId: string, onlyFighterIn?: string): Promise<void> {
  const all = await executor
    .selectFrom("ScheduledAssignment")
    .innerJoin("ScheduledPhase", "ScheduledPhase.id", "ScheduledAssignment.scheduledPhaseId")
    .innerJoin("Stage", "Stage.id", "ScheduledPhase.stageId")
    .innerJoin("Tournament", "Tournament.id", "Stage.tournamentId")
    .select([
      "ScheduledAssignment.id as id",
      "ScheduledAssignment.scheduledPhaseId as phaseId",
      "ScheduledPhase.stageId as stageId",
      "ScheduledPhase.arenaId as arenaId",
      "Stage.type as stageType",
      "Stage.tournamentId as tournamentId",
      "ScheduledAssignment.role as role",
    ])
    .where("Tournament.eventId", "=", eventId)
    .where("ScheduledAssignment.userId", "=", userId)
    .execute();
  const assignments = onlyFighterIn === undefined ? all : all.filter((row) => row.role === "FIGHTER" && row.tournamentId === onlyFighterIn);
  const touchedStages = new Set<string>();
  for (const assignment of assignments) {
    const phaseMatchIds = (await executor.selectFrom("ScheduledMatch").select("matchId").where("scheduledPhaseId", "=", assignment.phaseId).execute()).map(
      (row) => row.matchId,
    );
    if (assignment.stageType === "POOL") {
      // A pool phase's matches are its stage's matches on its ring, whether or not they have a ring order yet (before
      // going live they may have none): a pool fought by hand has started too.
      const poolMatches = await executor
        .selectFrom("Match")
        .innerJoin("Round", "Round.id", "Match.roundId")
        .select("Match.id as id")
        .where("Round.stageId", "=", assignment.stageId)
        .where("Match.arenaId", "=", assignment.arenaId)
        .execute();
      phaseMatchIds.push(...poolMatches.map((row) => row.id));
    }
    if ((await startedMatchIds(executor, [...new Set(phaseMatchIds)])).size > 0) continue;
    await executor.deleteFrom("ScheduledAssignment").where("id", "=", assignment.id).execute();
    touchedStages.add(assignment.stageId);
  }
  await syncStageArtifacts(executor, [...touchedStages]);
}

/**
 * Disqualified for the whole tournament (plan 2026-12-23 phase 7 decision 7): the withdrawal rules, for this
 * tournament only. The caller has already settled the match it was given in; no other match of the fighter may run.
 */
export async function disqualifyFromTournament(executor: DbExecutor, entryId: string, now: string): Promise<void> {
  const entry = await executor
    .selectFrom("Entry")
    .innerJoin("Tournament", "Tournament.id", "Entry.tournamentId")
    .select(["Entry.id as id", "Entry.userId as userId", "Entry.tournamentId as tournamentId", "Tournament.eventId as eventId"])
    .where("Entry.id", "=", entryId)
    .executeTakeFirstOrThrow();
  await requireNoRunningBout(executor, [entry.id]);
  await removeUnstartedAssignments(executor, entry.eventId, entry.userId, entry.tournamentId);
  await withdrawFromTournament(executor, entry.id, entry.tournamentId, now);
}

/**
 * Undoes a disqualification for the tournament: void pool matches can be fought again. 409 DISQUALIFICATION_APPLIED
 * once it changed the bracket (a walkover or a replacement), as for a withdrawal.
 */
export async function undoTournamentDisqualification(executor: DbExecutor, entryId: string, now: string): Promise<void> {
  const entry = await executor.selectFrom("Entry").select(["id", "tournamentId", "eventParticipantId"]).where("id", "=", entryId).executeTakeFirstOrThrow();
  const bracket = await loadBracket(executor, entry.tournamentId);
  const voided = await executor.selectFrom("Match").select("id").where("withdrawnEntryId", "=", entryId).where("bracketKind", "is", null).execute();
  // Filled without the fighter while some of their pool matches are void: those can no longer be fought in time.
  const filledWithout = voided.length > 0 && bracket.some((match) => match.entryAId !== null || match.entryBId !== null);
  if (
    filledWithout ||
    bracket.some((match) => match.withdrawnEntryId === entryId) ||
    (await inBracketWithMarkedFinals(executor, entry.eventParticipantId, entry.tournamentId))
  ) {
    throw new HttpError(409, "The disqualification has already changed the bracket and can no longer be undone.", undefined, { reason: "DISQUALIFICATION_APPLIED" });
  }
  await executor.updateTable("Entry").set({ disqualifiedAt: null, disqualifiedByUserId: null, disqualificationReason: null }).where("id", "=", entryId).execute();
  for (const match of voided) {
    await executor.updateTable("Match").set({ withdrawnEntryId: null }).where("id", "=", match.id).execute();
    await refreshLiveBoutForMatch(executor, match.id, now);
  }
  // A bracket nobody fought in yet was filled again without the fighter; now with them.
  const filled = bracket.some((match) => match.entryAId !== null || match.entryBId !== null);
  if (filled && (await startedMatchIds(executor, bracket.map((match) => match.id))).size === 0) {
    await reseedBracket(executor, entry.tournamentId, bracket, now);
  }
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
  const bracketStageIds = [...new Set(bracket.map((match) => match.stageId))];
  const bracketStages = await executor
    .selectFrom("Stage")
    .select(["id", "type"])
    .where("tournamentId", "=", tournamentId)
    .where("id", "in", bracketStageIds)
    .where("type", "in", ["ELIMINATION", "SEMI_FINAL", "FINAL"])
    .execute();
  const rootStage = bracketStages.find((stage) => stage.type === "ELIMINATION")
    ?? bracketStages.find((stage) => stage.type === "SEMI_FINAL")
    ?? bracketStages.find((stage) => stage.type === "FINAL");
  if (!rootStage) return;
  // The bracket's waiting live bouts go with its matches; the projection below makes the new ones.
  await executor.deleteFrom("LiveBout").where("sourceMatchId", "in", bracket.map((match) => match.id)).where("status", "=", "PENDING").execute();
  await fillBracket(executor, rootStage.id);
  const live = await executor.selectFrom("LiveTournament").select("id").where("sourceTournamentId", "=", tournamentId).executeTakeFirst();
  if (live) await projectDatabaseTournament(executor, live.id, now);
}

/**
 * During the elimination: each undecided bracket match of the fighter is resolved by walkover or replacement. A
 * walkover in a semi-final sends the withdrawn fighter into the bronze match as its loser, so this repeats until
 * nothing of the fighter is left to resolve. The finals are settled by resolveWithdrawnPlaces.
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
    const isFinal = match.bracketKind === "MAIN" && match.bracketRound === lastRound;

    if (isFinal || match.bracketKind === "BRONZE") {
      // The finals: the mark, the replacement by the next in line, the wait for the bronze final, the walkover with
      // nobody left, or nobody advancing when both fighters in the match withdrew (decisions 1 and 14).
      await resolveWithdrawnPlaces(executor, tournamentId);
      continue;
    }

    // Any earlier round: the opponent wins by walkover and the bracket advances.
    await walkover(executor, match.id, entryId);
  }
}
