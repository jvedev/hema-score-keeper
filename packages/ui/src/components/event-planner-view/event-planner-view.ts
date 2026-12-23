import { personName } from "../../person-name.js";
import css from "./event-planner-view.css?raw";
import { BaseComponent } from "../base-component/base-component.js";
import { t } from "../../i18n/i18n.js";
import "../event-editor-view/event-editor-view.js";
import {
  createApiClient,
  type ApiEvent,
  type ApiEventSchedule,
  type ApiEventScheduleResponse,
  type ApiEntry,
  type ApiEventParticipant,
  type ApiPoolNotices,
  type ApiRuleset,
  type ApiScheduledPhase,
  type ApiScheduleTimeSlot,
  type ApiStage,
  type ScheduleRole,
} from "@hema/event-admin-api";
import { poolNoticeFighters } from "../event-overview-view/pool-notice.js";
import { participantSkillLevel, pickVolunteer, volunteerCandidates, type VolunteerCandidate, type VolunteerRole } from "./volunteer-picking.js";

function fighterKey(tournamentId: string, userId: string): string {
  return `${tournamentId}:${userId}`;
}

export class EventPlannerView extends BaseComponent {
  readonly #api = createApiClient();
  #events: ApiEvent[] = [];
  #scheduleData: ApiEventScheduleResponse | undefined;
  /** The Event's participants: volunteering, preferences and skills (a tournament admin only gets those in their tournaments). */
  #participants: ApiEventParticipant[] = [];
  /** The Event whose minimum officials the auto-assign counts were last started from. */
  #autoCountsEventId: string | undefined;
  #eventId: string | undefined;
  #error: string | undefined;
  #loading = false;
  #showSlotDetails = false;
  #showSuggestions = false;
  #mode: "stages" | "volunteers" | "fighters" = "stages";
  #dragging = false;
  #selectedTimeSlotId: string | undefined;
  #volunteerSkillFilter: "ALL" | "JUDGE" | "JURY" | "TABLE" | "FACILITATOR" = "ALL";
  #fighterSort: "seed" | "jury" | "judge" | "name" = "seed";
  #autoJudgeCount = 1;
  #autoJuryCount = 1;
  #autoTableCount = 2;
  #autoFacilitatorCount = 1;
  #assigningVolunteers = false;
  #dragSourceParticipant: { kind: "volunteer" | "fighter"; userId: string; tournamentId: string } | undefined;
  #assigningFighters = false;
  /** "Checked-in fighters only" for random assignment; undefined = the default (on from CHECK_IN, off before). */
  #checkedInOnly: boolean | undefined;
  /** Checked-in fighters in no pool yet (Event admins only; null otherwise). */
  #poolNotices: ApiPoolNotices | null = null;

  static get observedAttributes(): string[] {
    return ["event-id"];
  }

  attributeChangedCallback(name: string, _oldValue: string, newValue: string): void {
    if (name === "event-id") {
      this.#eventId = newValue || undefined;
      if (this.isConnected) {
        this.renderPlanner();
      }
    }
  }

  connectedCallback(): void {
    const attrEventId = this.getAttribute("event-id");
    this.#eventId = attrEventId || (new URLSearchParams(window.location.search).get("eventId") ?? undefined);
    this.renderPlanner();
    this.registerEvent(this.root, "change", (event) => this.handleChange(event));
    this.registerEvent(this.root, "submit", (event) => {
      event.preventDefault();
      void this.handleSubmit(event);
    });
    this.registerEvent(this.root, "click", (event) => {
      void this.handleClick(event);
    });
    this.registerEvent(this.root, "dblclick", (event) => {
      void this.handleDoubleClick(event as MouseEvent);
    });
    this.registerEvent(this.root, "dragstart", (event) => this.handleDragStart(event as DragEvent));
    this.registerEvent(this.root, "dragover", (event) => this.handleDragOver(event as DragEvent));
    this.registerEvent(this.root, "dragleave", (event) => this.handleDragLeave(event as DragEvent));
    this.registerEvent(this.root, "drop", (event) => {
      void this.handleDrop(event as DragEvent);
    });
    this.registerEvent(this.root, "dragend", () => this.handleDragEnd());
    this.registerEvent(this.root, "mouseover", (event) => this.handleVolunteerMouseOver(event as MouseEvent));
    this.registerEvent(this.root, "mouseout", (event) => this.handleVolunteerMouseOut(event as MouseEvent));
    this.registerEvent(window, "popstate", () => {
      this.#eventId = new URLSearchParams(window.location.search).get("eventId") ?? undefined;
      void this.load();
    });
    void this.load();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
  }

  private async load(): Promise<void> {
    this.#loading = true;
    this.#error = undefined;
    this.renderPlanner();

    try {
      this.#events = await this.#api.listEvents();
      const [scheduleData, participants, poolNotices] = this.#eventId
        ? await Promise.all([
          this.#api.getEventSchedule(this.#eventId),
          this.#api.listEventParticipants(this.#eventId),
          // Only Event admins may read the notice; anyone else plans without it.
          this.#api.poolNotices(this.#eventId).catch(() => null),
        ])
        : [undefined, [], null];
      if (scheduleData?.event.id !== this.#scheduleData?.event.id) this.#checkedInOnly = undefined;
      this.#scheduleData = scheduleData;
      this.#participants = participants;
      this.#poolNotices = poolNotices;
      this.startAutoCountsAtMinimums();
    } catch (error) {
      this.#scheduleData = undefined;
      this.#participants = [];
      this.#poolNotices = null;
      this.#error = error instanceof Error ? error.message : "The planner could not be loaded.";
    } finally {
      this.#loading = false;
      this.renderPlanner();
    }
  }

  /** The auto-assign counts start at the Event's minimum officials; the admin may change them per run. */
  private startAutoCountsAtMinimums(): void {
    const event = this.#scheduleData?.event;
    if (!event || event.id === this.#autoCountsEventId) return;
    this.#autoCountsEventId = event.id;
    this.#autoJudgeCount = event.minimumOfficials.JUDGE;
    this.#autoJuryCount = event.minimumOfficials.JURY;
    this.#autoTableCount = event.minimumOfficials.TABLE;
    this.#autoFacilitatorCount = event.minimumOfficials.FACILITATOR;
  }

  private handleChange(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }

    if (target instanceof HTMLSelectElement && target.dataset.filter === "volunteer-skill") {
      this.#volunteerSkillFilter = target.value as "ALL" | "JUDGE" | "JURY" | "TABLE" | "FACILITATOR";
      this.renderPlanner();
      return;
    }
    if (target instanceof HTMLSelectElement && target.dataset.filter === "fighter-sort") {
      this.#fighterSort = target.value as "seed" | "jury" | "judge" | "name";
      this.renderPlanner();
      return;
    }
    if (target instanceof HTMLInputElement && target.dataset.filter === "checked-in-only") {
      this.#checkedInOnly = target.checked;
      return;
    }
    if (target instanceof HTMLInputElement && target.dataset.autoCount) {
      const value = Number(target.value);
      if (!Number.isInteger(value) || value < 0) {
        return;
      }
      if (target.dataset.autoCount === "judge") this.#autoJudgeCount = value;
      if (target.dataset.autoCount === "jury") this.#autoJuryCount = value;
      if (target.dataset.autoCount === "table") this.#autoTableCount = value;
      if (target.dataset.autoCount === "facilitator") this.#autoFacilitatorCount = value;
      return;
    }

    if (!(target instanceof HTMLSelectElement) || target.name !== "eventId") {
      return;
    }

    const url = new URL(window.location.href);
    if (target.value) {
      url.searchParams.set("eventId", target.value);
    } else {
      url.searchParams.delete("eventId");
    }
    window.history.pushState({}, "", `${url.pathname}${url.search}`);
    this.#eventId = target.value || undefined;
    void this.load();
  }

  private async handleSubmit(event: Event): Promise<void> {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) {
      return;
    }

    const action = form.dataset.action;
    const eventId = this.#eventId;
    if (!eventId) {
      return;
    }

    const data = new FormData(form);
    try {
      switch (action) {
        case "update-start-time":
          await this.#api.updateEventSchedule(eventId, {
            startTimeMinutes: parseTimeInput(requireFormString(data, "startTime")),
          });
          break;
        case "add-slot":
          await this.#api.createScheduleTimeSlot(eventId, {
            durationMinutes: requirePositiveFormNumber(data, "durationMinutes"),
            label: requireFormString(data, "label"),
            color: optionalFormString(data, "color"),
            isBreak: data.get("isBreak") === "on",
          });
          break;
        case "update-slot":
          await this.#api.updateScheduleTimeSlot(requireFormString(data, "slotId"), {
            durationMinutes: requirePositiveFormNumber(data, "durationMinutes"),
            label: requireFormString(data, "label"),
            color: optionalFormString(data, "color"),
            isBreak: data.get("isBreak") === "on",
          });
          break;
        default:
          return;
      }
      await this.load();
    } catch (error) {
      this.#error = error instanceof Error ? error.message : "The change could not be saved.";
      this.renderPlanner();
    }
  }

  private async handleClick(event: Event): Promise<void> {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }

    const actionElement = target.closest<HTMLElement>("[data-click-action]");
    if (!actionElement) {
      if (target.classList.contains("modal-backdrop")) {
        this.#showSuggestions = false;
        this.renderPlanner();
      }
      return;
    }

    if (actionElement.dataset.clickAction === "toggle-slot-details") {
      this.#showSlotDetails = !this.#showSlotDetails;
      this.renderPlanner();
      return;
    }
    if (actionElement.dataset.clickAction === "set-current-time-slot") {
      const slotId = actionElement.dataset.id;
      if (!slotId || !this.#eventId) {
        return;
      }
      try {
        await this.#api.updateEventSchedule(this.#eventId, { currentTimeSlotId: slotId });
        await this.load();
      } catch (error) {
        this.#error = error instanceof Error ? error.message : "The change could not be saved.";
        this.renderPlanner();
      }
      return;
    }
    if (actionElement.dataset.clickAction === "advance-time-slot") {
      const nextSlotId = actionElement.dataset.nextSlotId;
      if (!nextSlotId || !this.#eventId) {
        return;
      }
      try {
        await this.#api.updateEventSchedule(this.#eventId, { currentTimeSlotId: nextSlotId });
        await this.load();
      } catch (error) {
        this.#error = error instanceof Error ? error.message : "The change could not be saved.";
        this.renderPlanner();
      }
      return;
    }
    if (actionElement.dataset.clickAction === "open-suggestions") {
      this.#showSuggestions = true;
      this.renderPlanner();
      return;
    }
    if (actionElement.dataset.clickAction === "close-suggestions") {
      this.#showSuggestions = false;
      this.renderPlanner();
      return;
    }
    if (actionElement.dataset.clickAction === "set-mode") {
      this.#mode = actionElement.dataset.mode === "volunteers"
        ? "volunteers"
        : actionElement.dataset.mode === "fighters"
          ? "fighters"
          : "stages";
      this.renderPlanner();
      return;
    }
    if (actionElement.dataset.clickAction === "random-assign-fighters") {
      void this.handleRandomAssignFighters();
      return;
    }
    if (actionElement.dataset.clickAction === "auto-assign-volunteers") {
      void this.handleAutoAssignVolunteers();
      return;
    }
    if (actionElement.dataset.clickAction === "select-time-slot") {
      const slotId = actionElement.dataset.id;
      this.#selectedTimeSlotId = this.#selectedTimeSlotId === slotId ? undefined : slotId;
      this.renderPlanner();
      return;
    }

    const id = actionElement.dataset.id;
    if (!id) {
      return;
    }

    try {
      if (actionElement.dataset.clickAction === "delete-slot") {
        if (!window.confirm("Delete this time slot?")) {
          return;
        }
        await this.#api.deleteScheduleTimeSlot(id);
      } else if (actionElement.dataset.clickAction === "delete-placement") {
        if (!window.confirm("Delete this stage placement?")) {
          return;
        }
        await this.#api.deleteScheduledPhase(id);
      } else if (actionElement.dataset.clickAction === "delete-assignment") {
        await this.#api.deleteScheduledAssignment(id);
      } else {
        return;
      }
      await this.load();
    } catch (error) {
      this.#error = error instanceof Error ? error.message : "The change could not be saved.";
      this.renderPlanner();
    }
  }

  private async handleDoubleClick(event: MouseEvent): Promise<void> {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }

    const slotHeader = target.closest<HTMLElement>(".slot-header[data-slot-id]");
    if (slotHeader && !target.closest("button, input, select, textarea, form")) {
      const slotId = slotHeader.dataset.slotId;
      if (!slotId) return;
      this.#showSlotDetails = !this.#showSlotDetails;
      this.renderPlanner();
      if (this.#showSlotDetails) {
        requestAnimationFrame(() => {
          const input = this.root.querySelector<HTMLInputElement>(`.slot-header[data-slot-id="${slotId}"] input[name="label"]`);
          input?.focus();
          input?.select();
        });
      }
      return;
    }

    const arenaLabel = target.closest<HTMLElement>(".arena-label[data-arena-id]");
    if (arenaLabel) {
      const arenaId = arenaLabel.dataset.arenaId;
      const arena = this.#scheduleData?.event.arenas.find((item) => item.id === arenaId);
      if (!arenaId || !arena || !this.#eventId) return;
      const nextName = window.prompt("Arena name", arena.name);
      if (!nextName || nextName === arena.name) return;
      try {
        await this.#api.updateArena(arenaId, { name: nextName });
        await this.load();
      } catch (error) {
        this.#error = error instanceof Error ? error.message : "The arena could not be updated.";
        this.renderPlanner();
      }
      return;
    }

    const stageElement = target.closest<HTMLElement>("[data-stage-id]");
    if (stageElement && !target.closest("button[data-click-action='delete-placement']")) {
      const stageId = stageElement.dataset.stageId;
      const stage = this.#scheduleData?.event.tournaments
        .flatMap((tournament) => tournament.stages)
        .find((item) => item.id === stageId);
      if (!stageId || !stage || !this.#eventId) return;
      const nextName = window.prompt("Stage name", stage.name ?? "");
      if (nextName === null || nextName === (stage.name ?? "")) return;
      try {
        await this.#api.updateStage(stageId, { name: nextName });
        await this.load();
      } catch (error) {
        this.#error = error instanceof Error ? error.message : "The stage could not be updated.";
        this.renderPlanner();
      }
      return;
    }

    // Renaming a person goes through their event participant (Event admin or an admin of one of their tournaments).
    const participantElement = target.closest<HTMLElement>("[data-user-id][data-participant-kind]");
    if (participantElement) {
      const userId = participantElement.dataset.userId;
      const entry = this.#scheduleData?.event.tournaments
        .flatMap((tournament) => tournament.entries)
        .find((item) => item.userId === userId);
      const participant = userId ? this.participantOf(userId) : undefined;
      const participantId = participant?.id ?? entry?.eventParticipantId;
      const currentName = participant ? personName(participant.user) : entry ? personName(entry.user) : undefined;
      if (!userId || !participantId || currentName === undefined || !this.#eventId) return;
      const nextName = window.prompt("Participant name", currentName)?.trim();
      if (!nextName || nextName === currentName) return;
      try {
        await this.#api.updateEventParticipant(participantId, { name: nextName });
        await this.load();
      } catch (error) {
        this.#error = error instanceof Error ? error.message : "The participant could not be updated.";
        this.renderPlanner();
      }
      return;
    }
  }
  private handleDragStart(event: DragEvent): void {
    const target = event.composedPath()[0];
    const source = target instanceof Element ? target : event.target;
    if (!(source instanceof Element)) {
      return;
    }

    const slotHeader = source.closest<HTMLElement>(".slot-header[data-slot-id]");
    const phase = source.closest<HTMLElement>("[data-stage-id]");
    const participant = source.closest<HTMLElement>("[data-user-id][data-participant-kind][data-tournament-id]");
    const placement = source.closest<HTMLElement>("[data-placement-id]");
    if (!slotHeader && !placement && !phase && !participant) {
      return;
    }

    this.#dragging = true;
    this.root.host.toggleAttribute("data-dragging", true);
    this.clearHoveredVolunteer();
    this.clearActiveDropTargets();
    if (!event.dataTransfer) {
      return;
    }

    if (slotHeader) {
      event.dataTransfer.setData("application/x-hema-time-slot", slotHeader.dataset.slotId ?? "");
    } else if (placement) {
      event.dataTransfer.setData("application/x-hema-scheduled-phase", placement.dataset.placementId ?? "");
    } else if (phase) {
      event.dataTransfer.setData("application/x-hema-stage", phase.dataset.stageId ?? "");
    } else if (participant) {
      const participantId = participant.dataset.userId ?? "";
      if (participant.dataset.participantKind === "fighter") {
        event.dataTransfer.setData("application/x-hema-fighter", participantId);
        this.#dragSourceParticipant = {
          kind: "fighter",
          userId: participantId,
          tournamentId: participant.dataset.tournamentId ?? "",
        };
        this.updateParticipantDropzoneStates();
      } else {
        event.dataTransfer.setData("application/x-hema-volunteer", participantId);
        this.#dragSourceParticipant = {
          kind: "volunteer",
          userId: participantId,
          tournamentId: participant.dataset.tournamentId ?? "",
        };
      }
    }

    event.dataTransfer.effectAllowed = "move";
  }

  private handleDragOver(event: DragEvent): void {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }

    const fighterDropzone = target.closest<HTMLElement>("[data-assignment-phase-id][data-role='FIGHTER']");
    if (fighterDropzone && this.#dragSourceParticipant?.kind === "fighter") {
      if (fighterDropzone.dataset.dropPossible === "true") {
        event.preventDefault();
        this.clearActiveDropTargets();
        fighterDropzone.dataset.dropActive = "true";
      }
      return;
    }

    const targetSlotHeader = target.closest<HTMLElement>(".slot-header[data-slot-id]");
    if (targetSlotHeader && this.#dragging) {
      const draggedSlotId = event.dataTransfer?.getData("application/x-hema-time-slot");
      if (draggedSlotId) {
        event.preventDefault();
      }
    }

    const cell = target.closest<HTMLElement>("[data-assignment-phase-id], [data-arena-id][data-time-slot-id]");
    if (cell && cell.dataset.break !== "true") {
      event.preventDefault();
      this.clearActiveDropTargets();
      cell.dataset.dropActive = "true";
    }
  }

  private handleDragLeave(event: DragEvent): void {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }

    const dropzone = target.closest<HTMLElement>("[data-assignment-phase-id]");
    if (dropzone) {
      dropzone.dataset.dropActive = "false";
    }
  }

  private async handleDrop(event: DragEvent): Promise<void> {
    const target = event.target;
    if (!(target instanceof Element) || !event.dataTransfer) {
      return;
    }

    const targetSlotHeader = target.closest<HTMLElement>(".slot-header[data-slot-id]");
    const draggedSlotId = event.dataTransfer?.getData("application/x-hema-time-slot") ?? "";
    if (draggedSlotId && targetSlotHeader) {
      const targetSlotId = targetSlotHeader.dataset.slotId;
      if (targetSlotId && draggedSlotId !== targetSlotId && this.#eventId) {
        event.preventDefault();
        const slots = [...(this.#scheduleData?.schedule.timeSlots ?? [])].sort((left, right) => left.order - right.order);
        const targetIndex = slots.findIndex((slot) => slot.id === targetSlotId);
        if (targetIndex >= 0) {
          try {
            await this.#api.updateScheduleTimeSlot(draggedSlotId, { order: targetIndex });
            await this.load();
          } catch (error) {
            this.#error = error instanceof Error ? error.message : "The time slot could not be moved.";
            this.renderPlanner();
          }
        }
      }
      return;
    }

    const cell = target.closest<HTMLElement>("[data-assignment-phase-id], [data-arena-id][data-time-slot-id]");
    if (!cell || cell.dataset.break === "true") {
      return;
    }

    event.preventDefault();
    cell.dataset.dropActive = "false";
    const arenaId = cell.dataset.arenaId;
    const timeSlotId = cell.dataset.timeSlotId;
    const stageId = event.dataTransfer.getData("application/x-hema-stage");
    const placementId = event.dataTransfer.getData("application/x-hema-scheduled-phase");
    const volunteerId = event.dataTransfer.getData("application/x-hema-volunteer");
    const fighterId = event.dataTransfer.getData("application/x-hema-fighter");
    const assignmentPhaseId = cell.dataset.assignmentPhaseId;
    const role = cell.dataset.role as ScheduleRole | undefined;
    const participantId = fighterId || volunteerId;
    if (participantId && assignmentPhaseId && role) {
      const dropState = this.getParticipantDropState(assignmentPhaseId, participantId, role);
      if (!dropState.valid) {
        this.#error = dropState.reason ?? "This participant cannot be assigned to that time slot.";
        this.renderPlanner();
        return;
      }
      try {
        const assignment = await this.#api.createScheduledAssignment(assignmentPhaseId, { userId: participantId, role });
        this.addAssignmentToSchedule(assignmentPhaseId, assignment);
        this.renderPlanner();
      } catch (error) {
        this.#error = error instanceof Error ? error.message : "The assignment could not be saved.";
        this.renderPlanner();
      }
      return;
    }
    if (!arenaId || !timeSlotId || (!stageId && !placementId)) {
      return;
    }

    try {
      if (placementId) {
        await this.#api.updateScheduledPhase(placementId, { arenaId, timeSlotId });
      } else {
        await this.#api.createScheduledPhase({ stageId, arenaId, timeSlotId });
      }
      await this.load();
    } catch (error) {
      this.#error = error instanceof Error ? error.message : "The stage could not be placed.";
      this.renderPlanner();
    }
  }

  private renderPlanner(): void {
    const scrollState = this.captureScrollState();
    const data = this.#scheduleData;
    const selectedEventId = this.#eventId ?? "";
    const eventOptions = this.#events
      .map((event) => `<option value="${escapeHtml(event.id)}"${event.id === selectedEventId ? " selected" : ""}>${escapeHtml(event.eventName)}</option>`)
      .join("");
    const schedule = data?.schedule;
    const event = data?.event;
    // Inside the Event-admin shell (an event-id is given) the shell's breadcrumb and Event switcher already show
    // where we are, so the planner leaves out its own link and Event selector.
    const hosted = this.hasAttribute("event-id");

    this.render(css, `
      <section class="planner"${this.#dragging ? ' data-dragging="true"' : ""}>
        <header class="planner-header">
          <div>
            ${hosted ? "" : `<a data-route href="/">Event administration</a>`}
            <h1>${hosted ? "Planning" : "Event planner"}</h1>
          </div>
          <div class="planner-header-actions">
            ${
              hosted
                ? ""
                : `<label>
              Event
              <select name="eventId" ${this.#loading ? "disabled" : ""}>
                <option value="">Choose an event</option>
                ${eventOptions}
              </select>
            </label>`
            }
            <button
              type="button"
              class="button secondary"
              data-click-action="open-suggestions"
              title="Suggest a schedule"
              ${event ? "" : "disabled"}
            >Suggest a schedule</button>
          </div>
        </header>
        ${this.#error ? `<p class="planner-error" role="alert">${escapeHtml(this.#error)}</p>` : ""}
        ${this.renderPoolNotice()}
        ${this.#loading ? "<p>Loading planner...</p>" : ""}
        ${!this.#loading && !event ? "<p class=\"planner-empty\">Choose an event to create a schedule.</p>" : ""}
        ${event && schedule ? this.renderSchedule(event, schedule) : ""}
        ${event ? this.renderSuggestionsModal(event) : ""}
      </section>
    `);
    this.restoreScrollState(scrollState);
  }

  private captureScrollState(): { timelineLeft: number; timelineTop: number; sidebarTop: number } {
    const timeline = this.root.querySelector<HTMLElement>(".timeline-scroll");
    const sidebar = this.root.querySelector<HTMLElement>(".phase-sidebar-content");
    return {
      timelineLeft: timeline?.scrollLeft ?? 0,
      timelineTop: timeline?.scrollTop ?? 0,
      sidebarTop: sidebar?.scrollTop ?? 0,
    };
  }

  private restoreScrollState(state: { timelineLeft: number; timelineTop: number; sidebarTop: number }): void {
    requestAnimationFrame(() => {
      const timeline = this.root.querySelector<HTMLElement>(".timeline-scroll");
      const sidebar = this.root.querySelector<HTMLElement>(".phase-sidebar-content");
      if (timeline) {
        timeline.scrollLeft = state.timelineLeft;
        timeline.scrollTop = state.timelineTop;
      }
      if (sidebar) {
        sidebar.scrollTop = state.sidebarTop;
      }
    });
  }

  private renderSchedule(event: ApiEvent, schedule: ApiEventSchedule): string {
    const allSlots = schedule.timeSlots;
    const activeSlotIndex = schedule.currentTimeSlotId
      ? allSlots.findIndex((slot) => slot.id === schedule.currentTimeSlotId)
      : -1;
    const activeSlot = activeSlotIndex >= 0 ? allSlots[activeSlotIndex] : undefined;
    const slots = this.#mode === "fighters"
      ? allSlots.filter((slot) => slot.scheduledPhases.some((phase) => phase.stage.type === "POOL"))
      : allSlots;
    if (this.#mode === "fighters" && slots.length === 0) {
      return `<div class="planner-empty">No pool time slots are visible for fighter assignments.</div>`;
    }
    const columnTemplate = `11rem ${slots.map((slot) => `${Math.max(12, slot.durationMinutes / 4)}rem`).join(" ")}`;
    const currentStart = schedule.startTimeMinutes;
    let start = currentStart;
    const slotHeaders = allSlots
      .map((slot, index) => {
        const nextSlot = allSlots[index + 1];
        // Moved on the day in the event-day app: this slot and all later ones.
        start += slot.shiftMinutes ?? 0;
        const header = this.renderSlotHeader(slot, start, schedule.currentTimeSlotId ?? undefined, nextSlot?.id);
        start += slot.durationMinutes;
        return slots.includes(slot) ? header : "";
      })
      .join("");

    return `
      <div class="planner-controls">
        <form data-action="update-start-time" class="start-time-form">
          <label>Start time <input name="startTime" type="time" value="${formatTime(currentStart)}" required></label>
          <button type="submit">Save start time</button>
        </form>
        <div class="planner-active-slot">
          <span>Active time slot: <strong>${escapeHtml(activeSlot?.label ?? "None")}</strong></span>
        </div>
        <form data-action="add-slot" class="slot-form">
          <label>Duration (min.) <input name="durationMinutes" type="number" min="1" max="1440" value="60" required></label>
          <label>Label <input name="label" value="New time slot" required></label>
          <label>Color <input name="color" type="color" value="#6b7280"></label>
          <label class="checkbox-label"><input name="isBreak" type="checkbox"> Break</label>
          <button type="submit">Add time slot</button>
        </form>
      </div>
      <div class="planner-layout">
        <aside class="phase-sidebar">
          <div class="planner-mode-tabs">
            <button type="button" data-click-action="set-mode" data-mode="stages" aria-pressed="${this.#mode === "stages"}">Tournament stages</button>
            <button type="button" data-click-action="set-mode" data-mode="volunteers" aria-pressed="${this.#mode === "volunteers"}">Volunteers</button>
            <button type="button" data-click-action="set-mode" data-mode="fighters" aria-pressed="${this.#mode === "fighters"}">Fighters</button>
          </div>
          ${this.#mode === "fighters" ? `
            <div class="phase-sidebar-actions">
              <button type="button" class="random-assign-button" data-click-action="random-assign-fighters" ${this.#assigningFighters || this.#loading ? "disabled" : ""}>
                ${this.#assigningFighters ? "Assigning fighters..." : "Random assign fighters"}
              </button>
              <label class="checkbox-label checked-in-only"><input type="checkbox" data-filter="checked-in-only"${this.checkedInOnly() ? " checked" : ""}> ${escapeHtml(t("planner.checkedInOnly"))}</label>
            </div>
          ` : ""}
          ${this.#mode === "volunteers" ? `
            <div class="phase-sidebar-actions volunteer-auto-actions">
              <div class="auto-counts">
                <label>Judge <input type="number" min="0" max="10" value="${this.#autoJudgeCount}" data-auto-count="judge"></label>
                <label>Jury <input type="number" min="0" max="10" value="${this.#autoJuryCount}" data-auto-count="jury"></label>
                <label>Table <input type="number" min="0" max="10" value="${this.#autoTableCount}" data-auto-count="table"></label>
                <label>${escapeHtml(t("eventRoles.ringmaster"))} <input type="number" min="0" max="10" value="${this.#autoFacilitatorCount}" data-auto-count="facilitator"></label>
              </div>
              <button type="button" class="random-assign-button" data-click-action="auto-assign-volunteers" ${this.#assigningVolunteers || this.#loading ? "disabled" : ""}>
                ${this.#assigningVolunteers ? "Assigning volunteers..." : "Auto-assign volunteers"}
              </button>
            </div>
          ` : ""}
          <div class="phase-sidebar-content">
            ${this.#mode === "stages"
              ? event.tournaments.map((tournament) => `
              <section class="tournament-phases" style="--tournament-color: ${escapeHtml(tournament.color)}">
                <h3>${escapeHtml(tournament.name)}</h3>
                ${tournament.stages.map((stage) => `
                  <button class="phase-source" type="button" draggable="true" data-stage-id="${escapeHtml(stage.id)}">
                    ${escapeHtml(stage.name ?? stageLabel(stage.type))}
                  </button>
                `).join("")}
              </section>
            `).join("")
              : this.#mode === "volunteers"
                ? this.renderVolunteerList()
                : this.renderFighterList(event)}
          </div>
        </aside>
        <div class="timeline-scroll">
          <div class="timeline-grid" style="grid-template-columns: ${columnTemplate}">
            <div class="arena-corner">
              <span>Arena / time slot</span>
              <button type="button" class="slot-details-toggle" data-click-action="toggle-slot-details" aria-pressed="${this.#showSlotDetails}" title="${this.#showSlotDetails ? "Hide all time slot details" : "Show all time slot details"}">
                ${this.#showSlotDetails ? "Hide details" : "Show details"}
              </button>
            </div>
            ${slotHeaders}
            ${event.arenas.sort((left, right) => left.order - right.order).map((arena) => `
              <div class="arena-label" data-arena-id="${escapeHtml(arena.id)}">${escapeHtml(arena.name)}</div>
              ${slots.map((slot) => this.renderScheduleCell(arena.id, slot)).join("")}
            `).join("")}
          </div>
        </div>
      </div>
    `;
  }

  private renderSuggestionsModal(event: ApiEvent): string {
    if (!this.#showSuggestions) {
      return "";
    }

    const suggestions = buildEventSuggestions(event);
    const longestSlot = suggestions.reduce((max, suggestion) => Math.max(max, suggestion.longestSlotMinutes), 0);
    const totalParticipants = suggestions.reduce((sum, suggestion) => sum + suggestion.participantCount, 0);
    const totalPools = suggestions.reduce((sum, suggestion) => sum + suggestion.poolCount, 0);

    return `
      <event-editor-view>
        <section class="modal-backdrop" role="presentation">
          <div class="modal-card suggestions-modal-card" role="dialog" aria-modal="true" aria-labelledby="suggestions-title">
            <header class="modal-header">
              <div>
                <div class="eyebrow">Planning suggestions</div>
                <h2 id="suggestions-title">Pool and elimination suggestions</h2>
                <p class="editor-note">These are estimates based on the current event, participant counts, pool limits, elimination setup, ruleset match length, and time between matches.</p>
              </div>
              <div class="modal-actions">
                <button type="button" class="button secondary" data-click-action="close-suggestions">Close</button>
              </div>
            </header>

            <div class="suggestion-summary">
              <span class="badge">Tournaments ${suggestions.length}</span>
              <span class="badge badge-muted">Participants ${totalParticipants}</span>
              <span class="badge badge-muted">Pools ${totalPools}</span>
              <span class="badge badge-muted">Longest slot ${formatDuration(longestSlot)}</span>
            </div>

            <div class="suggestion-list">
              ${suggestions.length > 0
                ? suggestions.map((suggestion) => this.renderSuggestionCard(suggestion)).join("")
                : `<div class="empty-state">No tournaments with pool suggestions yet.</div>`}
            </div>
          </div>
        </section>
      </event-editor-view>
    `;
  }

  private renderSuggestionCard(suggestion: TournamentSuggestion): string {
    return `
      <article class="suggestion-card" style="--tournament-color: ${escapeHtml(suggestion.color)}">
        <div class="suggestion-card-header">
          <div>
            <h3>${escapeHtml(suggestion.tournamentName)}</h3>
            <p>${escapeHtml(suggestion.reason)}</p>
          </div>
          <div class="suggestion-pill">${suggestion.participantCount} participants</div>
        </div>

        <div class="badge-row">
          <span class="badge badge-muted">Pool sizes ${escapeHtml(suggestion.poolSizes.join(", "))}</span>
          <span class="badge badge-muted">Pools ${suggestion.poolCount}</span>
          <span class="badge badge-muted">Pool slot lengths ${escapeHtml(suggestion.waveLengths.map(formatDuration).join(", "))}</span>
          <span class="badge badge-muted">Elimination length ${formatDuration(suggestion.eliminationLengthMinutes)}</span>
          <span class="badge badge-muted">Total ${formatDuration(suggestion.totalMinutes)}</span>
        </div>

        <div class="suggestion-metrics">
          <div>
            <span>Participant count</span>
            <strong>${suggestion.participantCount}</strong>
          </div>
          <div>
            <span>Match block</span>
            <strong>${formatDuration(suggestion.matchBlockMinutes)}</strong>
          </div>
          <div>
            <span>Preferred pool</span>
            <strong>${suggestion.preferredPoolSize}</strong>
          </div>
          <div>
            <span>Limits</span>
            <strong>${suggestion.minPoolSize} - ${suggestion.maxPoolSize}</strong>
          </div>
        </div>

        ${suggestion.warnings.length > 0
          ? `<div class="suggestion-warning">${suggestion.warnings.map(escapeHtml).join("<br />")}</div>`
          : ""}
      </article>
    `;
  }

  private renderSlotHeader(slot: ApiScheduleTimeSlot, startTimeMinutes: number, currentTimeSlotId?: string, nextSlotId?: string): string {
    const endTimeMinutes = startTimeMinutes + slot.durationMinutes;
    const assignmentCount = slot.scheduledPhases.length;
    const isActive = slot.id === currentTimeSlotId;
    const isSelected = slot.id === this.#selectedTimeSlotId;
    // The check-in slot opens every schedule: it stays first, holds no phases and cannot be deleted.
    const checkIn = slot.isCheckIn;
    return `
      <section class="slot-header${slot.isBreak || checkIn ? " break-slot" : ""}${checkIn ? " check-in-slot" : ""}${isActive ? " active-slot" : ""}${isSelected ? " selected-slot" : ""}" data-slot-id="${escapeHtml(slot.id)}" draggable="${!checkIn}" style="--slot-color: ${escapeHtml(slot.color ?? "#6b7280")}">
        <p>${formatTime(startTimeMinutes)} - ${formatTime(endTimeMinutes)}</p>
        <strong class="slot-label">${escapeHtml(slot.label)}</strong>
        ${isActive ? "<span class=\"slot-active-badge\">Active</span>" : ""}
        ${this.#showSlotDetails ? `
          <div class="slot-details">
          <form data-action="update-slot">
            <input name="slotId" type="hidden" value="${escapeHtml(slot.id)}">
            <label>Label <input name="label" value="${escapeHtml(slot.label)}" required></label>
            <label>Duration <input name="durationMinutes" type="number" min="1" max="1440" value="${slot.durationMinutes}" required></label>
            <label>Color <input name="color" type="color" value="${escapeHtml(slot.color ?? "#6b7280")}"></label>
            ${checkIn ? "" : `<label class="checkbox-label"><input name="isBreak" type="checkbox"${slot.isBreak ? " checked" : ""}> Break</label>`}
            <button type="submit">Save</button>
          </form>
          ${checkIn ? "" : `<button type="button" class="icon-button" data-click-action="delete-slot" data-id="${escapeHtml(slot.id)}"${assignmentCount > 0 ? " disabled" : ""} aria-label="Delete time slot" title="Delete time slot">×</button>`}
          </div>
        ` : ""}
        <div class="slot-actions">
          <button type="button" data-click-action="select-time-slot" data-id="${escapeHtml(slot.id)}">${isSelected ? "Selected slot" : "Select slot"}</button>
          ${isActive
            ? nextSlotId
              ? `<button type="button" data-click-action="advance-time-slot" data-next-slot-id="${escapeHtml(nextSlotId)}">Next time slot</button>`
              : ""
            : `<button type="button" data-click-action="set-current-time-slot" data-id="${escapeHtml(slot.id)}">Make active</button>`}
        </div>
      </section>
    `;
  }

  private renderScheduleCell(arenaId: string, slot: ApiScheduleTimeSlot): string {
    const placements = slot.scheduledPhases.filter((candidate) => candidate.arenaId === arenaId);
    return `
      <div class="schedule-cell${slot.isBreak || slot.isCheckIn ? " break-cell" : ""}" data-arena-id="${escapeHtml(arenaId)}" data-time-slot-id="${escapeHtml(slot.id)}" data-break="${slot.isBreak || slot.isCheckIn}">
        ${placements.length > 0 ? placements.map((placement) => `
          <article class="phase-card" draggable="${this.#mode === "stages"}" data-placement-id="${escapeHtml(placement.id)}" data-stage-id="${escapeHtml(placement.stage.id)}" style="--tournament-color: ${escapeHtml(placement.stage.tournament.color)}">
            <span>${escapeHtml(placement.stage.tournament.name)}</span>
            <strong>${escapeHtml(placement.stage.name ?? stageLabel(placement.stage.type))}</strong>
            ${this.#mode === "stages"
              ? `<button type="button" data-click-action="delete-placement" data-id="${escapeHtml(placement.id)}" aria-label="Delete stage placement" title="Delete stage placement">×</button>`
              : ""}
            ${this.#mode === "volunteers"
              ? this.renderAssignmentDropzones(placement, "volunteers")
              : this.#mode === "fighters" && placement.stage.type === "POOL"
                ? this.renderAssignmentDropzones(placement, "fighters")
                : ""}
          </article>
        `).join("") : slot.isCheckIn ? "<span>Check-in</span>" : slot.isBreak ? "<span>Break</span>" : "<span class=\"drop-hint\">Drag a stage here</span>"}
      </div>
    `;
  }

  private renderVolunteerList(): string {
    // Volunteering is Event-level: the Event's participants who volunteer and have not withdrawn.
    const volunteers = this.#participants
      .filter((participant) => participant.isVolunteer && participant.status !== "WITHDRAWN")
      .sort((left, right) => personName(left.user).localeCompare(personName(right.user)));

    const blockedIds = this.#selectedTimeSlotId ? this.getAssignedParticipantIdsForTimeSlot(this.#selectedTimeSlotId) : undefined;
    const filtered = volunteers.filter((volunteer) => {
      if (blockedIds?.has(volunteer.userId)) return false;
      if (this.#volunteerSkillFilter === "ALL") return true;
      return volunteerHasSkill(volunteer, this.#volunteerSkillFilter);
    });

    const filterControl = `
      <label class="planner-filter">
        Filter by skill
        <select data-filter="volunteer-skill">
          <option value="ALL"${this.#volunteerSkillFilter === "ALL" ? " selected" : ""}>All</option>
          <option value="JUDGE"${this.#volunteerSkillFilter === "JUDGE" ? " selected" : ""}>Judge</option>
          <option value="JURY"${this.#volunteerSkillFilter === "JURY" ? " selected" : ""}>Jury</option>
          <option value="TABLE"${this.#volunteerSkillFilter === "TABLE" ? " selected" : ""}>Table</option>
          <option value="FACILITATOR"${this.#volunteerSkillFilter === "FACILITATOR" ? " selected" : ""}>${escapeHtml(t("eventRoles.ringmaster"))}</option>
        </select>
      </label>
    `;

    const list = filtered.map((volunteer) => {
      const userId = volunteer.userId;
      const skills = renderVolunteerSkills(volunteer);
      const tooltip = renderVolunteerTooltip(personName(volunteer.user), volunteer);
      return `
      <button class="volunteer-source" type="button" draggable="true" data-user-id="${escapeHtml(userId)}" data-participant-kind="volunteer" data-tournament-id="" data-volunteer-hover-key="source:${escapeHtml(userId)}">
        <strong>${escapeHtml(personName(volunteer.user))}</strong>
        ${skills ? `<div class="volunteer-skills">${skills}</div>` : ""}
        ${tooltip}
      </button>
    `;
    }).join("");

    return `${filterControl}${list || "<p class=\"planner-empty\">No volunteers are available for this event.</p>"}`;
  }

  private renderFighterList(event: ApiEvent): string {
    const assignedFighterKeys = this.getAssignedFighterKeys();
    const blockedIds = this.#selectedTimeSlotId ? this.getAssignedParticipantIdsForTimeSlot(this.#selectedTimeSlotId) : undefined;
    const level = (entry: ApiEntry, skillName: "JUDGE" | "JURY"): number => participantSkillLevel(this.participantOf(entry.userId)?.skills[skillName]);

    const sortFighters = (fighters: ApiEntry[]): ApiEntry[] => {
      const sorted = [...fighters];
      switch (this.#fighterSort) {
        case "name":
          sorted.sort((left, right) => personName(left.user).localeCompare(personName(right.user)));
          break;
        case "judge":
          sorted.sort((left, right) => (level(left, "JUDGE") - level(right, "JUDGE")) || personName(left.user).localeCompare(personName(right.user)));
          break;
        case "jury":
          sorted.sort((left, right) => (level(left, "JURY") - level(right, "JURY")) || personName(left.user).localeCompare(personName(right.user)));
          break;
        default:
          sorted.sort((left, right) => {
            const leftSeed = left.seed ?? Number.MAX_SAFE_INTEGER;
            const rightSeed = right.seed ?? Number.MAX_SAFE_INTEGER;
            if (leftSeed !== rightSeed) return leftSeed - rightSeed;
            return personName(left.user).localeCompare(personName(right.user));
          });
          break;
      }
      return sorted;
    };

    const filterControl = `
      <label class="planner-filter">
        Sort fighters
        <select data-filter="fighter-sort">
          <option value="seed"${this.#fighterSort === "seed" ? " selected" : ""}>Rank (seed)</option>
          <option value="jury"${this.#fighterSort === "jury" ? " selected" : ""}>Jury skill</option>
          <option value="judge"${this.#fighterSort === "judge" ? " selected" : ""}>Judge skill</option>
          <option value="name"${this.#fighterSort === "name" ? " selected" : ""}>Name</option>
        </select>
      </label>
    `;

    const sections = event.tournaments
      .map((tournament) => {
        const fighters = sortFighters(tournament.entries.filter((entry) =>
          entry.participantStatus !== "WITHDRAWN"
          && !assignedFighterKeys.has(fighterKey(entry.tournamentId, entry.userId))
          && !(blockedIds?.has(entry.userId) ?? false),
        ));
        if (fighters.length === 0) {
          return "";
        }

        return `
          <section class="tournament-participants" style="--tournament-color: ${escapeHtml(tournament.color)}">
            <h3>${escapeHtml(tournament.name)}</h3>
            ${fighters.map((entry) => this.renderFighterSource(entry, tournament.name, tournament.color)).join("")}
          </section>
        `;
      })
      .join("");

    return `${filterControl}${sections || "<p class=\"planner-empty\">No fighters are available for this event.</p>"}`;
  }

  /** The "new fighters are not in a pool yet" notice; nothing when there are none. */
  private renderPoolNotice(): string {
    const fighters = poolNoticeFighters(this.#poolNotices);
    return fighters ? `<p class="planner-pool-notice" role="status">${escapeHtml(t("events.poolNotice.plannerText", { fighters }))}</p>` : "";
  }

  /** From check-in on, random assignment and the markers only count checked-in fighters (spec decision 8). */
  private checkInStarted(): boolean {
    const status = this.#scheduleData?.event.status;
    return status === "CHECK_IN" || status === "LIVE";
  }

  private checkedInOnly(): boolean {
    return this.#checkedInOnly ?? this.checkInStarted();
  }

  /** Whether the person has checked in; an entry in any tournament says so (check-in is per Event participant). */
  private isCheckedIn(userId: string): boolean {
    return (this.#scheduleData?.event.tournaments ?? []).some((tournament) =>
      tournament.entries.some((entry) => entry.userId === userId && entry.checkedIn));
  }

  private renderNotCheckedInMarker(userId: string, username: string): string {
    if (!this.checkInStarted() || this.isCheckedIn(userId)) return "";
    return `<span class="not-checked-in-marker" title="${escapeHtml(t("planner.checkedInMissingLabel", { name: username }))}">${escapeHtml(t("planner.checkedInMissing"))}</span>`;
  }

  private renderFighterSource(entry: ApiEntry, tournamentName: string, tournamentColor: string): string {
    const seedLabel = entry.seed === null ? "" : `Seed ${entry.seed}`;
    return `
      <button class="fighter-source" type="button" draggable="true" data-user-id="${escapeHtml(entry.userId)}" data-participant-kind="fighter" data-tournament-id="${escapeHtml(entry.tournamentId)}" style="--tournament-color: ${escapeHtml(tournamentColor)}">
        <span class="fighter-source-dot" aria-hidden="true"></span>
        <span class="fighter-source-text">
          <strong>${escapeHtml(personName(entry.user))}</strong>
          <span>${escapeHtml(tournamentName)}${seedLabel ? ` · ${escapeHtml(seedLabel)}` : ""}</span>
          ${this.renderNotCheckedInMarker(entry.userId, personName(entry.user))}
        </span>
      </button>
    `;
  }

  private renderAssignmentDropzones(placement: ApiScheduledPhase, mode: "volunteers" | "fighters"): string {
    const roles = mode === "fighters" ? (["FIGHTER"] as const) : (["JUDGE", "JURY", "TABLE", "FACILITATOR"] as const);
    return `<div class="assignment-dropzones">${roles.map((role) => {
      const assignments = placement.assignments?.filter((candidate) => candidate.role === role) ?? [];
      const emptyLabel = role === "FIGHTER" ? "Drop contender" : "Drop volunteer";
      const roleLabel = role === "FIGHTER" ? "Contenders" : role;
      const limit = role === "JURY" ? 4 : role === "FIGHTER" ? this.getFighterLimit(placement) : 1;
      return `<div class="assignment-dropzone" data-assignment-phase-id="${escapeHtml(placement.id)}" data-role="${role}" data-role-limit="${limit}"${role === "FIGHTER" ? ` style="--fighter-slot-count: ${limit}"` : ""}>
        <div class="assignment-dropzone-header">
          <span>${roleLabel}</span>
          ${role === "FIGHTER" ? `<span class="assignment-dropzone-count">${assignments.length}/${limit}</span>` : ""}
        </div>
        <small class="assignment-dropzone-hint">${emptyLabel}</small>
        <div class="assignment-volunteers${role === "FIGHTER" ? " fighter-assignment-volunteers" : ""}">
          ${mode === "fighters"
            ? this.renderFighterAssignmentSlots(assignments, limit)
            : assignments.map((assignment) => `
            <span class="assignment-volunteer" data-volunteer-hover-key="assignment:${escapeHtml(assignment.id)}">${escapeHtml(personName(assignment.user))}
              <button type="button" data-click-action="delete-assignment" data-id="${escapeHtml(assignment.id)}" aria-label="Remove ${escapeHtml(personName(assignment.user))}" title="Remove ${escapeHtml(personName(assignment.user))}">×</button>
              ${this.renderParticipantTooltip(assignment.userId, personName(assignment.user))}
            </span>
          `).join("") || `<em>${emptyLabel}</em>`}
        </div>
      </div>`;
    }).join("")}</div>`;
  }

  private addAssignmentToSchedule(
    scheduledPhaseId: string,
    assignment: ApiScheduledPhase["assignments"][number],
  ): void {
    for (const timeSlot of this.#scheduleData?.schedule.timeSlots ?? []) {
      const scheduledPhase = timeSlot.scheduledPhases.find((candidate) => candidate.id === scheduledPhaseId);
      if (scheduledPhase) {
        scheduledPhase.assignments = [...(scheduledPhase.assignments ?? []), assignment];
        return;
      }
    }
  }
  
  private handleDragEnd(): void {
    this.#dragging = false;
    this.#dragSourceParticipant = undefined;
    this.root.host.toggleAttribute("data-dragging", false);
    this.clearHoveredVolunteer();
    this.clearActiveDropTargets();
    this.clearParticipantDropzoneStates();
  }

  private handleVolunteerMouseOver(event: MouseEvent): void {
    if (this.#dragging) {
      return;
    }

    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }

    const volunteer = target.closest<HTMLElement>("[data-volunteer-hover-key]");
    if (!volunteer) {
      return;
    }

    this.clearHoveredVolunteer();
    volunteer.dataset.hovered = "true";
  }

  private handleVolunteerMouseOut(event: MouseEvent): void {
    if (this.#dragging) {
      return;
    }

    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }

    const volunteer = target.closest<HTMLElement>("[data-volunteer-hover-key]");
    if (!volunteer) {
      return;
    }

    const relatedTarget = event.relatedTarget;
    if (relatedTarget instanceof Element && relatedTarget.closest("[data-volunteer-hover-key]") === volunteer) {
      return;
    }

    delete volunteer.dataset.hovered;
  }

  private clearHoveredVolunteer(): void {
    const hovered = this.root.querySelector<HTMLElement>("[data-volunteer-hover-key][data-hovered='true']");
    if (hovered) {
      delete hovered.dataset.hovered;
    }
  }

  private clearActiveDropTargets(): void {
    this.root.querySelectorAll<HTMLElement>("[data-drop-active='true']").forEach((element) => {
      delete element.dataset.dropActive;
    });
  }

  private clearParticipantDropzoneStates(): void {
    this.root.querySelectorAll<HTMLElement>("[data-assignment-phase-id]").forEach((element) => {
      delete element.dataset.dropPossible;
      delete element.dataset.dropReason;
      const hint = element.querySelector<HTMLElement>(".assignment-dropzone-hint");
      if (hint) {
        hint.textContent = element.dataset.role === "FIGHTER" ? "Drop contender" : "Drop volunteer";
      }
    });
  }

  private updateParticipantDropzoneStates(): void {
    this.clearParticipantDropzoneStates();
    const dragSource = this.#dragSourceParticipant;
    if (!dragSource || dragSource.kind !== "fighter" || !this.#scheduleData) {
      return;
    }

    for (const dropzone of this.root.querySelectorAll<HTMLElement>("[data-assignment-phase-id][data-role='FIGHTER']")) {
      const phase = this.findScheduledPhase(dropzone.dataset.assignmentPhaseId ?? "");
      if (!phase) {
        continue;
      }

      const dropState = this.getParticipantDropState(phase.id, dragSource.userId, "FIGHTER");
      dropzone.dataset.dropPossible = String(dropState.valid);
      if (!dropState.valid) {
        dropzone.dataset.dropReason = dropState.reason ?? "Unavailable";
      }
      const hint = dropzone.querySelector<HTMLElement>(".assignment-dropzone-hint");
      if (hint) {
        hint.textContent = dropState.valid ? "Drop contender" : dropState.reason ?? "Unavailable";
      }
    }
  }

  private getParticipantDropState(scheduledPhaseId: string, participantId: string, role: ScheduleRole): { valid: boolean; reason?: string } {
    const phase = this.findScheduledPhase(scheduledPhaseId);
    if (!phase) {
      return { valid: false, reason: "This target is unavailable." };
    }

    if (role === "FIGHTER") {
      const participantTournamentId = this.#dragSourceParticipant?.userId === participantId
        ? this.#dragSourceParticipant.tournamentId
        : this.findParticipantTournamentId(participantId);
      if (!participantTournamentId || phase.stage.tournament.id !== participantTournamentId) {
        return { valid: false, reason: "This contender belongs to a different tournament." };
      }

      const fighterCount = phase.assignments.filter((assignment) => assignment.role === "FIGHTER").length;
      if (fighterCount >= this.getFighterLimit(phase)) {
        return { valid: false, reason: "This contender slot is already full." };
      }
    }

    const timeSlot = this.findTimeSlotForScheduledPhase(scheduledPhaseId);
    if (!timeSlot) {
      return { valid: false, reason: "This target is unavailable." };
    }

    const alreadyBooked = timeSlot.scheduledPhases.some((candidate) =>
      candidate.assignments.some((assignment) => assignment.userId === participantId),
    );
    if (alreadyBooked) {
      return { valid: false, reason: "This participant is already booked in that time slot." };
    }

    return { valid: true };
  }

  private findScheduledPhase(scheduledPhaseId: string): ApiScheduledPhase | undefined {
    for (const timeSlot of this.#scheduleData?.schedule.timeSlots ?? []) {
      const scheduledPhase = timeSlot.scheduledPhases.find((candidate) => candidate.id === scheduledPhaseId);
      if (scheduledPhase) {
        return scheduledPhase;
      }
    }
    return undefined;
  }

  private findTimeSlotForScheduledPhase(scheduledPhaseId: string): ApiScheduleTimeSlot | undefined {
    return this.#scheduleData?.schedule.timeSlots.find((timeSlot) =>
      timeSlot.scheduledPhases.some((candidate) => candidate.id === scheduledPhaseId),
    );
  }

  private findParticipantTournamentId(participantId: string): string | undefined {
    for (const tournament of this.#scheduleData?.event.tournaments ?? []) {
      if (tournament.entries.some((entry) => entry.userId === participantId)) {
        return tournament.id;
      }
    }
    return undefined;
  }

  private getFighterLimit(placement: ApiScheduledPhase): number {
    return Math.max(1, placement.stage.maxPoolSize ?? placement.stage.preferredPoolSize ?? 6);
  }

  private renderFighterAssignmentSlots(assignments: NonNullable<ApiScheduledPhase["assignments"]>, limit: number): string {
    const slotCount = Math.max(limit, assignments.length);
    return Array.from({ length: slotCount }, (_value, index) => {
      const assignment = assignments[index];
      if (!assignment) {
        return `<div class="fighter-assignment-slot fighter-assignment-slot-empty"><em>Open slot</em></div>`;
      }

      return `
        <span class="fighter-assignment-slot fighter-assignment-slot-filled" data-volunteer-hover-key="assignment:${escapeHtml(assignment.id)}">
          <span class="fighter-assignment-slot-name">${escapeHtml(personName(assignment.user))}</span>
          ${this.renderNotCheckedInMarker(assignment.userId, personName(assignment.user))}
          <button type="button" data-click-action="delete-assignment" data-id="${escapeHtml(assignment.id)}" aria-label="Remove ${escapeHtml(personName(assignment.user))}" title="Remove ${escapeHtml(personName(assignment.user))}">×</button>
          ${this.renderParticipantTooltip(assignment.userId, personName(assignment.user))}
        </span>
      `;
    }).join("");
  }

  private participantOf(userId: string): ApiEventParticipant | undefined {
    return this.#participants.find((participant) => participant.userId === userId);
  }

  /** The skills-and-wishes tooltip of an assigned person, when the participants list has them. */
  private renderParticipantTooltip(userId: string, username: string): string {
    const participant = this.participantOf(userId);
    return participant ? renderVolunteerTooltip(username, participant) : "";
  }

  private getAssignedParticipantIdsForTimeSlot(timeSlotId: string): Set<string> {
    const ids = new Set<string>();
    const timeSlot = this.#scheduleData?.schedule.timeSlots.find((slot) => slot.id === timeSlotId);
    if (!timeSlot) {
      return ids;
    }
    for (const phase of timeSlot.scheduledPhases) {
      for (const assignment of phase.assignments ?? []) {
        ids.add(assignment.userId);
      }
    }
    return ids;
  }

  /** Who is placed as a fighter, per tournament: someone may fight in several tournaments of the Event. */
  private getAssignedFighterKeys(): Set<string> {
    const keys = new Set<string>();
    for (const timeSlot of this.#scheduleData?.schedule.timeSlots ?? []) {
      for (const scheduledPhase of timeSlot.scheduledPhases) {
        for (const assignment of scheduledPhase.assignments ?? []) {
          if (assignment.role === "FIGHTER") {
            keys.add(fighterKey(scheduledPhase.stage.tournament.id, assignment.userId));
          }
        }
      }
    }
    return keys;
  }

  private async handleRandomAssignFighters(): Promise<void> {
    const scheduleData = this.#scheduleData;
    if (!scheduleData) {
      return;
    }

    this.#assigningFighters = true;
    this.#error = undefined;
    this.renderPlanner();

    try {
      const usedFighterKeys = this.getAssignedFighterKeys();
      const checkedInOnly = this.checkedInOnly();
      const blockedTimeSlotsByUserId = this.buildBlockedTimeSlotsByUserId(scheduleData.schedule.timeSlots);
      const poolStates = this.buildPoolStates(scheduleData.schedule.timeSlots);
      const tournamentPoolStates = new Map<string, Array<PoolState>>();
      for (const poolState of poolStates) {
        const states = tournamentPoolStates.get(poolState.tournamentId) ?? [];
        states.push(poolState);
        tournamentPoolStates.set(poolState.tournamentId, states);
      }
      // Sort pool phases by time slot order for stable assignment.
      for (const states of tournamentPoolStates.values()) {
        states.sort((left, right) => {
          const leftIndex = scheduleData.schedule.timeSlots.findIndex((slot) => slot.id === left.timeSlotId);
          const rightIndex = scheduleData.schedule.timeSlots.findIndex((slot) => slot.id === right.timeSlotId);
          if (leftIndex !== rightIndex) return leftIndex - rightIndex;
          return left.scheduledPhaseId.localeCompare(right.scheduledPhaseId);
        });
      }

      for (const tournament of scheduleData.event.tournaments) {
        const fighters = tournament.entries
          .filter((entry) => entry.participantStatus !== "WITHDRAWN" && !usedFighterKeys.has(fighterKey(tournament.id, entry.userId)) && (!checkedInOnly || entry.checkedIn))
          .sort((left, right) => {
            const leftSeed = left.seed ?? Number.MAX_SAFE_INTEGER;
            const rightSeed = right.seed ?? Number.MAX_SAFE_INTEGER;
            if (leftSeed !== rightSeed) return leftSeed - rightSeed;
            return personName(left.user).localeCompare(personName(right.user));
          });

        const phases = tournamentPoolStates.get(tournament.id) ?? [];
        for (const fighter of fighters) {
          const candidates = phases
            .filter((phaseState) =>
              phaseState.assignedCount < phaseState.limit
              && !(blockedTimeSlotsByUserId.get(fighter.userId)?.has(phaseState.timeSlotId) ?? false),
            )
            .sort((left, right) => {
              const leftPriority = left.assignedCount < left.preferredCount ? 0 : 1;
              const rightPriority = right.assignedCount < right.preferredCount ? 0 : 1;
              if (leftPriority !== rightPriority) return leftPriority - rightPriority;
              if (left.assignedCount !== right.assignedCount) return left.assignedCount - right.assignedCount;
              return left.scheduledPhaseId.localeCompare(right.scheduledPhaseId);
            });

          const target = candidates[0];
          if (!target) {
            continue;
          }

          const assignment = await this.#api.createScheduledAssignment(target.scheduledPhaseId, {
            userId: fighter.userId,
            role: "FIGHTER",
          });
          this.addAssignmentToSchedule(target.scheduledPhaseId, assignment);
          target.assignedCount += 1;
          usedFighterKeys.add(fighterKey(tournament.id, fighter.userId));
          const timeSlotsForUser = blockedTimeSlotsByUserId.get(fighter.userId) ?? new Set<string>();
          timeSlotsForUser.add(target.timeSlotId);
          blockedTimeSlotsByUserId.set(fighter.userId, timeSlotsForUser);
        }
      }

      await this.load();
    } catch (error) {
      this.#error = error instanceof Error ? error.message : "The fighters could not be assigned.";
      this.renderPlanner();
    } finally {
      this.#assigningFighters = false;
      this.renderPlanner();
    }
  }


  private async handleAutoAssignVolunteers(): Promise<void> {
    const scheduleData = this.#scheduleData;
    if (!scheduleData) {
      return;
    }

    this.#assigningVolunteers = true;
    this.#error = undefined;
    this.renderPlanner();

    try {
      const counts: Array<[ScheduleRole & VolunteerRole, number]> = [
        ["JUDGE", this.#autoJudgeCount],
        ["JURY", this.#autoJuryCount],
        ["TABLE", this.#autoTableCount],
        ["FACILITATOR", this.#autoFacilitatorCount],
      ];

      const volunteers = volunteerCandidates(this.#participants);

      const blockedTimeSlotsByUserId = this.buildBlockedTimeSlotsByUserId(scheduleData.schedule.timeSlots);
      const poolPhases = this.buildPoolStates(scheduleData.schedule.timeSlots);
      const assignedFightersByTournamentId = new Map<string, Set<string>>();
      for (const timeSlot of scheduleData.schedule.timeSlots) {
        for (const phase of timeSlot.scheduledPhases) {
          for (const assignment of phase.assignments ?? []) {
            if (assignment.role !== "FIGHTER") continue;
            const tournamentId = phase.stage.tournament.id;
            const fighters = assignedFightersByTournamentId.get(tournamentId) ?? new Set<string>();
            fighters.add(assignment.userId);
            assignedFightersByTournamentId.set(tournamentId, fighters);
          }
        }
      }
      // sort by time slot
      poolPhases.sort((left, right) => {
        const leftIndex = scheduleData.schedule.timeSlots.findIndex((slot) => slot.id === left.timeSlotId);
        const rightIndex = scheduleData.schedule.timeSlots.findIndex((slot) => slot.id === right.timeSlotId);
        if (leftIndex !== rightIndex) return leftIndex - rightIndex;
        return left.scheduledPhaseId.localeCompare(right.scheduledPhaseId);
      });

      // Keep one free pool phase for a fighter until their bout time has been scheduled.
      const keepsTimeToFight = (volunteer: VolunteerCandidate): boolean => volunteer.fightsInTournamentIds.every((tournamentId) => {
        if (assignedFightersByTournamentId.get(tournamentId)?.has(volunteer.userId)) return true;
        const ownPhases = poolPhases.filter((state) => state.tournamentId === tournamentId);
        if (ownPhases.length === 0) return true;
        const unblocked = ownPhases.filter((state) => !blockedTimeSlotsByUserId.get(volunteer.userId)?.has(state.timeSlotId));
        return unblocked.length > 1;
      });

      for (const [role, count] of counts) {
        if (count <= 0) continue;
        for (let i = 0; i < count; i++) {
          for (const phaseState of poolPhases) {
            const phase = this.findScheduledPhase(phaseState.scheduledPhaseId);
            if (!phase) continue;
            const phaseUsed = new Set<string>();
            for (const assignment of phase.assignments ?? []) phaseUsed.add(assignment.userId);

            const volunteer = pickVolunteer(volunteers, role, (userId) => {
              if (phaseUsed.has(userId)) return true;
              if (blockedTimeSlotsByUserId.get(userId)?.has(phaseState.timeSlotId)) return true;
              const candidate = volunteers.find((item) => item.userId === userId);
              return candidate !== undefined && !keepsTimeToFight(candidate);
            });
            if (!volunteer) continue;

            const assignment = await this.#api.createScheduledAssignment(phaseState.scheduledPhaseId, {
              userId: volunteer.userId,
              role,
            });
            this.addAssignmentToSchedule(phaseState.scheduledPhaseId, assignment);
            phaseState.assignedCount = phaseState.assignedCount; // no change for volunteers
            const timeSlotsForUser = blockedTimeSlotsByUserId.get(volunteer.userId) ?? new Set<string>();
            timeSlotsForUser.add(phaseState.timeSlotId);
            blockedTimeSlotsByUserId.set(volunteer.userId, timeSlotsForUser);
            phase.assignments = [...(phase.assignments ?? []), assignment];
          }
        }
      }

      await this.load();
    } catch (error) {
      this.#error = error instanceof Error ? error.message : "The volunteers could not be assigned.";
      this.renderPlanner();
    } finally {
      this.#assigningVolunteers = false;
      this.renderPlanner();
    }
  }


  private buildPoolStates(timeSlots: ApiEventSchedule["timeSlots"]): PoolState[] {
    const states: PoolState[] = [];
    for (const timeSlot of timeSlots) {
      for (const scheduledPhase of timeSlot.scheduledPhases) {
        if (scheduledPhase.stage.type !== "POOL") {
          continue;
        }

        const assignedCount = scheduledPhase.assignments?.filter((assignment) => assignment.role === "FIGHTER").length ?? 0;
        const limit = this.getFighterLimit(scheduledPhase);
        const preferredCount = Math.max(1, scheduledPhase.stage.preferredPoolSize ?? limit);
        states.push({
          scheduledPhaseId: scheduledPhase.id,
          tournamentId: scheduledPhase.stage.tournament.id,
          timeSlotId: scheduledPhase.timeSlotId,
          assignedCount,
          limit,
          preferredCount,
        });
      }
    }

    return states;
  }

  private buildBlockedTimeSlotsByUserId(timeSlots: ApiScheduleTimeSlot[]): Map<string, Set<string>> {
    const blocked = new Map<string, Set<string>>();
    for (const timeSlot of timeSlots) {
      for (const scheduledPhase of timeSlot.scheduledPhases) {
        for (const assignment of scheduledPhase.assignments ?? []) {
          const timeSlotsForUser = blocked.get(assignment.userId) ?? new Set<string>();
          timeSlotsForUser.add(timeSlot.id);
          blocked.set(assignment.userId, timeSlotsForUser);
        }
      }
    }

    return blocked;
  }

  private shuffle<T>(items: T[]): T[] {
    const shuffled = [...items];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1));
      const value = shuffled[index]!;
      const swapValue = shuffled[swapIndex]!;
      shuffled[index] = swapValue;
      shuffled[swapIndex] = value;
    }
    return shuffled;
  }

}

interface PoolState {
  scheduledPhaseId: string;
  tournamentId: string;
  timeSlotId: string;
  assignedCount: number;
  limit: number;
  preferredCount: number;
}

/** Whether a volunteer fits a role: a wish for it, or (judge and jury) a level for it. */
function volunteerHasSkill(participant: ApiEventParticipant, role: VolunteerRole): boolean {
  if (role === "JUDGE") return participant.preferences.JUDGE || participantSkillLevel(participant.skills.JUDGE) > 0;
  if (role === "JURY") return participant.preferences.JURY || participantSkillLevel(participant.skills.JURY) > 0;
  if (role === "TABLE") return participant.preferences.TABLE;
  return participant.preferences.OTHER;
}

/** Judge and jury levels: stars for the level that counts (assessed, else self), and both levels as text. */
function renderVolunteerSkills(participant: ApiEventParticipant): string {
  return (["JUDGE", "JURY"] as const)
    .map((skillName) => {
      const skill = participant.skills[skillName];
      const level = participantSkillLevel(skill);
      if (level <= 0 && skill.self === null && skill.assessed === null) return "";
      const label = skillName === "JUDGE" ? "Judge" : "Jury";
      const stars = Array.from({ length: level }, () => "&#9733;").join("");
      const levels = [skill.self !== null ? `self ${skill.self}` : "", skill.assessed ? `assessed ${skill.assessed.level}` : ""].filter(Boolean).join(" · ");
      return `<span class="volunteer-skill"><span class="volunteer-skill-label">${escapeHtml(label)}</span><span class="volunteer-skill-stars" aria-hidden="true">${stars}</span><span class="volunteer-skill-levels">${escapeHtml(levels)}</span></span>`;
    })
    .join("");
}

function renderVolunteerTooltip(username: string, participant: ApiEventParticipant): string {
  const skillMarkup = renderVolunteerSkills(participant);
  const wishMarkup = renderVolunteerWishes(participant);
  if (!skillMarkup && !wishMarkup) {
    return "";
  }

  return `
    <div class="volunteer-tooltip" role="tooltip">
      <div class="volunteer-tooltip-name">${escapeHtml(username)}</div>
      ${skillMarkup ? `<div class="volunteer-tooltip-section"><span class="volunteer-tooltip-heading">Skills</span>${skillMarkup}</div>` : ""}
      ${wishMarkup ? `<div class="volunteer-tooltip-section"><span class="volunteer-tooltip-heading">Wensen</span>${wishMarkup}</div>` : ""}
    </div>
  `;
}

/** The roles the person would like to do at this Event. */
function renderVolunteerWishes(participant: ApiEventParticipant): string {
  const labels: Array<[keyof ApiEventParticipant["preferences"], string]> = [
    ["JUDGE", "Judge"],
    ["JURY", "Jury"],
    ["TABLE", "Table"],
    ["OTHER", "Facilitator"],
  ];

  return labels
    .filter(([role]) => participant.preferences[role])
    .map(([, label]) => `<span class="volunteer-wish">${escapeHtml(label)}</span>`)
    .join("");
}

function requireFormString(data: FormData, name: string): string {
  const value = data.get(name);
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${name} is required.`);
  }
  return value.trim();
}

function optionalFormString(data: FormData, name: string): string | null {
  const value = data.get(name);
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function requirePositiveFormNumber(data: FormData, name: string): number {
  const value = Number(data.get(name));
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return value;
}

function parseTimeInput(value: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) {
    throw new Error("Enter a valid start time.");
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) {
    throw new Error("Enter a valid start time.");
  }
  return hours * 60 + minutes;
}

function formatTime(minutes: number): string {
  const normalized = ((minutes % (24 * 60)) + 24 * 60) % (24 * 60);
  return `${String(Math.floor(normalized / 60)).padStart(2, "0")}:${String(normalized % 60).padStart(2, "0")}`;
}

function stageLabel(type: string): string {
  switch (type) {
    case "POOL":
      return "Pool";
    case "ELIMINATION":
      return "Elimination";
    case "SEMI_FINAL":
      return "Semi-final";
    case "BRONZE_FINAL":
      return "Bronze final";
    case "FINAL":
      return "Final";
    default:
      return type;
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

interface TournamentSuggestion {
  tournamentId: string;
  tournamentName: string;
  color: string;
  participantCount: number;
  poolSizes: number[];
  poolCount: number;
  waveLengths: number[];
  firstSlotLengthMinutes: number;
  eliminationLengthMinutes: number;
  longestSlotMinutes: number;
  totalMinutes: number;
  matchBlockMinutes: number;
  minPoolSize: number;
  maxPoolSize: number;
  preferredPoolSize: number;
  reason: string;
  warnings: string[];
}

function buildEventSuggestions(event: ApiEvent): TournamentSuggestion[] {
  const arenaCount = Math.max(1, event.arenas.length);
  return [...event.tournaments]
    .sort((left, right) => left.order - right.order || left.name.localeCompare(right.name))
    .map((tournament) => buildTournamentSuggestion(tournament, arenaCount, event.ruleset));
}

function buildTournamentSuggestion(
  tournament: ApiEvent["tournaments"][number],
  arenaCount: number,
  eventRuleset: ApiRuleset | null,
): TournamentSuggestion {
  const poolStage = tournament.stages.find((stage) => stage.type === "POOL");
  const eliminationStage = tournament.stages.find((stage) => stage.type === "ELIMINATION" || stage.type === "SEMI_FINAL" || stage.type === "BRONZE_FINAL" || stage.type === "FINAL");
  const participantCount = tournament.entries.filter((entry) => entry.participantStatus !== "WITHDRAWN").length;
  const ruleset = resolveStageRuleset(poolStage?.ruleset ?? tournament.ruleset ?? eventRuleset);
  const minPoolSize = poolStage?.minPoolSize ?? 4;
  const maxPoolSize = poolStage?.maxPoolSize ?? 6;
  const preferredPoolSize = poolStage?.preferredPoolSize ?? 5;
  const timeBetweenMatchesMinutes = poolStage?.timeBetweenMatchesMinutes ?? 2;
  const matchMinutes = Math.max(1, Math.ceil((ruleset?.definition?.matchParameters.maxDurationSeconds ?? 180) / 60));
  const matchBlockMinutes = matchMinutes + timeBetweenMatchesMinutes;
  const eliminationParticipantCount = resolveEliminationParticipantCount(poolStage, eliminationStage, participantCount);
  const eliminationLengthMinutes = calculateEliminationDurationMinutes(eliminationParticipantCount, arenaCount, matchBlockMinutes);
  const warnings: string[] = [];

  if (!poolStage) {
    warnings.push("No pool stage settings were found; default pool limits were used.");
  }

  if (participantCount === 0) {
    warnings.push("No participants are registered yet.");
    return {
      tournamentId: tournament.id,
      tournamentName: tournament.name,
      color: tournament.color,
      participantCount,
      poolSizes: [],
      poolCount: 0,
      waveLengths: [],
      firstSlotLengthMinutes: 0,
      eliminationLengthMinutes,
      longestSlotMinutes: eliminationLengthMinutes,
      totalMinutes: 0,
      matchBlockMinutes,
      minPoolSize,
      maxPoolSize,
      preferredPoolSize,
      reason: "No participant data is available yet.",
      warnings,
    };
  }

  const distribution = buildPoolDistribution(
    participantCount,
    minPoolSize,
    maxPoolSize,
    preferredPoolSize,
    arenaCount,
    matchMinutes,
    timeBetweenMatchesMinutes,
  );
  if (!distribution) {
    warnings.push("The participant count does not fit the configured pool limits.");
    const fallbackSize = participantCount;
    const poolSizes = [fallbackSize];
    const waveLengths = [calculatePoolDurationMinutes(fallbackSize, matchMinutes, timeBetweenMatchesMinutes)];
    return {
      tournamentId: tournament.id,
      tournamentName: tournament.name,
      color: tournament.color,
      participantCount,
      poolSizes,
      poolCount: poolSizes.length,
      waveLengths,
      firstSlotLengthMinutes: waveLengths[0] ?? 0,
      eliminationLengthMinutes,
      longestSlotMinutes: Math.max(eliminationLengthMinutes, ...waveLengths),
      totalMinutes: waveLengths.reduce((sum, duration) => sum + duration, 0) + eliminationLengthMinutes,
      matchBlockMinutes,
      minPoolSize,
      maxPoolSize,
      preferredPoolSize,
      reason: `Fallback to a single pool of ${fallbackSize}; elimination length ${formatDuration(eliminationLengthMinutes)}.`,
      warnings,
    };
  }

  const poolDurations = distribution.sizes.map((size) => calculatePoolDurationMinutes(size, matchMinutes, timeBetweenMatchesMinutes));
  const waveLengths = chunkDurations(poolDurations, arenaCount);
  const totalMinutes = waveLengths.reduce((sum, duration) => sum + duration, 0) + eliminationLengthMinutes;
  const firstSlotLengthMinutes = waveLengths[0] ?? 0;
  const longestSlotMinutes = Math.max(eliminationLengthMinutes, ...waveLengths);
  const longestPool = distribution.sizes[0] ?? participantCount;
  const shortestPool = distribution.sizes[distribution.sizes.length - 1] ?? participantCount;

  return {
    tournamentId: tournament.id,
    tournamentName: tournament.name,
    color: tournament.color,
    participantCount,
    poolSizes: distribution.sizes,
    poolCount: distribution.sizes.length,
    waveLengths,
    firstSlotLengthMinutes,
    eliminationLengthMinutes,
    longestSlotMinutes,
    totalMinutes,
    matchBlockMinutes,
    minPoolSize,
    maxPoolSize,
    preferredPoolSize,
    reason: `Balanced across ${distribution.sizes.length} pools with sizes ${distribution.sizes.join(", ")}; elimination length ${formatDuration(eliminationLengthMinutes)}.`,
    warnings: [
      ...(distribution.sizes.some((size) => size < minPoolSize || size > maxPoolSize)
        ? ["One or more pools fall outside the configured limits."]
        : []),
      ...(longestPool !== shortestPool ? [`Pool sizes vary between ${shortestPool} and ${longestPool}.`] : []),
      ...warnings,
    ],
  };
}

function resolveStageRuleset(ruleset: ApiRuleset | null | undefined): ApiRuleset | null {
  return ruleset ?? null;
}

function resolveEliminationParticipantCount(
  poolStage: ApiStage | undefined,
  eliminationStage: ApiStage | undefined,
  participantCount: number,
): number {
  if (eliminationStage?.eliminationParticipantCount !== null && eliminationStage?.eliminationParticipantCount !== undefined) {
    return eliminationStage.eliminationParticipantCount;
  }

  if (poolStage?.preferredPoolSize !== null && poolStage?.preferredPoolSize !== undefined) {
    return poolStage.preferredPoolSize;
  }

  return Math.min(Math.max(1, participantCount), 5);
}

function calculateEliminationDurationMinutes(participantCount: number, arenaCount: number, matchBlockMinutes: number): number {
  if (participantCount <= 1) {
    return 0;
  }

  let remainingParticipants = participantCount;
  let totalMinutes = 0;
  while (remainingParticipants > 1) {
    const matchesThisRound = Math.floor(remainingParticipants / 2);
    if (matchesThisRound > 0) {
      totalMinutes += Math.ceil(matchesThisRound / arenaCount) * matchBlockMinutes;
    }
    remainingParticipants = Math.ceil(remainingParticipants / 2);
  }

  return roundUpToFive(totalMinutes);
}

function buildPoolDistribution(
  participantCount: number,
  minPoolSize: number,
  maxPoolSize: number,
  preferredPoolSize: number,
  arenaCount: number,
  matchMinutes: number,
  timeBetweenMatchesMinutes: number,
): { sizes: number[] } | undefined {
  if (participantCount < minPoolSize) {
    return undefined;
  }

  const minPools = Math.ceil(participantCount / maxPoolSize);
  const maxPools = Math.floor(participantCount / minPoolSize);
  let best: { sizes: number[]; totalMinutes: number; deviation: number; spread: number } | undefined;

  for (let poolCount = minPools; poolCount <= maxPools; poolCount += 1) {
    const sizes = createBalancedPoolSizes(participantCount, poolCount, minPoolSize, maxPoolSize, preferredPoolSize);
    if (!sizes) {
      continue;
    }

    const totalDeviation = sizes.reduce((sum, size) => sum + Math.abs(size - preferredPoolSize), 0);
    const spread = Math.max(...sizes) - Math.min(...sizes);
    const totalMinutes = estimateTournamentDurationMinutes(sizes, arenaCount, matchMinutes, timeBetweenMatchesMinutes);
    const candidate = { sizes, totalMinutes, deviation: totalDeviation, spread };
    if (!best) {
      best = candidate;
      continue;
    }

    const currentScore = [best.totalMinutes, best.deviation, best.spread, best.sizes.length];
    const nextScore = [candidate.totalMinutes, candidate.deviation, candidate.spread, candidate.sizes.length];
    if (compareScores(nextScore, currentScore) < 0) {
      best = candidate;
    }
  }

  return best ? { sizes: best.sizes } : undefined;
}

function createBalancedPoolSizes(
  participantCount: number,
  poolCount: number,
  minPoolSize: number,
  maxPoolSize: number,
  preferredPoolSize: number,
): number[] | undefined {
  if (participantCount < poolCount * minPoolSize || participantCount > poolCount * maxPoolSize) {
    return undefined;
  }

  const target = clamp(preferredPoolSize, minPoolSize, maxPoolSize);
  const sizes = Array.from({ length: poolCount }, () => target);
  let remaining = participantCount - target * poolCount;

  if (remaining > 0) {
    while (remaining > 0) {
      let changed = false;
      for (let index = 0; index < sizes.length && remaining > 0; index += 1) {
        const current = sizes[index];
        if (current === undefined || current >= maxPoolSize) {
          continue;
        }
        sizes[index] = current + 1;
        remaining -= 1;
        changed = true;
      }
      if (!changed) {
        return undefined;
      }
    }
  } else if (remaining < 0) {
    while (remaining < 0) {
      let changed = false;
      for (let index = sizes.length - 1; index >= 0 && remaining < 0; index -= 1) {
        const current = sizes[index];
        if (current === undefined || current <= minPoolSize) {
          continue;
        }
        sizes[index] = current - 1;
        remaining += 1;
        changed = true;
      }
      if (!changed) {
        return undefined;
      }
    }
  }

  return sizes.sort((left, right) => right - left);
}

function estimateTournamentDurationMinutes(
  poolSizes: number[],
  arenaCount: number,
  matchMinutes: number,
  timeBetweenMatchesMinutes: number,
): number {
  const poolDurations = poolSizes.map((size) => calculatePoolDurationMinutes(size, matchMinutes, timeBetweenMatchesMinutes));
  return chunkDurations(poolDurations, arenaCount).reduce((sum, duration) => sum + duration, 0);
}

function calculatePoolDurationMinutes(poolSize: number, matchMinutes: number, timeBetweenMatchesMinutes: number): number {
  const matchCount = (poolSize * (poolSize - 1)) / 2;
  if (matchCount <= 0) {
   return 0;
  }

  const exactMinutes = (matchCount * matchMinutes) + Math.max(0, matchCount - 1) * timeBetweenMatchesMinutes;
  return roundUpToFive(Math.max(matchMinutes + timeBetweenMatchesMinutes, exactMinutes));
}

function chunkDurations(durations: number[], arenaCount: number): number[] {
  if (durations.length === 0) {
    return [];
  }

  const sorted = [...durations].sort((left, right) => right - left);
  const waveLengths: number[] = [];
  for (let index = 0; index < sorted.length; index += arenaCount) {
    waveLengths.push(Math.max(...sorted.slice(index, index + arenaCount)));
  }

  return waveLengths;
}

function compareScores(left: number[], right: number[]): number {
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const delta = (left[index] ?? 0) - (right[index] ?? 0);
    if (delta !== 0) {
      return delta;
    }
  }

  return 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundUpToFive(minutes: number): number {
  return Math.ceil(minutes / 5) * 5;
}

function formatDuration(minutes: number): string {
  if (minutes <= 0) {
    return "0 min";
  }

  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (hours === 0) {
    return `${minutes} min`;
  }

  return remainder === 0 ? `${hours} h` : `${hours} h ${remainder} min`;
}

if (!customElements.get("event-planner-view")) {
  customElements.define("event-planner-view", EventPlannerView);
}
