import { LIVE_VIEW_KEY, OVERVIEW_VIEW_KEYS, viewProblems, type RingState, type ScreenKind } from "@hema/display-domain";
import type { FastifyInstance } from "fastify";
import type { Kysely } from "kysely";
import { requirePathParam, type AccessUser } from "../access-user.js";
import { requireUser } from "../bouts/bout-routes.js";
import type { BackendDatabase, DbExecutor } from "../db.js";
import { isEventAdmin } from "../events/access.js";
import { requireEventWritable } from "../events/event-guards.js";
import { hasEventRole } from "../events/event-roles.js";
import { ensureObject, HttpError } from "../http.js";
import { AUTOMATIC, screenContent } from "./display-data.js";
import { pushScreens } from "./display-sockets.js";
import { layoutOf, seedTemplates } from "./display-store.js";

/** The director panel (plan 2026-12-23 phase 9): what every screen shows, and putting something else on them. */

/** A screen reports itself at most every 30 seconds; missing two of those means it is gone. */
const CONNECTED_MS = 60_000;

export type ScreenMode = "AUTOMATIC" | "LIVE" | "OVERVIEW" | "VIEW";

export interface ApiControlView {
  id: string;
  name: string;
  /** Set for a built-in view, so the app can show its name in the person's language. */
  templateKey: string | null;
  kind: ScreenKind;
}

export interface ApiControlScreen {
  id: string;
  name: string;
  kind: ScreenKind;
  arena: { id: string; name: string } | null;
  connected: boolean;
  lastSeenAt: string | null;
  state: RingState;
  /** The match being fought on its ring. */
  current: { fighterLeft: string; fighterRight: string } | null;
  mode: ScreenMode;
  /** The view on screen; of a collection its first one. */
  showing: { name: string; templateKey: string | null } | null;
  /** Who put it up by hand, and when; null when automatic. */
  chosen: { at: string; byName: string | null } | null;
  /** Whether something can be put up now: not on a hall screen while a match runs. */
  canChoose: boolean;
}

export interface ApiScreenControl {
  screens: ApiControlScreen[];
  /** The other layouts to choose from; Live and Overview have their own mode. */
  views: ApiControlView[];
}

export type SkippedReason = "BOUT_RUNNING" | "OTHER_KIND";

export interface ApiScreenShowResult extends ApiScreenControl {
  /** Screens that could not take the choice. */
  skipped: { id: string; name: string; reason: SkippedReason }[];
}

async function requireScreenControl(db: DbExecutor, eventId: string, user: AccessUser): Promise<void> {
  const event = await db.selectFrom("Event").select("id").where("id", "=", eventId).executeTakeFirst();
  if (!event) throw new HttpError(404, "Event not found.");
  if ((await isEventAdmin(db, eventId, user)) || (await hasEventRole(db, eventId, user.id, ["DIRECTOR"]))) return;
  throw new HttpError(403, "Only the director and Event admins control the screens.", undefined, { reason: "NO_SCREEN_CONTROL" });
}

async function screenControl(db: DbExecutor, eventId: string, now: Date): Promise<ApiScreenControl> {
  await seedTemplates(db, eventId);
  const views = await db.selectFrom("DisplayView").select(["id", "name", "templateKey", "kind"]).where("eventId", "=", eventId).orderBy("name").execute();
  const viewById = new Map(views.map((view) => [view.id, view] as const));
  const arenas = await db.selectFrom("Arena").select(["id", "name", "order"]).where("eventId", "=", eventId).execute();
  const arenaById = new Map(arenas.map((arena) => [arena.id, arena] as const));
  const rows = await db.selectFrom("DisplayScreen").selectAll().where("eventId", "=", eventId).orderBy("name").execute();
  const orderOf = (arenaId: string | null) => (arenaId === null ? Number.MAX_SAFE_INTEGER : (arenaById.get(arenaId)?.order ?? Number.MAX_SAFE_INTEGER));
  rows.sort((a, b) => orderOf(a.arenaId) - orderOf(b.arenaId));

  const screens: ApiControlScreen[] = [];
  for (const row of rows) {
    const { state, current, override, content } = await screenContent(db, row, now);
    const shown = viewById.get(content.type === "VIEW" ? content.view.id : (content.items[0]?.view.id ?? ""));
    const by = override?.byUserId ? await db.selectFrom("User").select("name").where("id", "=", override.byUserId).executeTakeFirst() : undefined;
    const arena = row.arenaId === null ? undefined : arenaById.get(row.arenaId);
    screens.push({
      id: row.id,
      name: row.name,
      kind: row.kind,
      arena: arena ? { id: arena.id, name: arena.name } : null,
      connected: row.lastSeenAt !== null && now.getTime() - Date.parse(row.lastSeenAt) < CONNECTED_MS,
      lastSeenAt: row.lastSeenAt,
      state,
      current: current ? { fighterLeft: current.fighterLeft, fighterRight: current.fighterRight } : null,
      mode: override === null ? "AUTOMATIC" : shown?.templateKey === LIVE_VIEW_KEY ? "LIVE" : shown?.templateKey === OVERVIEW_VIEW_KEYS[row.kind] ? "OVERVIEW" : "VIEW",
      showing: shown ? { name: shown.name, templateKey: shown.templateKey } : null,
      chosen: override ? { at: override.at, byName: by?.name ?? null } : null,
      canChoose: row.kind === "OVERLAY" || current === null,
    });
  }
  const ownMode = new Set<string | null>([LIVE_VIEW_KEY, ...Object.values(OVERVIEW_VIEW_KEYS)]);
  return { screens, views: views.filter((view) => !ownMode.has(view.templateKey)) };
}

type Choice = { mode: "AUTOMATIC" | "LIVE" | "OVERVIEW" } | { mode: "VIEW"; viewId: string };

function parseChoice(body: Record<string, unknown>): Choice {
  if (body.mode === "AUTOMATIC" || body.mode === "LIVE" || body.mode === "OVERVIEW") return { mode: body.mode };
  if (body.mode === "VIEW" && typeof body.viewId === "string") return { mode: "VIEW", viewId: body.viewId };
  throw new HttpError(400, "mode must be AUTOMATIC, LIVE, OVERVIEW, or VIEW with a viewId.");
}

function parseScreenIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || !value.every((id): id is string => typeof id === "string")) throw new HttpError(400, "screenIds must list at least one screen.");
  return [...new Set(value)];
}

export function registerScreenControlRoutes(app: FastifyInstance, database: Kysely<BackendDatabase>): void {
  app.get("/api/v1/events/:id/screens", async (request): Promise<ApiScreenControl> => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    return database.transaction().execute(async (trx) => {
      await requireScreenControl(trx, eventId, user);
      return screenControl(trx, eventId, app.now());
    });
  });

  app.post("/api/v1/events/:id/screens/show", async (request): Promise<ApiScreenShowResult> => {
    const user = await requireUser(request, database);
    const eventId = requirePathParam(request, "id");
    const body = ensureObject(request.body, "Choice");
    const now = app.now();
    const { result, changed } = await database.transaction().execute(async (trx) => {
      await requireScreenControl(trx, eventId, user);
      await requireEventWritable(trx, eventId);
      const choice = parseChoice(body);
      const screenIds = parseScreenIds(body.screenIds);
      const templates = await seedTemplates(trx, eventId);
      const screens = await trx.selectFrom("DisplayScreen").selectAll().where("eventId", "=", eventId).where("id", "in", screenIds).orderBy("name").execute();
      if (screens.length !== screenIds.length) throw new HttpError(404, "Screen not found.", undefined, { reason: "SCREEN_GONE" });
      const views = new Map((await trx.selectFrom("DisplayView").selectAll().where("eventId", "=", eventId).execute()).map((view) => [view.id, view] as const));
      if (choice.mode === "VIEW" && !views.has(choice.viewId)) throw new HttpError(404, "Layout not found.", undefined, { reason: "SCREEN_GONE" });

      const changed: string[] = [];
      const skipped: ApiScreenShowResult["skipped"] = [];
      for (const screen of screens) {
        if (choice.mode === "AUTOMATIC") {
          await trx.updateTable("DisplayScreen").set(AUTOMATIC).where("id", "=", screen.id).execute();
          changed.push(screen.id);
          continue;
        }
        const viewId =
          choice.mode === "VIEW" ? choice.viewId : templates.views.get(choice.mode === "LIVE" ? LIVE_VIEW_KEY : OVERVIEW_VIEW_KEYS[screen.kind]);
        const view = viewId === undefined ? undefined : views.get(viewId);
        if (!view || view.kind !== screen.kind || viewProblems(layoutOf(view), screen.kind).length > 0) {
          skipped.push({ id: screen.id, name: screen.name, reason: "OTHER_KIND" });
          continue;
        }
        if (screen.kind === "HALL" && (await screenContent(trx, screen, now)).current !== null) {
          skipped.push({ id: screen.id, name: screen.name, reason: "BOUT_RUNNING" });
          continue;
        }
        await trx.updateTable("DisplayScreen").set({ overrideViewId: view.id, overrideAt: now.toISOString(), overrideByUserId: user.id }).where("id", "=", screen.id).execute();
        changed.push(screen.id);
      }
      return { result: { ...(await screenControl(trx, eventId, now)), skipped }, changed };
    });
    await pushScreens(database, changed, now);
    return result;
  });
}
