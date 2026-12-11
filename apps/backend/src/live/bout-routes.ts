import { randomUUID } from "node:crypto";
import { requireBoutNotWithdrawn, requireLiveTournamentWritable } from "../events/event-guards.js";
import type { FastifyInstance } from "fastify";
import type { Kysely, Selectable } from "kysely";
import { requirePathParam } from "../access-user.js";
import { requireUser } from "../bouts/bout-routes.js";
import type { BackendDatabase, DbExecutor } from "../db.js";
import { ensureObject, HttpError, requireString } from "../http.js";
import { BOUT_PERIODS, type BoutPeriod } from "@hema/competition-domain";
import { displayOf, tournamentRules } from "./bout-display.js";
import { scoreOf, type BoutScore } from "./bout-score.js";
import { activeExchanges, type LiveExchangeRow } from "./live-store.js";
import { checkRingToken, requireKeeper } from "./ring-keeper.js";
import { requireLiveRingAccess } from "./ring-access.js";
import { requireEventTournamentAdmin } from "../tournaments/access.js";
import { correctDatabaseBoutResult, projectDatabaseBoutResult } from "./database-results.js";
import { sourceTournamentIdOfLive, syncLiveTournaments } from "./live-sync.js";

type LiveBoutRow = Selectable<BackendDatabase["LiveBout"]>;

const MAX_POINTS = 10;
/** A day; anything longer is a client bug, not a bout. */
const MAX_CLOCK_SECONDS = 24 * 60 * 60;
const MAX_SEQ_ATTEMPTS = 5;
const MAX_ROUND = 9;
const MAX_WARNINGS = 99;

export interface ExchangeInput {
  clientExchangeId: string;
  kind: "EXCHANGE" | "DEDUCTION";
  leftPoints: number;
  rightPoints: number;
  isDouble: boolean;
  firstScorer: "LEFT" | "RIGHT" | null;
  round: number;
}

function wholeNumberIn(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new HttpError(400, `${label} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

function requirePoints(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < -MAX_POINTS || value > MAX_POINTS) {
    throw new HttpError(400, `${label} must be a whole number from -${MAX_POINTS} to ${MAX_POINTS}.`);
  }
  return value === 0 ? 0 : value; // normalises -0
}

/** Validates the request body. Anything that could end up as a wrong score is rejected here. */
export function parseExchangeInput(raw: unknown): ExchangeInput {
  const body = ensureObject(raw, "Exchange");
  const clientExchangeId = requireString(body.clientExchangeId, "clientExchangeId");
  if (clientExchangeId.length > 100) throw new HttpError(400, "clientExchangeId is too long.");
  if (body.kind !== "EXCHANGE" && body.kind !== "DEDUCTION") {
    throw new HttpError(400, "kind must be EXCHANGE or DEDUCTION.");
  }
  const kind = body.kind;
  const leftPoints = requirePoints(body.leftPoints, "leftPoints");
  const rightPoints = requirePoints(body.rightPoints, "rightPoints");
  if (kind === "DEDUCTION") {
    const oneNegative = (leftPoints < 0 && rightPoints === 0) || (rightPoints < 0 && leftPoints === 0);
    if (!oneNegative) {
      throw new HttpError(400, "A deduction needs exactly one negative side; the other side must be 0.");
    }
  } else if (leftPoints < 0 || rightPoints < 0) {
    throw new HttpError(400, "An exchange cannot have negative points; use a deduction.");
  } else if (leftPoints === 0 && rightPoints === 0) {
    throw new HttpError(400, "An exchange needs points for at least one fighter.");
  }
  const isDouble = kind === "EXCHANGE" && leftPoints > 0 && rightPoints > 0;
  if (body.isDouble !== undefined && body.isDouble !== null && body.isDouble !== isDouble) {
    throw new HttpError(400, "isDouble does not match the points (a double is both fighters scoring).");
  }
  let firstScorer: "LEFT" | "RIGHT" | null = null;
  if (body.firstScorer !== undefined && body.firstScorer !== null) {
    if (body.firstScorer !== "LEFT" && body.firstScorer !== "RIGHT") {
      throw new HttpError(400, "firstScorer must be LEFT, RIGHT or null.");
    }
    firstScorer = body.firstScorer;
  }
  const round = body.round === undefined ? 1 : wholeNumberIn(body.round, "round", 1, MAX_ROUND);
  return { clientExchangeId, kind, leftPoints, rightPoints, isDouble, firstScorer, round };
}

export interface BoutClock {
  seconds: number;
  running: boolean;
  updatedAt: string | null;
}

export interface BoutTimeout {
  active: boolean;
  startedAt: string | null;
}

export function timeoutOf(bout: Pick<LiveBoutRow, "timeoutStartedAt">): BoutTimeout {
  return { active: bout.timeoutStartedAt !== null, startedAt: bout.timeoutStartedAt };
}

export function clockOf(bout: Pick<LiveBoutRow, "clockSeconds" | "clockRunning" | "clockUpdatedAt">): BoutClock {
  return { seconds: bout.clockSeconds, running: bout.clockRunning === 1, updatedAt: bout.clockUpdatedAt };
}

/** Where the bout is, sent with the clock. Older clients send only the clock; their bout keeps its state. */
interface BoutStateInput {
  round: number;
  period: BoutPeriod;
  extension: number;
  warningsLeft: number;
  warningsRight: number;
}

function parseBoutState(body: Record<string, unknown>): BoutStateInput | null {
  if (body.round === undefined && body.period === undefined) return null;
  if (typeof body.period !== "string" || !(BOUT_PERIODS as readonly string[]).includes(body.period)) {
    throw new HttpError(400, `period must be one of ${BOUT_PERIODS.join(", ")}.`);
  }
  return {
    round: wholeNumberIn(body.round, "round", 1, MAX_ROUND),
    period: body.period as BoutPeriod,
    extension: wholeNumberIn(body.extension, "extension", 0, MAX_ROUND),
    warningsLeft: wholeNumberIn(body.warningsLeft, "warningsLeft", 0, MAX_WARNINGS),
    warningsRight: wholeNumberIn(body.warningsRight, "warningsRight", 0, MAX_WARNINGS),
  };
}

function parseClockInput(raw: unknown): { seconds: number; running: boolean; state: BoutStateInput | null } {
  const body = ensureObject(raw, "Clock");
  const seconds = body.seconds;
  if (typeof seconds !== "number" || !Number.isInteger(seconds) || seconds < 0 || seconds > MAX_CLOCK_SECONDS) {
    throw new HttpError(400, `seconds must be a whole number from 0 to ${MAX_CLOCK_SECONDS}.`);
  }
  if (typeof body.running !== "boolean") throw new HttpError(400, "running must be true or false.");
  return { seconds, running: body.running, state: parseBoutState(body) };
}

/** A ring's bouts in order, each with its score (null when unscored), clock and what a scoreboard shows. */
export async function ringBouts(db: DbExecutor, ringId: string, now: Date, scheduledPhaseIds?: string[]) {
  const ring = await db.selectFrom("LiveRing").select("tournamentId").where("id", "=", ringId).executeTakeFirst();
  let query = db.selectFrom("LiveBout").selectAll().where("ringId", "=", ringId);
  if (ring?.tournamentId) {
    query = query.where("tournamentId", "=", ring.tournamentId as string);
  }
  if (scheduledPhaseIds !== undefined) {
    if (scheduledPhaseIds.length === 0) return [];
    query = query.where("scheduledPhaseId", "in", scheduledPhaseIds);
  }
  const bouts = await query.orderBy("order").execute();
  if (bouts.length === 0) return [];
  const rules = await tournamentRules(db, bouts[0]!.tournamentId);
  const exchanges = await db
    .selectFrom("LiveExchange")
    .select(["boutId", "kind", "leftPoints", "rightPoints", "firstScorer", "round"])
    .where("boutId", "in", bouts.map((bout) => bout.id))
    .where("undoneAt", "is", null)
    .execute();
  return bouts.map((bout) => {
    const own = exchanges.filter((exchange) => exchange.boutId === bout.id);
    return { ...bout, score: own.length > 0 ? scoreOf(own) : null, clock: clockOf(bout), display: displayOf(rules, bout, own, now) };
  });
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}

async function getBout(db: DbExecutor, boutId: string): Promise<LiveBoutRow> {
  const bout = await db.selectFrom("LiveBout").selectAll().where("id", "=", boutId).executeTakeFirst();
  if (!bout) throw new HttpError(404, "Bout not found.");
  return bout;
}

function publicExchange(row: LiveExchangeRow) {
  return { ...row, isDouble: row.isDouble === 1 };
}

async function scoreFor(db: DbExecutor, boutId: string): Promise<BoutScore> {
  return scoreOf(await activeExchanges(db, boutId));
}

export function registerBoutRoutes(app: FastifyInstance, database: Kysely<BackendDatabase>): void {
  /** After a result is committed: project the live bouts of its tournament (the next bracket bout) and reload the rings. */
  async function syncLiveAfterResult(liveTournamentId: string): Promise<void> {
    const sourceTournamentId = await sourceTournamentIdOfLive(database, liveTournamentId);
    if (sourceTournamentId) await syncLiveTournaments(database, [sourceTournamentId], app.now().toISOString());
  }

  app.get("/api/v1/live-rings/:ringId/bouts", async (request) => {
    const user = await requireUser(request, database);
    const ringId = requirePathParam(request, "ringId");
    const ring = await database.selectFrom("LiveRing").select("id").where("id", "=", ringId).executeTakeFirst();
    if (!ring) throw new HttpError(404, "Ring not found.");
    const accessiblePhases = await requireLiveRingAccess(database, ringId, user);
    return { bouts: await ringBouts(database, ringId, app.now(), accessiblePhases ?? undefined) };
  });

  app.get("/api/v1/live-bouts/:id", async (request) => {
    const user = await requireUser(request, database);
    const bout = await getBout(database, requirePathParam(request, "id"));
    await requireLiveRingAccess(database, bout.ringId, user, bout.scheduledPhaseId);
    const exchanges = await activeExchanges(database, bout.id);
    const rules = await tournamentRules(database, bout.tournamentId);
    return {
      bout,
      exchanges: exchanges.map(publicExchange),
      score: scoreOf(exchanges),
      clock: clockOf(bout),
      timeout: timeoutOf(bout),
      display: displayOf(rules, bout, exchanges, app.now()),
    };
  });

  // Every write below checks the ring keeper (X-Ring-Token + X-Device-Id) inside its own transaction, so a takeover
  // committed between the check and the write can't let the replaced device write.

  // Start and finish change the bout's state only.
  app.post("/api/v1/live-bouts/:id/start", async (request) => {
    const user = await requireUser(request, database);
    const boutId = requirePathParam(request, "id");
    return database.transaction().execute(async (trx) => {
      const bout = await getBout(trx, boutId);
      // A finished Event is read-only (spec 2026-12-08 section 3.2), live scoring included.
      await requireLiveTournamentWritable(trx, bout.tournamentId);
      requireBoutNotWithdrawn(bout);
      await requireLiveRingAccess(trx, bout.ringId, user, bout.scheduledPhaseId);
      await requireKeeper(trx, request, bout.ringId);
      if (bout.status === "DONE") throw new HttpError(409, "This bout is finished.");
      if (bout.status === "PENDING") {
        await trx
          .updateTable("LiveBout")
          .set({ status: "RUNNING", startedAt: app.now().toISOString() })
          .where("id", "=", boutId)
          .execute();
      }
      return { bout: await getBout(trx, boutId) };
    });
  });

  app.post("/api/v1/live-bouts/:id/exchanges", async (request, reply) => {
    const user = await requireUser(request, database);
    const boutId = requirePathParam(request, "id");
    const input = parseExchangeInput(request.body);
    for (let attempt = 1; ; attempt++) {
      try {
        const result = await database.transaction().execute(async (trx) => {
          const bout = await getBout(trx, boutId);
          // A finished Event is read-only (spec 2026-12-08 section 3.2), live scoring included.
          await requireLiveTournamentWritable(trx, bout.tournamentId);
          requireBoutNotWithdrawn(bout);
          await requireLiveRingAccess(trx, bout.ringId, user, bout.scheduledPhaseId);
          const keeper = await checkRingToken(trx, request, bout.ringId);
          // A resend of an exchange we already stored returns it, whatever the bout's state is now, and even from a
          // device that has since been replaced: the exchange was accepted while that device kept the ring.
          const existing = await trx
            .selectFrom("LiveExchange")
            .selectAll()
            .where("boutId", "=", boutId)
            .where("clientExchangeId", "=", input.clientExchangeId)
            .executeTakeFirst();
          if (existing) {
            const same =
              existing.kind === input.kind &&
              existing.leftPoints === input.leftPoints &&
              existing.rightPoints === input.rightPoints &&
              existing.isDouble === (input.isDouble ? 1 : 0) &&
              existing.firstScorer === input.firstScorer &&
              existing.round === input.round;
            if (same) return { exchange: existing, score: await scoreFor(trx, boutId) };
          }
          await keeper.requireActiveDevice();
          if (existing) throw new HttpError(409, "clientExchangeId already used with different values");
          if (bout.status === "DONE") throw new HttpError(409, "This bout is finished.");
          const now = app.now().toISOString();
          if (bout.status === "PENDING") {
            await trx.updateTable("LiveBout").set({ status: "RUNNING", startedAt: now }).where("id", "=", boutId).execute();
          }
          // The next exchange ends a timeout the table forgot to end.
          if (bout.timeoutStartedAt !== null) {
            await trx.updateTable("LiveBout").set({ timeoutStartedAt: null }).where("id", "=", boutId).execute();
          }
          const last = await trx
            .selectFrom("LiveExchange")
            .select((eb) => eb.fn.max("seq").as("maxSeq"))
            .where("boutId", "=", boutId)
            .executeTakeFirst();
          const exchange: LiveExchangeRow = {
            id: randomUUID(),
            boutId,
            seq: (last?.maxSeq ?? 0) + 1,
            kind: input.kind,
            leftPoints: input.leftPoints,
            rightPoints: input.rightPoints,
            isDouble: input.isDouble ? 1 : 0,
            firstScorer: input.firstScorer,
            round: input.round,
            clientExchangeId: input.clientExchangeId,
            createdByUserId: user.id,
            createdAt: now,
            undoneAt: null,
          };
          await trx.insertInto("LiveExchange").values(exchange).execute();
          return { exchange, score: await scoreFor(trx, boutId) };
        });
        reply.code(200);
        return { exchange: publicExchange(result.exchange), score: result.score };
      } catch (error) {
        // Another request took this seq (or stored this clientExchangeId) first: re-read and try again.
        if (isUniqueViolation(error) && attempt < MAX_SEQ_ATTEMPTS) continue;
        throw error;
      }
    }
  });

  app.post("/api/v1/live-bouts/:id/undo", async (request) => {
    const user = await requireUser(request, database);
    const boutId = requirePathParam(request, "id");
    // The client names the exchange it means to undo, so a retry after a timeout can't undo a second one.
    const body = ensureObject(request.body ?? {}, "Undo");
    if (typeof body.expectedExchangeId !== "string" || body.expectedExchangeId === "") {
      throw new HttpError(400, "expectedExchangeId is required: the id of the exchange to undo.");
    }
    const expectedExchangeId = body.expectedExchangeId;
    return database.transaction().execute(async (trx) => {
      const bout = await getBout(trx, boutId);
      // A finished Event is read-only (spec 2026-12-08 section 3.2), live scoring included.
      await requireLiveTournamentWritable(trx, bout.tournamentId);
      await requireLiveRingAccess(trx, bout.ringId, user, bout.scheduledPhaseId);
      // Unlike an exchange resend, an undo retry needs the active keeper: the undo may have been done by another device.
      await requireKeeper(trx, request, bout.ringId);
      // A retry of an undo that already happened answers again, whatever the bout's state is now.
      const expected = await trx
        .selectFrom("LiveExchange")
        .selectAll()
        .where("boutId", "=", boutId)
        .where("id", "=", expectedExchangeId)
        .executeTakeFirst();
      if (expected && expected.undoneAt !== null) {
        return { undone: publicExchange(expected), score: await scoreFor(trx, boutId) };
      }
      if (bout.status === "DONE") throw new HttpError(409, "This bout is finished.");
      const newest = await trx
        .selectFrom("LiveExchange")
        .selectAll()
        .where("boutId", "=", boutId)
        .where("undoneAt", "is", null)
        .orderBy("seq", "desc")
        .limit(1)
        .executeTakeFirst();
      if (!newest) throw new HttpError(409, "There is nothing to undo.");
      if (newest.id !== expectedExchangeId) {
        throw new HttpError(409, "The newest exchange is not the one you expected; nothing was undone.");
      }
      const undoneAt = app.now().toISOString();
      const updated = await trx
        .updateTable("LiveExchange")
        .set({ undoneAt })
        .where("id", "=", newest.id)
        .where("undoneAt", "is", null)
        .executeTakeFirst();
      if (Number(updated.numUpdatedRows) !== 1) throw new HttpError(409, "There is nothing to undo.");
      return { undone: publicExchange({ ...newest, undoneAt }), score: await scoreFor(trx, boutId) };
    });
  });

  app.post("/api/v1/live-bouts/:id/finish", async (request) => {
    const user = await requireUser(request, database);
    const boutId = requirePathParam(request, "id");
    let liveTournamentId = "";
    const finished = await database.transaction().execute(async (trx) => {
      const bout = await getBout(trx, boutId);
      liveTournamentId = bout.tournamentId;
      // A finished Event is read-only (spec 2026-12-08 section 3.2), live scoring included.
      await requireLiveTournamentWritable(trx, bout.tournamentId);
      requireBoutNotWithdrawn(bout);
      await requireLiveRingAccess(trx, bout.ringId, user, bout.scheduledPhaseId);
      await requireKeeper(trx, request, bout.ringId);
      if (bout.status !== "DONE") {
        const now = app.now().toISOString();
        await trx
          .updateTable("LiveBout")
          .set({ status: "DONE", startedAt: bout.startedAt ?? now, finishedAt: now, timeoutStartedAt: null })
          .where("id", "=", boutId)
          .execute();
      }
      await projectDatabaseBoutResult(trx, boutId);
      return { bout: await getBout(trx, boutId), score: await scoreFor(trx, boutId) };
    });
    // The result may have given the next bracket match both fighters: put it on its ring now.
    await syncLiveAfterResult(liveTournamentId);
    return finished;
  });

  // A timeout: starting one pauses the bout clock (the time is kept); ending one leaves the clock paused, the table
  // restarts it as usual. Screens show only "Timeout", no time. The next exchange and finishing end it too.
  app.post("/api/v1/live-bouts/:id/timeout", async (request) => {
    const user = await requireUser(request, database);
    const boutId = requirePathParam(request, "id");
    const body = ensureObject(request.body ?? {}, "Timeout");
    if (typeof body.active !== "boolean") throw new HttpError(400, "active must be true or false.");
    const active = body.active;
    return database.transaction().execute(async (trx) => {
      const bout = await getBout(trx, boutId);
      // A finished Event is read-only (spec 2026-12-08 section 3.2), live scoring included.
      await requireLiveTournamentWritable(trx, bout.tournamentId);
      await requireLiveRingAccess(trx, bout.ringId, user, bout.scheduledPhaseId);
      await requireKeeper(trx, request, bout.ringId);
      if (active) {
        if (bout.status === "DONE") throw new HttpError(409, "This bout is finished.");
        if (bout.timeoutStartedAt === null) {
          const now = app.now().toISOString();
          await trx
            .updateTable("LiveBout")
            .set({ timeoutStartedAt: now, clockRunning: 0, clockUpdatedAt: now })
            .where("id", "=", boutId)
            .execute();
        }
      } else if (bout.timeoutStartedAt !== null) {
        await trx.updateTable("LiveBout").set({ timeoutStartedAt: null }).where("id", "=", boutId).execute();
      }
      return { timeout: timeoutOf(await getBout(trx, boutId)) };
    });
  });

  app.post("/api/v1/live-bouts/:id/correction", async (request) => {
    const user = await requireUser(request, database);
    const boutId = requirePathParam(request, "id");
    const body = ensureObject(request.body, "Bout correction");
    if (!Array.isArray(body.exchanges)) throw new HttpError(400, "exchanges must be an array.");
    const exchanges = body.exchanges.map(parseExchangeInput);
    if (new Set(exchanges.map((exchange) => exchange.clientExchangeId)).size !== exchanges.length) {
      throw new HttpError(400, "clientExchangeId values must be unique within the correction.");
    }

    let liveTournamentId = "";
    const corrected = await database.transaction().execute(async (trx) => {
      const bout = await getBout(trx, boutId);
      liveTournamentId = bout.tournamentId;
      // A finished Event is read-only (spec 2026-12-08 section 3.2), live scoring included.
      await requireLiveTournamentWritable(trx, bout.tournamentId);
      const tournament = await trx.selectFrom("LiveTournament")
        .select("sourceTournamentId")
        .where("id", "=", bout.tournamentId)
        .executeTakeFirstOrThrow();
      await requireEventTournamentAdmin(trx, tournament.sourceTournamentId, user);
      const revision = await correctDatabaseBoutResult(trx, boutId, user.id, exchanges, app.now().toISOString());
      const correctedBout = await getBout(trx, boutId);
      const correctedExchanges = await activeExchanges(trx, boutId);
      return {
        bout: correctedBout,
        exchanges: correctedExchanges.map(publicExchange),
        score: scoreOf(correctedExchanges),
        revision,
      };
    });
    // A corrected winner moves on in the bracket: keep the rings in step.
    await syncLiveAfterResult(liveTournamentId);
    return corrected;
  });

  // The device reports its clock; the server never counts. Allowed in any bout state (a pause sent right after
  // finish must not be refused) and it doesn't start the bout.
  app.post("/api/v1/live-bouts/:id/clock", async (request) => {
    const user = await requireUser(request, database);
    const boutId = requirePathParam(request, "id");
    const input = parseClockInput(request.body);
    return database.transaction().execute(async (trx) => {
      const bout = await getBout(trx, boutId);
      // A finished Event is read-only (spec 2026-12-08 section 3.2), live scoring included.
      await requireLiveTournamentWritable(trx, bout.tournamentId);
      await requireLiveRingAccess(trx, bout.ringId, user, bout.scheduledPhaseId);
      await requireKeeper(trx, request, bout.ringId);
      const now = app.now().toISOString();
      const state = input.state;
      const newPeriod = state !== null && (state.round !== bout.round || state.period !== bout.period || state.extension !== bout.extension);
      await trx
        .updateTable("LiveBout")
        .set({
          clockSeconds: input.seconds,
          clockRunning: input.running ? 1 : 0,
          clockUpdatedAt: now,
          ...(state === null
            ? {}
            : {
                round: state.round,
                period: state.period,
                extension: state.extension,
                warningsLeft: state.warningsLeft,
                warningsRight: state.warningsRight,
                ...(newPeriod ? { periodStartedAt: now } : {}),
              }),
        })
        .where("id", "=", boutId)
        .execute();
      return { clock: clockOf(await getBout(trx, boutId)) };
    });
  });
}

/** Scores for many bouts from their active exchanges, in one query. Bouts without exchanges are absent. */
export async function boutScores(db: DbExecutor, boutIds: string[]): Promise<Map<string, BoutScore>> {
  const scores = new Map<string, BoutScore>();
  if (boutIds.length === 0) return scores;
  const rows = await db
    .selectFrom("LiveExchange")
    .select(["boutId", "kind", "leftPoints", "rightPoints", "firstScorer"])
    .where("boutId", "in", boutIds)
    .where("undoneAt", "is", null)
    .execute();
  const byBout = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = byBout.get(row.boutId) ?? [];
    list.push(row);
    byBout.set(row.boutId, list);
  }
  for (const [boutId, list] of byBout) scores.set(boutId, scoreOf(list));
  return scores;
}
