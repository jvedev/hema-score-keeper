import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import { requirePathParam, type AccessUser } from "../access-user.js";
import type { ScheduleRole } from "../api-types.js";
import { requireUser } from "../bouts/bout-routes.js";
import type { BackendDatabase, DbExecutor } from "../db.js";
import { ensureObject, HttpError, requireString } from "../http.js";
import { parseExchangeInput } from "../live/bout-routes.js";
import { syncLiveTournaments } from "../live/live-sync.js";
import { loadDeskRights, mayWithdraw, requireEventAdmin } from "./access.js";
import { optionalReason, recordDayChange, requireReason } from "./day-changes.js";
import { matchDetailView, type ApiDayMatchDetail } from "./day-overview-routes.js";
import { loadDayModel, localTime } from "./day-overview.js";
import { requireEventWritable } from "./event-guards.js";
import {
  correctMatch, disqualify, moveMatch, replaceFighter, requireControl, requireEventLive, resetMatch, undoDisqualification, type Actor,
} from "./match-control.js";
import { mayReplaceOfficials } from "./officials.js";
import { slotStartMinutes } from "./slot-times.js";
import { undoWithdrawal, withdrawParticipant } from "./withdrawal.js";

/** Changes made on the day from the event-day app (plan 2026-12-23 phase 7). Every match change answers with the match's detail. */

const MAX_WARNINGS = 99;
const MAX_START_IN = 600;
const MAX_SHIFT = 1440;

function wholeNumber(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new HttpError(400, `${label} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

export interface ApiOfficialCandidate {
  userId: string;
  name: string;
  checkedIn: boolean;
  /** Said to be available for this kind of duty. */
  prefers: boolean;
}

export function registerMatchControlRoutes(app: FastifyInstance, database: Kysely<BackendDatabase>): void {
  async function changeMatch(
    request: FastifyRequest,
    change: (trx: DbExecutor, match: Awaited<ReturnType<typeof requireControl>>, body: Record<string, unknown>, actor: Actor) => Promise<void>,
  ): Promise<ApiDayMatchDetail> {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    const matchId = requirePathParam(request, "matchId");
    const body = ensureObject(request.body, "Change") as Record<string, unknown>;
    const now = app.now().toISOString();
    const tournamentId = await database.transaction().execute(async (trx) => {
      const match = await requireControl(trx, eventId, matchId, user);
      await change(trx, match, body, { user, reason: requireReason(body), now });
      return match.tournamentId;
    });
    await syncLiveTournaments(database, [tournamentId], now);
    return matchDetailView(database, await loadDayModel(database, eventId, app.now()), matchId, user);
  }

  app.post("/api/v1/events/:id/day/matches/:matchId/correction", (request) =>
    changeMatch(request, async (trx, match, body, actor) => {
      if (!Array.isArray(body.exchanges)) throw new HttpError(400, "exchanges must be an array.");
      const exchanges = body.exchanges.map(parseExchangeInput);
      if (new Set(exchanges.map((exchange) => exchange.clientExchangeId)).size !== exchanges.length) {
        throw new HttpError(400, "clientExchangeId values must be unique within the correction.");
      }
      const warningsLeft = wholeNumber(body.warningsLeft, "warningsLeft", 0, MAX_WARNINGS);
      const warningsRight = wholeNumber(body.warningsRight, "warningsRight", 0, MAX_WARNINGS);
      await correctMatch(trx, match, { exchanges, warningsLeft, warningsRight }, actor);
    }));

  app.post("/api/v1/events/:id/day/matches/:matchId/reset", (request) => changeMatch(request, (trx, match, _body, actor) => resetMatch(trx, match, actor)));

  app.post("/api/v1/events/:id/day/matches/:matchId/disqualify", (request) =>
    changeMatch(request, async (trx, match, body, actor) => {
      if (body.scope !== "MATCH" && body.scope !== "TOURNAMENT") throw new HttpError(400, "scope must be MATCH or TOURNAMENT.");
      await disqualify(trx, match, { entryId: requireString(body.entryId, "Entry ID"), scope: body.scope }, actor);
    }));

  app.post("/api/v1/events/:id/day/matches/:matchId/undo-disqualification", (request) =>
    changeMatch(request, (trx, match, body, actor) => undoDisqualification(trx, match, requireString(body.entryId, "Entry ID"), actor)));

  app.post("/api/v1/events/:id/day/matches/:matchId/fighter", (request) =>
    changeMatch(request, async (trx, match, body, actor) => {
      if (body.side !== "A" && body.side !== "B") throw new HttpError(400, "side must be A or B.");
      await replaceFighter(trx, match, { side: body.side, entryId: requireString(body.entryId, "Entry ID") }, actor);
    }));

  app.post("/api/v1/events/:id/day/matches/:matchId/move", (request) =>
    changeMatch(request, (trx, match, body, actor) => moveMatch(trx, match, requireString(body.arenaId, "Arena ID"), actor)));

  // ---------- time slots ----------

  async function slotOf(executor: DbExecutor, eventId: string, slotId: string) {
    const schedule = await executor.selectFrom("EventSchedule").selectAll().where("eventId", "=", eventId).executeTakeFirst();
    const slots = schedule ? await executor.selectFrom("ScheduleTimeSlot").selectAll().where("scheduleId", "=", schedule.id).orderBy("order").execute() : [];
    const slot = slots.find((candidate) => candidate.id === slotId);
    if (!schedule || !slot) throw new HttpError(404, "Time slot not found.");
    return { schedule, slots, slot };
  }

  /** Makes a time slot the current one ("next time slot"); no times change. */
  app.post("/api/v1/events/:id/day/slots/:slotId/current", async (request) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    await requireEventAdmin(database, eventId, user);
    const reason = optionalReason(request.body);
    await database.transaction().execute(async (trx) => {
      await requireEventLive(trx, eventId);
      const { schedule, slot } = await slotOf(trx, eventId, requirePathParam(request, "slotId"));
      if (schedule.currentTimeSlotId === slot.id) return;
      await trx.updateTable("EventSchedule").set({ currentTimeSlotId: slot.id }).where("id", "=", schedule.id).execute();
      await recordDayChange(trx, { eventId, kind: "NEXT_SLOT", reason, byUserId: user.id, at: app.now().toISOString(), details: { slot: slot.label } });
    });
    return { currentSlotId: requirePathParam(request, "slotId") };
  });

  /** Lets a coming time slot start `startInMinutes` from now, later slots following; null puts back its planned time. */
  app.post("/api/v1/events/:id/day/slots/:slotId/shift", async (request) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    await requireEventAdmin(database, eventId, user);
    const body = ensureObject(request.body, "Time slot shift");
    const startIn = body.startInMinutes === null ? null : wholeNumber(body.startInMinutes, "startInMinutes", 0, MAX_START_IN);
    const reason = optionalReason(body);
    const now = app.now();
    return database.transaction().execute(async (trx) => {
      await requireEventLive(trx, eventId);
      const { schedule, slots, slot } = await slotOf(trx, eventId, requirePathParam(request, "slotId"));
      const current = slots.find((candidate) => candidate.id === schedule.currentTimeSlotId);
      const phaseMatches = await trx
        .selectFrom("LiveBout")
        .innerJoin("ScheduledPhase", "ScheduledPhase.id", "LiveBout.scheduledPhaseId")
        .select("LiveBout.id")
        .where("ScheduledPhase.timeSlotId", "=", slot.id)
        .where("LiveBout.startedAt", "is not", null)
        .executeTakeFirst();
      if ((current && slot.order <= current.order) || phaseMatches) {
        throw new HttpError(409, "This time slot has already started.", undefined, { reason: "SLOT_STARTED" });
      }
      const event = await trx.selectFrom("Event").select(["date", "startTimeMinutes"]).where("id", "=", eventId).executeTakeFirstOrThrow();
      let shiftMinutes = 0;
      if (startIn !== null) {
        const unshifted = slots.map((candidate) => (candidate.id === slot.id ? { ...candidate, shiftMinutes: 0 } : candidate));
        const planned = localTime(event.date, slotStartMinutes(unshifted, event.startTimeMinutes).get(slot.id)!, now.getTime());
        shiftMinutes = Math.round((now.getTime() + startIn * 60_000 - planned) / 60_000);
        if (Math.abs(shiftMinutes) > MAX_SHIFT) {
          throw new HttpError(409, "Time slots can only be moved on the day of the event.", undefined, { reason: "NOT_EVENT_DAY" });
        }
      }
      await trx.updateTable("ScheduleTimeSlot").set({ shiftMinutes }).where("id", "=", slot.id).execute();
      await recordDayChange(trx, {
        eventId, kind: "SLOT_SHIFTED", reason, byUserId: user.id, at: now.toISOString(),
        details: { slot: slot.label, oldShiftMinutes: slot.shiftMinutes, shiftMinutes },
      });
      return { slotId: slot.id, shiftMinutes };
    });
  });

  // ---------- officials ----------

  async function requireOfficialDuty(executor: DbExecutor, eventId: string, assignmentId: string, user: AccessUser) {
    const duty = await executor
      .selectFrom("ScheduledAssignment")
      .innerJoin("ScheduledPhase", "ScheduledPhase.id", "ScheduledAssignment.scheduledPhaseId")
      .innerJoin("Stage", "Stage.id", "ScheduledPhase.stageId")
      .innerJoin("Tournament", "Tournament.id", "Stage.tournamentId")
      .innerJoin("Arena", "Arena.id", "ScheduledPhase.arenaId")
      .innerJoin("User", "User.id", "ScheduledAssignment.userId")
      .select([
        "ScheduledAssignment.id as id", "ScheduledAssignment.role as role", "ScheduledAssignment.userId as userId", "User.name as name",
        "ScheduledPhase.timeSlotId as timeSlotId", "Tournament.eventId as eventId", "Tournament.id as tournamentId", "Arena.name as arenaName",
      ])
      .where("ScheduledAssignment.id", "=", assignmentId)
      .where("ScheduledAssignment.role", "!=", "FIGHTER")
      .executeTakeFirst();
    if (!duty || duty.eventId !== eventId) throw new HttpError(404, "Duty not found.");
    if (!(await mayReplaceOfficials(executor, eventId, user))) {
      throw new HttpError(403, "Only the volunteer coordinator and Event admins can replace an official.", undefined, { reason: "NO_OFFICIAL_CONTROL" });
    }
    await requireEventWritable(executor, eventId);
    return duty;
  }

  const PREFERENCE = { JUDGE: "judgeVolunteer", JURY: "juryVolunteer", TABLE: "tableVolunteer", FACILITATOR: "otherVolunteer" } as const satisfies Partial<Record<ScheduleRole, string>>;

  /** The Event's volunteers without a duty or pool in that time slot: those who prefer the duty and are here first. */
  async function candidatesFor(executor: DbExecutor, eventId: string, duty: { timeSlotId: string; role: ScheduleRole }): Promise<ApiOfficialCandidate[]> {
    const rows = await executor
      .selectFrom("EventParticipant")
      .innerJoin("User", "User.id", "EventParticipant.userId")
      .selectAll("EventParticipant")
      .select("User.name as name")
      .where("EventParticipant.eventId", "=", eventId)
      .where("EventParticipant.isVolunteer", "=", 1)
      .where("EventParticipant.status", "!=", "WITHDRAWN")
      .where("EventParticipant.userId", "not in", (eb) =>
        eb
          .selectFrom("ScheduledAssignment")
          .innerJoin("ScheduledPhase", "ScheduledPhase.id", "ScheduledAssignment.scheduledPhaseId")
          .select("ScheduledAssignment.userId")
          .where("ScheduledPhase.timeSlotId", "=", duty.timeSlotId))
      .execute();
    const column = PREFERENCE[duty.role as keyof typeof PREFERENCE];
    return rows
      .map((row) => ({ userId: row.userId, name: row.name, checkedIn: row.checkedInAt !== null, prefers: row[column] === 1 }))
      .sort((a, b) => Number(b.checkedIn) - Number(a.checkedIn) || Number(b.prefers) - Number(a.prefers) || a.name.localeCompare(b.name));
  }

  app.get("/api/v1/events/:id/day/duties/:dutyId/candidates", async (request): Promise<{ candidates: ApiOfficialCandidate[] }> => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    const duty = await requireOfficialDuty(database, eventId, requirePathParam(request, "dutyId"), user);
    return { candidates: await candidatesFor(database, eventId, duty) };
  });

  app.post("/api/v1/events/:id/day/duties/:dutyId/replace", async (request) => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    const body = ensureObject(request.body, "Replacement");
    const userId = requireString(body.userId, "User ID");
    const reason = optionalReason(body);
    return database.transaction().execute(async (trx) => {
      const duty = await requireOfficialDuty(trx, eventId, requirePathParam(request, "dutyId"), user);
      const candidate = (await candidatesFor(trx, eventId, duty)).find((option) => option.userId === userId);
      if (!candidate) {
        throw new HttpError(409, "This person is not a volunteer who is free in this time slot.", undefined, { reason: "NOT_AVAILABLE" });
      }
      await trx.updateTable("ScheduledAssignment").set({ userId }).where("id", "=", duty.id).execute();
      await recordDayChange(trx, {
        eventId, tournamentId: duty.tournamentId, kind: "OFFICIAL_REPLACED", reason, byUserId: user.id, at: app.now().toISOString(),
        details: { role: duty.role, arena: duty.arenaName, oldName: duty.name, name: candidate.name },
      });
      return { id: duty.id, role: duty.role, userId, name: candidate.name };
    });
  });

  // ---------- no-shows ----------

  async function changeWithdrawal(request: FastifyRequest, change: (trx: DbExecutor, participantId: string, user: AccessUser, now: string) => Promise<void>) {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    const participantId = requirePathParam(request, "participantId");
    const now = app.now().toISOString();
    await database.transaction().execute(async (trx) => {
      const participant = await trx.selectFrom("EventParticipant").select(["id", "eventId"]).where("id", "=", participantId).executeTakeFirst();
      if (!participant || participant.eventId !== eventId) throw new HttpError(404, "Participant not found.");
      const entries = await trx.selectFrom("Entry").select("tournamentId").where("eventParticipantId", "=", participantId).execute();
      if (!mayWithdraw(await loadDeskRights(trx, eventId, user), entries.map((entry) => entry.tournamentId))) {
        throw new HttpError(403, "Only Event admins and head referees of all this person's tournaments can withdraw them.", undefined, { reason: "NO_WITHDRAW_RIGHT" });
      }
      await requireEventWritable(trx, eventId);
      await change(trx, participantId, user, now);
    });
    const tournaments = await database.selectFrom("Tournament").select("id").where("eventId", "=", eventId).execute();
    await syncLiveTournaments(database, tournaments.map((tournament) => tournament.id), now);
    const { status } = await database.selectFrom("EventParticipant").select("status").where("id", "=", participantId).executeTakeFirstOrThrow();
    return { id: participantId, status };
  }

  app.post("/api/v1/events/:id/day/participants/:participantId/withdraw", (request) =>
    changeWithdrawal(request, (trx, participantId, user, now) => withdrawParticipant(trx, participantId, user.id, now)));
  app.post("/api/v1/events/:id/day/participants/:participantId/undo-withdrawal", (request) =>
    changeWithdrawal(request, (trx, participantId) => undoWithdrawal(trx, participantId)));
}
