import type { ApiCheckTileKey, CheckKind, ProtectionCheckMode } from "../api-types.js";

/** A tournament the person fights in, with what it checks. */
export interface TileTournament {
  id: string;
  name: string;
  /** The tournament's own protection check switch (used only in PER_TOURNAMENT mode). */
  protectionCheck: boolean;
  /** In order. */
  weapons: ReadonlyArray<{ id: string; name: string }>;
}

export interface TileSpec extends ApiCheckTileKey {
  /** Shown in the label (see `tilesFor`); null = not shown (or no tournament). */
  tournamentName: string | null;
  weaponName: string | null;
}

/**
 * The check tiles of one person (plan 2026-12-21 phase 5 decision 4), from the Event's protection mode and the
 * tournaments they fight in (in tournament order):
 * - EVENT: one Gear tile first; PER_TOURNAMENT: a "Gear · <tournament>" tile per tournament with its check on.
 * - One tile per weapon of each tournament; the label names the tournament only when the person fights in more than
 *   one tournament with weapons.
 * Someone who fights in no tournament (a volunteer only) gets no tiles.
 */
export function tilesFor(mode: ProtectionCheckMode, tournaments: readonly TileTournament[]): TileSpec[] {
  if (tournaments.length === 0) return [];
  const tiles: TileSpec[] = [];
  if (mode === "EVENT") {
    tiles.push({ kind: "PROTECTION", tournamentId: null, weaponId: null, tournamentName: null, weaponName: null });
  }
  const namedWeapons = tournaments.filter((tournament) => tournament.weapons.length > 0).length > 1;
  for (const tournament of tournaments) {
    if (mode === "PER_TOURNAMENT" && tournament.protectionCheck) {
      tiles.push({ kind: "PROTECTION", tournamentId: tournament.id, weaponId: null, tournamentName: tournament.name, weaponName: null });
    }
    for (const weapon of tournament.weapons) {
      tiles.push({
        kind: "WEAPON",
        tournamentId: tournament.id,
        weaponId: weapon.id,
        tournamentName: namedWeapons ? tournament.name : null,
        weaponName: weapon.name,
      });
    }
  }
  return tiles;
}

/** A stable string for a tile key, to match tiles with stored checks. */
export function tileKey(key: { kind: CheckKind; tournamentId: string | null; weaponId: string | null }): string {
  return `${key.kind}:${key.tournamentId ?? ""}:${key.weaponId ?? ""}`;
}
