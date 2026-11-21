import { randomBytes, randomUUID } from "node:crypto";
import {
  DEFAULTS,
  isRingState,
  parseView,
  viewProblems,
  type ContentRef,
  type RingState,
  type ScreenKind,
  type ViewLayout,
} from "@hema/display-domain";
import type { Selectable } from "kysely";
import type { BackendDatabase, DbExecutor } from "../db.js";
import { HttpError } from "../http.js";

type ScreenRow = Selectable<BackendDatabase["DisplayScreen"]>;
type ViewRow = Selectable<BackendDatabase["DisplayView"]>;
type CollectionRow = Selectable<BackendDatabase["DisplayCollection"]>;

/** A rule as the API shows it: the content type and the stored id of the view or collection. */
export interface ScreenRule {
  type: ContentRef["type"];
  id: string;
}

export interface CollectionItem {
  viewId: string;
  seconds: number;
}

export function newScreenToken(): string {
  return randomBytes(24).toString("base64url");
}

export function logoUrl(id: string): string {
  return `/api/v1/logos/${encodeURIComponent(id)}`;
}

/** A stored layout; a broken one reads as an empty FULL view, so a screen never crashes on it. */
export function layoutOf(row: Pick<ViewRow, "layoutJson">): ViewLayout {
  try {
    return parseView(JSON.parse(row.layoutJson));
  } catch {
    return { version: 1, type: "FULL", regions: {} };
  }
}

export function itemsOf(row: Pick<CollectionRow, "itemsJson">): CollectionItem[] {
  try {
    const parsed: unknown = JSON.parse(row.itemsJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CollectionItem => typeof item === "object" && item !== null && typeof item.viewId === "string" && typeof item.seconds === "number",
    );
  } catch {
    return [];
  }
}

export function settingsOf(row: Pick<ScreenRow, "settingsJson">): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(row.settingsJson);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export interface TemplateIds {
  views: Map<string, string>;
  collections: Map<string, string>;
}

/**
 * The Event's copies of the built-in templates (`DEFAULTS`), made the first time they are needed. Templates already
 * stored (by `templateKey`) are kept as they are.
 */
export async function seedTemplates(db: DbExecutor, eventId: string): Promise<TemplateIds> {
  const views = new Map(
    (await db.selectFrom("DisplayView").select(["id", "templateKey"]).where("eventId", "=", eventId).where("templateKey", "is not", null).execute()).map(
      (row) => [row.templateKey!, row.id] as const,
    ),
  );
  for (const [key, template] of Object.entries(DEFAULTS.views)) {
    if (views.has(key)) continue;
    const id = randomUUID();
    await db
      .insertInto("DisplayView")
      .values({ id, eventId, templateKey: key, name: template.name, kind: template.kind, layoutJson: JSON.stringify(template.layout) })
      .execute();
    views.set(key, id);
  }
  const collections = new Map(
    (await db.selectFrom("DisplayCollection").select(["id", "templateKey"]).where("eventId", "=", eventId).where("templateKey", "is not", null).execute()).map(
      (row) => [row.templateKey!, row.id] as const,
    ),
  );
  for (const [key, template] of Object.entries(DEFAULTS.collections)) {
    if (collections.has(key)) continue;
    const id = randomUUID();
    const items = template.items.flatMap((item) => {
      const viewId = views.get(item.view);
      return viewId ? [{ viewId, seconds: item.seconds }] : [];
    });
    await db.insertInto("DisplayCollection").values({ id, eventId, templateKey: key, name: template.name, itemsJson: JSON.stringify(items) }).execute();
    collections.set(key, id);
  }
  return { views, collections };
}

/** The default rules of a kind of screen, as stored ids. */
export function defaultRules(kind: ScreenKind, templates: TemplateIds): Array<{ state: RingState; rule: ScreenRule }> {
  return Object.entries(DEFAULTS.rules[kind]).flatMap(([state, ref]) => {
    const id = ref.type === "VIEW" ? templates.views.get(ref.key) : templates.collections.get(ref.key);
    return id && isRingState(state) ? [{ state, rule: { type: ref.type, id } }] : [];
  });
}

export async function screenRules(db: DbExecutor, screenIds: readonly string[]): Promise<Map<string, Record<string, ScreenRule>>> {
  const result = new Map<string, Record<string, ScreenRule>>(screenIds.map((id) => [id, {}]));
  if (screenIds.length === 0) return result;
  const rows = await db.selectFrom("DisplayScreenRule").selectAll().where("screenId", "in", [...screenIds]).execute();
  for (const row of rows) result.get(row.screenId)![row.state] = { type: row.contentType, id: row.contentId };
  return result;
}

export async function screenJson(db: DbExecutor, screen: ScreenRow, rules?: Record<string, ScreenRule>, arenaName?: string | null) {
  const name =
    arenaName !== undefined
      ? arenaName
      : screen.arenaId
        ? ((await db.selectFrom("Arena").select("name").where("id", "=", screen.arenaId).executeTakeFirst())?.name ?? null)
        : null;
  return {
    id: screen.id,
    eventId: screen.eventId,
    name: screen.name,
    kind: screen.kind,
    arenaId: screen.arenaId,
    arenaName: name,
    token: screen.token,
    settings: settingsOf(screen),
    lastSeenAt: screen.lastSeenAt,
    createdAt: screen.createdAt,
    rules: rules ?? (await screenRules(db, [screen.id])).get(screen.id) ?? {},
  };
}

/** Everything the Displays page shows for an Event; seeds the templates on the first call. */
export async function listDisplays(db: DbExecutor, eventId: string) {
  await seedTemplates(db, eventId);
  const screens = await db.selectFrom("DisplayScreen").selectAll().where("eventId", "=", eventId).orderBy("createdAt").orderBy("name").execute();
  const arenas = new Map((await db.selectFrom("Arena").select(["id", "name"]).where("eventId", "=", eventId).execute()).map((arena) => [arena.id, arena.name] as const));
  const rules = await screenRules(db, screens.map((screen) => screen.id));
  const views = await db.selectFrom("DisplayView").selectAll().where("eventId", "=", eventId).orderBy("name").execute();
  const collections = await db.selectFrom("DisplayCollection").selectAll().where("eventId", "=", eventId).orderBy("name").execute();
  const logos = await db.selectFrom("EventLogo").selectAll().where("eventId", "=", eventId).orderBy("createdAt").execute();
  return {
    screens: await Promise.all(screens.map((screen) => screenJson(db, screen, rules.get(screen.id), screen.arenaId ? (arenas.get(screen.arenaId) ?? null) : null))),
    views: views.map((view) => ({ id: view.id, templateKey: view.templateKey, name: view.name, kind: view.kind, layout: layoutOf(view) })),
    collections: collections.map((collection) => ({ id: collection.id, templateKey: collection.templateKey, name: collection.name, items: itemsOf(collection) })),
    logos: logos.map((logo) => logoJson(logo)),
  };
}

export function logoJson(logo: Selectable<BackendDatabase["EventLogo"]>) {
  return { id: logo.id, fileName: logo.fileName, contentType: logo.contentType, bytes: logo.bytes, createdAt: logo.createdAt, url: logoUrl(logo.id) };
}

export async function requireArenaOfEvent(db: DbExecutor, eventId: string, arenaId: string): Promise<void> {
  const arena = await db.selectFrom("Arena").select("eventId").where("id", "=", arenaId).executeTakeFirst();
  if (!arena || arena.eventId !== eventId) throw new HttpError(400, "That ring is not an arena of this Event.");
}

export async function requireUniqueScreenName(db: DbExecutor, eventId: string, name: string, exceptId?: string): Promise<void> {
  let query = db.selectFrom("DisplayScreen").select("id").where("eventId", "=", eventId).where("name", "=", name);
  if (exceptId) query = query.where("id", "!=", exceptId);
  if (await query.executeTakeFirst()) throw new HttpError(409, "A screen with this name already exists in this Event.");
}

/** Checks the rules sent for a screen: known states, content of the same Event that fits the screen's kind. */
export async function parseRules(db: DbExecutor, screen: Pick<ScreenRow, "eventId" | "kind">, raw: unknown): Promise<Array<{ state: string; rule: ScreenRule }>> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new HttpError(400, "rules must be an object of ring states.");
  const parsed: Array<{ state: string; rule: ScreenRule }> = [];
  for (const [state, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isRingState(state)) throw new HttpError(400, `Unknown ring state: ${state}.`);
    const rule = value as { type?: unknown; id?: unknown };
    if (typeof rule !== "object" || rule === null || (rule.type !== "VIEW" && rule.type !== "COLLECTION") || typeof rule.id !== "string") {
      throw new HttpError(400, `The rule for ${state} needs a type (VIEW or COLLECTION) and an id.`);
    }
    if (rule.type === "VIEW") {
      const view = await db.selectFrom("DisplayView").selectAll().where("id", "=", rule.id).where("eventId", "=", screen.eventId).executeTakeFirst();
      if (!view) throw new HttpError(400, `The view for ${state} does not exist in this Event.`);
      const problems = viewProblems(layoutOf(view), screen.kind);
      if (problems.length > 0) throw new HttpError(400, problems.join(" "));
    } else {
      const collection = await db.selectFrom("DisplayCollection").select("id").where("id", "=", rule.id).where("eventId", "=", screen.eventId).executeTakeFirst();
      if (!collection) throw new HttpError(400, `The collection for ${state} does not exist in this Event.`);
    }
    parsed.push({ state, rule: { type: rule.type, id: rule.id } });
  }
  return parsed;
}

export async function writeRules(db: DbExecutor, screenId: string, rules: Array<{ state: string; rule: ScreenRule }>): Promise<void> {
  for (const { state, rule } of rules) {
    await db
      .insertInto("DisplayScreenRule")
      .values({ screenId, state, contentType: rule.type, contentId: rule.id })
      .onConflict((conflict) => conflict.columns(["screenId", "state"]).doUpdateSet({ contentType: rule.type, contentId: rule.id }))
      .execute();
  }
}
