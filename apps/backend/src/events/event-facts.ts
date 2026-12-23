import type { DbExecutor } from "../db.js";
import { slotStartMinutes } from "./slot-times.js";
import { HttpError } from "../http.js";
import type { EventFacts } from "./event-lifecycle.js";

export type OfficialRole = "JUDGE" | "JURY" | "TABLE" | "FACILITATOR";

/** What the go-live dialog warns about (spec 2026-12-08 section 3.3). Only `scheduledPhaseCount === 0` blocks GO_LIVE. */
export interface GoLiveChecklist {
  tournamentsWithoutFighters: { id: string; name: string }[];
  unscheduledStages: { tournamentId: string; tournamentName: string; stageId: string; stageName: string }[];
  /** The planning runs past the Event's end time. */
  scheduleOverrunsEnd: boolean;
  understaffedPhases: {
    scheduledPhaseId: string;
    tournamentName: string;
    stageName: string;
    arenaName: string;
    /** "HH:MM", when the phase's time slot starts. */
    startTime: string;
    role: OfficialRole;
    assigned: number;
    required: number;
  }[];
  scheduledPhaseCount: number;
  /** Participants (fighters and volunteers) who have not withdrawn and have not checked in (plan 2026-12-21 phase 5 decision 9). */
  notCheckedIn: { participantId: string; userId: string; name: string }[];
}

const OFFICIAL_ROLES: readonly OfficialRole[] = ["JUDGE", "JURY", "TABLE", "FACILITATOR"];

const STAGE_LABELS: Record<string, string> = {
  POOL: "Pools",
  ELIMINATION: "Elimination",
  SEMI_FINAL: "Semi-final",
  FINAL: "Final",
  BRONZE_FINAL: "Bronze final",
};

async function requireEventRow(executor: DbExecutor, eventId: string) {
  const event = await executor.selectFrom("Event").selectAll().where("id", "=", eventId).executeTakeFirst();
  if (!event) throw new HttpError(404, `Event "${eventId}" not found.`);
  return event;
}

function scheduledPhasesOf(executor: DbExecutor, eventId: string) {
  return executor
    .selectFrom("ScheduledPhase")
    .innerJoin("Stage", "Stage.id", "ScheduledPhase.stageId")
    .innerJoin("Tournament", "Tournament.id", "Stage.tournamentId")
    .innerJoin("Arena", "Arena.id", "ScheduledPhase.arenaId")
    .innerJoin("ScheduleTimeSlot", "ScheduleTimeSlot.id", "ScheduledPhase.timeSlotId")
    .select([
      "ScheduledPhase.id as id",
      "ScheduledPhase.timeSlotId as timeSlotId",
      "Stage.id as stageId",
      "Stage.name as stageName",
      "Stage.type as stageType",
      "Tournament.name as tournamentName",
      "Arena.name as arenaName",
      "Arena.order as arenaOrder",
      "ScheduleTimeSlot.order as slotOrder",
    ])
    .where("Tournament.eventId", "=", eventId)
    .execute();
}

/** The facts the lifecycle transitions depend on. "Started" follows `stagesHaveStarted`, at Event level. */
export async function loadEventFacts(executor: DbExecutor, eventId: string): Promise<EventFacts> {
  const event = await requireEventRow(executor, eventId);
  const phases = await scheduledPhasesOf(executor, eventId);

  const liveBouts = await executor
    .selectFrom("LiveBout")
    .innerJoin("LiveTournament", "LiveTournament.id", "LiveBout.tournamentId")
    .innerJoin("Tournament", "Tournament.id", "LiveTournament.sourceTournamentId")
    .select(["LiveBout.id as id", "LiveBout.status as status"])
    .where("Tournament.eventId", "=", eventId)
    .execute();
  const boutRunning = liveBouts.some((bout) => bout.status === "RUNNING");
  let boutsStarted = liveBouts.some((bout) => bout.status !== "PENDING");
  if (!boutsStarted && liveBouts.length > 0) {
    const exchange = await executor.selectFrom("LiveExchange").select("id").where("boutId", "in", liveBouts.map((bout) => bout.id)).executeTakeFirst();
    boutsStarted = exchange !== undefined;
  }
  if (!boutsStarted) {
    const matches = await executor
      .selectFrom("Match")
      .innerJoin("Round", "Round.id", "Match.roundId")
      .innerJoin("Stage", "Stage.id", "Round.stageId")
      .innerJoin("Tournament", "Tournament.id", "Stage.tournamentId")
      .select(["Match.id as id", "Match.scoreA as scoreA", "Match.scoreB as scoreB", "Match.winnerEntryId as winnerEntryId"])
      .where("Tournament.eventId", "=", eventId)
      .execute();
    boutsStarted = matches.some((match) => match.scoreA !== null || match.scoreB !== null || match.winnerEntryId !== null);
    if (!boutsStarted && matches.length > 0) {
      const exchange = await executor.selectFrom("Exchange").select("id").where("matchId", "in", matches.map((match) => match.id)).executeTakeFirst();
      boutsStarted = exchange !== undefined;
    }
  }

  return {
    hasDateAndVenue: Boolean(event.date && event.venueName && event.address),
    scheduledPhaseCount: phases.length,
    boutsStarted,
    boutRunning,
  };
}

export function formatTime(minutes: number): string {
  const wrapped = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(wrapped / 60)).padStart(2, "0")}:${String(wrapped % 60).padStart(2, "0")}`;
}

export async function loadGoLiveChecklist(executor: DbExecutor, eventId: string): Promise<GoLiveChecklist> {
  const event = await requireEventRow(executor, eventId);
  const tournaments = await executor
    .selectFrom("Tournament")
    .select(["id", "name"])
    .where("eventId", "=", eventId)
    .orderBy("order")
    .orderBy("name")
    .execute();
  const tournamentIds = tournaments.map((tournament) => tournament.id);
  const fighterEntries = tournamentIds.length === 0 ? [] : await executor
    .selectFrom("Entry")
    .innerJoin("EventParticipant", "EventParticipant.id", "Entry.eventParticipantId")
    .select("Entry.tournamentId as tournamentId")
    .where("Entry.tournamentId", "in", tournamentIds)
    .where("EventParticipant.status", "!=", "WITHDRAWN")
    .execute();
  const withFighters = new Set(fighterEntries.map((entry) => entry.tournamentId));

  const phases = await scheduledPhasesOf(executor, eventId);
  const scheduledStageIds = new Set(phases.map((phase) => phase.stageId));
  const stages = tournamentIds.length === 0 ? [] : await executor
    .selectFrom("Stage")
    .select(["id", "tournamentId", "name", "type"])
    .where("tournamentId", "in", tournamentIds)
    .execute();
  const tournamentOrder = new Map(tournaments.map((tournament, index) => [tournament.id, index] as const));
  const stageOrder = ["POOL", "ELIMINATION", "SEMI_FINAL", "BRONZE_FINAL", "FINAL"];
  const tournamentName = new Map(tournaments.map((tournament) => [tournament.id, tournament.name] as const));

  const schedule = await executor.selectFrom("EventSchedule").select("id").where("eventId", "=", eventId).executeTakeFirst();
  const slots = schedule
    ? await executor.selectFrom("ScheduleTimeSlot").select(["id", "durationMinutes", "shiftMinutes"]).where("scheduleId", "=", schedule.id).orderBy("order").execute()
    : [];
  const slotStart = slotStartMinutes(slots, event.startTimeMinutes);
  const lastSlot = slots.at(-1);
  const lastSlotEnd = lastSlot ? slotStart.get(lastSlot.id)! + lastSlot.durationMinutes : event.startTimeMinutes;

  const phaseIds = phases.map((phase) => phase.id);
  const assignments = phaseIds.length === 0 ? [] : await executor
    .selectFrom("ScheduledAssignment")
    .select(["scheduledPhaseId", "role"])
    .where("scheduledPhaseId", "in", phaseIds)
    .execute();
  const required: Record<OfficialRole, number> = {
    JUDGE: event.minJudges,
    JURY: event.minJury,
    TABLE: event.minTable,
    FACILITATOR: event.minFacilitators,
  };
  const understaffedPhases: GoLiveChecklist["understaffedPhases"] = [];
  const sortedPhases = [...phases].sort((a, b) => a.slotOrder - b.slotOrder || a.arenaOrder - b.arenaOrder || a.tournamentName.localeCompare(b.tournamentName));
  for (const phase of sortedPhases) {
    for (const role of OFFICIAL_ROLES) {
      const assigned = assignments.filter((assignment) => assignment.scheduledPhaseId === phase.id && assignment.role === role).length;
      if (assigned < required[role]) {
        understaffedPhases.push({
          scheduledPhaseId: phase.id,
          tournamentName: phase.tournamentName,
          stageName: phase.stageName ?? STAGE_LABELS[phase.stageType] ?? phase.stageType,
          arenaName: phase.arenaName,
          startTime: formatTime(slotStart.get(phase.timeSlotId) ?? event.startTimeMinutes),
          role,
          assigned,
          required: required[role],
        });
      }
    }
  }

  const notCheckedIn = await executor
    .selectFrom("EventParticipant")
    .innerJoin("User", "User.id", "EventParticipant.userId")
    .select(["EventParticipant.id as participantId", "User.id as userId", "User.name as name"])
    .where("EventParticipant.eventId", "=", eventId)
    .where("EventParticipant.status", "!=", "WITHDRAWN")
    .where("EventParticipant.checkedInAt", "is", null)
    .orderBy("User.name")
    .orderBy("User.username")
    .execute();

  return {
    tournamentsWithoutFighters: tournaments.filter((tournament) => !withFighters.has(tournament.id)).map(({ id, name }) => ({ id, name })),
    unscheduledStages: stages
      .filter((stage) => !scheduledStageIds.has(stage.id))
      .sort((a, b) => (tournamentOrder.get(a.tournamentId)! - tournamentOrder.get(b.tournamentId)!) || stageOrder.indexOf(a.type) - stageOrder.indexOf(b.type))
      .map((stage) => ({
        tournamentId: stage.tournamentId,
        tournamentName: tournamentName.get(stage.tournamentId) ?? "",
        stageId: stage.id,
        stageName: stage.name ?? STAGE_LABELS[stage.type] ?? stage.type,
      })),
    scheduleOverrunsEnd: event.endTimeMinutes !== null && lastSlotEnd > event.endTimeMinutes,
    understaffedPhases,
    scheduledPhaseCount: phases.length,
    notCheckedIn,
  };
}
