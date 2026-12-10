import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiEvent, ApiEventParticipant, ApiParticipantSkill } from "@hema/event-admin-api";
import { setLocale } from "../../i18n/i18n.js";
import "./event-participants-view.js";
import type { EventParticipantsView } from "./event-participants-view.js";

const event: ApiEvent = {
  id: "evt-1",
  eventName: "HEMA Open 2026",
  ruleset: null,
  allFightersAreVolunteers: false,
  isPublic: false,
  status: "PLANNED",
  date: "2026-12-12",
  venueName: null,
  address: null,
  minimumOfficials: { JUDGE: 1, JURY: 1, TABLE: 1, FACILITATOR: 0 },
  startTimeMinutes: 540,
  endTimeMinutes: null,
  allowedActions: [],
  tournaments: [
    { id: "trn-1", eventId: "evt-1", name: "Open Longsword", order: 1, color: "#2563eb", ruleset: null, stages: [], entries: [] },
    { id: "trn-2", eventId: "evt-1", name: "Women's Sabre", order: 2, color: "#dc2626", ruleset: null, stages: [], entries: [] },
  ],
  arenas: [],
  rulesets: [],
  colors: [],
} as unknown as ApiEvent;

const noSkill: ApiParticipantSkill = { self: null, assessed: null, suggestion: null };

function participant(overrides: Partial<ApiEventParticipant> & { id: string; name: string }): ApiEventParticipant {
  const { name, ...rest } = overrides;
  return {
    eventId: "evt-1",
    userId: `u-${overrides.id}`,
    user: { id: `u-${overrides.id}`, name, username: name.toLowerCase(), clubId: null },
    status: "CONFIRMED",
    isVolunteer: false,
    preferences: { JUDGE: false, JURY: false, TABLE: false, OTHER: false },
    entries: [],
    skills: { JUDGE: noSkill, JURY: noSkill },
    withdrawnAt: null,
    withdrawnBy: null,
    ...rest,
  };
}

const participants: ApiEventParticipant[] = [
  participant({ id: "p1", name: "Anna", entries: [{ id: "e1", tournamentId: "trn-1", seed: null }] }),
  participant({
    id: "p2",
    name: "Bram",
    isVolunteer: true,
    preferences: { JUDGE: true, JURY: false, TABLE: true, OTHER: false },
    skills: {
      JUDGE: {
        self: 2,
        assessed: null,
        suggestion: { level: 3, eventId: "evt-0", eventName: "Autumn Cup", eventDate: "2026-10-12", assessedAt: "2026-10-12T15:00:00.000Z" },
      },
      JURY: { self: null, assessed: { level: 4, by: { id: "admin", name: "Admin" }, at: "2026-12-01T10:00:00.000Z" }, suggestion: null },
    },
  }),
  participant({ id: "p3", name: "Cas", status: "WITHDRAWN", entries: [{ id: "e3", tournamentId: "trn-2", seed: null }], withdrawnAt: "2026-12-02T10:00:00.000Z", withdrawnBy: { id: "admin", name: "Admin" } }),
];

let view: EventParticipantsView;
const $ = <T extends Element = HTMLElement>(selector: string) => view.shadowRoot!.querySelector<T>(selector);
const $$ = <T extends Element = HTMLElement>(selector: string) => [...view.shadowRoot!.querySelectorAll<T>(selector)];
const row = (id: string) => $(`tr[data-participant-id="${id}"]`)!;

function collect(name: string): unknown[] {
  const details: unknown[] = [];
  view.addEventListener(name, (e) => details.push((e as CustomEvent).detail));
  return details;
}

beforeEach(() => {
  setLocale("en");
  view = document.createElement("event-participants-view") as EventParticipantsView;
  view.data = { event, participants, canChangeStatus: true };
  document.body.appendChild(view);
});

afterEach(() => {
  view.remove();
  setLocale("en");
});

describe("event-participants-view", () => {
  it("renders one row per participant with a status badge and the volunteer checkbox", () => {
    expect($$("tbody tr[data-participant-id]")).toHaveLength(3);
    expect(row("p1").querySelector(".status-badge")!.textContent).toContain("Confirmed");
    expect(row("p3").querySelector(".status-badge")!.textContent).toContain("Withdrawn");
    expect(row("p1").textContent).toContain("Open Longsword");
    expect(row("p1").querySelector<HTMLInputElement>("input[data-field='isVolunteer']")!.checked).toBe(false);
    expect(row("p2").querySelector<HTMLInputElement>("input[data-field='isVolunteer']")!.checked).toBe(true);
    expect(row("p2").querySelector<HTMLInputElement>("input[data-preference='TABLE']")!.checked).toBe(true);
  });

  it("filters on volunteers", () => {
    $<HTMLButtonElement>("button[data-filter='volunteers']")!.click();
    const ids = $$("tbody tr[data-participant-id]").map((element) => element.dataset.participantId);
    expect(ids).toEqual(["p2"]);
  });

  it("filters on fighters and withdrawn", () => {
    $<HTMLButtonElement>("button[data-filter='fighters']")!.click();
    expect($$("tbody tr[data-participant-id]").map((element) => element.dataset.participantId)).toEqual(["p1"]);
    $<HTMLButtonElement>("button[data-filter='withdrawn']")!.click();
    expect($$("tbody tr[data-participant-id]").map((element) => element.dataset.participantId)).toEqual(["p3"]);
  });

  it("dispatches participant-update when the assessed Judge level changes", () => {
    const updates = collect("participant-update");
    const select = row("p1").querySelector<HTMLSelectElement>("select[data-assessed-skill='JUDGE']")!;
    select.value = "3";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    expect(updates).toEqual([{ id: "p1", changes: { assessedSkills: [{ skillName: "JUDGE", skillLevel: 3 }] } }]);
  });

  it("shows the self and assessed levels", () => {
    const jury = row("p2").querySelector("[data-skill='JURY']")!;
    expect(jury.textContent).toContain("★★★★");
    expect(jury.textContent).toContain("Admin");
  });

  it("adopts a suggestion and names its event and date", () => {
    const updates = collect("participant-update");
    const adopt = row("p2").querySelector<HTMLButtonElement>("button[data-adopt='JUDGE']")!;
    expect(row("p2").querySelector("[data-skill='JUDGE']")!.textContent).toContain("Judge 3, assessed at Autumn Cup, 2026-10-12");
    adopt.click();
    expect(updates).toEqual([{ id: "p2", changes: { assessedSkills: [{ skillName: "JUDGE", skillLevel: 3 }] } }]);
  });

  it("dispatches participant-update for the volunteer checkbox and a preference", () => {
    const updates = collect("participant-update");
    const volunteer = row("p1").querySelector<HTMLInputElement>("input[data-field='isVolunteer']")!;
    volunteer.checked = true;
    volunteer.dispatchEvent(new Event("change", { bubbles: true }));
    const judge = row("p1").querySelector<HTMLInputElement>("input[data-preference='JUDGE']")!;
    judge.checked = true;
    judge.dispatchEvent(new Event("change", { bubbles: true }));
    expect(updates).toEqual([
      { id: "p1", changes: { isVolunteer: true } },
      { id: "p1", changes: { preferences: { JUDGE: true } } },
    ]);
  });

  it("withdraws only after the confirm dialog, which explains what happens", () => {
    const withdrawals = collect("participant-withdraw");
    row("p1").querySelector<HTMLButtonElement>("button[data-action='withdraw']")!.click();
    const dialog = $(".withdraw-dialog")!;
    expect(dialog.textContent).toContain("walkover");
    $<HTMLButtonElement>(".withdraw-confirm")!.click();
    expect(withdrawals).toEqual([{ id: "p1" }]);
    expect($(".withdraw-dialog")).toBeNull();
  });

  it("dispatches nothing when the withdraw dialog is cancelled", () => {
    const withdrawals = collect("participant-withdraw");
    row("p1").querySelector<HTMLButtonElement>("button[data-action='withdraw']")!.click();
    $<HTMLButtonElement>(".dialog-cancel")!.click();
    expect(withdrawals).toEqual([]);
    expect($(".withdraw-dialog")).toBeNull();
  });

  it("undoes a withdrawal through the status dialog", () => {
    const updates = collect("participant-update");
    row("p3").querySelector<HTMLButtonElement>("button[data-action='undo-withdraw']")!.click();
    const select = $<HTMLSelectElement>(".undo-dialog select[name='status']")!;
    select.value = "REGISTERED";
    $<HTMLButtonElement>(".undo-confirm")!.click();
    expect(updates).toEqual([{ id: "p3", changes: { status: "REGISTERED" } }]);
  });

  it("renders no withdraw or status control without the right to change status", () => {
    view.data = { event, participants, canChangeStatus: false };
    expect($("button[data-action='withdraw']")).toBeNull();
    expect($("button[data-action='undo-withdraw']")).toBeNull();
    expect($("select[data-field='status']")).toBeNull();
    expect($("button[data-action='delete']")).toBeNull();
  });

  it("dispatches participant-add with the chosen person, tournaments and volunteering", () => {
    view.people = [{ id: "u-new", username: "Dirk" }];
    const adds = collect("participant-add");
    $<HTMLButtonElement>("button[data-action='show-add']")!.click();
    const form = $<HTMLFormElement>("form[data-form='add-participant']")!;
    form.querySelector<HTMLInputElement>("input[name='username']")!.value = "dirk";
    form.querySelector<HTMLInputElement>("input[name='tournamentIds'][value='trn-2']")!.checked = true;
    form.querySelector<HTMLInputElement>("input[name='isVolunteer']")!.checked = true;
    form.requestSubmit();
    expect(adds).toEqual([{ userId: "u-new", username: "dirk", isVolunteer: true, tournamentIds: ["trn-2"] }]);
  });

  it("shows an error message", () => {
    view.error = "A bout is still running.";
    expect($("[role='alert']")!.textContent).toContain("A bout is still running.");
  });
});
