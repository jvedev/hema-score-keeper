import type { DbExecutor } from "../db.js";

/**
 * An arena has one ring, also when several tournaments fight there. `LiveRing.tournamentId` says whose turn it is; the
 * ring's bouts and who may keep score follow from it. This hands every ring of the Event to the tournament that is
 * being fought there, or else to the one with the earliest bout still to fight; a ring where all is done stays put.
 */
export async function settleRingTournaments(executor: DbExecutor, eventId: string): Promise<void> {
  const rings = await executor.selectFrom("LiveRing").select(["id", "tournamentId"]).where("eventId", "=", eventId).execute();
  if (rings.length === 0) return;
  const waiting = await executor
    .selectFrom("LiveBout")
    .leftJoin("ScheduledPhase", "ScheduledPhase.id", "LiveBout.scheduledPhaseId")
    .leftJoin("ScheduleTimeSlot", "ScheduleTimeSlot.id", "ScheduledPhase.timeSlotId")
    .select(["LiveBout.ringId", "LiveBout.tournamentId", "LiveBout.status", "ScheduleTimeSlot.order as slotOrder"])
    .where("LiveBout.ringId", "in", rings.map((ring) => ring.id))
    .where("LiveBout.status", "!=", "DONE")
    .where("LiveBout.withdrawnSide", "is", null)
    .execute();
  const rank = (bout: (typeof waiting)[number]) => (bout.status === "RUNNING" ? -1 : bout.slotOrder ?? Number.MAX_SAFE_INTEGER);
  for (const ring of rings) {
    const bouts = waiting.filter((bout) => bout.ringId === ring.id);
    if (bouts.length === 0) continue;
    const first = Math.min(...bouts.map(rank));
    const turn = bouts.filter((bout) => rank(bout) === first);
    if (turn.some((bout) => bout.tournamentId === ring.tournamentId)) continue;
    await executor.updateTable("LiveRing").set({ tournamentId: turn[0]!.tournamentId }).where("id", "=", ring.id).execute();
  }
}

/** The rings a live tournament has bouts on or holds: the ones to tell about a change in it. */
export async function ringIdsOfTournament(executor: DbExecutor, liveTournamentId: string): Promise<string[]> {
  const held = await executor.selectFrom("LiveRing").select("id").where("tournamentId", "=", liveTournamentId).execute();
  const used = await executor.selectFrom("LiveBout").select("ringId as id").distinct().where("tournamentId", "=", liveTournamentId).execute();
  return [...new Set([...held, ...used].map((ring) => ring.id))];
}
