import type { AccessUser } from "../access-user.js";
import type { DbExecutor } from "../db.js";
import { HttpError } from "../http.js";
import { hasEventRole } from "../events/event-roles.js";
import { isEventTournamentAdmin } from "../tournaments/access.js";

export const SCORING_ROLES = ["TABLE", "JUDGE", "JURY"] as const;

/**
 * Who may score on a ring: the tournament admins of the source tournament, system admins and head referees of that
 * tournament or the whole Event (null: every phase),
 * or users assigned to one of the ring's scheduled phases as TABLE, JUDGE or JURY (the ids of those phases).
 */
export async function requireLiveRingAccess(
  executor: DbExecutor,
  ringId: string,
  user: AccessUser,
  scheduledPhaseId?: string | null,
): Promise<string[] | null> {
  const ring = await executor
    .selectFrom("LiveRing")
    .innerJoin("LiveTournament", "LiveTournament.id", "LiveRing.tournamentId")
    .select([
      "LiveRing.id",
      "LiveRing.eventId",
      "LiveRing.sourceArenaId",
      "LiveTournament.sourceTournamentId",
    ])
    .where("LiveRing.id", "=", ringId)
    .executeTakeFirst();
  if (!ring) throw new HttpError(404, "Ring not found.");
  if (await isEventTournamentAdmin(executor, ring.sourceTournamentId, user)) return null;
  if (await hasEventRole(executor, ring.eventId, user.id, ["HEAD_REFEREE"], ring.sourceTournamentId)) return null;
  if (!ring.sourceArenaId) {
    throw new HttpError(409, "This ring is missing its source arena.");
  }

  let assignments = executor
    .selectFrom("ScheduledAssignment")
    .innerJoin("ScheduledPhase", "ScheduledPhase.id", "ScheduledAssignment.scheduledPhaseId")
    .innerJoin("Stage", "Stage.id", "ScheduledPhase.stageId")
    .select("ScheduledPhase.id as scheduledPhaseId")
    .where("ScheduledAssignment.userId", "=", user.id)
    .where("ScheduledAssignment.role", "in", [...SCORING_ROLES])
    .where("ScheduledPhase.arenaId", "=", ring.sourceArenaId)
    .where("Stage.tournamentId", "=", ring.sourceTournamentId);

  if (scheduledPhaseId !== undefined) {
    if (scheduledPhaseId === null) throw new HttpError(403, "Scoring access for this bout is not assigned.");
    assignments = assignments.where("ScheduledPhase.id", "=", scheduledPhaseId);
  }

  const rows = await assignments.execute();
  if (rows.length === 0) {
    throw new HttpError(403, "Scoring access for this ring is not assigned.");
  }
  return [...new Set(rows.map((row) => row.scheduledPhaseId))];
}
