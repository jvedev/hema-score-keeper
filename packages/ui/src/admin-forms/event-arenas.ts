import type { ApiArena, ApiEventColor } from "@hema/event-admin-api";
import { t } from "../i18n/i18n.js";
import { escapeHtml } from "../utils/escape-html.js";
import { defaultArenaColors, readPaletteColors, renderColorOptions } from "./event-colors.js";

export interface ArenaValues {
  name: string;
  leftColor: string;
  rightColor: string;
}

/** An arena form's values: a name and two different palette colours; otherwise the message to show. */
export function readArenaForm(form: FormData, palette: readonly ApiEventColor[]): ArenaValues | { invalid: string } {
  const name = String(form.get("name") ?? "").trim();
  if (name === "") return { invalid: t("eventArenas.nameRequired") };
  const colors = readPaletteColors(form, palette);
  if (!colors) return { invalid: t("eventArenas.colorsInvalid") };
  return { name, ...colors };
}

/** What changed in an arena row (only those fields are sent). */
export function arenaChanges(arena: ApiArena, values: ArenaValues): Partial<ArenaValues> {
  return {
    ...(values.name !== arena.name ? { name: values.name } : {}),
    ...(values.leftColor !== arena.leftColor ? { leftColor: values.leftColor } : {}),
    ...(values.rightColor !== arena.rightColor ? { rightColor: values.rightColor } : {}),
  };
}

/** Arenas in their shown order (order, then name). */
export function sortedArenas(arenas: readonly ApiArena[]): ApiArena[] {
  return [...arenas].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

/**
 * The new `order` of every arena after moving one up or down, numbered 1..n in the new sequence, or null when it
 * cannot move that way. Only arenas whose order changes need saving.
 */
export function movedArenaOrders(arenas: readonly ApiArena[], arenaId: string, direction: "up" | "down"): Map<string, number> | null {
  const list = sortedArenas(arenas);
  const index = list.findIndex((arena) => arena.id === arenaId);
  const target = direction === "up" ? index - 1 : index + 1;
  if (index < 0 || target < 0 || target >= list.length) return null;
  [list[index], list[target]] = [list[target]!, list[index]!];
  return new Map(list.map((arena, position) => [arena.id, position + 1] as const));
}

/** The order for a new arena: after the last one. */
export function nextArenaOrder(arenas: readonly ApiArena[]): number {
  return arenas.reduce((max, arena) => Math.max(max, arena.order), 0) + 1;
}

/** The `reason` of a refused request (kept on the API client's error), if any. */
function refusalReason(error: unknown): unknown {
  if (typeof error !== "object" || error === null || !("body" in error)) return undefined;
  const body: unknown = error.body;
  return typeof body === "object" && body !== null && "reason" in body ? body.reason : undefined;
}

/** An arena change failure in the admin's language. */
export function arenaErrorMessage(error: unknown): string {
  return refusalReason(error) === "ARENA_IN_USE" ? t("eventArenas.error.ARENA_IN_USE") : t("eventArenas.error.generic");
}

export interface EventArenasView {
  readonly arenas: readonly ApiArena[];
  readonly palette: readonly ApiEventColor[];
  readonly busy: boolean;
  readonly notice: string | null;
  readonly error: string | null;
}

function colorSelect(name: "leftColor" | "rightColor", palette: readonly ApiEventColor[], selected: string): string {
  const label = t(name === "leftColor" ? "eventArenas.left" : "eventArenas.right");
  return `<select class="text-input arena-color" name="${name}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}" required>${renderColorOptions(palette, selected)}</select>`;
}

/** The Event's arena editor: rename, recolour, reorder, delete and add arenas. */
export function renderEventArenas(view: EventArenasView): string {
  const disabled = view.busy ? " disabled" : "";
  const list = sortedArenas(view.arenas);
  const last = list.length - 1;
  const rows = list
    .map(
      (arena, index) => `
        <form class="event-arena-row" data-action="arena-save" data-arena-id="${escapeHtml(arena.id)}">
          <input class="text-input" name="name" value="${escapeHtml(arena.name)}" aria-label="${escapeHtml(t("eventArenas.name"))}" required maxlength="60" />
          ${colorSelect("leftColor", view.palette, arena.leftColor ?? "")}
          ${colorSelect("rightColor", view.palette, arena.rightColor ?? "")}
          <button type="submit" class="button secondary"${disabled}>${escapeHtml(t("eventArenas.save"))}</button>
          <button type="button" class="button secondary icon-button" data-action="arena-move" data-direction="up" data-arena-id="${escapeHtml(arena.id)}" title="${escapeHtml(t("eventArenas.moveUp"))}" aria-label="${escapeHtml(t("eventArenas.moveUp"))}"${index === 0 ? " disabled" : disabled}>↑</button>
          <button type="button" class="button secondary icon-button" data-action="arena-move" data-direction="down" data-arena-id="${escapeHtml(arena.id)}" title="${escapeHtml(t("eventArenas.moveDown"))}" aria-label="${escapeHtml(t("eventArenas.moveDown"))}"${index === last ? " disabled" : disabled}>↓</button>
          <button type="button" class="button secondary" data-action="arena-remove" data-arena-id="${escapeHtml(arena.id)}"${disabled}>${escapeHtml(t("eventArenas.remove"))}</button>
        </form>`,
    )
    .join("");
  const defaults = defaultArenaColors(view.palette);
  return `
    <section class="info-card event-arenas" aria-label="${escapeHtml(t("eventArenas.heading"))}">
      <div class="info-card-title">${escapeHtml(t("eventArenas.heading"))}</div>
      <div class="info-card-subtitle">${escapeHtml(t("eventArenas.note"))}</div>
      ${view.notice ? `<p class="event-arena-notice" role="status">${escapeHtml(view.notice)}</p>` : ""}
      ${view.error ? `<p class="event-arena-error" role="alert">${escapeHtml(view.error)}</p>` : ""}
      ${list.length === 0 ? `<p class="event-arena-empty">${escapeHtml(t("eventArenas.empty"))}</p>` : `<div class="event-arena-list">${rows}</div>`}
      <form class="event-arena-row" data-action="arena-add">
        <input class="text-input" name="name" placeholder="${escapeHtml(t("eventArenas.name"))}" aria-label="${escapeHtml(t("eventArenas.name"))}" required maxlength="60" />
        ${colorSelect("leftColor", view.palette, defaults.leftColor)}
        ${colorSelect("rightColor", view.palette, defaults.rightColor)}
        <button type="submit" class="button"${disabled}>${escapeHtml(t("eventArenas.add"))}</button>
      </form>
    </section>
  `;
}
