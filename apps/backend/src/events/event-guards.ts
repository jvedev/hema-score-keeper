import type { DbExecutor } from "../db.js";
import { HttpError } from "../http.js";

/**
 * A FINISHED or ARCHIVED Event is read-only (spec 2026-12-08 section 3.2): every change to it, its tournaments and
 * its live scoring is refused with 409 EVENT_READ_ONLY. Exempt: lifecycle transitions, deleting the Event, the
 * isPublic flag and the competition routes.
 */
function readOnlyError(): HttpError {
  return new HttpError(409, "This event is finished and read-only.", undefined, { reason: "EVENT_READ_ONLY" });
}

function requireWritableStatus(status: string): void {
  if (status === "FINISHED" || status === "ARCHIVED") throw readOnlyError();
}

export async function requireEventWritable(executor: DbExecutor, eventId: string): Promise<void> {
  const event = await executor.selectFrom("Event").select("status").where("id", "=", eventId).executeTakeFirst();
  if (!event) throw new HttpError(404, `Event "${eventId}" not found.`);
  requireWritableStatus(event.status);
}

export async function requireTournamentWritable(executor: DbExecutor, tournamentId: string): Promise<void> {
  const row = await executor
    .selectFrom("Tournament")
    .innerJoin("Event", "Event.id", "Tournament.eventId")
    .select("Event.status as status")
    .where("Tournament.id", "=", tournamentId)
    .executeTakeFirst();
  if (!row) throw new HttpError(404, "Tournament not found.");
  requireWritableStatus(row.status);
}

export async function requireLiveTournamentWritable(executor: DbExecutor, liveTournamentId: string): Promise<void> {
  const row = await executor
    .selectFrom("LiveTournament")
    .innerJoin("Tournament", "Tournament.id", "LiveTournament.sourceTournamentId")
    .innerJoin("Event", "Event.id", "Tournament.eventId")
    .select("Event.status as status")
    .where("LiveTournament.id", "=", liveTournamentId)
    .executeTakeFirst();
  if (!row) throw new HttpError(404, "Live tournament not found.");
  requireWritableStatus(row.status);
}
