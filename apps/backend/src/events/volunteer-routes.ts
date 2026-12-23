import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import { requirePathParam, type AccessUser } from "../access-user.js";
import { requireUser } from "../bouts/bout-routes.js";
import type { BackendDatabase, DbExecutor, MessageAnswer } from "../db.js";
import { ensureObject, HttpError, requireString } from "../http.js";
import { generateId } from "../read-model.js";
import { optionalReason, recordDayChange } from "./day-changes.js";
import { apiPhase, type ApiDayPhase } from "./day-overview-routes.js";
import { loadDayModel, type DayModel, type DayPhase } from "./day-overview.js";
import { requireEventWritable } from "./event-guards.js";
import { createEventMessage, loadDutyAnswers, type DutyRole } from "./event-messages.js";
import {
  DUTY_ROLES, loadDuties, loadOfficials, loadVolunteerPool, mayReplaceOfficials, phaseParams, requestDuty, shouldAsk, type ApiDayOfficial, type ApiOfficialCandidate, type Duty,
} from "./officials.js";
import { nudgeUsers } from "./user-sockets.js";

/** The coordinator's work on the day (plan 2026-12-23 phase 8): confirmations, replacements and new duties. */

export interface ApiDayVolunteers {
  now: string;
  /** The phases that are not done, in programme order. */
  phases: Array<ApiDayPhase & { officials: ApiDayOfficial[] }>;
}

export function requireAnswer(value: unknown): MessageAnswer {
  if (value !== "YES" && value !== "NO") throw new HttpError(400, "answer must be YES or NO.");
  return value;
}

/** 404 for an unknown Event, 403 for anybody but Event admins and the coordinator; for changes also not finished. */
export async function requireCoordinator(executor: DbExecutor, eventId: string, user: AccessUser): Promise<void> {
  const event = await executor.selectFrom("Event").select("id").where("id", "=", eventId).executeTakeFirst();
  if (!event) throw new HttpError(404, "Event not found.");
  if (!(await mayReplaceOfficials(executor, eventId, user))) {
    throw new HttpError(403, "Only the volunteer coordinator and Event admins can do this.", undefined, { reason: "NO_OFFICIAL_CONTROL" });
  }
}

interface DutyWork {
  trx: DbExecutor;
  model: DayModel;
  user: AccessUser;
  now: Date;
  /** People whose open apps are told once the change is stored. */
  told: string[];
}

export function registerVolunteerRoutes(app: FastifyInstance, database: Kysely<BackendDatabase>): void {
  async function read(request: FastifyRequest): Promise<DayModel> {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    await requireCoordinator(database, eventId, user);
    return loadDayModel(database, eventId, app.now());
  }

  async function change<T>(request: FastifyRequest, work: (work: DutyWork) => Promise<T>): Promise<T> {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    const now = app.now();
    const told: string[] = [];
    const result = await database.transaction().execute(async (trx) => {
      await requireCoordinator(trx, eventId, user);
      await requireEventWritable(trx, eventId);
      return work({ trx, model: await loadDayModel(trx, eventId, now), user, now, told });
    });
    nudgeUsers(told);
    return result;
  }

  async function findDuty(executor: DbExecutor, model: DayModel, dutyId: string): Promise<{ duty: Duty; phase: DayPhase }> {
    const duty = (await loadDuties(executor, model.phases.map((phase) => phase.id))).find((candidate) => candidate.id === dutyId);
    if (!duty) throw new HttpError(404, "Duty not found.");
    return { duty, phase: model.phases.find((phase) => phase.id === duty.phaseId)! };
  }

  function findPhase(model: DayModel, phaseId: string): DayPhase {
    const phase = model.phases.find((candidate) => candidate.id === phaseId);
    if (!phase) throw new HttpError(404, "Phase not found.");
    return phase;
  }

  function requireNotDone(model: DayModel, phase: DayPhase): void {
    if (model.progress.phases.get(phase.id)!.status === "DONE") {
      throw new HttpError(409, "This phase is done.", undefined, { reason: "PHASE_DONE" });
    }
  }

  async function officialOf(executor: DbExecutor, model: DayModel, phase: DayPhase, dutyId: string): Promise<ApiDayOfficial> {
    return (await loadOfficials(executor, model, [phase])).get(phase.id)!.find((official) => official.id === dutyId)!;
  }

  /** Stores an answer somebody gave in person, on the open request or on a new silent one. */
  async function record({ trx, model, user, now }: DutyWork, phase: DayPhase, duty: Duty, answer: MessageAnswer): Promise<void> {
    let { requestId } = (await loadDutyAnswers(trx, [duty])).get(duty.id)!.confirmation;
    if (requestId === null) {
      await requestDuty(trx, model, phase, duty, now, { byUserId: user.id, silent: true });
      ({ requestId } = (await loadDutyAnswers(trx, [duty])).get(duty.id)!.confirmation);
    }
    await trx.updateTable("EventMessageRecipient").set({ answer, answeredAt: now.toISOString(), answeredByUserId: user.id }).where("id", "=", requestId!).execute();
  }

  function requireRole(value: unknown): DutyRole {
    if (typeof value !== "string" || !(DUTY_ROLES as readonly string[]).includes(value)) throw new HttpError(400, `role must be one of ${DUTY_ROLES.join(", ")}.`);
    return value as DutyRole;
  }

  /** After putting somebody on a duty: they agreed in person, or they are asked now. */
  async function confirmOrAsk(work: DutyWork, phase: DayPhase, duty: Duty, agreed: boolean): Promise<void> {
    if (agreed) await record(work, phase, duty, "YES");
    else await requestDuty(work.trx, work.model, phase, duty, work.now, { byUserId: work.user.id });
    work.told.push(duty.userId);
  }

  app.get("/api/v1/events/:id/day/volunteers", async (request): Promise<ApiDayVolunteers> => {
    const model = await read(request);
    const phases = model.phases.filter((phase) => model.progress.phases.get(phase.id)!.status !== "DONE");
    const officials = await loadOfficials(database, model, phases);
    return { now: new Date(model.now).toISOString(), phases: phases.map((phase) => ({ ...apiPhase(model, phase), officials: officials.get(phase.id)! })) };
  });

  app.get("/api/v1/events/:id/day/duties/:dutyId/candidates", async (request): Promise<{ candidates: ApiOfficialCandidate[] }> => {
    const model = await read(request);
    const { duty, phase } = await findDuty(database, model, requirePathParam(request, "dutyId"));
    const { refusedBy } = (await loadDutyAnswers(database, [duty])).get(duty.id)!;
    return { candidates: (await loadVolunteerPool(database, model)).candidates(phase.slot.id, duty.role, refusedBy) };
  });

  app.get("/api/v1/events/:id/day/phases/:phaseId/candidates", async (request): Promise<{ candidates: ApiOfficialCandidate[] }> => {
    const model = await read(request);
    const phase = findPhase(model, requirePathParam(request, "phaseId"));
    const role = requireRole(ensureObject(request.query ?? {}, "Query").role);
    return { candidates: (await loadVolunteerPool(database, model)).candidates(phase.slot.id, role) };
  });

  /** Asks everybody of a phase who has not been asked yet. */
  app.post("/api/v1/events/:id/day/phases/:phaseId/ask", (request): Promise<{ asked: number }> =>
    change(request, async ({ trx, model, user, now, told }) => {
      const phase = findPhase(model, requirePathParam(request, "phaseId"));
      requireNotDone(model, phase);
      const duties = await loadDuties(trx, [phase.id]);
      const answers = await loadDutyAnswers(trx, duties);
      const open = duties.filter((duty) => shouldAsk(answers.get(duty.id)!));
      for (const duty of open) await requestDuty(trx, model, phase, duty, now, { byUserId: user.id });
      told.push(...open.map((duty) => duty.userId));
      return { asked: open.length };
    }));

  /** Asks one person, also again. */
  app.post("/api/v1/events/:id/day/duties/:dutyId/ask", (request): Promise<ApiDayOfficial> =>
    change(request, async ({ trx, model, user, now, told }) => {
      const { duty, phase } = await findDuty(trx, model, requirePathParam(request, "dutyId"));
      requireNotDone(model, phase);
      await requestDuty(trx, model, phase, duty, now, { byUserId: user.id });
      told.push(duty.userId);
      return officialOf(trx, model, phase, duty.id);
    }));

  /** Records what somebody said in person. */
  app.post("/api/v1/events/:id/day/duties/:dutyId/answer", (request): Promise<ApiDayOfficial> =>
    change(request, async (work) => {
      const answer = requireAnswer(ensureObject(request.body, "Answer").answer);
      const { duty, phase } = await findDuty(work.trx, work.model, requirePathParam(request, "dutyId"));
      requireNotDone(work.model, phase);
      await record(work, phase, duty, answer);
      work.told.push(duty.userId);
      return officialOf(work.trx, work.model, phase, duty.id);
    }));

  function requireCandidate(candidates: readonly ApiOfficialCandidate[], userId: string): ApiOfficialCandidate {
    const candidate = candidates.find((option) => option.userId === userId);
    if (!candidate) throw new HttpError(409, "This person is not a volunteer who is free in this time slot.", undefined, { reason: "NOT_AVAILABLE" });
    return candidate;
  }

  app.post("/api/v1/events/:id/day/duties/:dutyId/replace", (request): Promise<ApiDayOfficial> =>
    change(request, async (work) => {
      const { trx, model, user, now, told } = work;
      const body = ensureObject(request.body, "Replacement");
      const userId = requireString(body.userId, "User ID");
      const reason = optionalReason(body);
      const { duty, phase } = await findDuty(trx, model, requirePathParam(request, "dutyId"));
      requireNotDone(model, phase);
      // Somebody who refused before may still be picked by hand: they can have changed their mind.
      const candidate = requireCandidate((await loadVolunteerPool(trx, model)).candidates(phase.slot.id, duty.role), userId);
      const { confirmation } = (await loadDutyAnswers(trx, [duty])).get(duty.id)!;
      await trx.updateTable("ScheduledAssignment").set({ userId }).where("id", "=", duty.id).execute();
      await recordDayChange(trx, {
        eventId: model.eventId, tournamentId: phase.tournament.id, kind: "OFFICIAL_REPLACED", reason, byUserId: user.id, at: now.toISOString(),
        details: { role: duty.role, arena: phase.arena.name, oldName: duty.name, name: candidate.name },
      });
      if (confirmation.state !== "NO") {
        await createEventMessage(trx, {
          eventId: model.eventId, kind: "NOTICE", notice: "DUTY_RELEASED", params: { ...phaseParams(model, phase), role: duty.role }, byUserId: user.id, userIds: [duty.userId],
        }, now);
      }
      told.push(duty.userId);
      await confirmOrAsk(work, phase, { ...duty, userId, name: candidate.name }, body.agreed === true);
      return officialOf(trx, model, phase, duty.id);
    }));

  app.post("/api/v1/events/:id/day/phases/:phaseId/duties", (request): Promise<ApiDayOfficial> =>
    change(request, async (work) => {
      const { trx, model, user, now } = work;
      const body = ensureObject(request.body, "Duty");
      const userId = requireString(body.userId, "User ID");
      const role = requireRole(body.role);
      const phase = findPhase(model, requirePathParam(request, "phaseId"));
      requireNotDone(model, phase);
      const candidate = requireCandidate((await loadVolunteerPool(trx, model)).candidates(phase.slot.id, role), userId);
      const id = generateId();
      await trx.insertInto("ScheduledAssignment").values({ id, scheduledPhaseId: phase.id, userId, role }).execute();
      await recordDayChange(trx, {
        eventId: model.eventId, tournamentId: phase.tournament.id, kind: "OFFICIAL_ASSIGNED", reason: optionalReason(body), byUserId: user.id, at: now.toISOString(),
        details: { role, arena: phase.arena.name, name: candidate.name },
      });
      await confirmOrAsk(work, phase, { id, phaseId: phase.id, role, userId, name: candidate.name, hasAccount: true }, body.agreed === true);
      return officialOf(trx, model, phase, id);
    }));
}
