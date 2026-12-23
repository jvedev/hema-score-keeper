import { randomUUID } from "node:crypto";
import type { BackendDatabase, DbExecutor } from "../db.js";
import { sql } from "kysely";
import { HttpError } from "../http.js";
import { newKeeperToken } from "./ring-keeper.js";
import { settleRingTournaments } from "./ring-tournament.js";

interface ScheduledPhaseSource {
  id: string;
  stageId: string;
  arenaId: string;
  arenaName: string;
  arenaOrder: number;
  leftColor: string;
  rightColor: string;
  timeSlotId: string;
  timeSlotOrder: number;
  isBreak: number;
  arenaEventId: string;
  scheduleEventId: string;
}

interface MatchSource {
  matchId: string;
  roundId: string;
  roundNumber: number;
  stageId: string;
  stageType: string;
  arenaId: string | null;
  entryAId: string | null;
  entryAUserId: string | null;
  entryAName: string | null;
  entryASeed: number | null;
  entryATournamentId: string | null;
  entryBId: string | null;
  entryBUserId: string | null;
  entryBName: string | null;
  entryBSeed: number | null;
  entryBTournamentId: string | null;
  /** 1 when the match already has a score, winner or exchanges (entered in Event-admin, or a projected live result). */
  hasResult: number;
  /** The entry that withdrew from the Event before this match was fought (plan 2026-12-09 decision 1), or null. */
  withdrawnEntryId: string | null;
  /** 1 when that side's fighter has withdrawn from the Event. */
  entryAWithdrawn: number;
  entryBWithdrawn: number;
}

interface ProjectedBout extends MatchSource {
  scheduledPhaseId: string;
  arenaId: string;
  timeSlotId: string;
  timeSlotOrder: number;
  arenaName: string;
  arenaOrder: number;
  leftColor: string;
  rightColor: string;
  order: number;
  fighterLeftId: string | null;
  fighterRightId: string | null;
}

export interface DatabaseProjectionResult {
  rings: number;
  bouts: number;
  removedBouts: number;
}

export async function activateDatabaseTournament(
  executor: DbExecutor,
  sourceTournamentId: string,
  userId: string,
  now: string,
  options: { allowEmpty?: boolean } = {},
): Promise<{ id: string; projection: DatabaseProjectionResult }> {
  const source = await executor
    .selectFrom("Tournament")
    .innerJoin("Event", "Event.id", "Tournament.eventId")
    .select(["Tournament.id", "Tournament.eventId", "Tournament.name"])
    .where("Tournament.id", "=", sourceTournamentId)
    .executeTakeFirst();
  if (!source) throw new HttpError(404, "Tournament not found.");

  const existing = await executor
    .selectFrom("LiveTournament")
    .select("id")
    .where("sourceTournamentId", "=", sourceTournamentId)
    .executeTakeFirst();
  if (existing) throw new HttpError(409, "Live scoring is already active for this tournament.");
  if (!options.allowEmpty && (await loadScheduledPhases(executor, sourceTournamentId)).length === 0) {
    throw new HttpError(409, "Schedule at least one tournament phase before activating live scoring.");
  }

  const id = randomUUID();
  await executor.insertInto("LiveTournament").values({
    id,
    name: source.name,
    sourceTournamentId,
    createdByUserId: userId,
    createdAt: now,
  }).execute();

  const projection = await projectDatabaseTournament(executor, id, now);
  return { id, projection };
}

export async function projectDatabaseTournament(
  executor: DbExecutor,
  liveTournamentId: string,
  now: string,
): Promise<DatabaseProjectionResult> {
  const liveTournament = await executor
    .selectFrom("LiveTournament")
    .select(["id", "sourceTournamentId"])
    .where("id", "=", liveTournamentId)
    .executeTakeFirst();
  if (!liveTournament) throw new HttpError(404, "Live tournament not found.");

  const sourceTournamentId = liveTournament.sourceTournamentId;
  const sourceTournament = await executor
    .selectFrom("Tournament")
    .select(["id", "eventId"])
    .where("id", "=", sourceTournamentId)
    .executeTakeFirst();
  if (!sourceTournament) throw new HttpError(409, "The source tournament no longer exists.");

  // An Event that goes live activates unplanned tournaments too; they project nothing until they are planned.
  const phases = await loadScheduledPhases(executor, sourceTournamentId);
  for (const phase of phases) {
    if (phase.arenaEventId !== sourceTournament.eventId || phase.scheduleEventId !== sourceTournament.eventId) {
      throw new HttpError(409, "A scheduled phase references an arena or time slot from another event.");
    }
    if (phase.isBreak !== 0) throw new HttpError(409, "A scheduled phase cannot use a break time slot.");
  }

  const matches = await loadSourceMatches(executor, sourceTournamentId);
  await ensurePoolMatchOrders(executor, sourceTournamentId, matches, phases);
  await placeUnscheduledBracketMatches(executor, sourceTournamentId);
  const scheduledMatches = await executor
    .selectFrom("ScheduledMatch")
    .selectAll()
    .where("matchId", "in", matches.map((match) => match.matchId))
    .execute();
  const scheduledByMatchId = new Map(scheduledMatches.map((row) => [row.matchId, row] as const));
  const phaseById = new Map(phases.map((phase) => [phase.id, phase] as const));

  const desired: ProjectedBout[] = [];
  for (const match of matches) {
    const scheduled = scheduledByMatchId.get(match.matchId);
    if (match.stageType === "POOL" && match.arenaId === null) continue;
    if (match.stageType !== "POOL" && !scheduled) continue;
    // A scheduled bracket match whose fighters are not known yet stays a waiting bout (empty names);
    // auto-placement (below) only assigns rings once both fighters are known.
    if (!scheduled) {
      throw new HttpError(409, `Pool match "${match.matchId}" has no generated ring order.`);
    }
    desired.push(toProjectedBout(match, scheduled, phaseById.get(scheduled.scheduledPhaseId), sourceTournamentId));
  }

  await populateFighterIdentities(executor, liveTournamentId, desired, now);
  const ringIds = await reconcileRings(executor, liveTournamentId, phases);
  const removedBouts = await reconcileBouts(executor, liveTournamentId, desired, ringIds, now);
  await settleRingTournaments(executor, sourceTournament.eventId);

  return {
    rings: new Set(phases.map((phase) => phase.arenaId)).size,
    bouts: desired.length,
    removedBouts,
  };
}

function toProjectedBout(
  match: MatchSource,
  scheduled: { scheduledPhaseId: string; order: number },
  phase: ScheduledPhaseSource | undefined,
  sourceTournamentId: string,
): ProjectedBout {
  if (!phase || phase.stageId !== match.stageId) {
    throw new HttpError(409, `Match "${match.matchId}" references a scheduled phase from another stage.`);
  }
  if (match.stageType === "POOL" && match.arenaId !== phase.arenaId) {
    throw new HttpError(409, `Pool match "${match.matchId}" is scheduled on a different ring than its generated arena.`);
  }
  validateMatchEntries(match, sourceTournamentId);
  return {
    ...match,
    scheduledPhaseId: phase.id,
    arenaId: phase.arenaId,
    timeSlotId: phase.timeSlotId,
    timeSlotOrder: phase.timeSlotOrder,
    arenaName: phase.arenaName,
    arenaOrder: phase.arenaOrder,
    leftColor: phase.leftColor,
    rightColor: phase.rightColor,
    order: scheduled.order,
    fighterLeftId: null,
    fighterRightId: null,
  };
}

/**
 * Brings one live bout up to date with its source match after the match's fighters changed (bracket advancing) or
 * a fighter withdrew, exactly as a full projection would for that bout: fighter names, identities, the withdrawn side
 * and the schedule signature. Only a bout that has not started (PENDING, no exchanges) is touched; a match without a
 * live bout is left alone.
 */
export async function refreshLiveBoutForMatch(executor: DbExecutor, matchId: string, now: string): Promise<void> {
  const bout = await executor.selectFrom("LiveBout").select(["id", "tournamentId", "status"]).where("sourceMatchId", "=", matchId).executeTakeFirst();
  if (!bout || bout.status !== "PENDING") return;
  if (await executor.selectFrom("LiveExchange").select("id").where("boutId", "=", bout.id).executeTakeFirst()) return;
  const liveTournament = await executor.selectFrom("LiveTournament").select("sourceTournamentId").where("id", "=", bout.tournamentId).executeTakeFirst();
  if (!liveTournament) return;
  const match = (await loadSourceMatches(executor, liveTournament.sourceTournamentId)).find((item) => item.matchId === matchId);
  const scheduled = await executor.selectFrom("ScheduledMatch").selectAll().where("matchId", "=", matchId).executeTakeFirst();
  if (!match || !scheduled) return;
  const phase = (await loadScheduledPhases(executor, liveTournament.sourceTournamentId)).find((item) => item.id === scheduled.scheduledPhaseId);
  const projected = toProjectedBout(match, scheduled, phase, liveTournament.sourceTournamentId);
  await populateFighterIdentities(executor, bout.tournamentId, [projected], now);
  await executor
    .updateTable("LiveBout")
    .set({
      fighterLeft: projected.entryAName ?? "",
      fighterRight: projected.entryBName ?? "",
      fighterLeftId: projected.fighterLeftId,
      fighterRightId: projected.fighterRightId,
      withdrawnSide: withdrawnSideOf(projected),
      sourceScheduleSignature: sourceSignature(projected),
    })
    .where("id", "=", bout.id)
    .execute();
}

async function loadScheduledPhases(executor: DbExecutor, tournamentId: string): Promise<ScheduledPhaseSource[]> {
  return executor
    .selectFrom("ScheduledPhase")
    .innerJoin("Stage", "Stage.id", "ScheduledPhase.stageId")
    .innerJoin("Arena", "Arena.id", "ScheduledPhase.arenaId")
    .innerJoin("ScheduleTimeSlot", "ScheduleTimeSlot.id", "ScheduledPhase.timeSlotId")
    .innerJoin("EventSchedule", "EventSchedule.id", "ScheduleTimeSlot.scheduleId")
    .select([
      "ScheduledPhase.id as id",
      "ScheduledPhase.stageId as stageId",
      "ScheduledPhase.arenaId as arenaId",
      "Arena.name as arenaName",
      "Arena.order as arenaOrder",
      "Arena.leftColor as leftColor",
      "Arena.rightColor as rightColor",
      "ScheduledPhase.timeSlotId as timeSlotId",
      "ScheduleTimeSlot.order as timeSlotOrder",
      "ScheduleTimeSlot.isBreak as isBreak",
      "Arena.eventId as arenaEventId",
      "EventSchedule.eventId as scheduleEventId",
    ])
    .where("Stage.tournamentId", "=", tournamentId)
    .orderBy("ScheduleTimeSlot.order")
    .orderBy("Arena.order")
    .orderBy("ScheduledPhase.id")
    .execute();
}

/**
 * Bracket matches become visible on the rings without manual planning (spec 2026-10-25, section 11.1):
 * a bracket match with both fighters known and no scheduled placement is placed in the next free order
 * of a scheduled phase of its own stage, chosen round-robin over that stage's phases by bracket order
 * (bracket round, then position, MAIN matches before the round's BRONZE match). A match that already has
 * a placement (manual or earlier automation) is never touched. A no-op when the stage has no scheduled
 * phases or a fighter is still unknown.
 */
export async function placeUnscheduledBracketMatches(executor: DbExecutor, tournamentId: string): Promise<void> {
  const bracketMatches = await loadBracketMatches(executor, tournamentId);
  if (bracketMatches.length === 0) return;
  const scheduled = await executor
    .selectFrom("ScheduledMatch")
    .selectAll()
    .where(
      "matchId",
      "in",
      bracketMatches.map((match) => match.id),
    )
    .execute();
  const scheduledMatchIds = new Set(scheduled.map((row) => row.matchId));
  for (let index = 0; index < bracketMatches.length; index += 1) {
    await placeBracketMatch(executor, tournamentId, bracketMatches, index, scheduledMatchIds);
  }
}

/**
 * Single-match variant used by bracket advancement: places one bracket match as soon as both of its
 * fighters are known, so the waiting live bout can pick the placement up in the same transaction.
 */
export async function autoPlaceBracketMatch(executor: DbExecutor, tournamentId: string, matchId: string): Promise<void> {
  const bracketMatches = await loadBracketMatches(executor, tournamentId);
  const index = bracketMatches.findIndex((match) => match.id === matchId);
  if (index === -1) return;
  const scheduled = await executor.selectFrom("ScheduledMatch").selectAll().where("matchId", "=", matchId).executeTakeFirst();
  await placeBracketMatch(executor, tournamentId, bracketMatches, index, new Set(scheduled ? [matchId] : []));
}

interface BracketMatchSource {
  id: string;
  stageId: string;
  entryAId: string | null;
  entryBId: string | null;
}

async function loadBracketMatches(executor: DbExecutor, tournamentId: string): Promise<BracketMatchSource[]> {
  const rows = await executor
    .selectFrom("Match")
    .innerJoin("Round", "Round.id", "Match.roundId")
    .innerJoin("Stage", "Stage.id", "Round.stageId")
    .select([
      "Match.id as id",
      "Stage.id as stageId",
      "Match.entryAId as entryAId",
      "Match.entryBId as entryBId",
      "Match.bracketRound as bracketRound",
      "Match.bracketPosition as bracketPosition",
      "Match.bracketKind as bracketKind",
    ])
    .where("Stage.tournamentId", "=", tournamentId)
    .where("Match.bracketKind", "is not", null)
    .execute();
  return rows.sort(
    (left, right) =>
      (left.bracketRound ?? 0) - (right.bracketRound ?? 0)
      || (left.bracketKind === "BRONZE" ? 1 : 0) - (right.bracketKind === "BRONZE" ? 1 : 0)
      || (left.bracketPosition ?? 0) - (right.bracketPosition ?? 0),
  );
}

async function placeBracketMatch(
  executor: DbExecutor,
  tournamentId: string,
  bracketMatches: BracketMatchSource[],
  index: number,
  alreadyScheduled: Set<string>,
): Promise<void> {
  const match = bracketMatches[index]!;
  if (alreadyScheduled.has(match.id)) return;
  if (match.entryAId === null || match.entryBId === null) return;
  const phases = (await loadScheduledPhases(executor, tournamentId)).filter((phase) => phase.stageId === match.stageId);
  if (phases.length === 0) return;
  const phase = phases[index % phases.length]!;
  const used = new Set(
    (await executor.selectFrom("ScheduledMatch").select("order").where("scheduledPhaseId", "=", phase.id).execute()).map((row) => row.order),
  );
  let order = 1;
  while (used.has(order)) order += 1;
  await executor.insertInto("ScheduledMatch").values({ matchId: match.id, scheduledPhaseId: phase.id, order }).execute();
}

async function loadSourceMatches(executor: DbExecutor, tournamentId: string): Promise<MatchSource[]> {
  return executor
    .selectFrom("Match")
    .innerJoin("Round", "Round.id", "Match.roundId")
    .innerJoin("Stage", "Stage.id", "Round.stageId")
    .leftJoin("Entry as EntryA", "EntryA.id", "Match.entryAId")
    .leftJoin("User as UserA", "UserA.id", "EntryA.userId")
    .leftJoin("Entry as EntryB", "EntryB.id", "Match.entryBId")
    .leftJoin("User as UserB", "UserB.id", "EntryB.userId")
    .leftJoin("EventParticipant as ParticipantA", "ParticipantA.id", "EntryA.eventParticipantId")
    .leftJoin("EventParticipant as ParticipantB", "ParticipantB.id", "EntryB.eventParticipantId")
    .select([
      "Match.id as matchId",
      "Match.roundId as roundId",
      "Round.roundNumber as roundNumber",
      "Stage.id as stageId",
      "Stage.type as stageType",
      "Match.arenaId as arenaId",
      "EntryA.id as entryAId",
      "EntryA.userId as entryAUserId",
      "UserA.name as entryAName",
      "EntryA.seed as entryASeed",
      "EntryA.tournamentId as entryATournamentId",
      "EntryB.id as entryBId",
      "EntryB.userId as entryBUserId",
      "UserB.name as entryBName",
      "EntryB.seed as entryBSeed",
      "EntryB.tournamentId as entryBTournamentId",
      "Match.withdrawnEntryId as withdrawnEntryId",
      sql<number>`(CASE WHEN "ParticipantA"."status" = 'WITHDRAWN' OR "EntryA"."disqualifiedAt" IS NOT NULL THEN 1 ELSE 0 END)`.as("entryAWithdrawn"),
      sql<number>`(CASE WHEN "ParticipantB"."status" = 'WITHDRAWN' OR "EntryB"."disqualifiedAt" IS NOT NULL THEN 1 ELSE 0 END)`.as("entryBWithdrawn"),
      sql<number>`(CASE WHEN "Match"."scoreA" IS NOT NULL OR "Match"."scoreB" IS NOT NULL OR "Match"."winnerEntryId" IS NOT NULL
        OR EXISTS (SELECT 1 FROM "Exchange" WHERE "Exchange"."matchId" = "Match"."id") THEN 1 ELSE 0 END)`.as("hasResult"),
    ])
    .where("Stage.tournamentId", "=", tournamentId)
    .execute();
}

async function ensurePoolMatchOrders(
  executor: DbExecutor,
  sourceTournamentId: string,
  matches: MatchSource[],
  phases: ScheduledPhaseSource[],
): Promise<void> {
  const phaseByPoolRound = new Map<string, ScheduledPhaseSource>();
  for (const phase of phases) {
    const key = `${phase.stageId}\0${phase.arenaId}\0${phase.timeSlotOrder}`;
    if (phaseByPoolRound.has(key)) {
      throw new HttpError(409, "A pool round has more than one matching phase on the same ring and time slot.");
    }
    phaseByPoolRound.set(key, phase);
  }

  const matchIds = matches.map((match) => match.matchId);
  const existingRows = matchIds.length === 0
    ? []
    : await executor.selectFrom("ScheduledMatch").selectAll().where("matchId", "in", matchIds).execute();
  const existingByMatchId = new Map(existingRows.map((row) => [row.matchId, row] as const));
  const pendingByGroup = new Map<string, Array<{ phase: ScheduledPhaseSource; match: MatchSource }>>();

  for (const match of matches) {
    if (match.stageType !== "POOL") {
      const scheduled = existingByMatchId.get(match.matchId);
      if (!scheduled) continue;
      const phase = phases.find((candidate) => candidate.id === scheduled.scheduledPhaseId);
      if (!phase || phase.stageId !== match.stageId) {
        throw new HttpError(409, `Bracket match "${match.matchId}" references a phase from another stage.`);
      }
      continue;
    }

    const existing = existingByMatchId.get(match.matchId);
    if (match.arenaId === null) {
      if (existing) {
        await executor.deleteFrom("ScheduledMatch").where("matchId", "=", match.matchId).execute();
        existingByMatchId.delete(match.matchId);
      }
      continue;
    }
    validateMatchEntries(match, sourceTournamentId);
    const phase = phaseByPoolRound.get(`${match.stageId}\0${match.arenaId}\0${match.roundNumber}`);
    if (!phase) {
      throw new HttpError(409, `Pool match "${match.matchId}" has an arena but no phase for its generated round.`);
    }
    if (existing && existing.scheduledPhaseId !== phase.id) {
      await executor.deleteFrom("ScheduledMatch").where("matchId", "=", match.matchId).execute();
      existingByMatchId.delete(match.matchId);
    }
    const key = `${phase.arenaId}\0${phase.timeSlotId}`;
    const bucket = pendingByGroup.get(key) ?? [];
    bucket.push({ phase, match });
    pendingByGroup.set(key, bucket);
  }

  const phaseById = new Map(phases.map((phase) => [phase.id, phase] as const));
  const allScheduled = await executor.selectFrom("ScheduledMatch").selectAll().execute();
  const occupiedByGroup = new Map<string, Set<number>>();
  const duplicateGroups = new Set<string>();
  for (const scheduled of allScheduled) {
    const phase = phaseById.get(scheduled.scheduledPhaseId);
    if (!phase) continue;
    const key = `${phase.arenaId}\0${phase.timeSlotId}`;
    const orders = occupiedByGroup.get(key) ?? new Set<number>();
    if (orders.has(scheduled.order)) duplicateGroups.add(key);
    orders.add(scheduled.order);
    occupiedByGroup.set(key, orders);
  }
  if (duplicateGroups.size > 0) {
    throw new HttpError(409, "The event schedule contains duplicate bout orders on the same ring and time slot.");
  }

  for (const [groupKey, bucket] of pendingByGroup) {
    const used = occupiedByGroup.get(groupKey) ?? new Set<number>();
    bucket.sort((left, right) => compareGeneratedPoolMatches(left.match, right.match)
      || left.phase.stageId.localeCompare(right.phase.stageId));
    for (const { phase, match } of bucket) {
      if (existingByMatchId.has(match.matchId)) continue;
      let order = 1;
      while (used.has(order)) order += 1;
      await executor.insertInto("ScheduledMatch").values({
        matchId: match.matchId,
        scheduledPhaseId: phase.id,
        order,
      }).execute();
      used.add(order);
      existingByMatchId.set(match.matchId, { matchId: match.matchId, scheduledPhaseId: phase.id, order });
    }
    occupiedByGroup.set(groupKey, used);
  }
}

function compareGeneratedPoolMatches(left: MatchSource, right: MatchSource): number {
  const leftEntries = [
    { id: left.entryAId ?? "", seed: left.entryASeed },
    { id: left.entryBId ?? "", seed: left.entryBSeed },
  ].sort(compareSeededEntries);
  const rightEntries = [
    { id: right.entryAId ?? "", seed: right.entryASeed },
    { id: right.entryBId ?? "", seed: right.entryBSeed },
  ].sort(compareSeededEntries);
  return compareSeededEntries(leftEntries[0]!, rightEntries[0]!)
    || compareSeededEntries(leftEntries[1]!, rightEntries[1]!);
}

function compareSeededEntries(left: { id: string; seed: number | null }, right: { id: string; seed: number | null }): number {
  return (left.seed ?? Number.MAX_SAFE_INTEGER) - (right.seed ?? Number.MAX_SAFE_INTEGER)
    || left.id.localeCompare(right.id);
}

function validateMatchEntries(match: MatchSource, tournamentId: string): void {
  for (const [side, entryId, entryUserId, entryName, entryTournamentId] of [
    ["left", match.entryAId, match.entryAUserId, match.entryAName, match.entryATournamentId],
    ["right", match.entryBId, match.entryBUserId, match.entryBName, match.entryBTournamentId],
  ] as const) {
    if (entryId === null) continue;
    if (entryTournamentId !== tournamentId || entryUserId === null || entryName === null) {
      throw new HttpError(409, `Match "${match.matchId}" has an invalid ${side} fighter reference.`);
    }
  }
}

async function populateFighterIdentities(
  executor: DbExecutor,
  liveTournamentId: string,
  bouts: ProjectedBout[],
  now: string,
): Promise<void> {
  const fighterEntries = new Map<string, { name: string }>();
  for (const bout of bouts) {
    if (bout.entryAUserId && bout.entryAName !== null) fighterEntries.set(bout.entryAUserId, { name: bout.entryAName });
    if (bout.entryBUserId && bout.entryBName !== null) fighterEntries.set(bout.entryBUserId, { name: bout.entryBName });
  }
  if (fighterEntries.size === 0) return;

  const existing = await executor.selectFrom("LiveTournamentFighter")
    .select(["id", "userId", "name"])
    .where("tournamentId", "=", liveTournamentId)
    .where("userId", "in", [...fighterEntries.keys()])
    .execute();
  const identityByUserId = new Map(existing.map((row) => [row.userId, row.id] as const));
  for (const [userId, fighter] of fighterEntries) {
    const identityId = identityByUserId.get(userId);
    if (identityId) {
      await executor.updateTable("LiveTournamentFighter")
        .set({ name: fighter.name, updatedAt: now })
        .where("id", "=", identityId)
        .execute();
      continue;
    }
    const id = randomUUID();
    await executor.insertInto("LiveTournamentFighter").values({
      id,
      tournamentId: liveTournamentId,
      name: fighter.name,
      userId,
      createdAt: now,
      updatedAt: now,
    }).execute();
    identityByUserId.set(userId, id);
  }

  const identityByEntryUserId = identityByUserId;
  for (const bout of bouts) {
    bout.fighterLeftId = bout.entryAUserId ? identityByEntryUserId.get(bout.entryAUserId) ?? null : null;
    bout.fighterRightId = bout.entryBUserId ? identityByEntryUserId.get(bout.entryBUserId) ?? null : null;
  }
}

async function reconcileRings(
  executor: DbExecutor,
  liveTournamentId: string,
  phases: ScheduledPhaseSource[],
): Promise<Map<string, string>> {
  const liveTournament = await executor.selectFrom("LiveTournament").select("sourceTournamentId").where("id", "=", liveTournamentId).executeTakeFirstOrThrow();
  const sourceTournament = await executor.selectFrom("Tournament").select("eventId").where("id", "=", liveTournament.sourceTournamentId).executeTakeFirstOrThrow();
  const eventId = sourceTournament.eventId;

  const arenas = new Map<string, ScheduledPhaseSource>();
  for (const phase of phases) {
    if (!arenas.has(phase.arenaId)) arenas.set(phase.arenaId, phase);
  }
  // Reuse arena rings across tournaments in the same event.
  const existing = await executor.selectFrom("LiveRing")
    .selectAll()
    .where("eventId", "=", eventId)
    .execute();
  const ringByArenaId = new Map(existing
    .filter((ring) => ring.sourceArenaId !== null)
    .map((ring) => [ring.sourceArenaId!, ring] as const));
  const ringIds = new Map<string, string>();

  for (const [arenaId, phase] of arenas) {
    const ring = ringByArenaId.get(arenaId);
    if (ring) {
      await executor.updateTable("LiveRing")
        // The ring keeps its own colours: the table or a tournament admin may have changed them since activation.
        .set({
          name: phase.arenaName,
          order: phase.arenaOrder,
          // Whose turn it is on a shared arena is settled after the bouts.
          tournamentId: ring.tournamentId ?? liveTournamentId,
        })
        .where("id", "=", ring.id)
        .execute();
      ringIds.set(arenaId, ring.id);
      continue;
    }
    const id = randomUUID();
    await executor.insertInto("LiveRing").values({
      id,
      eventId,
      tournamentId: liveTournamentId,
      sourceArenaId: arenaId,
      name: phase.arenaName,
      order: phase.arenaOrder,
      keeperToken: newKeeperToken(),
      activeDeviceId: null,
      activeUserId: null,
      activeSince: null,
      scoreboardToken: newKeeperToken(),
      leftColor: phase.leftColor,
      rightColor: phase.rightColor,
    }).execute();
    ringIds.set(arenaId, id);
  }

  return ringIds;
}

async function reconcileBouts(
  executor: DbExecutor,
  liveTournamentId: string,
  desired: ProjectedBout[],
  ringIds: Map<string, string>,
  now: string,
): Promise<number> {
  const existing = await executor.selectFrom("LiveBout")
    .selectAll()
    .where("tournamentId", "=", liveTournamentId)
    .execute();
  const existingByMatchId = new Map(existing.map((bout) => [bout.sourceMatchId, bout] as const));
  const desiredIds = new Set(desired.map((bout) => bout.matchId));
  let removed = 0;

  for (const bout of existing) {
    if (desiredIds.has(bout.sourceMatchId)) continue;
    // Keep already-scored bouts (do not lose their data); only remove unscored ones.
    if (bout.status !== "PENDING") continue;
    const exchange = await executor.selectFrom("LiveExchange").select("id").where("boutId", "=", bout.id).executeTakeFirst();
    if (exchange) continue;
    await executor.deleteFrom("LiveBout").where("id", "=", bout.id).execute();
    removed += 1;
  }

  for (const source of desired) {
    const ringId = ringIds.get(source.arenaId);
    if (!ringId) throw new HttpError(409, `No live ring exists for source arena "${source.arenaId}".`);
    const signature = sourceSignature(source);
    const current = existingByMatchId.get(source.matchId);
    if (current) {
      if (current.sourceScheduleSignature !== signature) {
        await requireUnscored(executor, current.id, current.status, `Schedule changes conflict with scored match "${source.matchId}".`);
      }
      await executor.updateTable("LiveBout").set({
        scheduledPhaseId: source.scheduledPhaseId,
        ringId,
        order: source.order,
        label: `Bout ${source.order}`,
        fighterLeft: source.entryAName ?? "",
        fighterRight: source.entryBName ?? "",
        fighterLeftId: source.fighterLeftId,
        fighterRightId: source.fighterRightId,
        withdrawnSide: withdrawnSideOf(source),
        sourceScheduleSignature: signature,
      }).where("id", "=", current.id).execute();
      if (source.hasResult === 1 && current.status === "PENDING" && current.sourceResultSignature === null) {
        if (!(await executor.selectFrom("LiveExchange").select("id").where("boutId", "=", current.id).executeTakeFirst())) {
          await executor.updateTable("LiveBout").set({ status: "DONE" }).where("id", "=", current.id).execute();
        }
      }
      continue;
    }
    await executor.insertInto("LiveBout").values({
      id: randomUUID(),
      tournamentId: liveTournamentId,
      sourceMatchId: source.matchId,
      scheduledPhaseId: source.scheduledPhaseId,
      ringId,
      order: source.order,
      label: `Bout ${source.order}`,
      fighterLeft: source.entryAName ?? "",
      fighterRight: source.entryBName ?? "",
      fighterLeftId: source.fighterLeftId,
      fighterRightId: source.fighterRightId,
      // A match that was decided outside live scoring (e.g. entered in Event-admin) is not offered as a playable bout:
      // finishing it live would be refused because the match already has a result. finishedAt stays empty, so
      // screens don't show it as a just-ended bout.
      status: source.hasResult === 1 ? "DONE" : "PENDING",
      startedAt: null,
      finishedAt: null,
      clockUpdatedAt: null,
      periodStartedAt: null,
      warningsLeft: 0,
      warningsRight: 0,
      withdrawnSide: withdrawnSideOf(source),
      sourceScheduleSignature: signature,
    }).execute();
  }

  const desiredArenaIds = new Set(ringIds.keys());
  const rings = await executor.selectFrom("LiveRing").select(["id", "sourceArenaId"])
    .where("tournamentId", "=", liveTournamentId)
    .where("sourceArenaId", "is not", null)
    .execute();
  for (const ring of rings) {
    if (!ring.sourceArenaId || desiredArenaIds.has(ring.sourceArenaId)) continue;
    const ringBouts = await executor.selectFrom("LiveBout")
      .select(["id", "status", "tournamentId"])
      .where("ringId", "=", ring.id)
      .execute();
    const other = ringBouts.find((bout) => bout.tournamentId !== liveTournamentId);
    if (other) {
      // Another tournament still fights there: the ring, its link and its bouts stay.
      await executor.updateTable("LiveRing").set({ tournamentId: other.tournamentId }).where("id", "=", ring.id).execute();
      continue;
    }
    for (const bout of ringBouts) {
      await requireUnscored(executor, bout.id, bout.status, "A ring was removed while it still contains a scored bout.");
    }
    await executor.deleteFrom("LiveRing").where("id", "=", ring.id).execute();
  }
  return removed;
}

async function requireUnscored(
  executor: DbExecutor,
  boutId: string,
  status: "PENDING" | "RUNNING" | "DONE",
  message: string,
): Promise<void> {
  if (status !== "PENDING") throw new HttpError(409, message);
  const exchange = await executor.selectFrom("LiveExchange").select("id").where("boutId", "=", boutId).executeTakeFirst();
  if (exchange) throw new HttpError(409, message);
}

/**
 * The side of a bout whose fighter withdrew: the marked entry while it still holds a side (a replacement clears it),
 * else, for a match without a result, a side whose fighter has withdrawn (e.g. both finalists withdrew).
 */
function withdrawnSideOf(source: MatchSource): "LEFT" | "RIGHT" | null {
  if (source.withdrawnEntryId !== null && source.withdrawnEntryId === source.entryAId) return "LEFT";
  if (source.withdrawnEntryId !== null && source.withdrawnEntryId === source.entryBId) return "RIGHT";
  if (source.hasResult === 1) return null;
  if (source.entryAId !== null && source.entryAWithdrawn === 1) return "LEFT";
  if (source.entryBId !== null && source.entryBWithdrawn === 1) return "RIGHT";
  return null;
}

function sourceSignature(source: ProjectedBout): string {
  return JSON.stringify({
    stageId: source.stageId,
    arenaId: source.arenaId,
    timeSlotId: source.timeSlotId,
    timeSlotOrder: source.timeSlotOrder,
    scheduledPhaseId: source.scheduledPhaseId,
    order: source.order,
    entryAId: source.entryAId,
    entryAUserId: source.entryAUserId,
    entryAName: source.entryAName,
    entryBId: source.entryBId,
    entryBUserId: source.entryBUserId,
    entryBName: source.entryBName,
  });
}
