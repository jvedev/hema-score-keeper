import { nextBracketSlot } from "@hema/ranking";
import type { AccessUser } from "../access-user.js";
import type { DbExecutor } from "../db.js";
import { HttpError } from "../http.js";
import type { ExchangeInput } from "../live/bout-routes.js";
import { tournamentRules } from "../live/bout-display.js";
import { archiveBout, correctDatabaseBoutResult, opponentOfDisqualified, rewriteMatchResult } from "../live/database-results.js";
import { autoPlaceBracketMatch, refreshLiveBoutForMatch } from "../live/database-mode.js";
import { generateId, syncStageArtifacts, validateScheduledPhase } from "../read-model.js";
import { isEventTournamentAdmin } from "../tournaments/access.js";
import { advanceBracket, entryWithdrawn } from "../tournaments/bracket-advance.js";
import { recordDayChange } from "./day-changes.js";
import type { DayMatch, DayModel } from "./day-overview.js";
import { requireMatchesNotStarted, requireMatchNotWithdrawn } from "./event-guards.js";
import { hasEventRole } from "./event-roles.js";
import { disqualifyFromTournament, startedMatchIds, undoTournamentDisqualification } from "./withdrawal.js";

/**
 * Putting a match right on the day (plan 2026-12-23 phase 7, spec 2026-12-08 section 3.5c). Callers run each action
 * inside one transaction, so a refusal changes nothing, and bring the rings up to date afterwards
 * (`syncLiveTournaments`). A next bracket match that has started never blocks a change: it is left as it is.
 */

/** Who may change a match: admins of its tournament (Event admins included) and head referees within their scope. */
export async function mayControlMatch(executor: DbExecutor, eventId: string, tournamentId: string, user: AccessUser): Promise<boolean> {
  return (await isEventTournamentAdmin(executor, tournamentId, user)) || (await hasEventRole(executor, eventId, user.id, ["HEAD_REFEREE"], tournamentId));
}

/** 409 EVENT_NOT_LIVE unless the Event is being fought now. */
export async function requireEventLive(executor: DbExecutor, eventId: string): Promise<void> {
  const event = await executor.selectFrom("Event").select("status").where("id", "=", eventId).executeTakeFirst();
  if (!event) throw new HttpError(404, "Event not found.");
  if (event.status !== "LIVE") {
    throw new HttpError(409, "This is only possible while the event is live.", undefined, { reason: "EVENT_NOT_LIVE" });
  }
}

export interface Actor {
  user: AccessUser;
  reason: string;
  now: string;
}

export async function loadControlledMatch(executor: DbExecutor, eventId: string, matchId: string) {
  const match = await executor
    .selectFrom("Match")
    .innerJoin("Round", "Round.id", "Match.roundId")
    .innerJoin("Stage", "Stage.id", "Round.stageId")
    .innerJoin("Tournament", "Tournament.id", "Stage.tournamentId")
    .selectAll("Match")
    .select(["Stage.id as stageId", "Stage.type as stageType", "Stage.tournamentId as tournamentId", "Tournament.eventId as eventId"])
    .where("Match.id", "=", matchId)
    .executeTakeFirst();
  if (!match || match.eventId !== eventId) throw new HttpError(404, "Match not found.");
  return match;
}

type ControlledMatch = Awaited<ReturnType<typeof loadControlledMatch>>;

/** The match, once the person may change it and the Event is live. */
export async function requireControl(executor: DbExecutor, eventId: string, matchId: string, user: AccessUser): Promise<ControlledMatch> {
  const match = await loadControlledMatch(executor, eventId, matchId);
  if (!(await mayControlMatch(executor, eventId, match.tournamentId, user))) {
    throw new HttpError(403, "Only head referees and admins can change a match.", undefined, { reason: "NO_MATCH_CONTROL" });
  }
  await requireEventLive(executor, eventId);
  return match;
}

function liveBoutOf(executor: DbExecutor, matchId: string) {
  return executor.selectFrom("LiveBout").selectAll().where("sourceMatchId", "=", matchId).executeTakeFirst();
}

function requireNotRunning(bout: { status: string } | undefined): void {
  if (bout?.status === "RUNNING") {
    throw new HttpError(409, "This match is being fought; change it at its table or once it has finished.", undefined, { reason: "BOUT_RUNNING" });
  }
}

async function entryName(executor: DbExecutor, entryId: string | null): Promise<string | null> {
  if (entryId === null) return null;
  const row = await executor.selectFrom("Entry").innerJoin("User", "User.id", "Entry.userId").select("User.name as name").where("Entry.id", "=", entryId).executeTakeFirst();
  return row?.name ?? null;
}

/** A void match, a walkover, or a final waiting for a replacement has no result of its own to change. */
function requireNoWithdrawalMark(match: ControlledMatch): void {
  const marked = match.withdrawnEntryId !== null && (match.withdrawnEntryId === match.entryAId || match.withdrawnEntryId === match.entryBId);
  if (marked || match.awaitsBronzeWinner === 1) {
    throw new HttpError(409, "A fighter of this match is out of the tournament.", undefined, { reason: "FIGHTER_WITHDRAWN" });
  }
}

/** Replaces the match's exchanges and warnings; a match not fought yet gets its result this way too. */
export async function correctMatch(
  executor: DbExecutor,
  match: ControlledMatch,
  input: { exchanges: readonly ExchangeInput[]; warningsLeft: number; warningsRight: number },
  actor: Actor,
): Promise<void> {
  const bout = await liveBoutOf(executor, match.id);
  requireNotRunning(bout);
  requireNoWithdrawalMark(match);
  if (match.entryAId === null || match.entryBId === null) {
    throw new HttpError(409, "The fighters of this match are not known yet.", undefined, { reason: "FIGHTERS_UNKNOWN" });
  }
  if (!bout) {
    throw new HttpError(409, "This match has no arena yet; give it one first.", undefined, { reason: "NO_ARENA" });
  }
  await correctDatabaseBoutResult(executor, bout.id, actor.user.id, input.exchanges, actor.now, input);
  const after = await executor.selectFrom("Match").select(["scoreA", "scoreB"]).where("id", "=", match.id).executeTakeFirstOrThrow();
  await recordDayChange(executor, {
    ...changeOf(match, actor),
    kind: "RESULT_CORRECTED",
    details: { oldScoreA: match.scoreA, oldScoreB: match.scoreB, scoreA: after.scoreA, scoreB: after.scoreB },
  });
}

function changeOf(match: ControlledMatch, actor: Actor) {
  return { eventId: match.eventId, tournamentId: match.tournamentId, matchId: match.id, reason: actor.reason, byUserId: actor.user.id, at: actor.now };
}

/** Clears the result (kept as a revision), so the match waits on its ring again. */
async function clearResult(executor: DbExecutor, match: ControlledMatch, actor: Actor): Promise<void> {
  const bout = await liveBoutOf(executor, match.id);
  if (bout) {
    await archiveBout(executor, bout.id, actor.user.id, actor.now);
    await executor.deleteFrom("LiveExchange").where("boutId", "=", bout.id).execute();
    await executor
      .updateTable("LiveBout")
      .set({
        status: "PENDING", startedAt: null, finishedAt: null, clockSeconds: 0, clockRunning: 0, clockUpdatedAt: null, round: 1, period: "REGULAR",
        extension: 0, periodStartedAt: null, warningsLeft: 0, warningsRight: 0, timeoutStartedAt: null, sourceResultSignature: null,
      })
      .where("id", "=", bout.id)
      .execute();
  }
  await executor.deleteFrom("Exchange").where("matchId", "=", match.id).execute();
  await executor.updateTable("Match").set({ scoreA: null, scoreB: null, winnerEntryId: null, disqualifiedEntryId: null }).where("id", "=", match.id).execute();
  await advanceBracket(executor, match.id, { keepStarted: true });
  await refreshLiveBoutForMatch(executor, match.id, actor.now);
}

async function hasStarted(executor: DbExecutor, matchId: string): Promise<boolean> {
  return (await startedMatchIds(executor, [matchId])).size > 0;
}

/** Fight again: the result goes and the match is offered on its ring again. */
export async function resetMatch(executor: DbExecutor, match: ControlledMatch, actor: Actor): Promise<void> {
  requireNotRunning(await liveBoutOf(executor, match.id));
  await requireMatchNotWithdrawn(executor, match.id);
  if (!(await hasStarted(executor, match.id))) {
    throw new HttpError(409, "This match has not been fought yet.", undefined, { reason: "NOT_FOUGHT" });
  }
  await clearResult(executor, match, actor);
  await recordDayChange(executor, { ...changeOf(match, actor), kind: "MATCH_RESET", details: { oldScoreA: match.scoreA, oldScoreB: match.scoreB } });
}

function requireInMatch(match: ControlledMatch, entryId: string): void {
  if (entryId !== match.entryAId && entryId !== match.entryBId) throw new HttpError(400, "This fighter is not in the match.");
}

/** The opponent of the disqualified fighter wins; the score stays. A running match ends now. */
async function loseByDisqualification(executor: DbExecutor, match: ControlledMatch, entryId: string, now: string): Promise<void> {
  await executor.updateTable("Match").set({ disqualifiedEntryId: entryId }).where("id", "=", match.id).execute();
  const bout = await liveBoutOf(executor, match.id);
  if (bout?.status === "RUNNING") {
    await executor
      .updateTable("LiveBout")
      .set({ status: "DONE", finishedAt: now, clockRunning: 0, clockUpdatedAt: now, timeoutStartedAt: null })
      .where("id", "=", bout.id)
      .execute();
    await rewriteMatchResult(executor, bout.id);
    return;
  }
  await executor
    .updateTable("Match")
    .set({ winnerEntryId: opponentOfDisqualified({ ...match, disqualifiedEntryId: entryId }) })
    .where("id", "=", match.id)
    .execute();
  if (bout) await executor.updateTable("LiveBout").set({ status: "DONE" }).where("id", "=", bout.id).execute();
  await advanceBracket(executor, match.id, { keepStarted: true });
}

export async function disqualify(
  executor: DbExecutor,
  match: ControlledMatch,
  input: { entryId: string; scope: "MATCH" | "TOURNAMENT" },
  actor: Actor,
): Promise<void> {
  requireInMatch(match, input.entryId);
  const entry = await executor.selectFrom("Entry").select("disqualifiedAt").where("id", "=", input.entryId).executeTakeFirstOrThrow();
  const inMatch = match.disqualifiedEntryId === input.entryId;
  if (entry.disqualifiedAt !== null || (inMatch && input.scope === "MATCH")) {
    throw new HttpError(409, "This fighter has already been disqualified.", undefined, { reason: "ALREADY_DISQUALIFIED" });
  }
  if (match.disqualifiedEntryId !== null && !inMatch) {
    throw new HttpError(409, "The opponent has been disqualified for this match; undo that first.", undefined, { reason: "OPPONENT_DISQUALIFIED" });
  }
  const opponent = input.entryId === match.entryAId ? match.entryBId : match.entryAId;
  // A match already settled by a withdrawal stays as it is; the disqualification then only counts for the tournament.
  const marked = match.withdrawnEntryId !== null || match.awaitsBronzeWinner === 1;
  if (input.scope === "MATCH") {
    requireNoWithdrawalMark(match);
    if (opponent === null) throw new HttpError(409, "The fighters of this match are not known yet.", undefined, { reason: "FIGHTERS_UNKNOWN" });
  } else {
    // The flag first: replacements, walkovers and seeding below then leave the fighter out.
    await executor
      .updateTable("Entry")
      .set({ disqualifiedAt: actor.now, disqualifiedByUserId: actor.user.id, disqualificationReason: actor.reason })
      .where("id", "=", input.entryId)
      .execute();
  }
  if (opponent !== null && !inMatch && !marked) await loseByDisqualification(executor, match, input.entryId, actor.now);
  if (input.scope === "TOURNAMENT") await disqualifyFromTournament(executor, input.entryId, actor.now);
  await recordDayChange(executor, {
    ...changeOf(match, actor),
    kind: input.scope === "MATCH" ? "DISQUALIFIED_MATCH" : "DISQUALIFIED_TOURNAMENT",
    details: { name: await entryName(executor, input.entryId) },
  });
}

/** Undoes a disqualification: the winner follows from the score again, or the match waits to be fought. */
export async function undoDisqualification(executor: DbExecutor, match: ControlledMatch, entryId: string, actor: Actor): Promise<void> {
  requireInMatch(match, entryId);
  const entry = await executor.selectFrom("Entry").select("disqualifiedAt").where("id", "=", entryId).executeTakeFirstOrThrow();
  const inMatch = match.disqualifiedEntryId === entryId;
  if (!inMatch && entry.disqualifiedAt === null) {
    throw new HttpError(409, "This fighter has not been disqualified.", undefined, { reason: "NOT_DISQUALIFIED" });
  }
  if (inMatch) {
    const bout = await liveBoutOf(executor, match.id);
    requireNotRunning(bout);
    const exchanged = bout !== undefined
      && (await executor.selectFrom("LiveExchange").select("id").where("boutId", "=", bout.id).where("undoneAt", "is", null).executeTakeFirst()) !== undefined;
    if (exchanged) {
      await executor.updateTable("Match").set({ disqualifiedEntryId: null }).where("id", "=", match.id).execute();
      await rewriteMatchResult(executor, bout.id);
    } else if ((match.scoreA ?? 0) !== 0 || (match.scoreB ?? 0) !== 0) {
      // A result entered in the Event admin, without live exchanges.
      const a = match.scoreA ?? 0;
      const b = match.scoreB ?? 0;
      await executor
        .updateTable("Match")
        .set({ disqualifiedEntryId: null, winnerEntryId: a === b ? null : a > b ? match.entryAId : match.entryBId })
        .where("id", "=", match.id)
        .execute();
      await advanceBracket(executor, match.id, { keepStarted: true });
    } else {
      await clearResult(executor, match, actor);
    }
  }
  if (entry.disqualifiedAt !== null) await undoTournamentDisqualification(executor, entryId, actor.now);
  await recordDayChange(executor, { ...changeOf(match, actor), kind: "DISQUALIFICATION_UNDONE", details: { name: await entryName(executor, entryId) } });
}

/** Puts another fighter of the tournament on one side of a bracket match; a fought match has to be fought again. */
export async function replaceFighter(executor: DbExecutor, match: ControlledMatch, input: { side: "A" | "B"; entryId: string }, actor: Actor): Promise<void> {
  if (match.bracketKind === null) {
    throw new HttpError(409, "Fighters can only be swapped in a bracket match; pools are changed in the planner.", undefined, { reason: "POOL_MATCH" });
  }
  requireNotRunning(await liveBoutOf(executor, match.id));
  if (input.entryId === match.entryAId || input.entryId === match.entryBId) throw new HttpError(409, "This fighter is already in the match.", undefined, { reason: "ALREADY_IN_MATCH" });
  const entry = await executor.selectFrom("Entry").select(["id", "tournamentId"]).where("id", "=", input.entryId).executeTakeFirst();
  if (!entry || entry.tournamentId !== match.tournamentId) throw new HttpError(400, "This fighter is not in the tournament.");
  if (await entryWithdrawn(executor, entry.id)) {
    throw new HttpError(409, "This fighter is out of the tournament.", undefined, { reason: "FIGHTER_WITHDRAWN" });
  }
  const oldEntryId = input.side === "A" ? match.entryAId : match.entryBId;
  if (await hasStarted(executor, match.id)) await clearResult(executor, match, actor);
  await executor
    .updateTable("Match")
    .set({ ...(input.side === "A" ? { entryAId: entry.id } : { entryBId: entry.id }), awaitsBronzeWinner: 0 })
    .where("id", "=", match.id)
    .execute();
  await autoPlaceBracketMatch(executor, match.tournamentId, match.id);
  await refreshLiveBoutForMatch(executor, match.id, actor.now);
  await recordDayChange(executor, {
    ...changeOf(match, actor),
    kind: "FIGHTER_REPLACED",
    details: { oldName: await entryName(executor, oldEntryId), name: await entryName(executor, entry.id) },
  });
}

async function requireArena(executor: DbExecutor, eventId: string, arenaId: string) {
  const arena = await executor.selectFrom("Arena").select(["id", "name", "eventId"]).where("id", "=", arenaId).executeTakeFirst();
  if (!arena || arena.eventId !== eventId) throw new HttpError(404, "Arena not found.");
  return arena;
}

/** The last bout order given on an arena in a time slot, over all stages. */
async function lastOrder(executor: DbExecutor, arenaId: string, timeSlotId: string): Promise<number> {
  const row = await executor
    .selectFrom("ScheduledMatch")
    .innerJoin("ScheduledPhase", "ScheduledPhase.id", "ScheduledMatch.scheduledPhaseId")
    .select((eb) => eb.fn.max("ScheduledMatch.order").as("last"))
    .where("ScheduledPhase.arenaId", "=", arenaId)
    .where("ScheduledPhase.timeSlotId", "=", timeSlotId)
    .executeTakeFirst();
  return row?.last ?? 0;
}

/**
 * Moves an unfought match to another arena in the same time slot, at the end of the list there: a bracket match on its
 * own (its stage gets a phase on that arena when it has none), a pool match with its whole pool.
 */
export async function moveMatch(executor: DbExecutor, match: ControlledMatch, arenaId: string, actor: Actor): Promise<void> {
  const arena = await requireArena(executor, match.eventId, arenaId);
  if (match.bracketKind === null) {
    await movePool(executor, match, arena, actor);
    return;
  }
  await requireMatchesNotStarted(executor, [match.id]);
  const phases = await executor
    .selectFrom("ScheduledPhase")
    .innerJoin("ScheduleTimeSlot", "ScheduleTimeSlot.id", "ScheduledPhase.timeSlotId")
    .innerJoin("Arena", "Arena.id", "ScheduledPhase.arenaId")
    .select(["ScheduledPhase.id as id", "ScheduledPhase.arenaId as arenaId", "ScheduledPhase.timeSlotId as timeSlotId", "Arena.name as arenaName"])
    .where("ScheduledPhase.stageId", "=", match.stageId)
    .orderBy("ScheduleTimeSlot.order")
    .execute();
  const scheduled = await executor.selectFrom("ScheduledMatch").select("scheduledPhaseId").where("matchId", "=", match.id).executeTakeFirst();
  // A match without a place yet goes into its stage's first time slot.
  const current = scheduled ? phases.find((phase) => phase.id === scheduled.scheduledPhaseId) : undefined;
  const timeSlotId = (current ?? phases[0])?.timeSlotId;
  if (timeSlotId === undefined) {
    throw new HttpError(409, "This stage has no time slot yet; plan it first.", undefined, { reason: "STAGE_NOT_PLANNED" });
  }
  if (current?.arenaId === arena.id) throw new HttpError(409, "The match is already on this arena.", undefined, { reason: "SAME_ARENA" });
  let phaseId = phases.find((phase) => phase.arenaId === arena.id && phase.timeSlotId === timeSlotId)?.id;
  if (phaseId === undefined) {
    await validateScheduledPhase(executor, match.stageId, arena.id, timeSlotId);
    phaseId = generateId();
    await executor.insertInto("ScheduledPhase").values({ id: phaseId, stageId: match.stageId, arenaId: arena.id, timeSlotId }).execute();
    await syncStageArtifacts(executor, [match.stageId]);
  }
  const order = (await lastOrder(executor, arena.id, timeSlotId)) + 1;
  await executor.deleteFrom("ScheduledMatch").where("matchId", "=", match.id).execute();
  await executor.insertInto("ScheduledMatch").values({ matchId: match.id, scheduledPhaseId: phaseId, order }).execute();
  await recordDayChange(executor, { ...changeOf(match, actor), kind: "MATCH_MOVED", details: { from: current?.arenaName ?? null, to: arena.name } });
}

async function movePool(executor: DbExecutor, match: ControlledMatch, arena: { id: string; name: string }, actor: Actor): Promise<void> {
  const round = await executor.selectFrom("Round").select("roundNumber").where("id", "=", match.roundId).executeTakeFirstOrThrow();
  const phase = match.arenaId === null
    ? undefined
    : await executor
        .selectFrom("ScheduledPhase")
        .innerJoin("ScheduleTimeSlot", "ScheduleTimeSlot.id", "ScheduledPhase.timeSlotId")
        .innerJoin("Arena", "Arena.id", "ScheduledPhase.arenaId")
        .select(["ScheduledPhase.id as id", "ScheduledPhase.arenaId as arenaId", "ScheduledPhase.timeSlotId as timeSlotId", "Arena.name as arenaName"])
        .where("ScheduledPhase.stageId", "=", match.stageId)
        .where("ScheduledPhase.arenaId", "=", match.arenaId)
        .where("ScheduleTimeSlot.order", "=", round.roundNumber)
        .executeTakeFirst();
  if (!phase) throw new HttpError(409, "This pool has no time slot yet; plan it first.", undefined, { reason: "STAGE_NOT_PLANNED" });
  if (phase.arenaId === arena.id) throw new HttpError(409, "The pool is already on this arena.", undefined, { reason: "SAME_ARENA" });
  const pool = await executor.selectFrom("Match").select("id").where("roundId", "=", match.roundId).where("arenaId", "=", phase.arenaId).execute();
  const matchIds = pool.map((row) => row.id);
  if ((await startedMatchIds(executor, matchIds)).size > 0) {
    throw new HttpError(409, "This pool has started and can no longer move.", undefined, { reason: "POOL_STARTED" });
  }
  const taken = await executor
    .selectFrom("ScheduledPhase")
    .select("id")
    .where("stageId", "=", match.stageId)
    .where("arenaId", "=", arena.id)
    .where("timeSlotId", "=", phase.timeSlotId)
    .executeTakeFirst();
  if (taken) throw new HttpError(409, "Another pool of this stage is on that arena in this time slot.", undefined, { reason: "ARENA_TAKEN" });
  // The matches keep their ids and their order; they come after what is planned on the other arena.
  const orders = await executor.selectFrom("ScheduledMatch").select(["matchId", "order"]).where("matchId", "in", matchIds).orderBy("order").execute();
  await executor.deleteFrom("ScheduledMatch").where("matchId", "in", matchIds).execute();
  await validateScheduledPhase(executor, match.stageId, arena.id, phase.timeSlotId, phase.id);
  const last = await lastOrder(executor, arena.id, phase.timeSlotId);
  await executor.updateTable("ScheduledPhase").set({ arenaId: arena.id }).where("id", "=", phase.id).execute();
  await executor.updateTable("Match").set({ arenaId: arena.id }).where("id", "in", matchIds).execute();
  for (const [index, row] of orders.entries()) {
    await executor.insertInto("ScheduledMatch").values({ matchId: row.matchId, scheduledPhaseId: phase.id, order: last + index + 1 }).execute();
  }
  await syncStageArtifacts(executor, [match.stageId]);
  await recordDayChange(executor, { ...changeOf(match, actor), kind: "POOL_MOVED", details: { from: phase.arenaName, to: arena.name } });
}

// ---------- what the match page needs to know ----------

export interface ApiDayDependent {
  kind: "NEXT_MATCH_STARTED" | "BRACKET_FILLED";
  /** The next match, for NEXT_MATCH_STARTED. */
  matchId: string | null;
  names: string | null;
  /** The next match has another fighter than this result says: only changing it by hand puts that right. */
  differs: boolean;
}

export interface ApiDayMatchControl {
  /** Out by a disqualification, per side. */
  disqualified: { A: "MATCH" | "TOURNAMENT" | null; B: "MATCH" | "TOURNAMENT" | null };
  /** What already builds on this result and does not change by itself. */
  dependents: ApiDayDependent[];
  /** The fighters who can be put into this bracket match; empty for a pool match. */
  fighters: Array<{ entryId: string; name: string }>;
  moves: "MATCH" | "POOL";
  /** Rounds a match has by the tournament's rules; exchanges belong to one. */
  rounds: number;
  /** Where the match, or its whole pool, can go; empty when it can no longer move. */
  arenas: Array<{ id: string; name: string }>;
}

function dependentsOf(model: DayModel, match: DayMatch): ApiDayDependent[] {
  const bracket = [...model.matches.values()].filter((other) => other.tournamentId === match.tournamentId && other.bracketKind !== null);
  if (match.bracketKind === null) {
    const filled = match.stageType === "POOL" && bracket.some((other) => other.entryA !== null || other.entryB !== null);
    return filled ? [{ kind: "BRACKET_FILLED", matchId: null, names: null, differs: false }] : [];
  }
  if (match.bracketKind !== "MAIN" || match.bracketRound === null || match.bracketPosition === null) return [];
  const lastRound = Math.max(...bracket.filter((other) => other.bracketKind === "MAIN").map((other) => other.bracketRound ?? 0));
  const next = nextBracketSlot(2 ** (lastRound + 1), match.bracketRound, match.bracketPosition);
  const winner = match.winnerEntryId;
  const loser = winner === null ? null : winner === match.entryA?.id ? (match.entryB?.id ?? null) : (match.entryA?.id ?? null);
  const targets: Array<{ target: DayMatch | undefined; side: "A" | "B"; expected: string | null }> = [];
  if (next) {
    targets.push({
      target: bracket.find((other) => other.bracketKind === "MAIN" && other.bracketRound === next.round && other.bracketPosition === next.position),
      side: next.side,
      expected: winner,
    });
  }
  if (match.bracketRound === lastRound - 1) {
    targets.push({ target: bracket.find((other) => other.bracketKind === "BRONZE"), side: match.bracketPosition % 2 === 0 ? "A" : "B", expected: loser });
  }
  return targets.flatMap(({ target, side, expected }) => {
    if (!target || (!target.done && !target.running)) return [];
    const placed = (side === "A" ? target.entryA : target.entryB)?.id ?? null;
    return [{
      kind: "NEXT_MATCH_STARTED" as const,
      matchId: target.id,
      names: `${target.entryA?.name ?? "?"} – ${target.entryB?.name ?? "?"}`,
      differs: placed !== expected,
    }];
  });
}

export async function loadMatchControl(executor: DbExecutor, model: DayModel, match: DayMatch): Promise<ApiDayMatchControl> {
  const entries = await executor
    .selectFrom("Entry")
    .innerJoin("EventParticipant", "EventParticipant.id", "Entry.eventParticipantId")
    .innerJoin("User", "User.id", "Entry.userId")
    .select(["Entry.id as id", "Entry.disqualifiedAt as disqualifiedAt", "EventParticipant.status as status", "User.name as name"])
    .where("Entry.tournamentId", "=", match.tournamentId)
    .orderBy("User.name")
    .orderBy("Entry.id")
    .execute();
  const disqualified = (entryId: string | undefined) => {
    if (entryId === undefined) return null;
    if (entries.some((entry) => entry.id === entryId && entry.disqualifiedAt !== null)) return "TOURNAMENT" as const;
    return match.disqualifiedEntryId === entryId ? ("MATCH" as const) : null;
  };
  const isPool = match.bracketKind === null;
  const phase = model.phases.find((candidate) => candidate.id === match.phaseId);
  const group = isPool ? (phase?.matches ?? []) : [match];
  const started = (await startedMatchIds(executor, group.map((other) => other.id))).size > 0;
  const planned = isPool ? phase !== undefined : model.phases.some((candidate) => candidate.stage.id === match.stageId);
  // An arena holds one pool of a stage per time slot.
  const taken = new Set(
    isPool && phase
      ? model.phases.filter((other) => other.stage.id === phase.stage.id && other.slot.id === phase.slot.id).map((other) => other.arena.id)
      : [phase?.arena.id],
  );
  return {
    disqualified: { A: disqualified(match.entryA?.id), B: disqualified(match.entryB?.id) },
    dependents: dependentsOf(model, match),
    fighters: isPool
      ? []
      : entries
          .filter((entry) => entry.status !== "WITHDRAWN" && entry.disqualifiedAt === null && entry.id !== match.entryA?.id && entry.id !== match.entryB?.id)
          .map((entry) => ({ entryId: entry.id, name: entry.name })),
    moves: isPool ? "POOL" : "MATCH",
    rounds: match.live ? (await tournamentRules(executor, match.live.tournamentId)).format.rounds : 1,
    arenas: started || !planned ? [] : model.arenas.filter((arena) => !taken.has(arena.id)).map(({ id, name }) => ({ id, name })),
  };
}
