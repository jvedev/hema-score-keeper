import type { FastifyInstance } from "fastify";
import { requireTournamentWritable } from "../events/event-guards.js";
import type { Kysely } from "kysely";
import {
  DEFAULT_BRACKET_SETTINGS,
  extendDraw,
  groupPools,
  PAIRING_RULES,
  planBracket,
  poolMatchFinished,
  poolStandings,
  SEEDING_RULES,
  seedsByEntrySeed,
  type BracketMatchPlan,
  type BracketSettings,
  type Seed,
} from "@hema/ranking";
import { requirePathParam } from "../access-user.js";
import { requireUser } from "../bouts/bout-routes.js";
import type { ApiStage, StageType } from "../api-types.js";
import type { BackendDatabase, DbExecutor } from "../db.js";
import { HttpError } from "../http.js";
import { compareStageRows, generateId, requireEventRow, requireStageApi, requireStageRow, requireTournamentRow } from "../read-model.js";
import { requireEventTournamentAdmin } from "./access.js";
import { syncLiveTournaments } from "../live/live-sync.js";
import { placeUnscheduledBracketMatches } from "../live/database-mode.js";

/**
 * True for the stage a bracket is filled from: an elimination stage, a semi-final stage, or a final stage in a
 * tournament without an elimination or semi-final stage (pools followed directly by the bronze and gold finals).
 */
export function isBracketRootStage(type: StageType, stages: readonly { type: StageType }[]): boolean {
  if (type === "ELIMINATION" || type === "SEMI_FINAL") return true;
  if (type === "FINAL") return !stages.some((item) => item.type === "ELIMINATION" || item.type === "SEMI_FINAL");
  return false;
}

/**
 * Elimination brackets. `POST /api/v1/stages/:id/bracket` fills an elimination stage from the finished pool
 * stage before it: pool standings (the same ranking the pool results screen shows), the ruleset's seeding and
 * pairing rules, byes for the top seeds, and empty later rounds (plus the bronze match) that advancing fills.
 * Filling again replaces the bracket, as long as none of its matches has a result or has gone live.
 */
export function registerBracketRoutes(app: FastifyInstance, database: Kysely<BackendDatabase>): void {
  app.post("/api/v1/stages/:id/bracket", async (request): Promise<ApiStage> => {
    const user = await requireUser(request, database);
    const stageId = requirePathParam(request, "id");
    const stage = await requireStageRow(database, stageId);
    await requireEventTournamentAdmin(database, stage.tournamentId, user);
    await requireTournamentWritable(database, stage.tournamentId);
    await database.transaction().execute((trx) => fillBracket(trx, stageId));
    // While live, the bracket's first bouts are on their rings at once.
    await syncLiveTournaments(database, [stage.tournamentId], app.now().toISOString());
    return requireStageApi(database, stageId);
  });
}

/**
 * Fills (or fills again) an elimination stage's bracket; refused once any of its matches has a result, exchanges or a
 * live bout. Withdrawal re-seeds through it too (after removing the bracket's waiting live bouts).
 */
export async function fillBracket(executor: DbExecutor, stageId: string): Promise<void> {
  const stage = await requireStageRow(executor, stageId);
  const tournament = await requireTournamentRow(executor, stage.tournamentId);
  const event = await requireEventRow(executor, tournament.eventId);
  const stages = (await executor.selectFrom("Stage").selectAll().where("tournamentId", "=", tournament.id).execute()).sort(compareStageRows);
  if (!isBracketRootStage(stage.type, stages)) {
    throw new HttpError(409, "Only an elimination, semi-final or final stage holds a bracket.");
  }
  const position = stages.findIndex((item) => item.id === stage.id);
  const finalsOnly = stage.type === "FINAL";
  const semiFinals = stage.type === "SEMI_FINAL";

  const settings = bracketSettingsOfStage(stage);
  const finalStages = stages.filter((item) => item.id !== stage.id && (item.type === "FINAL" || item.type === "BRONZE_FINAL"));
  // With separate final stages (and for the finals structures) a Final (and Bronze final) stage holds the last
  // round: create what is missing.
  const ensureStage = async (type: "FINAL" | "BRONZE_FINAL", name: string) => {
    const existing = finalStages.find((item) => item.type === type);
    if (existing) return existing;
    const created = {
      id: generateId(),
      tournamentId: tournament.id,
      type,
      name,
      rulesetId: null,
      minPoolSize: null,
      maxPoolSize: null,
      preferredPoolSize: null,
      eliminationParticipantCount: null,
      timeBetweenMatchesMinutes: stage.timeBetweenMatchesMinutes,
      seeding: null,
      pairing: null,
      bronzeMatch: null,
      separateFinalStages: null,
      drawOrderJson: null,
    };
    await executor.insertInto("Stage").values(created).execute();
    finalStages.push(created);
    return created;
  };
  const separateFinals = finalsOnly || semiFinals || settings.separateFinalStages;
  const finalStage = finalsOnly ? stage : separateFinals ? await ensureStage("FINAL", "Final") : undefined;
  const bronzeStage = separateFinals && settings.bronzeMatch ? await ensureStage("BRONZE_FINAL", "Bronze final") : undefined;
  // Final and Bronze final stages after the bracket only ever hold this bracket's matches, so refilling replaces
  // theirs too (also when the ruleset no longer puts the final in its own stage).
  const ownStageIds = finalStages.map((item) => item.id);
  const bracketStageIds = [...new Set([stage.id, finalStage?.id, bronzeStage?.id, ...ownStageIds].filter((id): id is string => id !== undefined))];
  await requireBracketUntouched(executor, bracketStageIds);

  // Seeds: by entry seed plus the stored draw, or from the pool standings (pools in arena order); withdrawn fighters
  // are left out (plan 2026-12-09 decision 3), so the next-ranked fighter moves up.
  const seeds = await bracketSeeds(executor, stage, stages, position, event.id, settings, "fill");
  // Semi-finals always take the top four; the finals-only structure takes the top two for the gold final and,
  // with a bronze match, the next two for the bronze final.
  const wanted = finalsOnly ? (settings.bronzeMatch ? 4 : 2) : semiFinals ? 4 : (stage.eliminationParticipantCount ?? seeds.length);
  const qualified = seeds.slice(0, Math.min(wanted, seeds.length));
  if (qualified.length < 2) {
    throw new HttpError(409, "A bracket needs at least two fighters.");
  }
  let plan: BracketMatchPlan[];
  let lastRound: number;
  if (finalsOnly) {
    plan = [{ round: 0, position: 0, kind: "MAIN", entryAId: qualified[0]!.entryId, entryBId: qualified[1]!.entryId }];
    if (settings.bronzeMatch && qualified.length >= 4) {
      plan.push({ round: 0, position: 0, kind: "BRONZE", entryAId: qualified[2]!.entryId, entryBId: qualified[3]!.entryId });
    }
    lastRound = 0;
  } else {
    const firstRound = PAIRING_RULES[settings.pairing]!(qualified);
    plan = planBracket(firstRound, settings.bronzeMatch);
    lastRound = Math.log2(firstRound.size) - 1;
  }

  // Replace what was there: rounds of the bracket's stages (their matches and schedule go with them).
  await executor.deleteFrom("Round").where("stageId", "in", bracketStageIds).execute();
  const roundIds = new Map<string, string>();
  const roundFor = async (targetStageId: string, roundNumber: number) => {
    const key = `${targetStageId}:${roundNumber}`;
    let id = roundIds.get(key);
    if (!id) {
      id = generateId();
      roundIds.set(key, id);
      await executor.insertInto("Round").values({ id, stageId: targetStageId, roundNumber }).execute();
    }
    return id;
  };
  for (const match of plan) {
    let targetStageId = stage.id;
    if (finalsOnly) {
      targetStageId = match.kind === "MAIN" ? stage.id : bronzeStage!.id;
    } else {
      const inOwnStage = match.round === lastRound && (match.kind === "MAIN" ? finalStage : bronzeStage);
      if (inOwnStage) targetStageId = inOwnStage.id;
    }
    const inOwnRound = finalsOnly || targetStageId !== stage.id;
    await executor
      .insertInto("Match")
      .values({
        id: generateId(),
        roundId: await roundFor(targetStageId, inOwnRound ? 0 : match.round),
        arenaId: null,
        entryAId: match.entryAId,
        entryBId: match.entryBId,
        winnerEntryId: null,
        scoreA: null,
        scoreB: null,
        rulesetId: stage.rulesetId,
        bracketRound: match.round,
        bracketPosition: match.position,
        bracketKind: match.kind,
      })
      .execute();
  }
  // First-round matches with both fighters (direct seeds) get their ring placement right away;
  // the rest is placed by advancement, and later by the live projection's catch-up.
  await placeUnscheduledBracketMatches(executor, tournament.id);
}

type StageRow = Awaited<ReturnType<typeof requireStageRow>>;

/**
 * The seed list of a bracket, best first. "fill" seeds a new bracket: withdrawn fighters are left out (the rest are
 * renumbered) and an entry-seed bracket's draw is extended for new unseeded entries and stored. "rank" only ranks
 * every fighter (withdrawn ones included) for choosing a replacement: nothing is written.
 */
async function bracketSeeds(
  executor: DbExecutor,
  stage: StageRow,
  stages: StageRow[],
  position: number,
  eventId: string,
  settings: BracketSettings,
  mode: "fill" | "rank",
): Promise<Seed[]> {
  const entries = await executor
    .selectFrom("Entry")
    .innerJoin("EventParticipant", "EventParticipant.id", "Entry.eventParticipantId")
    .select(["Entry.id as id", "Entry.seed as seed", "EventParticipant.status as status", "Entry.disqualifiedAt as disqualifiedAt"])
    .where("Entry.tournamentId", "=", stage.tournamentId)
    .execute();
  const withdrawn = new Set(entries.filter((entry) => entry.status === "WITHDRAWN" || entry.disqualifiedAt !== null).map((entry) => entry.id));

  if (settings.seeding === "by-entry-seed") {
    const stored = stage.drawOrderJson ? (JSON.parse(stage.drawOrderJson) as string[]) : [];
    if (mode === "rank") {
      const unseeded = entries.filter((entry) => entry.seed === null).map((entry) => entry.id).sort();
      return seedsByEntrySeed(entries.map((entry) => ({ entryId: entry.id, seed: entry.seed })), [...stored, ...unseeded.filter((id) => !stored.includes(id))]);
    }
    const fighters = entries.filter((entry) => !withdrawn.has(entry.id));
    const unseeded = fighters.filter((entry) => entry.seed === null).map((entry) => entry.id);
    const draw = extendDraw(stored, unseeded, Math.random);
    await executor.updateTable("Stage").set({ drawOrderJson: JSON.stringify(draw) }).where("id", "=", stage.id).execute();
    return seedsByEntrySeed(fighters.map((entry) => ({ entryId: entry.id, seed: entry.seed })), draw);
  }

  // The pools this bracket is seeded from: the last pool stage before it.
  const poolStage = stages.slice(0, position).reverse().find((item) => item.type === "POOL");
  if (!poolStage) {
    throw new HttpError(409, "There is no pool stage before this bracket to seed it from.");
  }
  const poolMatches = (
    await executor
      .selectFrom("Match")
      .innerJoin("Round", "Round.id", "Match.roundId")
      .selectAll("Match")
      .select("Round.roundNumber as roundNumber")
      .where("Round.stageId", "=", poolStage.id)
      .execute()
  ).map((match) => ({ ...match, withdrawn: match.withdrawnEntryId !== null }));
  if (poolMatches.length === 0) {
    throw new HttpError(409, "The pools have no matches yet.");
  }
  const played = poolMatches.filter(poolMatchFinished).length;
  if (played < poolMatches.length) {
    throw new HttpError(409, `The pools are not finished yet: ${played} of ${poolMatches.length} matches fought.`);
  }
  // Seeds: standings per pool (pools in arena order), then the ruleset's seeding and pairing rules.
  const seedOf = new Map(entries.map((entry) => [entry.id, entry.seed] as const));
  const arenas = await executor.selectFrom("Arena").select(["id", "order"]).where("eventId", "=", eventId).execute();
  const pools = groupPools(poolMatches, new Map(arenas.map((arena) => [arena.id, arena.order] as const))).map((pool) => {
    const fighterIds = new Set(pool.matches.flatMap((match) => [match.entryAId, match.entryBId]).filter((id): id is string => id !== null));
    return {
      number: pool.number,
      standings: poolStandings(
        [...fighterIds].map((entryId) => ({ entryId, seed: seedOf.get(entryId) ?? null })),
        pool.matches,
      ),
    };
  });
  const seeds = SEEDING_RULES[settings.seeding]!(pools);
  if (mode === "rank") return seeds;
  // Seeded with everyone, then the withdrawn are taken out: the best fighter who did not qualify comes in last.
  return seeds.filter((seed) => !withdrawn.has(seed.entryId)).map((seed, index) => ({ ...seed, seed: index + 1 }));
}

/**
 * Every fighter of an elimination stage's tournament, best first, as the bracket was seeded: by pool ranking, or in an
 * elimination-only tournament by entry seed and then the stored draw. Withdrawn fighters are included.
 */
export async function bracketRanking(executor: DbExecutor, stageId: string): Promise<string[]> {
  const stage = await requireStageRow(executor, stageId);
  const tournament = await requireTournamentRow(executor, stage.tournamentId);
  const stages = (await executor.selectFrom("Stage").selectAll().where("tournamentId", "=", tournament.id).execute()).sort(compareStageRows);
  const position = stages.findIndex((item) => item.id === stage.id);
  const seeds = await bracketSeeds(executor, stage, stages, position, tournament.eventId, bracketSettingsOfStage(stage), "rank");
  return seeds.map((seed) => seed.entryId);
}

/** The bracket settings of an elimination stage; a column that is not set falls back to the default. */
export function bracketSettingsOfStage(stage: {
  seeding: BracketSettings["seeding"] | null;
  pairing: BracketSettings["pairing"] | null;
  bronzeMatch: 0 | 1 | null;
  separateFinalStages: 0 | 1 | null;
}): BracketSettings {
  return {
    seeding: stage.seeding ?? DEFAULT_BRACKET_SETTINGS.seeding,
    pairing: stage.pairing ?? DEFAULT_BRACKET_SETTINGS.pairing,
    bronzeMatch: stage.bronzeMatch === null ? DEFAULT_BRACKET_SETTINGS.bronzeMatch : stage.bronzeMatch === 1,
    separateFinalStages: stage.separateFinalStages === null ? DEFAULT_BRACKET_SETTINGS.separateFinalStages : stage.separateFinalStages === 1,
  };
}

/** True when any match in these stages has a result, exchanges, or a live bout. */
export async function stagesHaveStarted(executor: DbExecutor, stageIds: string[]): Promise<boolean> {
  if (stageIds.length === 0) return false;
  const matches = await executor
    .selectFrom("Match")
    .innerJoin("Round", "Round.id", "Match.roundId")
    .select(["Match.id", "Match.scoreA", "Match.scoreB", "Match.winnerEntryId"])
    .where("Round.stageId", "in", stageIds)
    .execute();
  if (matches.length === 0) return false;
  if (matches.some((match) => match.scoreA !== null || match.scoreB !== null || match.winnerEntryId !== null)) return true;
  const ids = matches.map((match) => match.id);
  const exchange = await executor.selectFrom("Exchange").select("id").where("matchId", "in", ids).executeTakeFirst();
  const live = await executor.selectFrom("LiveBout").select("id").where("sourceMatchId", "in", ids).executeTakeFirst();
  return exchange !== undefined || live !== undefined;
}

/** Refuses when any match in these stages has a result, exchanges, or a live bout: refilling would lose it. */
async function requireBracketUntouched(executor: DbExecutor, stageIds: string[]): Promise<void> {
  if (await stagesHaveStarted(executor, stageIds)) {
    throw new HttpError(409, "This bracket has started: a match has a result or is on a ring. It can no longer be filled again.");
  }
}

/**
 * Makes the tournament's Final and Bronze final stages match its elimination stage's settings (spec 2026-12-08
 * section 3.5a): with separate final stages a FINAL stage (and a BRONZE_FINAL stage when there is a bronze match)
 * exists, so their time slots can be planned before the bracket; stages no longer wanted are deleted together
 * with their planning, which is refused (409 STAGE_STARTED) once anything in them has been fought.
 */
export async function syncFinalStages(executor: DbExecutor, eliminationStageId: string): Promise<void> {
  const stage = await requireStageRow(executor, eliminationStageId);
  if (stage.type !== "ELIMINATION") return;
  const settings = bracketSettingsOfStage(stage);
  const finals = await executor
    .selectFrom("Stage")
    .select(["id", "type"])
    .where("tournamentId", "=", stage.tournamentId)
    .where("type", "in", ["FINAL", "BRONZE_FINAL"])
    .execute();
  const wanted = new Set<"FINAL" | "BRONZE_FINAL">();
  if (settings.separateFinalStages) {
    wanted.add("FINAL");
    if (settings.bronzeMatch) wanted.add("BRONZE_FINAL");
  }
  const unwanted = finals.filter((item) => !wanted.has(item.type as "FINAL" | "BRONZE_FINAL")).map((item) => item.id);
  if (unwanted.length > 0) {
    if (await stagesHaveStarted(executor, unwanted)) {
      throw new HttpError(409, "A final stage has already been fought and cannot be removed.", undefined, { reason: "STAGE_STARTED" });
    }
    await executor.deleteFrom("Stage").where("id", "in", unwanted).execute();
  }
  const present = new Set(finals.map((item) => item.type));
  for (const type of wanted) {
    if (present.has(type)) continue;
    await executor
      .insertInto("Stage")
      .values({
        id: generateId(),
        tournamentId: stage.tournamentId,
        type,
        name: null,
        rulesetId: null,
        minPoolSize: null,
        maxPoolSize: null,
        preferredPoolSize: null,
        eliminationParticipantCount: null,
        timeBetweenMatchesMinutes: stage.timeBetweenMatchesMinutes,
      })
      .execute();
  }
}
