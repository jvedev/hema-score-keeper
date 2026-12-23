import type { CheckResult, CheckTile, CheckTileKey, Desk, DeskParticipant } from "../api-types";
import { PARTICIPANT_QR_PREFIX } from "./event-day";
import type { Translate } from "./translate";

/**
 * The check-in desk and gear check screen (plan 2026-12-21 phase 5, decision 11): filtering, counts, tile cycling,
 * labels, refusal messages and the own-QR text. Pure, so the screen's logic is testable without a browser.
 */

/** The Check-in desk section opens the screen in check-in mode, the Gear check section in checks mode. */
export type DeskMode = "check-in" | "checks";
export type DeskFilter = "not-checked-in" | "checked-in" | "checks-open" | "all";
export type TileState = CheckResult | "NONE";

export const DESK_FILTERS: readonly DeskFilter[] = ["not-checked-in", "checked-in", "checks-open", "all"];

export function defaultFilter(mode: DeskMode): DeskFilter {
  return mode === "checks" ? "checks-open" : "not-checked-in";
}

/** Lower case without accents, so "Bjorn" finds "Björn" and "jose" finds "José". */
export function foldText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** Every word of the query appears in the name, username or club. */
export function matchesSearch(participant: DeskParticipant, query: string): boolean {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = foldText([participant.name, participant.username, participant.club?.name ?? ""].join(" "));
  return words.every((word) => haystack.includes(word));
}

export function hasOpenChecks(participant: DeskParticipant): boolean {
  return participant.tiles.some((tile) => tile.state === "NONE");
}

function inFilter(participant: DeskParticipant, filter: DeskFilter): boolean {
  if (filter === "all") return true;
  // Withdrawn people only show under All: nobody checks them in or checks their gear.
  if (participant.status === "WITHDRAWN") return false;
  switch (filter) {
    case "not-checked-in":
      return participant.checkedInAt === null;
    case "checked-in":
      return participant.checkedInAt !== null;
    case "checks-open":
      return hasOpenChecks(participant);
  }
}

export interface DeskList {
  people: DeskParticipant[];
  /** A search looks through everyone, whatever the filter (a checked-in person must still be found by name). */
  searchingAll: boolean;
}

/** The people to list, by name. */
export function deskList(participants: readonly DeskParticipant[], filter: DeskFilter, query: string): DeskList {
  const searchingAll = query.trim() !== "";
  const people = participants
    .filter((participant) => (searchingAll ? matchesSearch(participant, query) : inFilter(participant, filter)))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  return { people, searchingAll };
}

/** How many people each filter holds. */
export function filterCounts(participants: readonly DeskParticipant[]): Record<DeskFilter, number> {
  const counts = { "not-checked-in": 0, "checked-in": 0, "checks-open": 0, all: 0 } satisfies Record<DeskFilter, number>;
  for (const participant of participants) {
    for (const filter of DESK_FILTERS) if (inFilter(participant, filter)) counts[filter]++;
  }
  return counts;
}

/** The filters worth showing: Checks open only when anyone has a check to do. */
export function availableFilters(participants: readonly DeskParticipant[]): DeskFilter[] {
  const anyTiles = participants.some((participant) => participant.tiles.length > 0);
  return DESK_FILTERS.filter((filter) => filter !== "checks-open" || anyTiles);
}

/**
 * The counts line, computed from the participants (not the server's counts) so optimistic changes show at once.
 * Same rules as the server: withdrawn people do not count; checks open = people with a grey tile.
 */
export function deskCounts(participants: readonly DeskParticipant[]): Desk["counts"] {
  const active = participants.filter((participant) => participant.status !== "WITHDRAWN");
  return {
    checkedIn: active.filter((participant) => participant.checkedInAt !== null).length,
    total: active.length,
    checksOpen: active.filter(hasOpenChecks).length,
  };
}

export function countsText(counts: Desk["counts"], translate: Translate, withChecks: boolean): string {
  const checkedIn = translate("app.desk.counts.checkedIn", { checkedIn: counts.checkedIn, total: counts.total });
  return withChecks ? `${checkedIn} · ${translate("app.desk.counts.checksOpen", { count: counts.checksOpen })}` : checkedIn;
}

/** A tap cycles grey → green → red → grey (decision 3). */
export function nextTileState(state: TileState): TileState {
  return state === "NONE" ? "PASSED" : state === "PASSED" ? "FAILED" : "NONE";
}

export function tileKeyOf(tile: CheckTileKey): CheckTileKey {
  return { kind: tile.kind, tournamentId: tile.tournamentId, weaponId: tile.weaponId };
}

export function sameTile(a: CheckTileKey, b: CheckTileKey): boolean {
  return a.kind === b.kind && a.tournamentId === b.tournamentId && a.weaponId === b.weaponId;
}

/** A stable string for a tile, for `data-` attributes. */
export function tileId(tile: CheckTileKey): string {
  return [tile.kind, tile.tournamentId ?? "", tile.weaponId ?? ""].join("|");
}

export function parseTileId(id: string): CheckTileKey | null {
  const [kind, tournamentId, weaponId] = id.split("|");
  if ((kind !== "PROTECTION" && kind !== "WEAPON") || tournamentId === undefined || weaponId === undefined) return null;
  return { kind, tournamentId: tournamentId || null, weaponId: weaponId || null };
}

/** "Gear", "Gear · Sabre", "Longsword", "Buckler · Longsword" (the server names the tournament only when needed). */
export function tileLabel(tile: CheckTile, translate: Translate): string {
  const base = tile.kind === "PROTECTION" ? translate("app.desk.tile.gear") : (tile.weaponName ?? "");
  return tile.tournamentName ? `${base} · ${tile.tournamentName}` : base;
}

export function tileStateText(state: TileState, translate: Translate): string {
  return translate(`app.desk.tile.state.${state}`);
}

/** The participant with one tile in its new state (optimistic, before the server answers). */
export function withTileState(
  participant: DeskParticipant,
  key: CheckTileKey,
  state: TileState,
  note: string | null,
  checkedAt: string,
  checkedBy: { id: string; name: string } | null,
): DeskParticipant {
  return {
    ...participant,
    tiles: participant.tiles.map((tile) =>
      sameTile(tile, key)
        ? state === "NONE"
          ? { ...tile, state, note: null, checkedAt: null, checkedBy: null }
          : { ...tile, state, note, checkedAt, checkedBy }
        : tile,
    ),
  };
}

/** The participant checked in (or not any more), optimistic. */
export function withCheckIn(participant: DeskParticipant, checkedIn: boolean, at: string, by: { id: string; name: string } | null): DeskParticipant {
  return checkedIn
    ? { ...participant, checkedInAt: participant.checkedInAt ?? at, checkedInBy: participant.checkedInAt ? participant.checkedInBy : by }
    : { ...participant, checkedInAt: null, checkedInBy: null };
}

/** Replaces (or adds) a participant in the list. */
export function replaceParticipant(participants: readonly DeskParticipant[], next: DeskParticipant): DeskParticipant[] {
  return participants.some((participant) => participant.id === next.id)
    ? participants.map((participant) => (participant.id === next.id ? next : participant))
    : [...participants, next];
}

/** "14:05" in the app's language. */
export function clockText(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

const REFUSALS = new Set([
  "NO_DESK_ACCESS",
  "CHECK_IN_CLOSED",
  "PARTICIPANT_WITHDRAWN",
  "CHECK_NOT_APPLICABLE",
  "DOOR_ADDS_CLOSED",
  "TOURNAMENT_CLOSED_FOR_DOOR",
  "PARTICIPANT_EXISTS",
]);

/** A refusal's `reason` (from `ApiError.body`), or NO_DESK_ACCESS for any 403. */
export function refusalReason(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const body = (error as { body?: unknown }).body;
  const reason = typeof body === "object" && body !== null ? (body as { reason?: unknown }).reason : undefined;
  if (typeof reason === "string" && REFUSALS.has(reason)) return reason;
  return (error as { status?: unknown }).status === 403 ? "NO_DESK_ACCESS" : null;
}

/** A readable message for a failed desk action. */
export function refusalMessage(error: unknown, translate: Translate): string {
  const reason = refusalReason(error);
  if (reason) return translate(`app.desk.refusal.${reason}`);
  return translate("app.desk.failed", { message: error instanceof Error ? error.message : String(error) });
}

/** The participant ID in an own QR code (`hema-ep:<id>`), or null for any other text. */
export function parseParticipantQr(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith(PARTICIPANT_QR_PREFIX)) return null;
  const id = trimmed.slice(PARTICIPANT_QR_PREFIX.length).trim();
  return /^[A-Za-z0-9_-]+$/.test(id) ? id : null;
}

/** Adding at the door is possible now: the right, the desk open and the Event switch on (volunteers need no tournament). */
export function canAddAtDoor(desk: Pick<Desk, "rights" | "open" | "event">): boolean {
  return desk.rights.addAtDoor && desk.open && desk.event.doorAddsAllowed;
}

export interface DoorForm {
  name: string;
  userId: string | null;
  tournamentIds: string[];
  isVolunteer: boolean;
}

/** What is missing in the door form (a message key), or null when it can be sent. */
export function doorFormProblem(form: DoorForm): string | null {
  if (form.userId === null && form.name.trim() === "") return "app.desk.door.nameRequired";
  if (form.tournamentIds.length === 0 && !form.isVolunteer) return "app.desk.door.chooseSomething";
  return null;
}

/** May this user check the person in or undo it now? */
export function mayCheckIn(desk: Pick<Desk, "rights" | "open">, participant: DeskParticipant): boolean {
  return desk.rights.checkIn && desk.open && participant.status !== "WITHDRAWN";
}

/** May this user tap the tile now? */
export function mayTapTile(desk: Pick<Desk, "rights" | "open">, participant: DeskParticipant, tile: CheckTile): boolean {
  return desk.rights.checks && desk.open && tile.editable && participant.status !== "WITHDRAWN";
}
