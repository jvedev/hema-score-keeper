import { randomUUID } from "node:crypto";
import type { DbExecutor, EventDayChangeKind } from "../db.js";
import { ensureObject, HttpError, stringifyJsonValue, type JsonValue } from "../http.js";

/** Who changed what on the day, when and why (spec 2026-12-08 section 3.5c: every change records it). */
export async function recordDayChange(
  executor: DbExecutor,
  change: {
    eventId: string;
    kind: EventDayChangeKind;
    reason: string;
    byUserId: string;
    at: string;
    tournamentId?: string | null;
    matchId?: string | null;
    details?: JsonValue;
  },
): Promise<void> {
  await executor
    .insertInto("EventDayChange")
    .values({
      id: randomUUID(),
      eventId: change.eventId,
      tournamentId: change.tournamentId ?? null,
      matchId: change.matchId ?? null,
      kind: change.kind,
      reason: change.reason,
      detailsJson: change.details === undefined ? null : stringifyJsonValue(change.details),
      byUserId: change.byUserId,
      at: change.at,
    })
    .execute();
}

const MAX_REASON = 500;

/** The reason of a change that does not need one (time slots, officials); "" without one. */
export function optionalReason(raw: unknown): string {
  const body = raw === undefined || raw === null ? {} : ensureObject(raw, "Change");
  return body.reason === undefined || body.reason === null || body.reason === "" ? "" : requireReason(body);
}

export function requireReason(raw: unknown): string {
  const body = ensureObject(raw, "Change");
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (reason === "") throw new HttpError(400, "Give a reason for this change.", undefined, { reason: "REASON_REQUIRED" });
  if (reason.length > MAX_REASON) throw new HttpError(400, `The reason is longer than ${MAX_REASON} characters.`);
  return reason;
}
