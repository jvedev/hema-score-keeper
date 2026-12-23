import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiEventParticipant, ApiMinimumOfficials, ApiPoolNotices } from "@hema/event-admin-api";
import { installListPlannerEventsMock } from "../../../test/mocks/list-planner-events.mock.mjs";
import { installLoadPlannerScheduleMock } from "../../../test/mocks/load-planner-schedule.mock.mjs";
import "./event-planner-view";

describe("event-planner-view", () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = window.location.href;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    window.history.replaceState({}, "", originalUrl);
    document.body.replaceChildren();
  });

  it("shows multiple stage phases for the same ring and time slot", async () => {
    installPlannerFetchMock(true);
    window.history.replaceState({}, "", "/planning?eventId=event-1");
    const element = document.createElement("event-planner-view");
    document.body.appendChild(element);

    await expect.poll(() => element.shadowRoot?.querySelector(".slot-label")?.textContent).toBe("Instructie");
    expect(element.shadowRoot?.querySelectorAll(
      '.schedule-cell[data-arena-id="arena-1"][data-time-slot-id="slot-1"] .phase-card',
    )).toHaveLength(2);
  });

  it("keeps the check-in slot first: not draggable, not deletable and closed to stages", async () => {
    installPlannerFetchMock(true, { checkInSlot: true });
    window.history.replaceState({}, "", "/planning?eventId=event-1");
    const element = document.createElement("event-planner-view");
    document.body.appendChild(element);
    await expect.poll(() => element.shadowRoot?.querySelector('.slot-header[data-slot-id="slot-check-in"]')).not.toBeNull();
    const header = element.shadowRoot!.querySelector<HTMLElement>('.slot-header[data-slot-id="slot-check-in"]')!;
    expect(header.getAttribute("draggable")).toBe("false");
    element.shadowRoot!.querySelector<HTMLButtonElement>('[data-click-action="toggle-slot-details"]')?.click();
    await expect.poll(() => element.shadowRoot?.querySelector('.slot-header[data-slot-id="slot-check-in"] .slot-details')).not.toBeNull();
    expect(element.shadowRoot!.querySelector('[data-click-action="delete-slot"][data-id="slot-check-in"]')).toBeNull();
    expect(element.shadowRoot!.querySelector('[data-click-action="delete-slot"][data-id="slot-1"]')).not.toBeNull();
    const cell = element.shadowRoot!.querySelector<HTMLElement>('.schedule-cell[data-time-slot-id="slot-check-in"]')!;
    expect(cell.dataset.break).toBe("true");
    expect(cell.textContent).toContain("Check-in");
  });

  it("leaves out its own link and Event selector inside the Event-admin shell", async () => {
    installPlannerFetchMock(true);
    const element = document.createElement("event-planner-view");
    element.setAttribute("event-id", "event-1");
    document.body.appendChild(element);
    await expect.poll(() => element.shadowRoot?.querySelector(".slot-label")?.textContent).toBe("Instructie");
    expect(element.shadowRoot!.querySelector(".planner-header h1")!.textContent).toBe("Planning");
    expect(element.shadowRoot!.querySelector('select[name="eventId"]')).toBeNull();
    expect(element.shadowRoot!.querySelector(".planner-header a")).toBeNull();
    expect(element.shadowRoot!.querySelector('[data-click-action="open-suggestions"]')!.textContent).toContain("Suggest a schedule");
    element.remove();
  });

  it("keeps the Event selector when used on its own", async () => {
    installPlannerFetchMock(true);
    window.history.replaceState({}, "", "/planning?eventId=event-1");
    const element = document.createElement("event-planner-view");
    document.body.appendChild(element);
    await expect.poll(() => element.shadowRoot?.querySelector(".slot-label")?.textContent).toBe("Instructie");
    expect(element.shadowRoot!.querySelector('select[name="eventId"]')).not.toBeNull();
    element.remove();
  });

  it("shows volunteer skills and wishes on hover", async () => {
    const { eventsMock, scheduleMock } = installPlannerFetchMock();

    window.history.replaceState({}, "", "/planning?eventId=event-1");
    const element = document.createElement("event-planner-view");
    document.body.appendChild(element);

    await expect.poll(() => element.shadowRoot?.querySelector(".slot-label")?.textContent).toBe("Instructie");

    expect(element.shadowRoot?.textContent).toContain("Test event");
    expect(element.shadowRoot?.textContent).toContain("09:00 - 10:00");

    element.shadowRoot?.querySelector('[data-mode="volunteers"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));

    await expect.poll(() => element.shadowRoot?.querySelector('[data-volunteer-hover-key="source:user-1"]')?.textContent ?? "").toContain("judge-01");
    const sourceVolunteer = element.shadowRoot?.querySelector('[data-volunteer-hover-key="source:user-1"]');
    sourceVolunteer?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, composed: true }));

    await expect.poll(() => element.shadowRoot?.querySelector('[data-volunteer-hover-key="source:user-1"] .volunteer-tooltip')?.textContent ?? "")
      .toContain("Wensen");
    const sourceTooltip = element.shadowRoot?.querySelector('[data-volunteer-hover-key="source:user-1"] .volunteer-tooltip')?.textContent ?? "";
    expect(sourceTooltip).toContain("judge-01");
    expect(sourceTooltip).toContain("Skills");
    expect(sourceTooltip).toContain("Judge");
    expect(sourceTooltip).toContain("Jury");
    expect(sourceTooltip).toContain("Table");
    sourceVolunteer?.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, composed: true, relatedTarget: element.shadowRoot }));
    const hiddenSourceTooltip = element.shadowRoot?.querySelector('[data-volunteer-hover-key="source:user-1"] .volunteer-tooltip');
    expect(hiddenSourceTooltip ? window.getComputedStyle(hiddenSourceTooltip).display : "").toBe("none");

    await expect.poll(() => element.shadowRoot?.querySelector('[data-volunteer-hover-key="assignment:assignment-1"]')?.textContent ?? "").toContain("jury-02");
    const assignmentVolunteer = element.shadowRoot?.querySelector('[data-volunteer-hover-key="assignment:assignment-1"]');
    assignmentVolunteer?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, composed: true }));

    await expect.poll(() => element.shadowRoot?.querySelector('[data-volunteer-hover-key="assignment:assignment-1"] .volunteer-tooltip')?.textContent ?? "")
      .toContain("Wensen");
    const assignmentTooltip = element.shadowRoot?.querySelector('[data-volunteer-hover-key="assignment:assignment-1"] .volunteer-tooltip')?.textContent ?? "";
    expect(assignmentTooltip).toContain("jury-02");
    expect(assignmentTooltip).toContain("Skills");
    expect(assignmentTooltip).toContain("Judge");
    expect(assignmentTooltip).toContain("Table");
    expect(assignmentTooltip).not.toContain("Jury");
    assignmentVolunteer?.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, composed: true, relatedTarget: element.shadowRoot }));
    const hiddenAssignmentTooltip = element.shadowRoot?.querySelector('[data-volunteer-hover-key="assignment:assignment-1"] .volunteer-tooltip');
    expect(hiddenAssignmentTooltip ? window.getComputedStyle(hiddenAssignmentTooltip).display : "").toBe("none");

    expect(eventsMock.calls).toHaveLength(1);
    expect(scheduleMock.calls).toHaveLength(1);
  });

  it("opens the suggestions popup with event-wide pool estimates", async () => {
    const { eventsMock, scheduleMock } = installPlannerFetchMock();

    window.history.replaceState({}, "", "/planning?eventId=event-1");
    const element = document.createElement("event-planner-view");
    document.body.appendChild(element);

    await expect.poll(() => element.shadowRoot?.querySelector(".slot-label")?.textContent).toBe("Instructie");

    const suggestionsButton = await waitForElement<HTMLButtonElement>(element.shadowRoot as ShadowRoot, 'button[data-click-action="open-suggestions"]');
    suggestionsButton.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await flush();

    const modal = await waitForElement<HTMLElement>(element.shadowRoot as ShadowRoot, ".modal-card");
    expect(modal.textContent).toContain("Pool and elimination suggestions");
    expect(modal.textContent).toContain("Longest slot 50 min");
    expect(modal.textContent).toContain("Open");
    expect(modal.textContent).toContain("Pool sizes 5, 5, 5, 4");
    expect(modal.textContent).toContain("Pool slot lengths 50 min");
    expect(modal.textContent).toContain("Elimination length 15 min");
    expect(modal.textContent).toContain("Second");
    expect(modal.textContent).toContain("Pool sizes 4, 4, 4");
    expect(modal.textContent).toContain("Pool slot lengths 30 min");

    expect(eventsMock.calls).toHaveLength(1);
    expect(scheduleMock.calls).toHaveLength(1);
  });

  it("hides volunteer tooltips while dragging", async () => {
    const { eventsMock, scheduleMock } = installPlannerFetchMock();

    window.history.replaceState({}, "", "/planning?eventId=event-1");
    const element = document.createElement("event-planner-view");
    document.body.appendChild(element);

    await expect.poll(() => element.shadowRoot?.querySelector(".slot-label")?.textContent).toBe("Instructie");
    element.shadowRoot?.querySelector('[data-mode="volunteers"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));

    element.setAttribute("data-dragging", "true");
    await expect.poll(() => element.shadowRoot?.querySelector('[data-volunteer-hover-key="assignment:assignment-1"]')?.textContent ?? "").toContain("jury-02");
    const assignmentVolunteer = element.shadowRoot?.querySelector('[data-volunteer-hover-key="assignment:assignment-1"]');
    assignmentVolunteer?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, composed: true }));

    const tooltip = element.shadowRoot?.querySelector('[data-volunteer-hover-key="assignment:assignment-1"] .volunteer-tooltip');
    expect(tooltip).not.toBeNull();
    expect(tooltip ? window.getComputedStyle(tooltip).display : "").toBe("none");
    element.removeAttribute("data-dragging");

    expect(eventsMock.calls).toHaveLength(1);
    expect(scheduleMock.calls).toHaveLength(1);
  });

  it("marks fighter drop targets as valid or invalid while dragging", async () => {
    const { eventsMock, scheduleMock } = installPlannerFetchMock();

    window.history.replaceState({}, "", "/planning?eventId=event-1");
    const element = document.createElement("event-planner-view");
    document.body.appendChild(element);

    await expect.poll(() => element.shadowRoot?.querySelector(".slot-label")?.textContent).toBe("Instructie");

    element.shadowRoot?.querySelector('[data-mode="fighters"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    expect(element.shadowRoot?.textContent).not.toContain("Finals");
    expect(element.shadowRoot?.querySelector('.fighter-source[data-user-id="fighter-1-3"]')).not.toBeNull();
    expect(element.shadowRoot?.querySelector('.fighter-source[data-user-id="fighter-1-1"]')).toBeNull();
    expect(element.shadowRoot?.querySelector('.fighter-source[data-user-id="fighter-1-2"]')).toBeNull();
    const source = await waitForElement<HTMLButtonElement>(element.shadowRoot as ShadowRoot, '.fighter-source[data-user-id="fighter-1-5"]');
    source.dispatchEvent(createDragEvent("dragstart"));

    const validDropzone = await waitForElement<HTMLElement>(element.shadowRoot as ShadowRoot, '[data-assignment-phase-id="phase-1"][data-role="FIGHTER"]');
    const invalidDropzone = await waitForElement<HTMLElement>(element.shadowRoot as ShadowRoot, '[data-assignment-phase-id="phase-2"][data-role="FIGHTER"]');
    expect(validDropzone.dataset.dropPossible).toBe("true");
    expect(validDropzone.querySelectorAll(".fighter-assignment-slot").length).toBe(6);
    const filledSlots = Array.from(validDropzone.querySelectorAll(".fighter-assignment-slot-filled")).map((slot) => slot.textContent ?? "");
    expect(filledSlots.join(" ")).toContain("fighter-1-1");
    expect(filledSlots.join(" ")).toContain("fighter-1-2");
    expect(validDropzone.querySelectorAll(".fighter-assignment-slot-empty").length).toBe(4);
    expect(invalidDropzone.dataset.dropPossible).toBe("false");
    expect(invalidDropzone.querySelector(".assignment-dropzone-hint")?.textContent).toBe("This contender belongs to a different tournament.");

    source.dispatchEvent(createDragEvent("dragend"));
    expect(validDropzone.dataset.dropPossible).toBeUndefined();
    expect(invalidDropzone.dataset.dropPossible).toBeUndefined();
    expect(eventsMock.calls).toHaveLength(1);
    expect(scheduleMock.calls).toHaveLength(1);
  });

  it("randomly assigns fighters into pool slots and keeps official-assigned fighters visible", async () => {
    const { eventsMock, scheduleMock, assignmentCalls } = installPlannerFetchMock();

    window.history.replaceState({}, "", "/planning?eventId=event-1");
    const element = document.createElement("event-planner-view");
    document.body.appendChild(element);

    await expect.poll(() => element.shadowRoot?.querySelector(".slot-label")?.textContent).toBe("Instructie");
    element.shadowRoot?.querySelector('[data-mode="fighters"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));

    const randomAssignButton = await waitForElement<HTMLButtonElement>(element.shadowRoot as ShadowRoot, 'button[data-click-action="random-assign-fighters"]');
    randomAssignButton.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));

    await expect.poll(() => element.shadowRoot?.querySelectorAll('[data-assignment-phase-id="phase-1"][data-role="FIGHTER"] .fighter-assignment-slot-filled').length).toBe(6);
    await expect.poll(() => element.shadowRoot?.querySelectorAll('[data-assignment-phase-id="phase-2"][data-role="FIGHTER"] .fighter-assignment-slot-filled').length).toBe(6);
    expect(element.shadowRoot?.querySelector('.fighter-source[data-user-id="fighter-1-3"]')).not.toBeNull();
    expect(assignmentCalls.length).toBeGreaterThan(0);
    expect(eventsMock.calls).toHaveLength(2);
    expect(scheduleMock.calls).toHaveLength(1);
  });

  it("leaves withdrawn fighters out of the fighter list and random pool assignment", async () => {
    const { assignmentCalls } = installPlannerFetchMock(false, { withdrawnUserIds: ["fighter-1-4"] });
    window.history.replaceState({}, "", "/planning?eventId=event-1");
    const element = document.createElement("event-planner-view");
    document.body.appendChild(element);
    await expect.poll(() => element.shadowRoot?.querySelector(".slot-label")?.textContent).toBe("Instructie");
    element.shadowRoot?.querySelector('[data-mode="fighters"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await waitForElement(element.shadowRoot as ShadowRoot, '.fighter-source[data-user-id="fighter-1-5"]');
    expect(element.shadowRoot?.querySelector('.fighter-source[data-user-id="fighter-1-4"]')).toBeNull();

    element.shadowRoot!.querySelector<HTMLButtonElement>('button[data-click-action="random-assign-fighters"]')!.click();
    await expect.poll(() => assignmentCalls.filter((call) => call.scheduledPhaseId === "phase-1").length).toBe(4);
    const phaseOne = assignmentCalls.filter((call) => call.scheduledPhaseId === "phase-1").map((call) => call.userId);
    expect(phaseOne).not.toContain("fighter-1-4");
    expect(phaseOne).toContain("fighter-1-8");
  });

  it("assigns only checked-in fighters from check-in on, marks the others, and can switch that off", async () => {
    // fighter-1-1 and fighter-1-2 are already in pool 1; fighter-1-3 officiates in the same time slot.
    const checkedIn = ["fighter-1-1", "fighter-1-2", "fighter-1-5", "fighter-1-6", "fighter-2-1"];
    const { assignmentCalls } = installPlannerFetchMock(false, { eventStatus: "CHECK_IN", checkedInUserIds: checkedIn });
    window.history.replaceState({}, "", "/planning?eventId=event-1");
    const element = document.createElement("event-planner-view");
    document.body.appendChild(element);
    await expect.poll(() => element.shadowRoot?.querySelector(".slot-label")?.textContent).toBe("Instructie");
    element.shadowRoot?.querySelector('[data-mode="fighters"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    const onlyCheckedIn = await waitForElement<HTMLInputElement>(element.shadowRoot as ShadowRoot, 'input[data-filter="checked-in-only"]');
    expect(onlyCheckedIn.checked).toBe(true);
    expect(element.shadowRoot!.querySelector('.fighter-source[data-user-id="fighter-1-7"] .not-checked-in-marker')?.textContent).toBe("Not checked in");
    expect(element.shadowRoot!.querySelector('.fighter-source[data-user-id="fighter-1-5"] .not-checked-in-marker')).toBeNull();

    element.shadowRoot!.querySelector<HTMLButtonElement>('button[data-click-action="random-assign-fighters"]')!.click();
    await expect.poll(() => assignmentCalls.length).toBe(3);
    expect(assignmentCalls.map((call) => call.userId).sort()).toEqual(["fighter-1-5", "fighter-1-6", "fighter-2-1"]);
    await expect.poll(() => element.shadowRoot!.querySelectorAll(".fighter-assignment-slot-filled").length).toBe(5);
    expect(element.shadowRoot!.querySelectorAll(".fighter-assignment-slot-filled .not-checked-in-marker")).toHaveLength(0);

    const toggle = element.shadowRoot!.querySelector<HTMLInputElement>('input[data-filter="checked-in-only"]')!;
    toggle.checked = false;
    toggle.dispatchEvent(new Event("change", { bubbles: true }));
    element.shadowRoot!.querySelector<HTMLButtonElement>('button[data-click-action="random-assign-fighters"]')!.click();
    await expect.poll(() => assignmentCalls.length).toBeGreaterThan(3);
    await expect.poll(() => element.shadowRoot!.querySelectorAll(".fighter-assignment-slot-filled .not-checked-in-marker").length).toBeGreaterThan(0);
  });

  it("still offers someone who is placed in one tournament for their other tournament", async () => {
    installPlannerFetchMock(false, { alsoInSecondTournament: ["fighter-1-1"] });
    window.history.replaceState({}, "", "/planning?eventId=event-1");
    const element = document.createElement("event-planner-view");
    document.body.appendChild(element);
    await expect.poll(() => element.shadowRoot?.querySelector(".slot-label")?.textContent).toBe("Instructie");
    element.shadowRoot?.querySelector('[data-mode="fighters"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await waitForElement(element.shadowRoot as ShadowRoot, '.fighter-source[data-user-id="fighter-1-1"][data-tournament-id="tournament-2"]');
    expect(element.shadowRoot!.querySelector('.fighter-source[data-user-id="fighter-1-1"][data-tournament-id="tournament-1"]')).toBeNull();
  });

  it("leaves the checked-in filter off and shows no markers before check-in, and shows the pool notice", async () => {
    installPlannerFetchMock(false, {
      poolNotices: { tournaments: [{ tournamentId: "tournament-1", tournamentName: "Open", fighters: [{ participantId: "p", userId: "u", name: "Late Fighter" }] }] },
    });
    window.history.replaceState({}, "", "/planning?eventId=event-1");
    const element = document.createElement("event-planner-view");
    document.body.appendChild(element);
    await expect.poll(() => element.shadowRoot?.querySelector(".slot-label")?.textContent).toBe("Instructie");
    expect(element.shadowRoot!.querySelector(".planner-pool-notice")?.textContent).toContain("New fighters are not in a pool yet: Late Fighter (Open). Re-assign the pools?");
    element.shadowRoot?.querySelector('[data-mode="fighters"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    const onlyCheckedIn = await waitForElement<HTMLInputElement>(element.shadowRoot as ShadowRoot, 'input[data-filter="checked-in-only"]');
    expect(onlyCheckedIn.checked).toBe(false);
    expect(element.shadowRoot!.querySelector(".not-checked-in-marker")).toBeNull();
  });

  it("lists volunteering participants who have not withdrawn, with self and assessed levels", async () => {
    const { participantCalls } = installPlannerFetchMock(false, {
      participants: [
        ...defaultParticipants(),
        plannerParticipant("user-9", "fights-only", { isVolunteer: false }),
        plannerParticipant("user-10", "gone", { status: "WITHDRAWN", preferences: { JUDGE: true, JURY: true, TABLE: true, OTHER: true } }),
        plannerParticipant("user-11", "assessed-one", {
          skills: {
            JUDGE: { self: 2, assessed: { level: 4, by: null, at: "2026-12-01T00:00:00.000Z" }, suggestion: null },
            JURY: { self: null, assessed: null, suggestion: null },
          },
        }),
      ],
    });
    window.history.replaceState({}, "", "/planning?eventId=event-1");
    const element = document.createElement("event-planner-view");
    document.body.appendChild(element);
    await expect.poll(() => element.shadowRoot?.querySelector(".slot-label")?.textContent).toBe("Instructie");
    element.shadowRoot?.querySelector('[data-mode="volunteers"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));

    await waitForElement(element.shadowRoot as ShadowRoot, '.volunteer-source[data-user-id="user-11"]');
    expect(element.shadowRoot?.querySelector('.volunteer-source[data-user-id="user-9"]')).toBeNull();
    expect(element.shadowRoot?.querySelector('.volunteer-source[data-user-id="user-10"]')).toBeNull();
    const assessed = element.shadowRoot!.querySelector('.volunteer-source[data-user-id="user-11"] .volunteer-skills')!.textContent ?? "";
    expect(assessed).toContain("self 2");
    expect(assessed).toContain("assessed 4");
    expect(participantCalls).toEqual(["/api/v1/events/event-1/participants"]);
  });

  it("renames a fighter or volunteer on double-click through their event participant", async () => {
    const { participantCalls, patchCalls } = installPlannerFetchMock();
    window.history.replaceState({}, "", "/planning?eventId=event-1");
    const element = document.createElement("event-planner-view");
    document.body.appendChild(element);
    await expect.poll(() => element.shadowRoot?.querySelector(".slot-label")?.textContent).toBe("Instructie");
    const prompt = vi.spyOn(window, "prompt").mockReturnValueOnce("Judge Renamed").mockReturnValueOnce("Fighter Renamed");

    element.shadowRoot?.querySelector('[data-mode="volunteers"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    const volunteer = await waitForElement<HTMLElement>(element.shadowRoot as ShadowRoot, '.volunteer-source[data-user-id="user-1"]');
    volunteer.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, composed: true }));
    await expect.poll(() => patchCalls.length).toBe(1);
    expect(patchCalls[0]).toEqual({ path: "/api/v1/event-participants/event-participant-user-1", body: { name: "Judge Renamed" } });
    expect(prompt).toHaveBeenNthCalledWith(1, "Participant name", "judge-01");

    element.shadowRoot?.querySelector('[data-mode="fighters"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    const fighter = await waitForElement<HTMLElement>(element.shadowRoot as ShadowRoot, '.fighter-source[data-user-id="fighter-1-5"]');
    fighter.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, composed: true }));
    await expect.poll(() => patchCalls.length).toBe(2);
    expect(patchCalls[1]).toEqual({ path: "/api/v1/event-participants/event-participant-1-5", body: { name: "Fighter Renamed" } });
    // Each rename reloads the planner, participants included.
    await expect.poll(() => participantCalls.length).toBeGreaterThanOrEqual(3);
    prompt.mockRestore();
  });

  it("starts the auto-assign counts at the Event's minimum officials", async () => {
    installPlannerFetchMock(false, { minimumOfficials: { JUDGE: 2, JURY: 3, TABLE: 2, FACILITATOR: 0 } });
    window.history.replaceState({}, "", "/planning?eventId=event-1");
    const element = document.createElement("event-planner-view");
    document.body.appendChild(element);
    await expect.poll(() => element.shadowRoot?.querySelector(".slot-label")?.textContent).toBe("Instructie");
    element.shadowRoot?.querySelector('[data-mode="volunteers"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    const value = (role: string) => element.shadowRoot!.querySelector<HTMLInputElement>(`input[data-auto-count="${role}"]`)!.value;
    await expect.poll(() => value("judge")).toBe("2");
    expect(value("jury")).toBe("3");
    expect(value("table")).toBe("2");
    expect(value("facilitator")).toBe("0");
  });

  it("auto-assigns the best volunteer by preference and level, never a withdrawn one", async () => {
    const { assignmentCalls } = installPlannerFetchMock(false, {
      minimumOfficials: { JUDGE: 1, JURY: 0, TABLE: 0, FACILITATOR: 0 },
      participants: [
        ...defaultParticipants(),
        plannerParticipant("user-10", "gone", {
          status: "WITHDRAWN",
          preferences: { JUDGE: true, JURY: true, TABLE: true, OTHER: true },
          skills: { JUDGE: { self: 5, assessed: null, suggestion: null }, JURY: { self: null, assessed: null, suggestion: null } },
        }),
      ],
    });
    window.history.replaceState({}, "", "/planning?eventId=event-1");
    const element = document.createElement("event-planner-view");
    document.body.appendChild(element);
    await expect.poll(() => element.shadowRoot?.querySelector(".slot-label")?.textContent).toBe("Instructie");
    element.shadowRoot?.querySelector('[data-mode="volunteers"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    const button = await waitForElement<HTMLButtonElement>(element.shadowRoot as ShadowRoot, 'button[data-click-action="auto-assign-volunteers"]');
    button.click();
    await expect.poll(() => assignmentCalls.length).toBeGreaterThan(0);
    await expect.poll(() => element.shadowRoot!.querySelector<HTMLButtonElement>('button[data-click-action="auto-assign-volunteers"]')?.textContent?.trim()).toBe("Auto-assign volunteers");
    // jury-02 already judges phase-1 in this time slot, so judge-01 is the only free volunteer left for it.
    expect(assignmentCalls).toEqual([{ scheduledPhaseId: "phase-1", userId: "user-1", role: "JUDGE" }]);
  });

  it("can assign a volunteer who already has a scheduled fighter assignment in their tournament", async () => {
    const { assignmentCalls } = installPlannerFetchMock(false, {
      minimumOfficials: { JUDGE: 1, JURY: 0, TABLE: 0, FACILITATOR: 0 },
      preassignedFighterUserId: "user-1",
      participants: [
        plannerParticipant("user-1", "judge-01", {
          entries: [{ id: "entry-1", tournamentId: "tournament-1", seed: 1 }],
          preferences: { JUDGE: true, JURY: true, TABLE: true, OTHER: false },
        }),
        plannerParticipant("user-2", "jury-02", { isVolunteer: false }),
      ],
    });
    window.history.replaceState({}, "", "/planning?eventId=event-1");
    const element = document.createElement("event-planner-view");
    document.body.appendChild(element);
    await expect.poll(() => element.shadowRoot?.querySelector(".slot-label")?.textContent).toBe("Instructie");
    element.shadowRoot?.querySelector('[data-mode="volunteers"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    const button = await waitForElement<HTMLButtonElement>(element.shadowRoot as ShadowRoot, 'button[data-click-action="auto-assign-volunteers"]');
    button.click();

    await expect.poll(() => assignmentCalls.length).toBe(1);
    expect(assignmentCalls).toEqual([{ scheduledPhaseId: "phase-1", userId: "user-1", role: "JUDGE" }]);
  });
});

interface PlannerMockOptions {
  checkInSlot?: boolean;
  /** Fighters whose event participant has withdrawn. */
  withdrawnUserIds?: string[];
  /** A fighter already scheduled in the finals slot. */
  preassignedFighterUserId?: string;
  /** The Event's participants; defaults to two volunteers (judge-01, jury-02). */
  participants?: ApiEventParticipant[];
  minimumOfficials?: ApiMinimumOfficials;
  /** The Event's lifecycle status (default PLANNED). */
  eventStatus?: string;
  /** Fighters who have checked in at the desk. */
  checkedInUserIds?: string[];
  /** People who are entered in the second tournament too. */
  alsoInSecondTournament?: string[];
  poolNotices?: ApiPoolNotices;
}

function plannerParticipant(userId: string, username: string, overrides: Partial<ApiEventParticipant> = {}): ApiEventParticipant {
  return {
    id: `event-participant-${userId}`,
    eventId: "event-1",
    userId,
    user: { id: userId, name: username, username, clubId: null },
    status: "CONFIRMED",
    isVolunteer: true,
    preferences: { JUDGE: false, JURY: false, TABLE: false, OTHER: false },
    entries: [],
    skills: {
      JUDGE: { self: null, assessed: null, suggestion: null },
      JURY: { self: null, assessed: null, suggestion: null },
    },
    withdrawnAt: null,
    withdrawnBy: null,
    checkedInAt: null,
    ...overrides,
  };
}

const defaultParticipants = (): ApiEventParticipant[] => [
  plannerParticipant("user-1", "judge-01", {
    preferences: { JUDGE: true, JURY: true, TABLE: true, OTHER: false },
    skills: {
      JUDGE: { self: 3, assessed: null, suggestion: null },
      JURY: { self: 4, assessed: null, suggestion: null },
    },
  }),
  plannerParticipant("user-2", "jury-02", {
    preferences: { JUDGE: true, JURY: false, TABLE: true, OTHER: false },
    skills: {
      JUDGE: { self: 2, assessed: null, suggestion: null },
      JURY: { self: null, assessed: null, suggestion: null },
    },
  }),
];

function installPlannerFetchMock(includeSharedRingSlotPhases = false, options: PlannerMockOptions = {}) {
  const eventsMock = installListPlannerEventsMock();
  const listEventsFetch = globalThis.fetch;
  eventsMock.restore();
  const scheduleMock = installLoadPlannerScheduleMock();
  const loadScheduleFetch = globalThis.fetch;
  scheduleMock.restore();
  let scheduleState: any;
  const assignmentCalls: Array<{ scheduledPhaseId: string; userId: string; role: string }> = [];

  const participants = options.participants ?? defaultParticipants();
  const participantCalls: string[] = [];
  const patchCalls: Array<{ path: string; body: unknown }> = [];

  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const requestUrl = new URL(request.url);
    if (request.method === "PATCH" && requestUrl.pathname.startsWith("/api/v1/event-participants/")) {
      patchCalls.push({ path: requestUrl.pathname, body: await request.json() });
      return new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (request.method === "GET" && requestUrl.pathname.endsWith("/events/event-1/pool-notices")) {
      return new Response(JSON.stringify(options.poolNotices ?? { tournaments: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (request.method === "GET" && requestUrl.pathname.endsWith("/events/event-1/participants")) {
      participantCalls.push(requestUrl.pathname);
      return new Response(JSON.stringify(participants), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (request.method === "GET" && requestUrl.pathname.endsWith("/schedule")) {
      if (scheduleState) {
        return new Response(JSON.stringify(scheduleState), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      const response = await loadScheduleFetch(request);
      const data = await response.json();
      data.event.minimumOfficials = options.minimumOfficials ?? { JUDGE: 1, JURY: 1, TABLE: 2, FACILITATOR: 1 };
      data.event.status = options.eventStatus ?? "PLANNED";
      data.event.tournaments = [
        {
          id: "tournament-1",
          eventId: "event-1",
          name: "Open",
          color: "#ffcc00",
          order: 0,
          ruleset: {
            id: "ruleset-1",
            eventId: "event-1",
            name: "Round robin",
            version: 1,
            definition: {
              weaponClass: "Longsword",
              matchParameters: {
                maxDurationSeconds: 180,
                stopOnTimeOut: true,
                maxPointsCap: 10,
                pointSpreadVictory: 5,
                scores: [1, 2, 3, 4],
                maxDoubles: 3,
                allowAfterBlow: true,
                countDoubles: true,
                useNetScore: true,
                penalties: [],
              },
            },
          },
          stages: [
            {
              id: "stage-1",
              tournamentId: "tournament-1",
              type: "POOL",
              name: "Pool",
              ruleset: {
                id: "ruleset-1",
                eventId: "event-1",
                name: "Round robin",
                version: 1,
                definition: {
                  weaponClass: "Longsword",
                  matchParameters: {
                    maxDurationSeconds: 180,
                    stopOnTimeOut: true,
                    maxPointsCap: 10,
                    pointSpreadVictory: 5,
                    scores: [1, 2, 3, 4],
                    maxDoubles: 3,
                    allowAfterBlow: true,
                    countDoubles: true,
                    useNetScore: true,
                    penalties: [],
                  },
                },
              },
              minPoolSize: 4,
              maxPoolSize: 6,
              preferredPoolSize: 5,
              eliminationParticipantCount: null,
              timeBetweenMatchesMinutes: 2,
              rounds: [],
              arenas: [],
              officials: [],
            },
            {
              id: "stage-1-pool-2",
              tournamentId: "tournament-1",
              type: "POOL",
              name: "Pool B",
              ruleset: {
                id: "ruleset-1",
                eventId: "event-1",
                name: "Round robin",
                version: 1,
                definition: {
                  weaponClass: "Longsword",
                  matchParameters: {
                    maxDurationSeconds: 180,
                    stopOnTimeOut: true,
                    maxPointsCap: 10,
                    pointSpreadVictory: 5,
                    scores: [1, 2, 3, 4],
                    maxDoubles: 3,
                    allowAfterBlow: true,
                    countDoubles: true,
                    useNetScore: true,
                    penalties: [],
                  },
                },
              },
              minPoolSize: 4,
              maxPoolSize: 6,
              preferredPoolSize: 5,
              eliminationParticipantCount: null,
              timeBetweenMatchesMinutes: 2,
              rounds: [],
              arenas: [],
              officials: [],
            },
            {
              id: "stage-1-elim",
              tournamentId: "tournament-1",
              type: "ELIMINATION",
              name: "Elimination",
              ruleset: {
                id: "ruleset-1",
                eventId: "event-1",
                name: "Round robin",
                version: 1,
                definition: {
                  weaponClass: "Longsword",
                  matchParameters: {
                    maxDurationSeconds: 180,
                    stopOnTimeOut: true,
                    maxPointsCap: 10,
                    pointSpreadVictory: 5,
                    scores: [1, 2, 3, 4],
                    maxDoubles: 3,
                    allowAfterBlow: true,
                    countDoubles: true,
                    useNetScore: true,
                    penalties: [],
                  },
                },
              },
              minPoolSize: null,
              maxPoolSize: null,
              preferredPoolSize: null,
              eliminationParticipantCount: 4,
              timeBetweenMatchesMinutes: 2,
              rounds: [],
              arenas: [],
              officials: [],
            },
          ],
          entries: [
            ...Array.from({ length: 19 }, (_, index) => ({
              id: `participant-1-${index + 1}`,
              tournamentId: "tournament-1",
              userId: `fighter-1-${index + 1}`,
              eventParticipantId: `event-participant-1-${index + 1}`,
              participantStatus: options.withdrawnUserIds?.includes(`fighter-1-${index + 1}`) ? "WITHDRAWN" : "CONFIRMED",
              checkedIn: options.checkedInUserIds?.includes(`fighter-1-${index + 1}`) ?? false,
              isVolunteer: false,
              seed: index + 1,
              user: {
                id: `fighter-1-${index + 1}`,
                name: `fighter-1-${index + 1}`, username: `fighter-1-${index + 1}`,
                judgeVolunteer: false,
                juryVolunteer: false,
                tableVolunteer: false,
                otherVolunteer: false,
              },
            })),
          ],
        },
        {
          id: "tournament-2",
          eventId: "event-1",
          name: "Second",
          color: "#66ccff",
          order: 1,
          ruleset: {
            id: "ruleset-1",
            eventId: "event-1",
            name: "Round robin",
            version: 1,
            definition: {
              weaponClass: "Longsword",
              matchParameters: {
                maxDurationSeconds: 180,
                stopOnTimeOut: true,
                maxPointsCap: 10,
                pointSpreadVictory: 5,
                scores: [1, 2, 3, 4],
                maxDoubles: 3,
                allowAfterBlow: true,
                countDoubles: true,
                useNetScore: true,
                penalties: [],
              },
            },
          },
          stages: [
            {
              id: "stage-2",
              tournamentId: "tournament-2",
              type: "POOL",
              name: "Pool",
              ruleset: {
                id: "ruleset-1",
                eventId: "event-1",
                name: "Round robin",
                version: 1,
                definition: {
                  weaponClass: "Longsword",
                  matchParameters: {
                    maxDurationSeconds: 180,
                    stopOnTimeOut: true,
                    maxPointsCap: 10,
                    pointSpreadVictory: 5,
                    scores: [1, 2, 3, 4],
                    maxDoubles: 3,
                    allowAfterBlow: true,
                    countDoubles: true,
                    useNetScore: true,
                    penalties: [],
                  },
                },
              },
              minPoolSize: 4,
              maxPoolSize: 6,
              preferredPoolSize: 5,
              eliminationParticipantCount: null,
              timeBetweenMatchesMinutes: 2,
              rounds: [],
              arenas: [],
              officials: [],
            },
          ],
          entries: [
            ...(options.alsoInSecondTournament ?? []).map((userId) => ({
              id: `participant-2-${userId}`,
              tournamentId: "tournament-2",
              userId,
              eventParticipantId: `event-participant-${userId}`,
              participantStatus: "CONFIRMED",
              checkedIn: options.checkedInUserIds?.includes(userId) ?? false,
              isVolunteer: false,
              seed: null,
              user: { id: userId, name: userId, username: userId, judgeVolunteer: false, juryVolunteer: false, tableVolunteer: false, otherVolunteer: false },
            })),
            ...Array.from({ length: 12 }, (_, index) => ({
              id: `participant-2-${index + 1}`,
              tournamentId: "tournament-2",
              userId: `fighter-2-${index + 1}`,
              eventParticipantId: `event-participant-2-${index + 1}`,
              participantStatus: options.withdrawnUserIds?.includes(`fighter-2-${index + 1}`) ? "WITHDRAWN" : "CONFIRMED",
              checkedIn: options.checkedInUserIds?.includes(`fighter-2-${index + 1}`) ?? false,
              isVolunteer: false,
              seed: index + 1,
              user: {
                id: `fighter-2-${index + 1}`,
                name: `fighter-2-${index + 1}`, username: `fighter-2-${index + 1}`,
                judgeVolunteer: false,
                juryVolunteer: false,
                tableVolunteer: false,
                otherVolunteer: false,
              },
            })),
          ],
        },
      ];
      data.event.arenas = [
        { id: "arena-1", eventId: "event-1", name: "Arena A", order: 1 },
        { id: "arena-2", eventId: "event-1", name: "Arena B", order: 2 },
        { id: "arena-3", eventId: "event-1", name: "Arena C", order: 3 },
        { id: "arena-4", eventId: "event-1", name: "Arena D", order: 4 },
      ];
      data.schedule.timeSlots[0].scheduledPhases = [
        {
          id: "phase-1",
          stageId: "stage-1",
          arenaId: "arena-1",
          timeSlotId: "slot-1",
          stage: {
            id: "stage-1",
            tournamentId: "tournament-1",
            type: "POOL",
            name: "Pool",
            minPoolSize: 4,
            maxPoolSize: 6,
            preferredPoolSize: 5,
            eliminationParticipantCount: null,
            timeBetweenMatchesMinutes: 2,
            ruleset: {
              id: "ruleset-1",
              eventId: "event-1",
              name: "Round robin",
              version: 1,
            },
            rounds: [],
            arenas: [],
            officials: [],
            tournament: {
              id: "tournament-1",
              eventId: "event-1",
              name: "Open",
              color: "#ffcc00",
            },
          },
          arena: {
            id: "arena-1",
            eventId: "event-1",
            name: "Arena A",
            order: 1,
          },
          assignments: [
            {
              id: "assignment-1",
              scheduledPhaseId: "phase-1",
              userId: "user-2",
              role: "JUDGE",
              user: {
                id: "user-2",
                name: "jury-02", username: "jury-02",
                judgeVolunteer: false,
                juryVolunteer: false,
                tableVolunteer: false,
                otherVolunteer: false,
              },
            },
            {
              id: "assignment-1b",
              scheduledPhaseId: "phase-1",
              userId: "fighter-1-1",
              role: "FIGHTER",
              user: {
                id: "fighter-1-1",
                name: "fighter-1-1", username: "fighter-1-1",
                judgeVolunteer: false,
                juryVolunteer: false,
                tableVolunteer: false,
                otherVolunteer: false,
              },
            },
            {
              id: "assignment-1c",
              scheduledPhaseId: "phase-1",
              userId: "fighter-1-2",
              role: "FIGHTER",
              user: {
                id: "fighter-1-2",
                name: "fighter-1-2", username: "fighter-1-2",
                judgeVolunteer: false,
                juryVolunteer: false,
                tableVolunteer: false,
                otherVolunteer: false,
              },
            },
          ],
        },
        {
          id: "phase-2",
          stageId: "stage-2",
          arenaId: "arena-2",
          timeSlotId: "slot-1",
          stage: {
            id: "stage-2",
            tournamentId: "tournament-2",
            type: "POOL",
            name: "Pool",
            minPoolSize: 4,
            maxPoolSize: 6,
            preferredPoolSize: 5,
            eliminationParticipantCount: null,
            timeBetweenMatchesMinutes: 2,
            ruleset: {
              id: "ruleset-1",
              eventId: "event-1",
              name: "Round robin",
              version: 1,
            },
            rounds: [],
            arenas: [],
            officials: [],
            tournament: {
              id: "tournament-2",
              eventId: "event-1",
              name: "Second",
              color: "#66ccff",
            },
          },
          arena: {
            id: "arena-2",
            eventId: "event-1",
            name: "Arena B",
            order: 2,
          },
          assignments: [
            {
              id: "assignment-2",
              scheduledPhaseId: "phase-2",
              userId: "fighter-1-3",
              role: "JURY",
              user: {
                id: "fighter-1-3",
                name: "fighter-1-3", username: "fighter-1-3",
                judgeVolunteer: false,
                juryVolunteer: false,
                tableVolunteer: false,
                otherVolunteer: false,
              },
            },
          ],
        },
      ];
      data.schedule.timeSlots.push({
        id: "slot-2",
        scheduleId: "schedule-1",
        order: 1,
        durationMinutes: 60,
        label: "Finals",
        color: "#6b7280",
        isBreak: false,
        scheduledPhases: [
          {
            id: "phase-3",
            stageId: "stage-1-elim",
            arenaId: "arena-3",
            timeSlotId: "slot-2",
            stage: {
              id: "stage-1-elim",
              tournamentId: "tournament-1",
              type: "ELIMINATION",
              name: "Elimination",
              minPoolSize: null,
              maxPoolSize: null,
              preferredPoolSize: null,
              eliminationParticipantCount: 4,
              timeBetweenMatchesMinutes: 2,
              ruleset: {
                id: "ruleset-1",
                eventId: "event-1",
                name: "Round robin",
                version: 1,
              },
              rounds: [],
              arenas: [],
              officials: [],
              tournament: {
                id: "tournament-1",
                eventId: "event-1",
                name: "Open",
                color: "#ffcc00",
              },
            },
            arena: {
              id: "arena-3",
              eventId: "event-1",
              name: "Arena C",
              order: 3,
            },
            assignments: [],
          },
        ],
      });
      if (includeSharedRingSlotPhases) {
        const secondPhase = data.schedule.timeSlots[0]?.scheduledPhases.find((phase: any) => phase.id === "phase-2");
        const arena = data.event.arenas.find((item: any) => item.id === "arena-1");
        if (secondPhase && arena) {
          secondPhase.arenaId = arena.id;
          secondPhase.arena = arena;
        }
      }
      if (options.checkInSlot) {
        for (const slot of data.schedule.timeSlots) slot.order += 1;
        data.schedule.timeSlots.unshift({
          id: "slot-check-in", scheduleId: "schedule-1", order: 0, durationMinutes: 30, label: "Check-in",
          color: null, isBreak: false, isCheckIn: true, scheduledPhases: [],
        });
      }
      if (options.preassignedFighterUserId) {
        const phase = findScheduledPhase(data, "phase-3");
        const participant = participants.find((candidate) => candidate.userId === options.preassignedFighterUserId);
        if (phase && participant) {
          phase.assignments.push({
            id: "preassigned-fighter",
            scheduledPhaseId: phase.id,
            userId: participant.userId,
            role: "FIGHTER",
            user: {
              id: participant.userId,
              name: participant.user.username, username: participant.user.username,
              judgeVolunteer: false,
              juryVolunteer: false,
              tableVolunteer: false,
              otherVolunteer: false,
            },
          });
        }
      }
      scheduleState = data;
      return new Response(JSON.stringify(data), {
        status: response.status,
        headers: response.headers,
      });
    }

    if (request.method === "POST" && /\/scheduled-phases\/([^/]+)\/assignments$/.test(requestUrl.pathname)) {
      if (!scheduleState) {
        throw new Error("Schedule state was not initialized.");
      }

      const match = /\/scheduled-phases\/([^/]+)\/assignments$/.exec(requestUrl.pathname);
      const scheduledPhaseId = match?.[1] ?? "";
      const body = await request.json() as { userId: string; role: string };
      const scheduledPhase = findScheduledPhase(scheduleState, scheduledPhaseId);
      const entry = findTournamentEntry(scheduleState, body.userId) ?? findParticipantAsEntry(participants, body.userId);
      if (!scheduledPhase || !entry) {
        throw new Error("Assignment target not found.");
      }

      const timeSlot = scheduleState.schedule.timeSlots.find((slot: any) => slot.id === scheduledPhase.timeSlotId);
      if (!timeSlot) {
        throw new Error("Time slot not found.");
      }

      const conflict = scheduleState.schedule.timeSlots.some((slot: any) =>
        slot.scheduledPhases.some((phase: any) =>
          phase.timeSlotId === timeSlot.id && (phase.assignments ?? []).some((assignment: any) => assignment.userId === body.userId),
        ),
      );
      if (conflict) {
        return new Response(JSON.stringify({ error: "Conflict" }), {
          status: 409,
          headers: { "content-type": "application/json" },
        });
      }

      const createdAssignment = {
        id: `assignment-${Math.random().toString(36).slice(2, 10)}`,
        scheduledPhaseId,
        userId: body.userId,
        role: body.role,
        user: entry.user,
      };
      assignmentCalls.push({ scheduledPhaseId, userId: body.userId, role: body.role });
      scheduledPhase.assignments = [...(scheduledPhase.assignments ?? []), createdAssignment];
      return new Response(JSON.stringify(createdAssignment), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    return listEventsFetch(request);
  };

  return { eventsMock, scheduleMock, assignmentCalls, participantCalls, patchCalls };
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function waitForElement<T extends Element>(root: ParentNode, selector: string): Promise<T> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const element = root.querySelector(selector);
    if (element instanceof Element) {
      return element as T;
    }
    await flush();
  }

  throw new Error(`Element not found for selector: ${selector}`);
}

function createDragEvent(type: string): DragEvent {
  const event = new DragEvent(type, { bubbles: true, cancelable: true });
  const data = createDataTransfer();
  Object.defineProperty(event, "dataTransfer", {
    value: data,
  });
  return event;
}

function createDataTransfer() {
  const values = new Map<string, string>();
  return {
    dropEffect: "move",
    effectAllowed: "move",
    getData(type: string) {
      return values.get(type) ?? "";
    },
    setData(type: string, value: string) {
      values.set(type, value);
    },
    clearData(type?: string) {
      if (type) {
        values.delete(type);
        return;
      }
      values.clear();
    },
  };
}

function findScheduledPhase(state: any, scheduledPhaseId: string) {
  for (const timeSlot of state.schedule.timeSlots) {
    const phase = timeSlot.scheduledPhases.find((candidate: any) => candidate.id === scheduledPhaseId);
    if (phase) {
      return phase;
    }
  }
  return undefined;
}

function findParticipantAsEntry(participants: ApiEventParticipant[], userId: string) {
  const participant = participants.find((candidate) => candidate.userId === userId);
  return participant
    ? { user: { id: participant.userId, name: participant.user.username, username: participant.user.username, judgeVolunteer: false, juryVolunteer: false, tableVolunteer: false, otherVolunteer: false } }
    : undefined;
}

function findTournamentEntry(state: any, userId: string) {
  for (const tournament of state.event.tournaments) {
    const entry = tournament.entries.find((candidate: any) => candidate.userId === userId);
    if (entry) {
      return entry;
    }
  }
  return undefined;
}
