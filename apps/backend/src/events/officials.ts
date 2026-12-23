import type { AccessUser } from "../access-user.js";
import type { DbExecutor } from "../db.js";
import { isEventAdmin } from "./access.js";
import { clockTime, type DayModel, type DayPhase } from "./day-overview.js";
import { createEventMessage, loadDutyAnswers, type ConfirmationState, type DutyAnswers, type DutyRole, type MessageParams } from "./event-messages.js";
import { hasEventRole } from "./event-roles.js";

/**
 * The officials on the day (plan 2026-12-23 phase 8): who is on duty, whether they confirmed, who is free, and who is
 * proposed when somebody said no or is not there.
 */

export const DUTY_ROLES = ["JUDGE", "JURY", "TABLE", "FACILITATOR"] as const satisfies readonly DutyRole[];

/** Somebody who is not checked in is a problem from this long before the phase starts (decision 5). */
const NOT_HERE_FROM_MS = 15 * 60_000;

/** Event admins and the volunteer coordinator (spec 2026-12-08 section 3.5c): replace, assign, ask and send messages. */
export async function mayReplaceOfficials(executor: DbExecutor, eventId: string, user: AccessUser): Promise<boolean> {
  return (await isEventAdmin(executor, eventId, user)) || (await hasEventRole(executor, eventId, user.id, ["VOLUNTEER_COORDINATOR"]));
}

export interface ApiOfficialCandidate {
  userId: string;
  name: string;
  checkedIn: boolean;
  /** Said to be available for this kind of duty. */
  prefers: boolean;
  /** Their duties in this Event so far. */
  duties: number;
}

export interface ApiDayOfficial {
  id: string;
  role: DutyRole;
  userId: string;
  name: string;
  checkedIn: boolean;
  /** Without an account they can only be asked in person. */
  hasAccount: boolean;
  confirmation: {
    state: ConfirmationState;
    /** Minutes since they were asked, while there is no answer. */
    openMinutes: number | null;
    seen: boolean;
    answeredTime: string | null;
    /** Who recorded the answer for them. */
    recordedBy: string | null;
  };
  /** DECLINED, or NOT_HERE: not checked in while the phase starts soon or runs. */
  problem: "DECLINED" | "NOT_HERE" | null;
  /** Who could take over, when there is a problem. */
  proposal: { userId: string; name: string } | null;
}

export interface Duty {
  id: string;
  phaseId: string;
  role: DutyRole;
  userId: string;
  name: string;
  hasAccount: boolean;
}

/** The duties (not fighting) of these phases, in role and name order. */
export async function loadDuties(executor: DbExecutor, phaseIds: readonly string[]): Promise<Duty[]> {
  if (phaseIds.length === 0) return [];
  const rows = await executor
    .selectFrom("ScheduledAssignment")
    .innerJoin("User", "User.id", "ScheduledAssignment.userId")
    .select([
      "ScheduledAssignment.id as id", "ScheduledAssignment.scheduledPhaseId as phaseId", "ScheduledAssignment.role as role",
      "User.id as userId", "User.name as name", "User.passwordHash as passwordHash",
    ])
    .where("ScheduledAssignment.scheduledPhaseId", "in", [...phaseIds])
    .where("ScheduledAssignment.role", "!=", "FIGHTER")
    .execute();
  return rows
    .map(({ passwordHash, ...row }) => ({ ...row, role: row.role as DutyRole, hasAccount: passwordHash !== null }))
    .sort((a, b) => DUTY_ROLES.indexOf(a.role) - DUTY_ROLES.indexOf(b.role) || a.name.localeCompare(b.name));
}

const PREFERENCE = { JUDGE: "judgeVolunteer", JURY: "juryVolunteer", TABLE: "tableVolunteer", FACILITATOR: "otherVolunteer" } as const satisfies Record<DutyRole, string>;

export interface VolunteerPool {
  /** Volunteers free in the time slot who have not refused: checked in, prefers the role, fewest duties, name. */
  candidates(slotId: string, role: DutyRole, except?: ReadonlySet<string>): ApiOfficialCandidate[];
  checkedIn: ReadonlySet<string>;
  /** Somebody has been checked in: only then does "not checked in" say anything. */
  checkInUsed: boolean;
}

/** Everybody who could take a duty, with what they do per time slot (duties, pools and bracket matches). */
export async function loadVolunteerPool(executor: DbExecutor, model: DayModel): Promise<VolunteerPool> {
  const people = await executor
    .selectFrom("EventParticipant")
    .innerJoin("User", "User.id", "EventParticipant.userId")
    .selectAll("EventParticipant")
    .select("User.name as name")
    .where("EventParticipant.eventId", "=", model.eventId)
    .where("EventParticipant.status", "!=", "WITHDRAWN")
    .execute();
  const slotOfPhase = new Map(model.phases.map((phase) => [phase.id, phase.slot.id] as const));
  const assignments = model.phases.length === 0
    ? []
    : await executor.selectFrom("ScheduledAssignment").select(["scheduledPhaseId", "userId", "role"]).where("scheduledPhaseId", "in", [...slotOfPhase.keys()]).execute();
  const busy = new Set<string>();
  const duties = new Map<string, number>();
  for (const assignment of assignments) {
    busy.add(`${slotOfPhase.get(assignment.scheduledPhaseId)}\0${assignment.userId}`);
    if (assignment.role !== "FIGHTER") duties.set(assignment.userId, (duties.get(assignment.userId) ?? 0) + 1);
  }
  for (const phase of model.phases) for (const userId of fightersOf(phase)) busy.add(`${phase.slot.id}\0${userId}`);
  const checkedIn = new Set(people.filter((person) => person.checkedInAt !== null).map((person) => person.userId));
  return {
    checkedIn,
    checkInUsed: checkedIn.size > 0,
    candidates: (slotId, role, except = new Set()) =>
      people
        .filter((person) => person.isVolunteer === 1 && !busy.has(`${slotId}\0${person.userId}`) && !except.has(person.userId))
        .map((person) => ({
          userId: person.userId, name: person.name, checkedIn: person.checkedInAt !== null, prefers: person[PREFERENCE[role]] === 1, duties: duties.get(person.userId) ?? 0,
        }))
        .sort((a, b) =>
          Number(b.checkedIn) - Number(a.checkedIn) || Number(b.prefers) - Number(a.prefers) || a.duties - b.duties || a.name.localeCompare(b.name)),
  };
}

/** The people fighting in a phase. */
export function fightersOf(phase: DayPhase): string[] {
  return [...new Set(phase.matches.flatMap((match) => [match.entryA?.userId, match.entryB?.userId]).filter((id): id is string => id !== undefined))];
}

/** The officials of these phases with their confirmation, and a replacement proposal where one is needed. */
export async function loadOfficials(executor: DbExecutor, model: DayModel, phases: readonly DayPhase[]): Promise<Map<string, ApiDayOfficial[]>> {
  const duties = await loadDuties(executor, phases.map((phase) => phase.id));
  const answers = await loadDutyAnswers(executor, duties);
  const pool = await loadVolunteerPool(executor, model);
  // One person is proposed once per time slot.
  const proposed = new Map<string, Set<string>>();
  return new Map(phases.map((phase) => {
    const progress = model.progress.phases.get(phase.id)!;
    const soon = progress.status === "RUNNING" || (progress.status === "NOT_STARTED" && progress.expectedStart - model.now <= NOT_HERE_FROM_MS);
    const officials = duties.filter((duty) => duty.phaseId === phase.id).map((duty): ApiDayOfficial => {
      const { confirmation, refusedBy } = answers.get(duty.id)!;
      const checkedIn = pool.checkedIn.has(duty.userId);
      const problem = progress.status === "DONE" ? null : confirmation.state === "NO" ? "DECLINED" : pool.checkInUsed && !checkedIn && soon ? "NOT_HERE" : null;
      let proposal: ApiDayOfficial["proposal"] = null;
      if (problem) {
        const taken = proposed.get(phase.slot.id) ?? new Set<string>();
        // Somebody who is not here either is no help when the phase is about to start.
        const candidate = pool.candidates(phase.slot.id, duty.role, new Set([...refusedBy, ...taken])).find((person) => person.checkedIn || !(pool.checkInUsed && soon));
        if (candidate) {
          proposal = { userId: candidate.userId, name: candidate.name };
          proposed.set(phase.slot.id, taken.add(candidate.userId));
        }
      }
      return {
        id: duty.id, role: duty.role, userId: duty.userId, name: duty.name, checkedIn, hasAccount: duty.hasAccount,
        confirmation: {
          state: confirmation.state,
          openMinutes: confirmation.state === "ASKED" ? Math.max(0, Math.floor((model.now - Date.parse(confirmation.askedAt!)) / 60_000)) : null,
          seen: confirmation.seen,
          answeredTime: confirmation.answeredAt === null ? null : clockTime(Date.parse(confirmation.answeredAt)),
          recordedBy: confirmation.recordedBy,
        },
        problem,
        proposal,
      };
    });
    return [phase.id, officials] as const;
  }));
}

// ---------- asking ----------

export function phaseParams(model: DayModel, phase: DayPhase): MessageParams {
  return {
    arenaId: phase.arena.id,
    arena: phase.arena.name,
    slot: phase.slot.label,
    phase: `${phase.tournament.name} · ${phase.stage.name}`,
    time: clockTime(model.progress.phases.get(phase.id)!.expectedStart),
  };
}

/** Asked by itself, or for a whole phase: only who was not asked yet. */
export function shouldAsk(answers: DutyAnswers): boolean {
  return answers.confirmation.state === "NOT_ASKED";
}

/** Sends the request "can and will you still?" for a duty. `silent`: only a record, for an answer given in person. */
export function requestDuty(
  executor: DbExecutor,
  model: DayModel,
  phase: DayPhase,
  duty: { id: string; role: DutyRole; userId: string },
  now: Date,
  options: { byUserId?: string; silent?: boolean } = {},
): Promise<string | null> {
  return createEventMessage(executor, {
    eventId: model.eventId,
    kind: "DUTY_REQUEST",
    params: { ...phaseParams(model, phase), role: duty.role },
    assignmentId: duty.id,
    byUserId: options.byUserId ?? null,
    userIds: [duty.userId],
    push: options.silent !== true,
  }, now);
}

/** Who hears about a refusal: the coordinators, or the Event admins when there are none. */
export async function coordinatorsOf(executor: DbExecutor, eventId: string): Promise<string[]> {
  const coordinators = await executor.selectFrom("EventRole").select("userId").where("eventId", "=", eventId).where("role", "=", "VOLUNTEER_COORDINATOR").execute();
  if (coordinators.length > 0) return coordinators.map((row) => row.userId);
  return (await executor.selectFrom("EventAdmin").select("userId").where("eventId", "=", eventId).execute()).map((row) => row.userId);
}
