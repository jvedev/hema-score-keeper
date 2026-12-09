import type { FastifyInstance } from "fastify";
import type { Kysely } from "kysely";
import { requirePathParam } from "../access-user.js";
import type { ApiEvent } from "../api-types.js";
import { requireUser } from "../bouts/bout-routes.js";
import type { BackendDatabase, DbExecutor } from "../db.js";
import { ensureObject, HttpError } from "../http.js";
import { activateDatabaseTournament } from "../live/database-mode.js";
import { requireEventApi } from "../read-model.js";
import { requireEventAdmin } from "./access.js";
import { loadEventFacts, loadGoLiveChecklist } from "./event-facts.js";
import { allowedEventActions, EVENT_ACTIONS, EventTransitionError, transitionEvent, type EventAction } from "./event-lifecycle.js";

/** The Event detail with the lifecycle actions that would succeed now. */
export async function requireEventDetail(executor: DbExecutor, eventId: string): Promise<ApiEvent> {
  const event = await requireEventApi(executor, eventId);
  return { ...event, allowedActions: allowedEventActions(event.status, await loadEventFacts(executor, eventId)) };
}

/**
 * Activates live scoring for every tournament of the Event that has none yet (GO_LIVE, REOPEN): the Event is the
 * only live switch (spec 2026-12-08 section 3.4). Unplanned tournaments become live with an empty projection.
 */
async function activateAllTournaments(executor: DbExecutor, eventId: string, userId: string, now: string): Promise<void> {
  const tournaments = await executor
    .selectFrom("Tournament")
    .leftJoin("LiveTournament", "LiveTournament.sourceTournamentId", "Tournament.id")
    .select("Tournament.id as id")
    .where("Tournament.eventId", "=", eventId)
    .where("LiveTournament.id", "is", null)
    .orderBy("Tournament.order")
    .execute();
  for (const tournament of tournaments) {
    await activateDatabaseTournament(executor, tournament.id, userId, now, { allowEmpty: true });
  }
}

function parseAction(value: unknown): EventAction {
  if (typeof value !== "string" || !EVENT_ACTIONS.includes(value as EventAction)) {
    throw new HttpError(400, `Action must be one of ${EVENT_ACTIONS.join(", ")}.`);
  }
  return value as EventAction;
}

export function registerEventLifecycleRoutes(app: FastifyInstance, database: Kysely<BackendDatabase>): void {
  app.get("/api/v1/events/:id/go-live-checklist", async (request) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    await requireEventAdmin(database, eventId, user);
    return loadGoLiveChecklist(database, eventId);
  });

  app.post("/api/v1/events/:id/transitions", async (request) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    const body = ensureObject(request.body, "Event transition");
    const action = parseAction(body.action);
    let reason: string | null = null;
    if (action === "REOPEN") {
      reason = typeof body.reason === "string" ? body.reason.trim() : "";
      if (reason === "") throw new HttpError(400, "Give a reason for reopening the Event.");
    }
    const now = app.now().toISOString();

    return database.transaction().execute(async (trx) => {
      await requireEventAdmin(trx, eventId, user);
      const current = await trx.selectFrom("Event").select("status").where("id", "=", eventId).executeTakeFirst();
      if (!current) throw new HttpError(404, `Event "${eventId}" not found.`);
      let next;
      try {
        next = transitionEvent(current.status, action, await loadEventFacts(trx, eventId));
      } catch (error) {
        if (error instanceof EventTransitionError) {
          throw new HttpError(409, error.message, undefined, { reason: error.reason });
        }
        throw error;
      }

      const updated = await trx
        .updateTable("Event")
        .set({
          status: next,
          ...(action === "REOPEN" ? { reopenedAt: now, reopenedByUserId: user.id, reopenReason: reason } : {}),
        })
        .where("id", "=", eventId)
        .where("status", "=", current.status)
        .executeTakeFirst();
      if (Number(updated.numUpdatedRows) !== 1) {
        throw new HttpError(409, "The Event changed status at the same time; try again.", undefined, { reason: "TRANSITION_NOT_ALLOWED" });
      }

      if (action === "GO_LIVE" || action === "REOPEN") {
        await activateAllTournaments(trx, eventId, user.id, now);
      } else if (action === "BACK_TO_CHECK_IN") {
        // Ring links (LiveRing rows and their tokens) stay: only the live tournaments and their bouts go (plan decision 4).
        await trx
          .deleteFrom("LiveTournament")
          .where("sourceTournamentId", "in", trx.selectFrom("Tournament").select("id").where("eventId", "=", eventId))
          .execute();
      }
      return requireEventDetail(trx, eventId);
    });
  });
}
