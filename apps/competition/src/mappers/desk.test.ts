import { describe, expect, it } from "vitest";
import type { Desk, DeskParticipant } from "../api-types";
import { person, tile } from "./desk-fixtures";
import {
  availableFilters,
  canAddAtDoor,
  countsText,
  defaultFilter,
  deskCounts,
  deskList,
  doorFormProblem,
  filterCounts,
  foldText,
  mayCheckIn,
  mayTapTile,
  nextTileState,
  parseParticipantQr,
  parseTileId,
  refusalMessage,
  refusalReason,
  replaceParticipant,
  tileId,
  tileLabel,
  withCheckIn,
  withTileState,
} from "./desk";
import { participantQrText } from "./event-day";
import type { Translate } from "./translate";

const translate: Translate = (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key);

const people: DeskParticipant[] = [
  person({ id: "p1", name: "Zoë Müller", club: { id: "c1", name: "Fechtschule Nord" }, tiles: [tile()] }),
  person({ id: "p2", name: "björn de Vries", checkedInAt: "2026-12-21T09:05:00.000Z", tiles: [tile({ state: "PASSED" })] }),
  person({ id: "p3", name: "Anna Jansen", status: "WITHDRAWN" }),
  person({ id: "p4", name: "Chris", checkedInAt: "2026-12-21T09:10:00.000Z", tiles: [tile({ state: "FAILED" }), tile({ kind: "WEAPON", weaponId: "w1", weaponName: "Buckler" })] }),
];

describe("filters and search", () => {
  it("defaults per mode", () => {
    expect(defaultFilter("check-in")).toBe("not-checked-in");
    expect(defaultFilter("checks")).toBe("checks-open");
  });

  it("filters by check-in and open checks; withdrawn people only under All; sorted by name", () => {
    const names = (filter: Parameters<typeof deskList>[1]) => deskList(people, filter, "").people.map((p) => p.id);
    expect(names("not-checked-in")).toEqual(["p1"]);
    expect(names("checked-in")).toEqual(["p2", "p4"]);
    expect(names("checks-open")).toEqual(["p4", "p1"]);
    expect(names("all")).toEqual(["p3", "p2", "p4", "p1"]);
  });

  it("a search looks through everyone, accent- and case-insensitive, on name, username and club", () => {
    expect(deskList(people, "not-checked-in", "bjorn").people.map((p) => p.id)).toEqual(["p2"]);
    expect(deskList(people, "not-checked-in", "bjorn").searchingAll).toBe(true);
    expect(deskList(people, "all", "zoe muller").people.map((p) => p.id)).toEqual(["p1"]);
    expect(deskList(people, "all", "nord").people.map((p) => p.id)).toEqual(["p1"]);
    expect(deskList(people, "all", "  ").searchingAll).toBe(false);
    expect(deskList(people, "all", "nobody").people).toEqual([]);
    expect(foldText("Ångström É")).toBe("angstrom e");
  });

  it("counts per filter and hides Checks open when nobody has a tile", () => {
    expect(filterCounts(people)).toEqual({ "not-checked-in": 1, "checked-in": 2, "checks-open": 2, all: 4 });
    expect(availableFilters(people)).toEqual(["not-checked-in", "checked-in", "checks-open", "all"]);
    expect(availableFilters([person()])).toEqual(["not-checked-in", "checked-in", "all"]);
  });
});

describe("counts", () => {
  it("leave withdrawn people out; checks open counts people with a grey tile", () => {
    expect(deskCounts(people)).toEqual({ checkedIn: 2, total: 3, checksOpen: 2 });
  });

  it("text with or without checks", () => {
    const counts = { checkedIn: 2, total: 3, checksOpen: 1 };
    expect(countsText(counts, translate, false)).toBe('app.desk.counts.checkedIn {"checkedIn":2,"total":3}');
    expect(countsText(counts, translate, true)).toBe('app.desk.counts.checkedIn {"checkedIn":2,"total":3} · app.desk.counts.checksOpen {"count":1}');
  });
});

describe("tiles", () => {
  it("cycle grey → green → red → grey", () => {
    expect(nextTileState("NONE")).toBe("PASSED");
    expect(nextTileState("PASSED")).toBe("FAILED");
    expect(nextTileState("FAILED")).toBe("NONE");
  });

  it("labels: Gear, Gear per tournament, a weapon, a weapon with its tournament", () => {
    expect(tileLabel(tile(), translate)).toBe("app.desk.tile.gear");
    expect(tileLabel(tile({ tournamentId: "t1", tournamentName: "Sabre" }), translate)).toBe("app.desk.tile.gear · Sabre");
    expect(tileLabel(tile({ kind: "WEAPON", weaponId: "w1", weaponName: "Longsword" }), translate)).toBe("Longsword");
    expect(tileLabel(tile({ kind: "WEAPON", tournamentId: "t1", tournamentName: "Mixed", weaponId: "w2", weaponName: "Buckler" }), translate)).toBe(
      "Buckler · Mixed",
    );
  });

  it("an ID round-trips to the tile key", () => {
    const key = { kind: "WEAPON" as const, tournamentId: "t1", weaponId: "w1" };
    expect(parseTileId(tileId(key))).toEqual(key);
    expect(parseTileId(tileId({ kind: "PROTECTION", tournamentId: null, weaponId: null }))).toEqual({ kind: "PROTECTION", tournamentId: null, weaponId: null });
    expect(parseTileId("BOGUS||")).toBeNull();
  });

  it("an optimistic state change touches one tile; grey clears note and who", () => {
    const weapon = tile({ kind: "WEAPON", weaponId: "w1", weaponName: "Buckler" });
    const before = person({ tiles: [tile({ state: "FAILED", note: "torn", checkedAt: "x", checkedBy: { id: "u9", name: "Kim" } }), weapon] });
    const red = withTileState(before, weapon, "FAILED", "too flexible", "2026-12-21T10:00:00.000Z", { id: "u2", name: "Me" });
    expect(red.tiles[1]).toMatchObject({ state: "FAILED", note: "too flexible", checkedBy: { name: "Me" } });
    expect(red.tiles[0]).toBe(before.tiles[0]);
    const grey = withTileState(before, before.tiles[0]!, "NONE", "ignored", "t", null);
    expect(grey.tiles[0]).toMatchObject({ state: "NONE", note: null, checkedAt: null, checkedBy: null });
  });
});

describe("check-in", () => {
  it("checks in (keeping a first check-in) and undoes", () => {
    const by = { id: "u2", name: "Me" };
    expect(withCheckIn(person(), true, "now", by)).toMatchObject({ checkedInAt: "now", checkedInBy: by });
    const already = person({ checkedInAt: "earlier", checkedInBy: { id: "u3", name: "Kim" } });
    expect(withCheckIn(already, true, "now", by)).toMatchObject({ checkedInAt: "earlier", checkedInBy: { name: "Kim" } });
    expect(withCheckIn(already, false, "now", by)).toMatchObject({ checkedInAt: null, checkedInBy: null });
  });

  it("replaces or adds a participant", () => {
    expect(replaceParticipant(people, person({ id: "p2", name: "B" })).map((p) => p.name)).toContain("B");
    expect(replaceParticipant(people, person({ id: "p9" }))).toHaveLength(5);
  });
});

describe("rights", () => {
  const desk = (rights: Partial<Desk["rights"]>, open = true) => ({ rights: { checkIn: false, checks: false, addAtDoor: false, ...rights }, open });

  it("check in needs the right, an open desk and a participant who has not withdrawn", () => {
    expect(mayCheckIn(desk({ checkIn: true }), person())).toBe(true);
    expect(mayCheckIn(desk({ checkIn: true }, false), person())).toBe(false);
    expect(mayCheckIn(desk({ checks: true }), person())).toBe(false);
    expect(mayCheckIn(desk({ checkIn: true }), person({ status: "WITHDRAWN" }))).toBe(false);
  });

  it("a tile is tappable only when editable", () => {
    expect(mayTapTile(desk({ checks: true }), person(), tile())).toBe(true);
    expect(mayTapTile(desk({ checks: true }), person(), tile({ editable: false }))).toBe(false);
    expect(mayTapTile(desk({ checks: true }, false), person(), tile())).toBe(false);
  });

  it("add at the door: right, open desk and the Event switch", () => {
    const event = (doorAddsAllowed: boolean) => ({ id: "e1", name: "E", status: "LIVE", doorAddsAllowed, protectionCheckMode: "NONE" as const });
    expect(canAddAtDoor({ ...desk({ addAtDoor: true }), event: event(true) })).toBe(true);
    expect(canAddAtDoor({ ...desk({ addAtDoor: true }), event: event(false) })).toBe(false);
    expect(canAddAtDoor({ ...desk({ addAtDoor: false }), event: event(true) })).toBe(false);
    expect(canAddAtDoor({ ...desk({ addAtDoor: true }, false), event: event(true) })).toBe(false);
  });
});

describe("door form", () => {
  it("needs a name (or a picked person) and a tournament or the volunteer tick", () => {
    expect(doorFormProblem({ name: " ", userId: null, tournamentIds: ["t1"], isVolunteer: false })).toBe("app.desk.door.nameRequired");
    expect(doorFormProblem({ name: "", userId: "u1", tournamentIds: ["t1"], isVolunteer: false })).toBeNull();
    expect(doorFormProblem({ name: "Eva", userId: null, tournamentIds: [], isVolunteer: false })).toBe("app.desk.door.chooseSomething");
    expect(doorFormProblem({ name: "Eva", userId: null, tournamentIds: [], isVolunteer: true })).toBeNull();
  });
});

describe("refusals", () => {
  const apiError = (status: number, reason?: string) => Object.assign(new Error("server text"), { status, body: reason ? { reason } : {} });

  it("known reasons get their own message; any 403 is no desk access", () => {
    for (const reason of ["CHECK_IN_CLOSED", "PARTICIPANT_WITHDRAWN", "CHECK_NOT_APPLICABLE", "DOOR_ADDS_CLOSED", "TOURNAMENT_CLOSED_FOR_DOOR", "PARTICIPANT_EXISTS"]) {
      expect(refusalMessage(apiError(409, reason), translate)).toBe(`app.desk.refusal.${reason}`);
    }
    expect(refusalReason(apiError(403))).toBe("NO_DESK_ACCESS");
    expect(refusalMessage(apiError(403, "NO_DESK_ACCESS"), translate)).toBe("app.desk.refusal.NO_DESK_ACCESS");
  });

  it("anything else shows the error's own text", () => {
    expect(refusalMessage(apiError(500, "SOMETHING"), translate)).toBe('app.desk.failed {"message":"server text"}');
    expect(refusalReason("boom")).toBeNull();
  });
});

describe("own QR code", () => {
  it("reads back what My code shows", () => {
    expect(parseParticipantQr(participantQrText("ep_123-x"))).toBe("ep_123-x");
    expect(parseParticipantQr("  hema-ep:abc \n")).toBe("abc");
  });

  it("ignores other codes", () => {
    expect(parseParticipantQr("https://example.com")).toBeNull();
    expect(parseParticipantQr("hema-ep:")).toBeNull();
    expect(parseParticipantQr("hema-ep:a b")).toBeNull();
  });
});
