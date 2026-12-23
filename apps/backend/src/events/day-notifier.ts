import type { Kysely } from "kysely";
import type { BackendDatabase, DbExecutor } from "../db.js";
import { clockTime, currentPhaseOf, loadDayModel, type DayModel, type DayPhase } from "./day-overview.js";
import { createEventMessage, loadDutyAnswers } from "./event-messages.js";
import { fightersOf, loadDuties, phaseParams, requestDuty, shouldAsk } from "./officials.js";
import { nudgeUsers } from "./user-sockets.js";

/**
 * What the app says by itself on the day (plan 2026-12-23 phase 8 decisions 2 and 8): it asks officials to confirm a
 * duty once the phase before it on that arena is done, and tells people that their phase, duty or match is near or
 * that it runs late. Every notice has a key, so running this again sends nothing twice.
 */

const SOON_MS = 15 * 60_000;
const LATE_MS = 20 * 60_000;
const INTERVAL_MS = 15_000;

/** One round over every Event that checks in or is live. Returns the people who got something. */
export async function runDayNotices(database: Kysely<BackendDatabase>, now: Date): Promise<string[]> {
  const events = await database.selectFrom("Event").select(["id", "status"]).where("status", "in", ["CHECK_IN", "LIVE"]).execute();
  const told: string[] = [];
  for (const event of events) {
    try {
      const model = await loadDayModel(database, event.id, now);
      told.push(...(await database.transaction().execute((trx) => eventNotices(trx, model, event.status === "LIVE", now))));
    } catch (error) {
      console.error(`Notices of event ${event.id} failed:`, error instanceof Error ? error.message : "unknown error");
    }
  }
  nudgeUsers(told);
  return told;
}

async function eventNotices(trx: DbExecutor, model: DayModel, live: boolean, now: Date): Promise<string[]> {
  const told: string[] = [];
  const progressOf = (phase: DayPhase) => model.progress.phases.get(phase.id)!;
  const notStarted = model.phases.filter((phase) => progressOf(phase).status === "NOT_STARTED");
  const duties = await loadDuties(trx, notStarted.map((phase) => phase.id));
  const answers = await loadDutyAnswers(trx, duties);
  const askedNow = new Set<string>();

  for (const phase of notStarted) {
    const onArena = model.phases.filter((candidate) => candidate.arena.id === phase.arena.id);
    const previous = onArena[onArena.indexOf(phase) - 1];
    if (previous && progressOf(previous).status !== "DONE") continue;
    for (const duty of duties) {
      if (duty.phaseId !== phase.id || !shouldAsk(answers.get(duty.id)!)) continue;
      if (await requestDuty(trx, model, phase, duty, now)) {
        askedNow.add(duty.id);
        told.push(duty.userId);
      }
    }
  }
  if (!live) return told;

  const notice = async (input: Parameters<typeof createEventMessage>[1]) => {
    if (await createEventMessage(trx, input, now)) told.push(...input.userIds);
  };
  for (const phase of notStarted) {
    const { expectedStart } = progressOf(phase);
    const params = phaseParams(model, phase);
    const fighters = fightersOf(phase);
    const officials = duties.filter((duty) => duty.phaseId === phase.id && answers.get(duty.id)!.confirmation.state !== "NO");
    if (expectedStart - model.now <= SOON_MS) {
      await notice({ eventId: model.eventId, kind: "NOTICE", notice: "PHASE_SOON", params, dedupeKey: `phase-soon:${phase.id}`, userIds: fighters });
      for (const duty of officials) {
        // An open request already says where and when.
        if (askedNow.has(duty.id) || answers.get(duty.id)!.confirmation.state === "ASKED") continue;
        await notice({
          eventId: model.eventId, kind: "NOTICE", notice: "DUTY_SOON", params: { ...params, role: duty.role }, dedupeKey: `duty-soon:${duty.id}:${duty.userId}`, userIds: [duty.userId],
        });
      }
    } else if (expectedStart - phase.slot.start >= LATE_MS) {
      await notice({
        eventId: model.eventId, kind: "NOTICE", notice: "START_MOVED", params: { ...params, oldTime: clockTime(phase.slot.start) }, dedupeKey: `moved:${phase.id}`,
        userIds: [...fighters, ...officials.map((duty) => duty.userId)],
      });
    }
  }

  for (const arena of model.arenas) {
    const phase = currentPhaseOf(model, model.phases.filter((candidate) => candidate.arena.id === arena.id));
    if (!phase) continue;
    const { status, expectedStart } = progressOf(phase);
    if (status === "DONE" || (status === "NOT_STARTED" && expectedStart - model.now > SOON_MS)) continue;
    const next = phase.matches.find((match) => !match.done && !match.running);
    if (!next?.entryA || !next.entryB) continue;
    // In the app only: the live ring's on-deck push tells it in the background (decision 11).
    await notice({
      eventId: model.eventId, kind: "NOTICE", notice: "MATCH_NEXT", push: false,
      params: { arenaId: arena.id, arena: arena.name, nameA: next.entryA.name, nameB: next.entryB.name },
      dedupeKey: `match-next:${next.id}:${next.entryA.id}:${next.entryB.id}`, userIds: [next.entryA.userId, next.entryB.userId],
    });
  }
  return told;
}

/** After a shift: everybody with an unfinished phase from that slot on hears the new time of their first one. */
export async function announceShift(executor: DbExecutor, model: DayModel, fromSlotOrder: number, byUserId: string, now: Date): Promise<string[]> {
  const phases = model.phases.filter((phase) => phase.slot.order >= fromSlotOrder && model.progress.phases.get(phase.id)!.status === "NOT_STARTED");
  const duties = await loadDuties(executor, phases.map((phase) => phase.id));
  const told = new Set<string>();
  for (const phase of phases) {
    const userIds = [...new Set([...fightersOf(phase), ...duties.filter((duty) => duty.phaseId === phase.id).map((duty) => duty.userId)])].filter((userId) => !told.has(userId));
    await createEventMessage(executor, {
      eventId: model.eventId, kind: "NOTICE", notice: "SLOT_SHIFTED", params: { ...phaseParams(model, phase), time: clockTime(phase.slot.start) }, byUserId, userIds,
    }, now);
    for (const userId of userIds) told.add(userId);
  }
  return [...told];
}

export function startDayNotifier(database: Kysely<BackendDatabase>, intervalMs = INTERVAL_MS): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void runDayNotices(database, new Date())
      .catch((error: unknown) => console.error("Day notices failed:", error instanceof Error ? error.message : "unknown error"))
      .finally(() => {
        running = false;
      });
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
