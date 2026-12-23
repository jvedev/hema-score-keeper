import type { CheckTile, DeskParticipant } from "../api-types";

/** Test data for the desk mappers and screen. */

export function tile(overrides: Partial<CheckTile> = {}): CheckTile {
  return {
    kind: "PROTECTION",
    tournamentId: null,
    weaponId: null,
    tournamentName: null,
    weaponName: null,
    state: "NONE",
    note: null,
    checkedAt: null,
    checkedBy: null,
    editable: true,
    ...overrides,
  };
}

export function person(overrides: Partial<DeskParticipant> = {}): DeskParticipant {
  return {
    id: "p1",
    userId: "u1",
    name: "Anna",
    username: "anna",
    club: null,
    status: "CONFIRMED",
    isVolunteer: false,
    checkedInAt: null,
    checkedInBy: null,
    tournaments: [{ id: "t1", name: "Longsword" }],
    tiles: [],
    mayWithdraw: false,
    ...overrides,
  };
}
