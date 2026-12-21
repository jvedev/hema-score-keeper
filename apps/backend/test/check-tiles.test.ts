import { describe, expect, it } from "vitest";
import { tileKey, tilesFor, type TileTournament } from "../src/events/check-tiles.js";

const longsword: TileTournament = {
  id: "t1",
  name: "Longsword",
  protectionCheck: true,
  weapons: [{ id: "w1", name: "Longsword" }, { id: "w2", name: "Buckler" }],
};
const sabre: TileTournament = { id: "t2", name: "Sabre", protectionCheck: false, weapons: [{ id: "w3", name: "Sabre" }] };
const rapier: TileTournament = { id: "t3", name: "Rapier", protectionCheck: true, weapons: [] };

const labels = (tiles: ReturnType<typeof tilesFor>) =>
  tiles.map((tile) => [tile.kind, tile.tournamentName, tile.weaponName].filter((part) => part !== null).join(" · "));

/** Plan 2026-12-21 phase 5 decision 4. */
describe("tilesFor", () => {
  it("gives a volunteer who does not fight no tiles", () => {
    expect(tilesFor("EVENT", [])).toEqual([]);
    expect(tilesFor("PER_TOURNAMENT", [])).toEqual([]);
  });

  it("without a protection check, only the weapons; the tournament is not named for one tournament with weapons", () => {
    const tiles = tilesFor("NONE", [longsword, rapier]);
    expect(labels(tiles)).toEqual(["WEAPON · Longsword", "WEAPON · Buckler"]);
    expect(tiles[0]).toEqual({ kind: "WEAPON", tournamentId: "t1", weaponId: "w1", tournamentName: null, weaponName: "Longsword" });
  });

  it("checks protection once per Event with one Gear tile first", () => {
    const tiles = tilesFor("EVENT", [rapier, sabre]);
    expect(tiles[0]).toEqual({ kind: "PROTECTION", tournamentId: null, weaponId: null, tournamentName: null, weaponName: null });
    expect(labels(tiles)).toEqual(["PROTECTION", "WEAPON · Sabre"]);
  });

  it("checks protection per tournament only where the tournament's switch is on", () => {
    expect(labels(tilesFor("PER_TOURNAMENT", [longsword, sabre, rapier]))).toEqual([
      "PROTECTION · Longsword",
      "WEAPON · Longsword · Longsword",
      "WEAPON · Longsword · Buckler",
      "WEAPON · Sabre · Sabre",
      "PROTECTION · Rapier",
    ]);
  });

  it("names the tournament on weapon tiles only with more than one tournament with weapons", () => {
    expect(tilesFor("NONE", [sabre]).map((tile) => tile.tournamentName)).toEqual([null]);
    expect(tilesFor("NONE", [sabre, longsword]).map((tile) => tile.tournamentName)).toEqual(["Sabre", "Longsword", "Longsword"]);
  });

  it("keys tiles the way checks are stored", () => {
    const keys = tilesFor("EVENT", [longsword]).map(tileKey);
    expect(keys).toEqual(["PROTECTION::", "WEAPON:t1:w1", "WEAPON:t1:w2"]);
    expect(new Set(tilesFor("PER_TOURNAMENT", [longsword, rapier]).map(tileKey)).size).toBe(4);
  });
});
