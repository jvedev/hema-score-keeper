import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiError, type ApiEvent, type ApiEventAdmin, type ApiEventParticipant, type ApiEventRole } from "@hema/event-admin-api";
import { setLocale } from "../../i18n/i18n.js";
import "./event-roles-view.js";
import { eventRoleCandidates, eventRoleRefusalMessage, type EventRolesView } from "./event-roles-view.js";

const event = {
  id: "evt-1",
  eventName: "HEMA Open 2026",
  tournaments: [
    { id: "trn-1", eventId: "evt-1", name: "Open Longsword" },
    { id: "trn-2", eventId: "evt-1", name: "Women's Sabre" },
  ],
} as unknown as ApiEvent;

function role(id: string, roleName: ApiEventRole["role"], user: string, tournament: ApiEventRole["tournament"] = null): ApiEventRole {
  return {
    id,
    eventId: "evt-1",
    role: roleName,
    user: { id: `u-${user.toLowerCase()}`, name: user, username: user.toLowerCase() },
    tournament,
    addedBy: { id: "admin", name: "Admin" },
    createdAt: "2026-12-20T10:00:00.000Z",
  };
}

const roles: ApiEventRole[] = [
  role("r1", "HEAD_REFEREE", "Anna", { id: "trn-1", name: "Open Longsword" }),
  role("r2", "HEAD_REFEREE", "Bram"),
  role("r3", "GEAR_CHECKER", "Anna"),
];

const candidates = [
  { id: "u-anna", name: "Anna", username: "anna", isEventAdmin: false },
  { id: "u-bram", name: "Bram", username: "bram", isEventAdmin: true },
];

let view: EventRolesView;
const $ = <T extends Element = HTMLElement>(selector: string) => view.shadowRoot!.querySelector<T>(selector);
const $$ = <T extends Element = HTMLElement>(selector: string) => [...view.shadowRoot!.querySelectorAll<T>(selector)];

function collect(name: string): unknown[] {
  const details: unknown[] = [];
  view.addEventListener(name, (e) => details.push((e as CustomEvent).detail));
  return details;
}

function change(element: HTMLSelectElement, value: string): void {
  element.value = value;
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

beforeEach(() => {
  setLocale("en");
  view = document.createElement("event-roles-view") as EventRolesView;
  view.data = { event, roles, candidates, canEdit: true };
  document.body.appendChild(view);
});

afterEach(() => {
  view.remove();
  setLocale("en");
});

describe("event-roles-view", () => {
  it("lists every role with its description and holders, the head referee with tournament or whole event", () => {
    expect($$(".role-group").map((group) => group.dataset.role)).toEqual([
      "HEAD_REFEREE",
      "VOLUNTEER_COORDINATOR",
      "DIRECTOR",
      "CHECK_IN_DESK",
      "GEAR_CHECKER",
    ]);
    const head = $(".role-group[data-role='HEAD_REFEREE']")!;
    expect(head.querySelector("h2")!.textContent).toContain("Head referee");
    expect(head.querySelector(".role-description")!.textContent).toContain("disqualifies");
    expect(head.querySelector("[data-role-id='r1']")!.textContent).toContain("Open Longsword");
    expect(head.querySelector("[data-role-id='r2']")!.textContent).toContain("Whole event");
    expect($(".role-group[data-role='DIRECTOR'] .empty-state")!.textContent).toContain("Nobody has this role yet.");
    expect($(".role-group[data-role='GEAR_CHECKER']")!.textContent).toContain("Anna");
  });

  it("dispatches event-role-remove for a holder", () => {
    const removals = collect("event-role-remove");
    $<HTMLButtonElement>("[data-role-id='r3'] button[data-action='remove']")!.click();
    expect(removals).toEqual([{ id: "r3" }]);
  });

  it("adds a head referee for one tournament", () => {
    const adds = collect("event-role-add");
    $<HTMLButtonElement>("button[data-action='show-add']")!.click();
    const form = $<HTMLFormElement>("form[data-form='add-role']")!;
    expect([...form.querySelectorAll<HTMLOptionElement>("select[name='userId'] option")].map((option) => option.textContent)).toEqual([
      "Choose a person",
      "Anna",
      "Bram (event admin)",
    ]);
    change(form.querySelector<HTMLSelectElement>("select[name='userId']")!, "u-bram");
    const tournament = $<HTMLSelectElement>("form[data-form='add-role'] select[name='tournamentId']")!;
    expect(tournament.value).toBe("");
    expect(tournament.options[0]!.textContent).toBe("Whole event");
    change(tournament, "trn-2");
    $<HTMLFormElement>("form[data-form='add-role']")!.requestSubmit();
    expect(adds).toEqual([{ userId: "u-bram", role: "HEAD_REFEREE", tournamentId: "trn-2" }]);
  });

  it("offers the tournament only for a head referee and sends no tournament for other roles", () => {
    const adds = collect("event-role-add");
    $<HTMLButtonElement>("button[data-action='show-add']")!.click();
    change($<HTMLSelectElement>("form[data-form='add-role'] select[name='tournamentId']")!, "trn-1");
    change($<HTMLSelectElement>("form[data-form='add-role'] select[name='userId']")!, "u-anna");
    change($<HTMLSelectElement>("form[data-form='add-role'] select[name='role']")!, "CHECK_IN_DESK");
    expect($("form[data-form='add-role'] select[name='tournamentId']")).toBeNull();
    expect($<HTMLSelectElement>("form[data-form='add-role'] select[name='userId']")!.value).toBe("u-anna");
    $<HTMLFormElement>("form[data-form='add-role']")!.requestSubmit();
    expect(adds).toEqual([{ userId: "u-anna", role: "CHECK_IN_DESK", tournamentId: null }]);
  });

  it("keeps the form open after a refusal and closes it after the next data", () => {
    collect("event-role-add");
    $<HTMLButtonElement>("button[data-action='show-add']")!.click();
    change($<HTMLSelectElement>("form[data-form='add-role'] select[name='userId']")!, "u-anna");
    $<HTMLFormElement>("form[data-form='add-role']")!.requestSubmit();
    view.error = "This person already has this role.";
    expect($("[role='alert']")!.textContent).toContain("already has this role");
    expect($<HTMLSelectElement>("form[data-form='add-role'] select[name='userId']")!.value).toBe("u-anna");
    $<HTMLFormElement>("form[data-form='add-role']")!.requestSubmit();
    view.data = { event, roles, candidates, canEdit: true };
    expect($("form[data-form='add-role']")).toBeNull();
  });

  it("shows no add or remove controls without the right to edit", () => {
    view.data = { event, roles, candidates, canEdit: false };
    expect($("button[data-action='show-add']")).toBeNull();
    expect($("button[data-action='remove']")).toBeNull();
    expect($(".roles-note")!.textContent).toContain("Only event admins");
  });

  it("speaks Dutch", () => {
    setLocale("nl");
    expect($(".role-group[data-role='HEAD_REFEREE'] h2")!.textContent).toContain("Hoofdscheidsrechter");
  });
});

describe("eventRoleCandidates", () => {
  const participant = (id: string, name: string, status: ApiEventParticipant["status"]) =>
    ({ id, status, user: { id: `u-${id}`, name, username: name.toLowerCase(), clubId: null } }) as unknown as ApiEventParticipant;
  const admin = (id: string, name: string) =>
    ({ userId: id, addedByUserId: null, createdAt: "", user: { id, name, username: name.toLowerCase() } }) as ApiEventAdmin;

  it("takes participants that have not withdrawn and the event admins, once each, sorted by name", () => {
    const result = eventRoleCandidates(
      [participant("p1", "Cas", "CONFIRMED"), participant("p2", "Dirk", "WITHDRAWN"), participant("p3", "Anna", "REGISTERED")],
      [admin("u-p1", "Cas"), admin("u-x", "Bea")],
    );
    expect(result).toEqual([
      { id: "u-p3", name: "Anna", username: "anna", isEventAdmin: false },
      { id: "u-x", name: "Bea", username: "bea", isEventAdmin: true },
      { id: "u-p1", name: "Cas", username: "cas", isEventAdmin: true },
    ]);
  });
});

describe("eventRoleRefusalMessage", () => {
  const refusal = (reason: string) => new ApiError("raw", 409, undefined, { error: "raw", reason });

  it("explains the role refusals and the read-only event", () => {
    expect(eventRoleRefusalMessage(refusal("ROLE_EXISTS"))).toBe("This person already has this role.");
    expect(eventRoleRefusalMessage(refusal("NOT_IN_EVENT"))).toContain("Only participants");
    expect(eventRoleRefusalMessage(refusal("EVENT_READ_ONLY"))).toContain("read-only");
    expect(eventRoleRefusalMessage(new Error("Network down"))).toBe("Network down");
  });
});
