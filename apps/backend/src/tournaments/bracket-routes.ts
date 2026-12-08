import type { FastifyInstance } from "fastify";
import type { Kysely } from "kysely";
import {
  bracketSettings,
  groupPools,
  PAIRING_RULES,
  planBracket,
  poolMatchFinished,
  poolStandings,
  SEEDING_RULES,
  type BracketSettings,
} from "@hema/ranking";
import { requirePathParam } from "../access-user.js";
import { requireUser } from "../bouts/bout-routes.js";
import type { ApiStage } from "../api-types.js";
import type { BackendDatabase, DbExecutor } from "../db.js";
import { HttpError } from "../http.js";
import { compareStageRows, generateId, requireEventRow, requireStageApi, requireStageRow, requireTournamentRow } from "../read-model.js";
import { requireEventTournamentAdmin } from "./access.js";
import { placeUnscheduledBracketMatches } from "../live/database-mode.js";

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
    await database.transaction().execute((trx) => fillBracket(trx, stageId));
    return requireStageApi(database, stageId);
  });
}

async function fillBracket(executor: DbExecutor, stageId: string): Promise<void> {
  const stage = await requireStageRow(executor, stageId);
  if (stage.type !== "ELIMINATION") {
    throw new HttpError(409, "Only an elimination stage holds a bracket.");
  }
  const tournament = await requireTournamentRow(executor, stage.tournamentId);
  const event = await requireEventRow(executor, tournament.eventId);
  const stages = (await executor.selectFrom("Stage").selectAll().where("tournamentId", "=", tournament.id).execute()).sort(compareStageRows);
  const position = stages.findIndex((item) => item.id === stage.id);

  // The pools this bracket is seeded from: the last pool stage before it.
  const poolStage = stages.slice(0, position).reverse().find((item) => item.type === "POOL");
  if (!poolStage) {
    throw new HttpError(409, "There is no pool stage before this bracket to seed it from.");
  }
  const poolMatches = await executor
    .selectFrom("Match")
    .innerJoin("Round", "Round.id", "Match.roundId")
    .selectAll("Match")
    .where("Round.stageId", "=", poolStage.id)
    .execute();
  if (poolMatches.length === 0) {
    throw new HttpError(409, "The pools have no matches yet.");
  }
  const played = poolMatches.filter(poolMatchFinished).length;
  if (played < poolMatches.length) {
    throw new HttpError(409, `The pools are not finished yet: ${played} of ${poolMatches.length} matches fought.`);
  }

  const settings = await bracketSettingsFor(executor, stage.rulesetId ?? tournament.rulesetId ?? event.rulesetId);
  const later = stages.slice(position + 1);
  // With separate final stages the ruleset wants a Final (and Bronze final) stage after the bracket: create what is missing.
  const ensureStage = async (type: "FINAL" | "BRONZE_FINAL", name: string) => {
    const existing = later.find((item) => item.type === type);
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
    };
    await executor.insertInto("Stage").values(created).execute();
    return created;
  };
  const finalStage = settings.separateFinalStages ? await ensureStage("FINAL", "Final") : undefined;
  const bronzeStage = settings.separateFinalStages && settings.bronzeMatch ? await ensureStage("BRONZE_FINAL", "Bronze final") : undefined;
  // Final and Bronze final stages after the bracket only ever hold this bracket's matches, so refilling replaces
  // theirs too (also when the ruleset no longer puts the final in its own stage).
  const ownStageIds = later.filter((item) => item.type === "FINAL" || item.type === "BRONZE_FINAL").map((item) => item.id);
  const bracketStageIds = [...new Set([stage.id, finalStage?.id, bronzeStage?.id, ...ownStageIds].filter((id): id is string => id !== undefined))];
  await requireBracketUntouched(executor, bracketStageIds);

  // Seeds: standings per pool (pools in arena order), then the ruleset's seeding and pairing rules.
  const entries = await executor.selectFrom("Entry").select(["id", "seed"]).where("tournamentId", "=", tournament.id).execute();
  const seedOf = new Map(entries.map((entry) => [entry.id, entry.seed] as const));
  const arenas = await executor.selectFrom("Arena").select(["id", "order"]).where("eventId", "=", event.id).execute();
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
  const wanted = stage.eliminationParticipantCount ?? seeds.length;
  const qualified = seeds.slice(0, Math.min(wanted, seeds.length));
  if (qualified.length < 2) {
    throw new HttpError(409, "A bracket needs at least two fighters.");
  }
  const firstRound = PAIRING_RULES[settings.pairing]!(qualified);
  const plan = planBracket(firstRound, settings.bronzeMatch);
  const lastRound = Math.log2(firstRound.size) - 1;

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
    const inOwnStage = match.round === lastRound && (match.kind === "MAIN" ? finalStage : bronzeStage);
    const targetStageId = inOwnStage ? inOwnStage.id : stage.id;
    await executor
      .insertInto("Match")
      .values({
        id: generateId(),
        roundId: await roundFor(targetStageId, inOwnStage ? 0 : match.round),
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

export async function bracketSettingsFor(executor: DbExecutor, rulesetId: string | null): Promise<BracketSettings> {
  const ruleset = rulesetId ? await executor.selectFrom("Ruleset").select("definition").where("id", "=", rulesetId).executeTakeFirst() : undefined;
  let definition: unknown = null;
  try {
    definition = ruleset?.definition ? JSON.parse(ruleset.definition) : null;
  } catch {
    throw new HttpError(409, "The ruleset's definition is not valid JSON.");
  }
  try {
    return bracketSettings(definition);
  } catch (error) {
    throw new HttpError(409, error instanceof Error ? error.message : String(error));
  }
}

/** Refuses when any match in these stages has a result, exchanges, or a live bout: refilling would lose it. */
async function requireBracketUntouched(executor: DbExecutor, stageIds: string[]): Promise<void> {
  const matches = await executor
    .selectFrom("Match")
    .innerJoin("Round", "Round.id", "Match.roundId")
    .select(["Match.id", "Match.scoreA", "Match.scoreB", "Match.winnerEntryId"])
    .where("Round.stageId", "in", stageIds)
    .execute();
  if (matches.length === 0) return;
  const withResult = matches.some((match) => match.scoreA !== null || match.scoreB !== null || match.winnerEntryId !== null);
  const ids = matches.map((match) => match.id);
  const exchange = await executor.selectFrom("Exchange").select("id").where("matchId", "in", ids).executeTakeFirst();
  const live = await executor.selectFrom("LiveBout").select("id").where("sourceMatchId", "in", ids).executeTakeFirst();
  if (withResult || exchange || live) {
    throw new HttpError(409, "This bracket has started: a match has a result or is on a ring. It can no longer be filled again.");
  }
}

/**
 * Makes sure the Final (and Bronze final) stages exist when the tournament's effective bracket settings
 * ask for separate final stages, so their time slots can be planned in the Event planner before the
 * bracket is generated. Reuses existing stages and adds missing ones with no name, so the UI shows its
 * localized stage-type label. A no-op when the setting is off; switching it off later never deletes
 * stages (an unused stage can be removed on the Stages tab).
 */
export async function ensureFinalStages(executor: DbExecutor, tournamentId: string): Promise<void> {
  const tournament = await executor.selectFrom("Tournament").selectAll().where("id", "=", tournamentId).executeTakeFirst();
  if (!tournament) return;
  const event = await executor.selectFrom("Event").selectAll().where("id", "=", tournament.eventId).executeTakeFirst();
  if (!event) return;
  const settings = await bracketSettingsFor(executor, tournament.rulesetId ?? event.rulesetId);
  if (!settings.separateFinalStages) return;
  const stages = await executor.selectFrom("Stage").select(["type"]).where("tournamentId", "=", tournamentId).execute();
  const types = new Set(stages.map((stage) => stage.type));
  const additions: Array<{ id: string; tournamentId: string; type: "FINAL" | "BRONZE_FINAL"; name: string | null; rulesetId: string | null; minPoolSize: null; maxPoolSize: null; preferredPoolSize: null; eliminationParticipantCount: null; timeBetweenMatchesMinutes: number }> = [];
  if (!types.has("FINAL")) {
    additions.push({ id: generateId(), tournamentId, type: "FINAL", name: null, rulesetId: null, minPoolSize: null, maxPoolSize: null, preferredPoolSize: null, eliminationParticipantCount: null, timeBetweenMatchesMinutes: 2 });
  }
  if (settings.bronzeMatch && !types.has("BRONZE_FINAL")) {
    additions.push({ id: generateId(), tournamentId, type: "BRONZE_FINAL", name: null, rulesetId: null, minPoolSize: null, maxPoolSize: null, preferredPoolSize: null, eliminationParticipantCount: null, timeBetweenMatchesMinutes: 2 });
  }
  if (additions.length > 0) await executor.insertInto("Stage").values(additions as never).execute();
}
