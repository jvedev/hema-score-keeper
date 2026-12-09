import type { FastifyInstance } from "fastify";
import BetterSqlite3 from "better-sqlite3";
import {
  type Kysely,
  type KyselyPlugin,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type QueryResult,
  type RootOperationNode,
  type UnknownRow,
} from "kysely";
import type { AccountRole } from "../src/api-types.js";
import { signAccessToken } from "../src/auth.js";
import { initializeDatabase, type BackendDatabase } from "../src/db.js";
import { seedDemoCompetitionsIfEmpty } from "../src/competition-bootstrap.js";
import { ensureEventParticipant } from "../src/events/event-participants.js";
import { createApp } from "../src/server.js";

export interface TestContext {
  app: FastifyInstance;
  database: Kysely<BackendDatabase>;
}

export interface TestUser {
  id: string;
  role: AccountRole;
  clubId: string | null;
}

export class TestClock {
  private current = Date.parse("2026-10-15T20:00:00.000Z");

  now(): Date {
    return new Date(this.current);
  }

  advance(ms: number): void {
    this.current += ms;
  }

  set(iso: string): void {
    this.current = Date.parse(iso);
  }
}

/**
 * Lets other work run after every query, as a slower real database would. better-sqlite3 answers at once,
 * so without this, requests sent together never interleave and races can't show up in tests.
 */
export class YieldAfterEachQuery implements KyselyPlugin {
  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    return args.node;
  }

  async transformResult(args: PluginTransformResultArgs): Promise<QueryResult<UnknownRow>> {
    await new Promise((resolve) => setImmediate(resolve));
    return args.result;
  }
}

export async function createTestContext(options: { now?: () => Date; plugins?: KyselyPlugin[]; demoCompetitions?: boolean; dataDir?: string } = {}): Promise<TestContext> {
  const native = new BetterSqlite3(":memory:");
  // The real baseline schema, exactly as the server creates it.
  let database = initializeDatabase(native);
  if (options.demoCompetitions) seedDemoCompetitionsIfEmpty(native);
  for (const plugin of options.plugins ?? []) {
    database = database.withPlugin(plugin);
  }
  const app = createApp(database, { ...(options.now ? { now: options.now } : {}), ...(options.dataDir ? { dataDir: options.dataDir } : {}) });
  await app.ready();
  return { app, database };
}

export async function insertClub(
  database: Kysely<BackendDatabase>,
  input: { id: string; slug?: string; name?: string },
): Promise<void> {
  await database
    .insertInto("Club")
    .values({ id: input.id, slug: input.slug ?? input.id, name: input.name ?? input.id })
    .execute();
}

export async function insertUser(
  database: Kysely<BackendDatabase>,
  input: { id: string; role: AccountRole; clubId?: string | null; name?: string },
): Promise<TestUser> {
  const clubId = input.clubId ?? null;
  await database
    .insertInto("User")
    .values({
      id: input.id,
      clubId,
      name: input.name ?? input.id,
      username: input.id,
      passwordHash: null,
      emailHash: null,
      role: input.role,
      status: "ACTIVE",
      judgeVolunteer: 0,
      juryVolunteer: 0,
      tableVolunteer: 0,
      otherVolunteer: 0,
    })
    .execute();
  return { id: input.id, role: input.role, clubId };
}

export async function insertEventAdmin(
  database: Kysely<BackendDatabase>,
  input: { eventId: string; userId: string; addedByUserId?: string | null; createdAt?: string },
): Promise<void> {
  await database
    .insertInto("EventAdmin")
    .values({
      eventId: input.eventId,
      userId: input.userId,
      addedByUserId: input.addedByUserId === undefined ? input.userId : input.addedByUserId,
      createdAt: input.createdAt ?? "2026-11-08T10:00:00.000Z",
    })
    .execute();
}

export function bearer(user: TestUser): { authorization: string } {
  return { authorization: `Bearer ${signAccessToken({ sub: user.id, role: user.role, clubId: user.clubId })}` };
}

/** A competition with the given users enrolled as participants (participant id = `${competitionId}:${userId}`). */
export async function insertCompetition(
  database: Kysely<BackendDatabase>,
  input: {
    id: string;
    status: string;
    userIds: string[];
    adminUserId?: string;
    adminRole?: "OWNER" | "CO_ADMIN";
    date?: string;
    /** Most bout tests exercise the objection flow, so it is on here; the product default is off. */
    objectionsEnabled?: boolean;
  },
): Promise<void> {
  await database
    .insertInto("Competition")
    .values({
      id: input.id,
      name: input.id,
      slug: input.id,
      status: input.status,
      date: input.date ?? "2026-10-01",
      rulesetJson: "{}",
      visibility: "PUBLIC",
      clubId: null,
      objectionsEnabled: input.objectionsEnabled === false ? 0 : 1,
    })
    .execute();
  for (const userId of input.userIds) {
    await database
      .insertInto("CompetitionParticipant")
      .values({
        id: `${input.id}:${userId}`,
        competitionId: input.id,
        name: userId,
        displayName: userId,
        linkedUserEmail: null,
        linkedUserEmailHash: null,
        clubId: null,
        userId,
        kind: "MEMBER",
      })
      .execute();
  }
  if (input.adminUserId) {
    await database
      .insertInto("CompetitionAdmin")
      .values({ competitionId: input.id, userId: input.adminUserId, role: input.adminRole ?? "OWNER" })
      .execute();
  }
}

/**
 * Takes the Event live the only way there is (spec 2026-12-08 section 3.4): sets it to CHECK_IN, then POSTs GO_LIVE.
 * `user` is made an Event admin first unless `grantEventAdmin` is false (to test a refusal).
 */
export async function goLive(
  ctx: TestContext,
  eventId: string,
  user: TestUser,
  options: { grantEventAdmin?: boolean } = {},
): Promise<Awaited<ReturnType<FastifyInstance["inject"]>>> {
  if (options.grantEventAdmin !== false) {
    const existing = await ctx.database.selectFrom("EventAdmin").select("userId").where("eventId", "=", eventId).where("userId", "=", user.id).executeTakeFirst();
    if (!existing) await insertEventAdmin(ctx.database, { eventId, userId: user.id });
  }
  await ctx.database.updateTable("Event").set({ status: "CHECK_IN" }).where("id", "=", eventId).execute();
  return ctx.app.inject({ method: "POST", url: `/api/v1/events/${eventId}/transitions`, payload: { action: "GO_LIVE" }, headers: bearer(user) });
}

/** The live tournament of a source tournament, after `goLive`. */
export async function liveTournamentIdOf(ctx: TestContext, sourceTournamentId: string): Promise<string> {
  return (await ctx.database.selectFrom("LiveTournament").select("id").where("sourceTournamentId", "=", sourceTournamentId).executeTakeFirstOrThrow()).id;
}

/**
 * Inserts a tournament entry the way `POST /api/v1/entries` stores it: under the person's event participant in the
 * tournament's Event, which is created when missing. Returns the entry id.
 */
export async function insertEntry(
  database: Kysely<BackendDatabase>,
  input: { id?: string; tournamentId: string; userId: string; seed?: number | null },
): Promise<string> {
  const tournament = await database.selectFrom("Tournament").select("eventId").where("id", "=", input.tournamentId).executeTakeFirstOrThrow();
  const participant = await ensureEventParticipant(database, tournament.eventId, input.userId, "2026-11-08T10:00:00.000Z");
  const id = input.id ?? `entry-${input.tournamentId}-${input.userId}`;
  await database
    .insertInto("Entry")
    .values({ id, tournamentId: input.tournamentId, userId: input.userId, eventParticipantId: participant.id, seed: input.seed ?? null })
    .execute();
  return id;
}
