import type { FastifyInstance } from "fastify";
import type { Kysely } from "kysely";
import { requirePathParam } from "../access-user.js";
import { requireUser } from "../bouts/bout-routes.js";
import type { BackendDatabase, DbExecutor, EventStatus } from "../db.js";
import { HttpError } from "../http.js";
import { requireEventAdmin, requireEventDayAccess } from "./access.js";
import { apiPhase, NEXT_COUNT, type ApiDayMatch, type ApiDayPhase } from "./day-overview-routes.js";
import { clockTime, currentPhaseOf, currentSlotOf, loadDayModel, type DayModel } from "./day-overview.js";
import { loadEventResults, openMatch, type ApiEventResults } from "./event-results.js";

/**
 * Results and the public page of an Event (plan 2026-12-23 phase 10): `/public/events/:id` without sign-in, the same
 * results for people with a place in the Event, and the export of fought bouts for the external rating.
 */

/** A phase on the public programme. */
export type ApiPublicPhase = Pick<ApiDayPhase, "id" | "status" | "fought" | "total" | "expectedStartTime" | "expectedEndTime" | "endedTime" | "behindMinutes"> & {
  tournament: string;
  stage: string;
  arena: string;
};

export interface ApiPublicEvent extends ApiEventResults {
  id: string;
  name: string;
  status: Exclude<EventStatus, "DRAFT">;
  date: string | null;
  /** `HH:MM`. */
  startTime: string;
  endTime: string | null;
  venueName: string | null;
  address: string | null;
  arenas: Array<{ id: string; name: string; phase: ApiPublicPhase | null; running: ApiDayMatch | null; next: ApiDayMatch[] }>;
  currentSlotId: string | null;
  programme: Array<{ id: string; label: string; startTime: string; isBreak: boolean; isCheckIn: boolean; phases: ApiPublicPhase[] }>;
}

/** One fought bout, for a rating outside this system. */
export interface ApiExportBout {
  date: string | null;
  event: string;
  tournament: string;
  stage: string;
  ruleset: string | null;
  fighterAId: string;
  fighterA: string;
  clubA: string | null;
  fighterBId: string;
  fighterB: string;
  clubB: string | null;
  scoreA: number | null;
  scoreB: number | null;
  result: "A" | "B" | "DRAW";
  decidedBy: "SCORE" | "DISQUALIFICATION";
  finishedAt: string | null;
}

/** How long the public page's data is kept: many phones ask for the same. */
const PUBLIC_CACHE_MS = 5_000;

const minutesText = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

function publicPhase(model: DayModel, phase: DayModel["phases"][number]): ApiPublicPhase {
  const { id, status, fought, total, expectedStartTime, expectedEndTime, endedTime, behindMinutes, tournament, stage, arena } = apiPhase(model, phase);
  return { id, status, fought, total, expectedStartTime, expectedEndTime, endedTime, behindMinutes, tournament: tournament.name, stage: stage.name, arena: arena.name };
}

async function publicEvent(db: DbExecutor, eventId: string, now: Date): Promise<ApiPublicEvent> {
  const event = await db.selectFrom("Event").selectAll().where("id", "=", eventId).executeTakeFirstOrThrow();
  const model = await loadDayModel(db, eventId, now);
  const results = await loadEventResults(db, model);
  return {
    id: event.id,
    name: event.eventName,
    status: event.status as ApiPublicEvent["status"],
    date: event.date,
    startTime: minutesText(event.startTimeMinutes),
    endTime: event.endTimeMinutes === null ? null : minutesText(event.endTimeMinutes),
    venueName: event.venueName,
    address: event.address,
    arenas: model.arenas.map((arena) => {
      const phases = model.phases.filter((phase) => phase.arena.id === arena.id);
      const phase = currentPhaseOf(model, phases);
      const running = phases
        .flatMap((candidate) => candidate.matches)
        .filter((match) => match.running)
        .sort((a, b) => Date.parse(b.live?.startedAt ?? "") - Date.parse(a.live?.startedAt ?? ""))[0];
      const next = (phase ? phases.slice(phases.indexOf(phase)) : [])
        .flatMap((candidate) => candidate.matches)
        .filter((match) => !match.done && !match.running)
        .slice(0, NEXT_COUNT);
      return {
        id: arena.id,
        name: arena.name,
        phase: phase ? publicPhase(model, phase) : null,
        running: running ? openMatch(model, running) : null,
        next: next.map((match) => openMatch(model, match)),
      };
    }),
    currentSlotId: event.status === "LIVE" ? currentSlotOf(model)?.id ?? null : null,
    programme: model.slots.map((slot) => ({
      id: slot.id,
      label: slot.label,
      startTime: clockTime(slot.start),
      isBreak: slot.isBreak,
      isCheckIn: slot.isCheckIn,
      phases: model.phases.filter((phase) => phase.slot.id === slot.id).map((phase) => publicPhase(model, phase)),
    })),
    ...results,
  };
}

async function exportBouts(db: DbExecutor, eventId: string, now: Date): Promise<ApiExportBout[]> {
  const event = await db.selectFrom("Event").select(["eventName", "date", "status", "rulesetId"]).where("id", "=", eventId).executeTakeFirstOrThrow();
  if (event.status !== "FINISHED" && event.status !== "ARCHIVED") {
    throw new HttpError(409, "The bouts can be exported once the Event is finished.", undefined, { reason: "EVENT_NOT_FINISHED" });
  }
  const model = await loadDayModel(db, eventId, now);
  const rulesets = new Map((await db.selectFrom("Ruleset").select(["id", "name"]).where("eventId", "=", eventId).execute()).map((row) => [row.id, row.name] as const));
  const rulesetOf = new Map(
    (await db
      .selectFrom("Match")
      .innerJoin("Round", "Round.id", "Match.roundId")
      .innerJoin("Stage", "Stage.id", "Round.stageId")
      .innerJoin("Tournament", "Tournament.id", "Stage.tournamentId")
      .select(["Match.id as id", "Match.rulesetId as match", "Stage.rulesetId as stage", "Tournament.rulesetId as tournament"])
      .where("Tournament.eventId", "=", eventId)
      .execute()).map((row) => [row.id, row.match ?? row.stage ?? row.tournament ?? event.rulesetId] as const),
  );
  const clubs = new Map(
    (await db
      .selectFrom("Entry")
      .innerJoin("Tournament", "Tournament.id", "Entry.tournamentId")
      .innerJoin("User", "User.id", "Entry.userId")
      .leftJoin("Club", "Club.id", "User.clubId")
      .select(["Entry.id as id", "Club.name as club"])
      .where("Tournament.eventId", "=", eventId)
      .execute()).map((row) => [row.id, row.club] as const),
  );

  const bouts: ApiExportBout[] = [];
  for (const match of model.matches.values()) {
    const { entryA, entryB, winnerEntryId } = match;
    // Void matches and walkovers were not fought.
    if (!match.done || match.withdrawnEntryId !== null || !entryA || !entryB) continue;
    if (winnerEntryId === null && (match.scoreA === null || match.scoreB === null)) continue;
    const rulesetId = rulesetOf.get(match.id);
    bouts.push({
      date: event.date,
      event: event.eventName,
      tournament: model.tournaments.get(match.tournamentId)!.name,
      stage: model.stages.get(match.stageId)!.name,
      ruleset: rulesetId ? rulesets.get(rulesetId) ?? null : null,
      fighterAId: entryA.userId,
      fighterA: entryA.name,
      clubA: clubs.get(entryA.id) ?? null,
      fighterBId: entryB.userId,
      fighterB: entryB.name,
      clubB: clubs.get(entryB.id) ?? null,
      scoreA: match.scoreA,
      scoreB: match.scoreB,
      result: winnerEntryId === entryA.id ? "A" : winnerEntryId === entryB.id ? "B" : "DRAW",
      decidedBy: match.disqualifiedEntryId !== null ? "DISQUALIFICATION" : "SCORE",
      finishedAt: match.live?.finishedAt ?? null,
    });
  }
  return bouts.sort((a, b) => (a.finishedAt ?? "~").localeCompare(b.finishedAt ?? "~") || a.tournament.localeCompare(b.tournament) || a.fighterA.localeCompare(b.fighterA));
}

export function registerEventResultsRoutes(app: FastifyInstance, database: Kysely<BackendDatabase>): void {
  const cache = new Map<string, { at: number; data: Promise<ApiPublicEvent> }>();

  app.get("/api/v1/public/events/:id", async (request): Promise<ApiPublicEvent> => {
    const eventId = requirePathParam(request, "id");
    // Never from the cache: switching the page off works at once.
    const event = await database.selectFrom("Event").select(["isPublic", "status"]).where("id", "=", eventId).executeTakeFirst();
    if (!event || event.isPublic !== 1 || event.status === "DRAFT") {
      cache.delete(eventId);
      throw new HttpError(404, "Event not found.");
    }
    const now = app.now();
    const kept = cache.get(eventId);
    if (kept && Math.abs(now.getTime() - kept.at) < PUBLIC_CACHE_MS) return kept.data;
    const data = publicEvent(database, eventId, now);
    cache.set(eventId, { at: now.getTime(), data });
    data.catch(() => cache.delete(eventId));
    return data;
  });

  app.get("/api/v1/events/:id/day/results", async (request): Promise<ApiEventResults> => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    await requireEventDayAccess(database, eventId, user);
    return loadEventResults(database, await loadDayModel(database, eventId, app.now()));
  });

  app.get("/api/v1/events/:id/bout-export", async (request): Promise<{ bouts: ApiExportBout[] }> => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    await requireEventAdmin(database, eventId, user);
    return { bouts: await exportBouts(database, eventId, app.now()) };
  });
}
