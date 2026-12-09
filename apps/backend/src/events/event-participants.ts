import type { Selectable } from "kysely";
import type { BackendDatabase, DbExecutor } from "../db.js";
import { HttpError } from "../http.js";
import { generateId } from "../read-model.js";

export type EventParticipantRow = Selectable<BackendDatabase["EventParticipant"]>;

/**
 * The person's event participant in this Event (spec 2026-12-08 section 3.6), created when missing: CONFIRMED, role
 * preferences copied from the User's defaults, and a volunteer when the Event says all fighters are volunteers.
 */
export async function ensureEventParticipant(
  executor: DbExecutor,
  eventId: string,
  userId: string,
  now: string,
): Promise<EventParticipantRow> {
  const existing = await executor
    .selectFrom("EventParticipant")
    .selectAll()
    .where("eventId", "=", eventId)
    .where("userId", "=", userId)
    .executeTakeFirst();
  if (existing) return existing;

  const event = await executor.selectFrom("Event").select("allFightersAreVolunteers").where("id", "=", eventId).executeTakeFirst();
  if (!event) throw new HttpError(404, `Event "${eventId}" not found.`);
  const user = await executor
    .selectFrom("User")
    .select(["judgeVolunteer", "juryVolunteer", "tableVolunteer", "otherVolunteer"])
    .where("id", "=", userId)
    .executeTakeFirst();
  if (!user) throw new HttpError(404, `User "${userId}" not found.`);

  const id = generateId();
  await executor
    .insertInto("EventParticipant")
    .values({
      id,
      eventId,
      userId,
      status: "CONFIRMED",
      isVolunteer: event.allFightersAreVolunteers === 1 ? 1 : 0,
      judgeVolunteer: user.judgeVolunteer,
      juryVolunteer: user.juryVolunteer,
      tableVolunteer: user.tableVolunteer,
      otherVolunteer: user.otherVolunteer,
      createdAt: now,
    })
    .execute();
  return executor.selectFrom("EventParticipant").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
}

/** Refuses (409 PARTICIPANT_WITHDRAWN) a new tournament entry for a participant who withdrew from the Event. */
export function requireParticipantNotWithdrawn(participant: EventParticipantRow): void {
  if (participant.status === "WITHDRAWN") {
    throw new HttpError(409, "This person has withdrawn from the event.", undefined, { reason: "PARTICIPANT_WITHDRAWN" });
  }
}
