import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
    checkedInAt: null,
    ...rest,
  };
}

const participants: ApiEventParticipant[] = [
  participant({ id: "p1", name: "Anna", entries: [{ id: "e1", tournamentId: "trn-1", seed: null }], linkCode: "code-anna", linkedAt: null, hasAccount: false }),
  participant({
    id: "p2",
    name: "Bram",
    isVolunteer: true,
    linkCode: "code-bram",
    linkedAt: "2026-12-18T09:30:00.000Z",
    hasAccount: true,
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

  it("shows the check-in time, and Check in / Undo for Event admins while check-in is open", () => {
    const checkedInAt = "2026-12-12T08:05:00.000Z";
    const local = new Date(checkedInAt);
    const time = `${String(local.getHours()).padStart(2, "0")}:${String(local.getMinutes()).padStart(2, "0")}`;
    const data = (status: ApiEvent["status"], canChangeStatus = true) => ({
      event: { ...event, status },
      participants: participants.map((item) => (item.id === "p2" ? { ...item, checkedInAt } : item)),
      canChangeStatus,
    });
    view.data = data("PLANNED");
    expect(row("p1").querySelector(".participant-check-in")!.textContent).toContain("Not checked in");
    expect(row("p1").querySelector("[data-action='check-in']")).toBeNull();
    expect(row("p2").querySelector(".check-in-time")!.textContent).toBe(time);

    view.data = data("CHECK_IN");
    const checkIns = collect("participant-check-in");
    const undos = collect("participant-undo-check-in");
    row("p1").querySelector<HTMLButtonElement>("[data-action='check-in']")!.click();
    row("p2").querySelector<HTMLButtonElement>("[data-action='undo-check-in']")!.click();
    expect(checkIns).toEqual([{ id: "p1" }]);
    expect(undos).toEqual([{ id: "p2" }]);
    expect(row("p3").querySelector("[data-action='check-in']")).toBeNull();

    view.data = data("LIVE", false);
    expect(row("p1").querySelector("[data-action='check-in']")).toBeNull();
    expect(row("p2").querySelector("[data-action='undo-check-in']")).toBeNull();
  });

  it("filters on who has not checked in yet, leaving out who withdrew", () => {
    view.data = {
      event: { ...event, status: "CHECK_IN" },
      participants: participants.map((item) => (item.id === "p2" ? { ...item, checkedInAt: "2026-12-12T08:05:00.000Z" } : item)),
      canChangeStatus: true,
    };
    const tab = $<HTMLButtonElement>("button[data-filter='notCheckedIn']")!;
    expect(tab.textContent).toContain("Not checked in");
    expect(tab.querySelector(".filter-count")!.textContent).toBe("1");
    tab.click();
    expect($$("tbody tr[data-participant-id]").map((element) => element.dataset.participantId)).toEqual(["p1"]);
  });

  it("sets the assessed Judge level by clicking a star", () => {
    const updates = collect("participant-update");
    const stars = row("p1").querySelectorAll<HTMLButtonElement>("[data-skill='JUDGE'] .skill-row-assessed .star-button");
    stars[2]!.click();
    expect(updates).toEqual([{ id: "p1", changes: { assessedSkills: [{ skillName: "JUDGE", skillLevel: 3 }] } }]);
  });

  it("clears the assessed level when the star of the current level is clicked again", () => {
    const updates = collect("participant-update");
    const stars = row("p2").querySelectorAll<HTMLButtonElement>("[data-skill='JURY'] .skill-row-assessed .star-button");
    stars[3]!.click();
    expect(updates).toEqual([{ id: "p2", changes: { assessedSkills: [{ skillName: "JURY", skillLevel: null }] } }]);
  });

  it("shows five stars per level, red for self and green for assessed", () => {
    const judge = row("p2").querySelector("[data-skill='JUDGE']")!;
    const selfStars = [...judge.querySelectorAll(".skill-row-self .star")];
    expect(selfStars).toHaveLength(5);
    expect(selfStars.filter((star) => star.classList.contains("star-self"))).toHaveLength(2);
    expect(selfStars.filter((star) => star.classList.contains("star-empty"))).toHaveLength(3);

    const jury = row("p2").querySelector("[data-skill='JURY']")!;
    const assessedStars = [...jury.querySelectorAll(".skill-row-assessed .star-button")];
    expect(assessedStars).toHaveLength(5);
    expect(assessedStars.filter((star) => star.classList.contains("star-assessed"))).toHaveLength(4);
    expect(assessedStars.filter((star) => star.classList.contains("star-empty"))).toHaveLength(1);
    expect(jury.querySelector(".skill-by")!.textContent).toBe("assessed by Admin, 2026-12-01");
  });

  it("shows no assessment line without an assessed level", () => {
    expect(row("p1").querySelector("[data-skill='JUDGE'] .skill-by")).toBeNull();
    expect(row("p1").querySelectorAll("[data-skill='JUDGE'] .star-self")).toHaveLength(0);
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

  it("keeps the status cell a table cell and stacks its content inside", () => {
    const cell = row("p1").querySelector<HTMLTableCellElement>("td.participant-status")!;
    expect(getComputedStyle(cell).display).toBe("table-cell");
    const content = cell.querySelector<HTMLElement>(".participant-status-content")!;
    expect(content.querySelector(".status-badge")!.textContent).toContain("Confirmed");
    expect(content.querySelector("select[data-field='status']")).not.toBeNull();
    expect(getComputedStyle(content).display).toBe("flex");
    expect(getComputedStyle(content).flexDirection).toBe("column");
  });

  it("opens the bulk form and dispatches every name with the chosen defaults", () => {
    const adds = collect("participant-bulk-add");
    $<HTMLButtonElement>("button[data-action='show-bulk']")!.click();
    expect($<HTMLButtonElement>("button[data-action='show-bulk']")!.disabled).toBe(true);
    const form = $<HTMLFormElement>("form[data-form='bulk-add-participant']")!;
    expect($("form[data-form='add-participant']")).toBeNull();
    form.querySelector<HTMLTextAreaElement>("textarea[name='usernames']")!.value = "  Dirk \nEva\n\ndirk\n";
    form.querySelector<HTMLInputElement>("input[name='tournamentIds'][value='trn-1']")!.checked = true;
    form.querySelector<HTMLInputElement>("input[name='isVolunteer']")!.checked = true;
    form.querySelector<HTMLInputElement>("input[name='preferences'][value='JUDGE']")!.checked = true;
    form.querySelector<HTMLInputElement>("input[name='preferences'][value='TABLE']")!.checked = true;
    form.querySelector<HTMLSelectElement>("select[name='assessedJudge']")!.value = "4";
    form.requestSubmit();
    expect(adds).toEqual([{
      usernames: ["Dirk", "Eva"],
      isVolunteer: true,
      tournamentIds: ["trn-1"],
      preferences: { JUDGE: true, TABLE: true },
      assessedSkills: [{ skillName: "JUDGE", skillLevel: 4 }],
    }]);
  });

  it("sends both assessed skill levels when chosen", () => {
    const adds = collect("participant-bulk-add");
    $<HTMLButtonElement>("button[data-action='show-bulk']")!.click();
    const form = $<HTMLFormElement>("form[data-form='bulk-add-participant']")!;
    form.querySelector<HTMLTextAreaElement>("textarea[name='usernames']")!.value = "Dirk";
    form.querySelector<HTMLSelectElement>("select[name='assessedJudge']")!.value = "2";
    form.querySelector<HTMLSelectElement>("select[name='assessedJury']")!.value = "5";
    form.requestSubmit();
    expect(adds).toEqual([{
      usernames: ["Dirk"],
      isVolunteer: false,
      tournamentIds: [],
      preferences: {},
      assessedSkills: [{ skillName: "JUDGE", skillLevel: 2 }, { skillName: "JURY", skillLevel: 5 }],
    }]);
  });

  it("keeps the bulk names and defaults after an error and closes the form after a successful retry", () => {
    const adds = collect("participant-bulk-add");
    $<HTMLButtonElement>("button[data-action='show-bulk']")!.click();
    const form = $<HTMLFormElement>("form[data-form='bulk-add-participant']")!;
    const textarea = form.querySelector<HTMLTextAreaElement>("textarea[name='usernames']")!;
    textarea.value = "Dirk\nEva";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    form.querySelector<HTMLInputElement>("input[name='isVolunteer']")!.checked = true;
    form.querySelector<HTMLInputElement>("input[name='isVolunteer']")!.dispatchEvent(new Event("change", { bubbles: true }));
    form.querySelector<HTMLInputElement>("input[name='preferences'][value='JURY']")!.checked = true;
    form.querySelector<HTMLInputElement>("input[name='preferences'][value='JURY']")!.dispatchEvent(new Event("change", { bubbles: true }));
    form.querySelector<HTMLSelectElement>("select[name='assessedJury']")!.value = "3";
    form.querySelector<HTMLSelectElement>("select[name='assessedJury']")!.dispatchEvent(new Event("change", { bubbles: true }));
    form.requestSubmit();
    expect(adds).toHaveLength(1);
    view.error = "Import stopped: No access";
    expect($<HTMLTextAreaElement>("form[data-form='bulk-add-participant'] textarea[name='usernames']")!.value).toBe("Dirk\nEva");
    expect($<HTMLInputElement>("form[data-form='bulk-add-participant'] input[name='isVolunteer']")!.checked).toBe(true);
    expect($<HTMLInputElement>("form[data-form='bulk-add-participant'] input[name='preferences'][value='JURY']")!.checked).toBe(true);
    expect($<HTMLSelectElement>("form[data-form='bulk-add-participant'] select[name='assessedJury']")!.value).toBe("3");
    // A reload after the error (what the host does to show what was added) keeps the form open.
    view.data = { event, participants, canChangeStatus: true };
    expect($("form[data-form='bulk-add-participant']")).not.toBeNull();
    $<HTMLFormElement>("form[data-form='bulk-add-participant']")!.requestSubmit();
    expect(adds).toHaveLength(2);
    expect(adds[1]).toMatchObject({ preferences: { JURY: true }, assessedSkills: [{ skillName: "JURY", skillLevel: 3 }] });
    view.data = { event, participants, canChangeStatus: true };
    expect($("form[data-form='bulk-add-participant']")).toBeNull();
  });

  it("opens the link dialog with the link, QR code and 'not linked yet', and asks for a new link", () => {
    view.linkBase = "http://localhost:5173/hema-score-keeper/competition";
    const newLinks = collect("participant-new-link");
    expect(row("p3").querySelector("button[data-action='show-link']")).toBeNull();
    row("p1").querySelector<HTMLButtonElement>("button[data-action='show-link']")!.click();
    const dialog = $(".link-dialog")!;
    expect(dialog.querySelector(".link-status")!.textContent).toBe("Not linked yet");
    const share = dialog.querySelector("invite-share")!;
    expect(share.getAttribute("link")).toBe("http://localhost:5173/hema-score-keeper/competition/link/code-anna");
    expect(share.shadowRoot!.querySelector("svg.qr")).not.toBeNull();
    $<HTMLButtonElement>(".new-link-confirm")!.click();
    expect(newLinks).toEqual([{ id: "p1" }]);
    // The dialog stays open and shows the new code once the host sets the data again.
    view.data = {
      event,
      participants: participants.map((entry) => (entry.id === "p1" ? { ...entry, linkCode: "code-new" } : entry)),
      canChangeStatus: true,
    };
    expect($(".link-dialog invite-share")!.getAttribute("link")).toBe("http://localhost:5173/hema-score-keeper/competition/link/code-new");
    $<HTMLButtonElement>(".link-dialog .dialog-cancel")!.click();
    expect($(".link-dialog")).toBeNull();
  });

  it("shows when the link was used", () => {
    row("p2").querySelector<HTMLButtonElement>("button[data-action='show-link']")!.click();
    expect($(".link-dialog .link-status")!.textContent).toBe("Linked on 2026-12-18");
  });

  it("downloads all participants as CSV, withdrawn included", async () => {
    view.linkBase = "https://example.org/app";
    view.clubs = [{ id: "c1", name: "Zwaard & Schild" }];
    const downloads: Array<{ name: string; href: string }> = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push({ name: this.download, href: this.href });
    });
    try {
      $<HTMLButtonElement>("button[data-action='export-csv']")!.click();
    } finally {
      click.mockRestore();
    }
    expect(downloads).toHaveLength(1);
    expect(downloads[0]!.name).toBe("HEMA-Open-2026-participants.csv");
    const bytes = new Uint8Array(await (await fetch(downloads[0]!.href)).arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes.slice(3));
    expect(text.split("\r\n")).toEqual([
      '"name","username","club","status","link"',
      '"Anna","anna","","Confirmed","https://example.org/app/link/code-anna"',
      '"Bram","bram","","Confirmed","https://example.org/app/link/code-bram"',
      '"Cas","cas","","Withdrawn",""',
      "",
    ]);
  });
});
