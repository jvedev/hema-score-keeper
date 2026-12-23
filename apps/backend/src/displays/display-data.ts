import {
  blocksOf,
  DEFAULTS,
  needsOf,
  type BoutNames,
  type CurrentBout,
  type DisplayContent,
  type DisplayData,
  type DisplayValues,
  type DisplayViewData,
  type PhaseKind,
  type RingState,
  type ScheduleItem,
  type ViewLayout,
  TIMEOUT_SWITCH_AFTER_MS,
} from "@hema/display-domain";
import type { Selectable } from "kysely";
import type { BackendDatabase, DbExecutor } from "../db.js";
import { slotStartMinutes } from "../events/slot-times.js";
import { displayOf, rulesOf, type RoundExchange } from "../live/bout-display.js";
import { poolNameIn, poolNamesOf } from "../live/bout-pools.js";
import { bracketPhaseKind, overviewOf } from "./display-overview.js";
import { itemsOf, layoutOf, logoUrl, screenRules, seedTemplates, settingsOf, type ScreenRule } from "./display-store.js";

type ScreenRow = Selectable<BackendDatabase["DisplayScreen"]>;
type LiveBoutRow = Selectable<BackendDatabase["LiveBout"]>;
type ViewRow = Selectable<BackendDatabase["DisplayView"]>;

/** A finished bout stays the ring's news this long (the result flash), then the ring is between matches. */
export const ENDED_FOR_MS = 15_000;
const ON_CALL_COUNT = 2;
const SCHEDULE_LIMIT = 12;

/** The bouts a screen looks at: every live ring linked to its arena, all tournaments of the day. */
interface ArenaBouts {
  bouts: LiveBoutRow[];
  rings: Map<string, { leftColor: string; rightColor: string }>;
  /** Time slot order of each scheduled phase, for the on-call order. */
  slotOrder: Map<string, number>;
}

function startedAtOf(bout: LiveBoutRow): number {
  return bout.startedAt ? Date.parse(bout.startedAt) : 0;
}

async function arenaBouts(db: DbExecutor, eventId: string, arenaId: string | null): Promise<ArenaBouts> {
  let ringQuery = db
    .selectFrom("LiveRing")
    .innerJoin("LiveTournament", "LiveTournament.id", "LiveRing.tournamentId")
    .innerJoin("Tournament", "Tournament.id", "LiveTournament.sourceTournamentId")
    .select(["LiveRing.id as id", "LiveRing.leftColor as leftColor", "LiveRing.rightColor as rightColor"])
    .where("Tournament.eventId", "=", eventId);
  if (arenaId !== null) ringQuery = ringQuery.where("LiveRing.sourceArenaId", "=", arenaId);
  const rings = await ringQuery.execute();
  if (rings.length === 0) return { bouts: [], rings: new Map(), slotOrder: new Map() };
  const bouts = await db.selectFrom("LiveBout").selectAll().where("ringId", "in", rings.map((ring) => ring.id)).execute();
  const phaseIds = [...new Set(bouts.flatMap((bout) => (bout.scheduledPhaseId ? [bout.scheduledPhaseId] : [])))];
  const slots =
    phaseIds.length === 0
      ? []
      : await db
          .selectFrom("ScheduledPhase")
          .innerJoin("ScheduleTimeSlot", "ScheduleTimeSlot.id", "ScheduledPhase.timeSlotId")
          .select(["ScheduledPhase.id as id", "ScheduleTimeSlot.order as order"])
          .where("ScheduledPhase.id", "in", phaseIds)
          .execute();
  return {
    bouts,
    rings: new Map(rings.map((ring) => [ring.id, { leftColor: ring.leftColor, rightColor: ring.rightColor }] as const)),
    slotOrder: new Map(slots.map((slot) => [slot.id, slot.order] as const)),
  };
}

/** The bout being fought: a running one; with two at once, the most recently started. */
export function currentBoutOf(bouts: readonly LiveBoutRow[]): LiveBoutRow | null {
  const running = bouts.filter((bout) => bout.status === "RUNNING");
  running.sort((a, b) => startedAtOf(b) - startedAtOf(a) || b.order - a.order);
  return running[0] ?? null;
}

function lastFinishedOf(bouts: readonly LiveBoutRow[]): LiveBoutRow | null {
  const done = bouts.filter((bout) => bout.status === "DONE" && bout.finishedAt !== null);
  done.sort((a, b) => Date.parse(b.finishedAt!) - Date.parse(a.finishedAt!));
  return done[0] ?? null;
}

/** Pending bouts in schedule order: time slot, then the ring's order. Unscheduled bouts come last. */
function pendingInOrder(arena: ArenaBouts): LiveBoutRow[] {
  const slot = (bout: LiveBoutRow) => (bout.scheduledPhaseId ? (arena.slotOrder.get(bout.scheduledPhaseId) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER);
  return arena.bouts.filter((bout) => bout.status === "PENDING").sort((a, b) => slot(a) - slot(b) || a.order - b.order);
}

export function ringStateOf(arena: ArenaBouts, now: Date): RingState {
  const current = currentBoutOf(arena.bouts);
  // The clock shows "Timeout" at once (`current.timeout`); the screen's content changes only after a while.
  if (current) {
    const timeoutFor = current.timeoutStartedAt !== null ? now.getTime() - Date.parse(current.timeoutStartedAt) : -1;
    return timeoutFor > TIMEOUT_SWITCH_AFTER_MS ? "TIMEOUT" : "RUNNING";
  }
  const finished = lastFinishedOf(arena.bouts);
  if (finished && now.getTime() - Date.parse(finished.finishedAt!) < ENDED_FOR_MS) return "ENDED";
  return arena.bouts.some((bout) => bout.status === "PENDING") ? "BETWEEN" : "IDLE";
}

function names(bout: LiveBoutRow): BoutNames {
  return { label: bout.label, fighterLeft: bout.fighterLeft, fighterRight: bout.fighterRight };
}

async function exchangesOf(db: DbExecutor, boutId: string): Promise<RoundExchange[]> {
  return db.selectFrom("LiveExchange").select(["kind", "leftPoints", "rightPoints", "firstScorer", "round"]).where("boutId", "=", boutId).where("undoneAt", "is", null).execute();
}

async function rulesOfTournament(db: DbExecutor, liveTournamentId: string) {
  const row = await db.selectFrom("LiveTournament").select("ruleset").where("id", "=", liveTournamentId).executeTakeFirst();
  return rulesOf(row?.ruleset ?? null);
}

const STAGE_KINDS: Record<string, PhaseKind> = { FINAL: "FINAL", BRONZE_FINAL: "BRONZE_FINAL", SEMI_FINAL: "SEMI_FINAL", POOL: "POOL" };

/** What kind of fight the bout is, and the stage/pool label for the phase block. */
async function phaseOf(db: DbExecutor, bout: LiveBoutRow): Promise<{ phaseKind: PhaseKind; phaseLabel: string }> {
  const match = await db
    .selectFrom("Match")
    .innerJoin("Round", "Round.id", "Match.roundId")
    .innerJoin("Stage", "Stage.id", "Round.stageId")
    .select(["Stage.id as stageId", "Stage.type as stageType", "Stage.name as stageName", "Match.bracketRound as bracketRound", "Match.bracketKind as bracketKind"])
    .where("Match.id", "=", bout.sourceMatchId)
    .executeTakeFirst();
  const pool = poolNameIn(await poolNamesOf(db, [bout]), bout);
  if (!match) return { phaseKind: "POOL", phaseLabel: pool };
  const stageKind = STAGE_KINDS[match.stageType];
  if (stageKind) return { phaseKind: stageKind, phaseLabel: pool };
  if (match.bracketKind === "BRONZE") return { phaseKind: "BRONZE_FINAL", phaseLabel: pool };
  if (match.bracketRound === null) return { phaseKind: "BRACKET", phaseLabel: pool };
  const last = await db
    .selectFrom("Match")
    .innerJoin("Round", "Round.id", "Match.roundId")
    .select((eb) => eb.fn.max("Match.bracketRound").as("last"))
    .where("Round.stageId", "=", match.stageId)
    .where((eb) => eb.or([eb("Match.bracketKind", "is", null), eb("Match.bracketKind", "=", "MAIN")]))
    .executeTakeFirst();
  const phaseKind = bracketPhaseKind((last?.last ?? match.bracketRound) - match.bracketRound);
  return { phaseKind, phaseLabel: `${match.stageName ?? match.stageType} · ${match.bracketRound + 1}` };
}

function minutesToTime(minutes: number): string {
  const day = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(day / 60)).padStart(2, "0")}:${String(day % 60).padStart(2, "0")}`;
}

/**
 * The data providers per kind of data. Each runs only when a block on the screen needs it. An object (not loose
 * functions) so tests can see whether one ran.
 */
export const displayProviders = {
  /** The Event's official schedule: each scheduled stage per ring and time slot, from the current slot on. */
  async schedule(db: DbExecutor, eventId: string): Promise<ScheduleItem[]> {
    const schedule = await db.selectFrom("EventSchedule").selectAll().where("eventId", "=", eventId).executeTakeFirst();
    if (!schedule) return [];
    const slots = await db.selectFrom("ScheduleTimeSlot").selectAll().where("scheduleId", "=", schedule.id).orderBy("order").execute();
    const event = await db.selectFrom("Event").select("startTimeMinutes").where("id", "=", eventId).executeTakeFirst();
    const startOf = slotStartMinutes(slots, event?.startTimeMinutes ?? 540);
    const currentOrder = slots.find((slot) => slot.id === schedule.currentTimeSlotId)?.order ?? -Infinity;
    const phases = await db
      .selectFrom("ScheduledPhase")
      .innerJoin("ScheduleTimeSlot", "ScheduleTimeSlot.id", "ScheduledPhase.timeSlotId")
      .innerJoin("Stage", "Stage.id", "ScheduledPhase.stageId")
      .innerJoin("Tournament", "Tournament.id", "Stage.tournamentId")
      .innerJoin("Arena", "Arena.id", "ScheduledPhase.arenaId")
      .select([
        "ScheduleTimeSlot.id as slotId",
        "ScheduleTimeSlot.order as slotOrder",
        "Stage.name as stageName",
        "Stage.type as stageType",
        "Tournament.name as tournamentName",
        "Arena.name as arenaName",
        "Arena.order as arenaOrder",
      ])
      .where("ScheduleTimeSlot.scheduleId", "=", schedule.id)
      .where("ScheduleTimeSlot.order", ">=", currentOrder)
      .orderBy("ScheduleTimeSlot.order")
      .orderBy("Arena.order")
      .limit(SCHEDULE_LIMIT)
      .execute();
    return phases.map((phase) => ({
      time: startOf.has(phase.slotId) ? minutesToTime(startOf.get(phase.slotId)!) : null,
      label: `${phase.tournamentName} · ${phase.stageName ?? phase.stageType}`,
      arenaName: phase.arenaName,
    }));
  },
};

function viewData(row: ViewRow): DisplayViewData {
  return { id: row.id, name: row.name, layout: layoutOf(row) };
}

/** What somebody put on the screen by hand. */
export interface ActiveOverride {
  viewId: string;
  at: string;
  byUserId: string | null;
}

/**
 * The manual choice that still counts. On a hall screen a match always wins: the start of one ends the choice for
 * good. On an overlay it stays until somebody changes it (display-screens spec 5.1).
 */
async function activeOverride(db: DbExecutor, screen: ScreenRow, arena: ArenaBouts): Promise<ActiveOverride | null> {
  if (screen.overrideViewId === null || screen.overrideAt === null) return null;
  const since = Date.parse(screen.overrideAt);
  const ended =
    screen.kind === "HALL" && screen.arenaId !== null && (currentBoutOf(arena.bouts) !== null || arena.bouts.some((bout) => bout.startedAt !== null && startedAtOf(bout) >= since));
  if (!ended) return { viewId: screen.overrideViewId, at: screen.overrideAt, byUserId: screen.overrideByUserId };
  await db.updateTable("DisplayScreen").set(AUTOMATIC).where("id", "=", screen.id).execute();
  return null;
}

/** Back to the state rules. */
export const AUTOMATIC = { overrideViewId: null, overrideAt: null, overrideByUserId: null } as const;

/** Rule content as stored ids; a rule whose view or collection is gone falls back to the default for its state. */
async function resolveContent(db: DbExecutor, screen: ScreenRow, rules: Record<string, ScreenRule>, state: RingState, overrideViewId: string | null): Promise<{ content: DisplayContent; ready: ViewRow[] }> {
  const templates = await seedTemplates(db, screen.eventId);
  const views = new Map((await db.selectFrom("DisplayView").selectAll().where("eventId", "=", screen.eventId).execute()).map((row) => [row.id, row] as const));
  const collections = new Map((await db.selectFrom("DisplayCollection").selectAll().where("eventId", "=", screen.eventId).execute()).map((row) => [row.id, row] as const));
  const fallback = (forState: RingState): ScreenRule => {
    const ref = DEFAULTS.rules[screen.kind][forState];
    return { type: ref.type, id: (ref.type === "VIEW" ? templates.views.get(ref.key) : templates.collections.get(ref.key)) ?? "" };
  };
  const exists = (rule: ScreenRule) => (rule.type === "VIEW" ? views.has(rule.id) : collections.has(rule.id));
  const ruleFor = (forState: RingState): ScreenRule => {
    const own = rules[forState];
    return own && exists(own) ? own : fallback(forState);
  };
  const viewsOf = (rule: ScreenRule): ViewRow[] =>
    rule.type === "VIEW"
      ? [views.get(rule.id)].filter((row): row is ViewRow => row !== undefined)
      : itemsOf(collections.get(rule.id)!).flatMap((item) => [views.get(item.viewId)].filter((row): row is ViewRow => row !== undefined));

  const ready = new Map<string, ViewRow>();
  for (const forState of Object.keys(DEFAULTS.rules[screen.kind]) as RingState[]) {
    const rule = ruleFor(forState);
    if (exists(rule)) for (const row of viewsOf(rule)) ready.set(row.id, row);
  }
  const chosen = overrideViewId === null ? undefined : views.get(overrideViewId);
  if (chosen) ready.set(chosen.id, chosen);
  const rule: ScreenRule = chosen ? { type: "VIEW", id: chosen.id } : ruleFor(state);
  let content: DisplayContent;
  if (rule.type === "COLLECTION" && collections.has(rule.id)) {
    const items = itemsOf(collections.get(rule.id)!).flatMap((item) => {
      const row = views.get(item.viewId);
      return row ? [{ view: viewData(row), seconds: item.seconds }] : [];
    });
    content = { type: "COLLECTION", items };
  } else {
    const row = views.get(rule.id);
    content = row ? { type: "VIEW", view: viewData(row) } : { type: "VIEW", view: { id: "", name: "", layout: { version: 1, type: "FULL", regions: {} } } };
  }
  return { content, ready: [...ready.values()] };
}

/** Which view a screen shows now and why, without the values. */
export async function screenContent(db: DbExecutor, screen: ScreenRow, now: Date) {
  const bouts = await arenaBouts(db, screen.eventId, screen.arenaId);
  // A free screen (no arena) follows the whole Event, but never shows a bout of one ring as "current".
  const state: RingState = screen.arenaId ? ringStateOf(bouts, now) : bouts.bouts.some((bout) => bout.status === "PENDING") ? "BETWEEN" : "IDLE";
  const override = await activeOverride(db, screen, bouts);
  const rules = (await screenRules(db, [screen.id])).get(screen.id) ?? {};
  const { content, ready } = await resolveContent(db, screen, rules, state, override?.viewId ?? null);
  return { bouts, current: screen.arenaId ? currentBoutOf(bouts.bouts) : null, state, override, content, ready };
}

/** The match the overview is about: the one being fought, else the next one, else the last one fought. */
function overviewBout(arena: ArenaBouts): LiveBoutRow | null {
  return currentBoutOf(arena.bouts) ?? pendingInOrder(arena)[0] ?? lastFinishedOf(arena.bouts);
}

/** What a screen shows now. */
export async function displayData(db: DbExecutor, screen: ScreenRow, now: Date): Promise<DisplayData> {
  const event = await db.selectFrom("Event").select("eventName").where("id", "=", screen.eventId).executeTakeFirstOrThrow();
  const arena = screen.arenaId ? await db.selectFrom("Arena").select(["name", "leftColor", "rightColor"]).where("id", "=", screen.arenaId).executeTakeFirst() : undefined;
  const { bouts, state, content, ready } = await screenContent(db, screen, now);
  const needs = needsOf(ready.flatMap((row) => blocksOf(layoutOf(row))));

  const values: DisplayValues = {
    event: { name: event.eventName, logos: [] },
    ring: null,
    current: null,
    onCall: [],
    lastResult: null,
    schedule: null,
    overview: null,
  };
  if (needs.has("event")) {
    const logos = await db.selectFrom("EventLogo").select("id").where("eventId", "=", screen.eventId).orderBy("createdAt").execute();
    values.event.logos = logos.map((logo) => ({ id: logo.id, url: logoUrl(logo.id) }));
  }
  if (screen.arenaId) {
    const current = currentBoutOf(bouts.bouts);
    if (needs.has("ring")) {
      values.ring = (current ? bouts.rings.get(current.ringId) : undefined) ?? (arena ? { leftColor: arena.leftColor, rightColor: arena.rightColor } : null);
    }
    if (needs.has("current") && current) {
      const rules = await rulesOfTournament(db, current.tournamentId);
      const display = displayOf(rules, current, await exchangesOf(db, current.id), now);
      const phase = await phaseOf(db, current);
      const value: CurrentBout = { ...names(current), ...phase, display, timeout: current.timeoutStartedAt !== null };
      values.current = value;
    }
    if (needs.has("lastResult")) {
      const finished = lastFinishedOf(bouts.bouts);
      if (finished) {
        const rules = await rulesOfTournament(db, finished.tournamentId);
        const display = displayOf(rules, finished, await exchangesOf(db, finished.id), now);
        values.lastResult = { fighterLeft: finished.fighterLeft, fighterRight: finished.fighterRight, score: display.roundsWon ?? display.score };
      }
    }
  }
  if (needs.has("onCall")) values.onCall = pendingInOrder(bouts).slice(0, ON_CALL_COUNT).map(names);
  if (needs.has("overview")) {
    const bout = overviewBout(bouts);
    if (bout) values.overview = await overviewOf(db, bout);
  }
  if (needs.has("schedule")) values.schedule = await displayProviders.schedule(db, screen.eventId);

  return {
    serverTime: now.toISOString(),
    screen: { id: screen.id, name: screen.name, kind: screen.kind, arenaName: arena?.name ?? null, settings: settingsOf(screen) },
    state,
    content,
    ready: ready.map((row) => ({ id: row.id, layout: layoutOf(row) as ViewLayout })),
    values,
  };
}
