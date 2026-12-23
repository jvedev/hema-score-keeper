import css from "./event-overview-view.css?raw";
import type { TournamentStructure } from "@hema/event-admin-api";
import { poolNoticeFighters } from "./pool-notice.js";
import { previousTournament, structureChoiceFrom, type TournamentStructureChoice } from "./tournament-structure-defaults.js";

const TOURNAMENT_STRUCTURES: readonly TournamentStructure[] = [
  "POOLS_ELIMINATION_FINALS",
  "POOLS_ELIMINATION",
  "POOLS_FINALS",
  "POOLS_SEMI_FINALS",
  "POOLS_ONLY",
  "ELIMINATION_ONLY",
];
import { BaseComponent } from "../base-component/base-component.js";
import { LOCALE_CHANGE_EVENT, t } from "../../i18n/i18n.js";
import { boutsCsv, csvFileName, downloadCsv } from "../../csv.js";
import { escapeHtml } from "../../utils/escape-html.js";
import {
  ApiError,
  createApiClient,
  type ApiArena,
  type ApiEvent,
  type ApiEventColor,
  type ApiEventCompetition,
  type ApiGoLiveChecklist,
  type EventAction,
  type ApiPoolNotices,
  type OfficialRole,
  type ProtectionCheckMode,
} from "@hema/event-admin-api";
import { ringKeeperLink, ringScoreboardLink, scoreKeeperBaseUrl } from "../event-view/live-rings.js";
import "../invite-share/invite-share.js";
import "../displays-view/displays-view.js";
import "../ruleset-view/ruleset-view.js";
import {
  arenaChanges,
  arenaErrorMessage,
  movedArenaOrders,
  nextArenaOrder,
  readArenaForm,
  renderEventArenas,
} from "../../admin-forms/event-arenas.js";
import {
  eventColorChanges,
  eventColorErrorMessage,
  eventColorLabel,
  movedColorIds,
  readEventColorForm,
  renderEventColors,
} from "../../admin-forms/event-colors.js";

const OFFICIAL_ROLES: readonly OfficialRole[] = ["JUDGE", "JURY", "TABLE", "FACILITATOR"];

/** Refusal reasons with their own explanation in `events.refusal.*`. */
const KNOWN_REFUSALS = [
  "TRANSITION_NOT_ALLOWED",
  "PLACE_AND_DATE_REQUIRED",
  "NO_SCHEDULED_PHASE",
  "BOUTS_STARTED",
  "BOUT_RUNNING",
  "EVENT_READ_ONLY",
  "ALREADY_FOUGHT",
  "CHECK_IN_SLOT",
  "EVENT_LIVE",
  "PARTICIPANT_EXISTS",
  "PARTICIPANT_WITHDRAWN",
  "WITHDRAWAL_APPLIED",
  "CHECK_IN_CLOSED",
  "NO_DESK_ACCESS",
  "WEAPON_EXISTS",
] as const;

const PROTECTION_CHECK_MODES: readonly ProtectionCheckMode[] = ["NONE", "EVENT", "PER_TOURNAMENT"];

/** The server's refusal in words: by its reason code when there is one, else its message. */
export function refusalMessage(error: unknown): string {
  const reason = error instanceof ApiError ? error.body.reason : undefined;
  const known = KNOWN_REFUSALS.find((candidate) => candidate === reason);
  if (known) return t(`events.refusal.${known}`);
  return error instanceof Error ? error.message : String(error);
}

function timeOfDay(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function minutesOf(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

type LifecycleDialog = { kind: "go-live"; checklist: ApiGoLiveChecklist | null } | { kind: "reopen" };

export class EventOverviewView extends BaseComponent {
  static get observedAttributes(): string[] {
    return ["score-keeper-url"];
  }
  #scoreKeeperUrl: string | null = null;
  #liveStatusByTournament: Map<string, { active: boolean; liveTournamentId: string | null; rings: number; bouts: number }> = new Map();
  #liveRingsByTournament: Map<string, any[]> = new Map();
  /** The lifecycle header: a running transition, its refusal and the open dialog. */
  #lifecycle: { busy: boolean; error: string | null; dialog: LifecycleDialog | null } = { busy: false, error: null, dialog: null };
  /** The details form (date, venue, times, minimum officials). */
  #details: { busy: boolean; notice: string | null; error: string | null } = { busy: false, notice: null, error: null };
  #event: ApiEvent | null = null;
  #competitions: ApiEventCompetition[] = [];
  #attachableCompetitions: ApiEventCompetition[] = [];
  /** New checked-in fighters in no pool yet (spec decision 7); the host loads them for Event admins. */
  #poolNotices: ApiPoolNotices | null = null;
  #loading = false;
  #error: string | null = null;
  /** The Event's fighter colour list editor. */
  #colors: { busy: boolean; notice: string | null; error: string | null } = { busy: false, notice: null, error: null };
  /** The Event's arena editor. */
  #arenas: { busy: boolean; notice: string | null; error: string | null } = { busy: false, notice: null, error: null };

  get event(): ApiEvent | null {
    return this.#event;
  }

  set event(value: ApiEvent | null) {
    if (value?.id !== this.#event?.id) {
      this.#lifecycle = { busy: false, error: null, dialog: null };
      this.#details = { busy: false, notice: null, error: null };
    }
    this.#event = value;
    this.#liveRingsByTournament = new Map();
    this.#liveStatusByTournament = new Map();
    if (value) void this.#loadLiveRings(value);
    this.renderView();
  }

  get competitions(): ApiEventCompetition[] {
    return this.#competitions;
  }

  set competitions(value: ApiEventCompetition[]) {
    this.#competitions = value;
    this.renderView();
  }

  /** Standalone Competitions the signed-in user manages, offered by "attach an existing competition". */
  get attachableCompetitions(): ApiEventCompetition[] {
    return this.#attachableCompetitions;
  }

  set attachableCompetitions(value: ApiEventCompetition[]) {
    this.#attachableCompetitions = value;
    this.renderView();
  }

  /** Checked-in fighters who are in no pool yet; shown as a notice under the header (hidden when empty). */
  get poolNotices(): ApiPoolNotices | null {
    return this.#poolNotices;
  }

  set poolNotices(value: ApiPoolNotices | null) {
    this.#poolNotices = value;
    this.renderView();
  }

  get loading(): boolean {
    return this.#loading;
  }

  set loading(value: boolean) {
    this.#loading = value;
    this.renderView();
  }

  get error(): string | null {
    return this.#error;
  }

  set error(value: string | null) {
    this.#error = value;
    this.renderView();
  }

  attributeChangedCallback(name: string, _old: string, newValue: string): void {
    if (name === "score-keeper-url") {
      this.#scoreKeeperUrl = newValue || null;
      if (this.isConnected) this.renderView();
    }
  }

  connectedCallback(): void {
    const attr = this.getAttribute("score-keeper-url");
    if (attr) this.#scoreKeeperUrl = attr;
    this.renderView();
    this.registerEvent(window, LOCALE_CHANGE_EVENT, () => this.renderView());
    // Sections are re-created on every render, so remember the user's choice by click.
    // (`toggle` does not bubble and a listener on the shadow root never saw it.)
    this.registerEvent(this.root, "click", (event) => {
      const summary = event.target instanceof Element ? event.target.closest("summary") : null;
      const section = summary?.parentElement;
      if (summary && section instanceof HTMLDetailsElement && section.classList.contains("collapsible-section")) {
        // The native toggle happens after this click, so persist the state it is about to get.
        const name = section.dataset.section ?? "";
        if (name) this.#setSectionOpen(name, !section.open);
        return;
      }
    });
    // The reopen button stays disabled until a reason is typed (spec section 3.2: reopening needs a reason).
    this.registerEvent(this.root, "input", (event) => {
      if (!(event.target instanceof HTMLTextAreaElement) || !event.target.classList.contains("reopen-reason")) return;
      const confirm = this.root.querySelector<HTMLButtonElement>(".reopen-confirm");
      if (confirm) confirm.disabled = event.target.value.trim() === "" || this.#lifecycle.busy;
    });
    this.registerEvent(this.root, "submit", (event) => {
      const form = event.target instanceof HTMLFormElement ? event.target : null;
      if (form?.dataset.action === "event-color-save") {
        event.preventDefault();
        void this.saveColor(form);
      } else if (form?.dataset.action === "event-color-add") {
        event.preventDefault();
        void this.addColor(form);
      } else if (form?.dataset.action === "arena-save") {
        event.preventDefault();
        void this.saveArena(form);
      } else if (form?.dataset.action === "arena-add") {
        event.preventDefault();
        void this.addArena(form);
      } else if (form?.dataset.action === "event-details-save") {
        event.preventDefault();
        void this.saveDetails(form);
      }
    });
    this.registerEvent(this.root, "click", (event) => {
      const arenaButton = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button[data-arena-id]") : null;
      const arenaId = arenaButton?.dataset.arenaId;
      if (arenaButton && arenaId) {
        if (arenaButton.dataset.action === "arena-move") void this.moveArena(arenaId, arenaButton.dataset.direction === "up" ? "up" : "down");
        else if (arenaButton.dataset.action === "arena-remove") void this.removeArena(arenaId);
        return;
      }
      const publicToggle = event.target instanceof Element ? event.target.closest<HTMLButtonElement>(".public-toggle-btn") : null;
      if (publicToggle) {
        void this.#togglePublic();
        return;
      }

      const transitionButton = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button[data-transition]") : null;
      if (transitionButton?.dataset.transition) {
        void this.startTransition(transitionButton.dataset.transition as EventAction);
        return;
      }
      if (event.target instanceof Element && event.target.closest(".go-live-confirm")) {
        void this.runTransition("GO_LIVE");
        return;
      }
      if (event.target instanceof Element && event.target.closest(".reopen-confirm")) {
        const reason = this.root.querySelector<HTMLTextAreaElement>(".reopen-reason")?.value.trim() ?? "";
        if (reason) void this.runTransition("REOPEN", reason);
        return;
      }
      if (event.target instanceof Element && event.target.closest(".lifecycle-cancel")) {
        this.#lifecycle = { ...this.#lifecycle, dialog: null };
        this.renderView();
        return;
      }
      const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button[data-color-id]") : null;
      const colorId = button?.dataset.colorId;
      if (!button || !colorId) return;
      if (button.dataset.action === "event-color-move") void this.moveColor(colorId, button.dataset.direction === "up" ? "up" : "down");
      else if (button.dataset.action === "event-color-remove") void this.removeColor(colorId);
    });
  }

  /**
   * Starts a lifecycle action: GO_LIVE first shows the go-live checklist and REOPEN asks for a reason; the others run
   * at once. The server decides; a refusal is shown by its reason.
   */
  private async startTransition(action: EventAction): Promise<void> {
    const event = this.#event;
    if (!event || this.#lifecycle.busy) return;
    if (action === "REOPEN") {
      this.#lifecycle = { busy: false, error: null, dialog: { kind: "reopen" } };
      this.renderView();
      return;
    }
    if (action !== "GO_LIVE") {
      await this.runTransition(action);
      return;
    }
    this.#lifecycle = { busy: false, error: null, dialog: { kind: "go-live", checklist: null } };
    this.renderView();
    try {
      const checklist = await createApiClient().goLiveChecklist(event.id);
      if (this.#event?.id !== event.id || this.#lifecycle.dialog?.kind !== "go-live") return;
      this.#lifecycle = { ...this.#lifecycle, dialog: { kind: "go-live", checklist } };
    } catch (error) {
      this.#lifecycle = { busy: false, error: refusalMessage(error), dialog: null };
    }
    this.renderView();
  }

  private async runTransition(action: EventAction, reason?: string): Promise<void> {
    const event = this.#event;
    if (!event || this.#lifecycle.busy) return;
    this.#lifecycle = { ...this.#lifecycle, busy: true, error: null };
    this.renderView();
    try {
      const updated = await createApiClient().transitionEvent(event.id, action, reason);
      if (this.#event?.id !== event.id) return;
      this.#lifecycle = { busy: false, error: null, dialog: null };
      this.event = updated;
      this.dispatchEvent(new CustomEvent("event-updated", { detail: { event: updated }, bubbles: true, composed: true }));
    } catch (error) {
      this.#lifecycle = { busy: false, error: refusalMessage(error), dialog: null };
      this.renderView();
    }
  }

  /** Saves date, venue, address, start and end time and the minimum officials per role. */
  private async saveDetails(form: HTMLFormElement): Promise<void> {
    const event = this.#event;
    if (!event || this.#details.busy) return;
    const data = new FormData(form);
    const text = (name: string): string | null => {
      const value = String(data.get(name) ?? "").trim();
      return value === "" ? null : value;
    };
    const startTimeMinutes = minutesOf(String(data.get("startTime") ?? ""));
    const endText = text("endTime");
    const endTimeMinutes = endText === null ? null : minutesOf(endText);
    const minimumOfficials = Object.fromEntries(OFFICIAL_ROLES.map((role) => [role, Number(data.get(`min-${role}`) ?? 0)])) as Record<OfficialRole, number>;
    const doorAddsAllowed = data.get("doorAddsAllowed") === "on";
    const modeValue = String(data.get("protectionCheckMode") ?? "");
    const protectionCheckMode = PROTECTION_CHECK_MODES.find((mode) => mode === modeValue) ?? event.protectionCheckMode;
    this.#details = { busy: true, notice: null, error: null };
    this.renderView();
    try {
      const updated = await createApiClient().updateEvent(event.id, {
        date: text("date"),
        venueName: text("venueName"),
        address: text("address"),
        ...(startTimeMinutes === null ? {} : { startTimeMinutes }),
        endTimeMinutes,
        minimumOfficials,
        doorAddsAllowed,
        protectionCheckMode,
      });
      if (this.#event?.id !== event.id) return;
      this.#event = {
        ...event,
        date: updated.date,
        venueName: updated.venueName,
        address: updated.address,
        startTimeMinutes: updated.startTimeMinutes,
        endTimeMinutes: updated.endTimeMinutes,
        minimumOfficials: updated.minimumOfficials,
        doorAddsAllowed: updated.doorAddsAllowed,
        protectionCheckMode: updated.protectionCheckMode,
      };
      this.#details = { busy: false, notice: t("events.detailsSaved"), error: null };
    } catch (error) {
      this.#details = { busy: false, notice: null, error: refusalMessage(error) };
    }
    this.renderView();
  }

  #renderLifecycleDialog(): string {
    const dialog = this.#lifecycle.dialog;
    if (!dialog) return "";
    const busy = this.#lifecycle.busy ? " disabled" : "";
    if (dialog.kind === "reopen") {
      return `
        <div class="modal-backdrop">
          <div class="modal reopen-dialog" role="dialog" aria-modal="true">
            <h3>${escapeHtml(t("events.reopenTitle"))}</h3>
            <label class="modal-field">${escapeHtml(t("events.reopenReason"))}
              <textarea class="reopen-reason" rows="3" required></textarea>
            </label>
            <div class="modal-actions">
              <button type="button" class="btn-secondary lifecycle-cancel">${escapeHtml(t("events.cancel"))}</button>
              <button type="button" class="btn-primary-action reopen-confirm" disabled>${escapeHtml(t("events.action.REOPEN"))}</button>
            </div>
          </div>
        </div>
      `;
    }
    const checklist = dialog.checklist;
    const list = (title: string, items: string[]) => items.length === 0 ? "" : `
      <h4>${escapeHtml(title)}</h4>
      <ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
    `;
    const body = !checklist
      ? `<p>${escapeHtml(t("events.goLiveChecklist.loading"))}</p>`
      : (() => {
        const warnings = [
          list(t("events.goLiveChecklist.tournamentsWithoutFighters"), checklist.tournamentsWithoutFighters.map((item) => item.name)),
          list(t("events.goLiveChecklist.unscheduledStages"), checklist.unscheduledStages.map((item) => `${item.tournamentName} · ${item.stageName}`)),
          checklist.scheduleOverrunsEnd ? `<p class="checklist-warning">${escapeHtml(t("events.goLiveChecklist.scheduleOverrunsEnd"))}</p>` : "",
          list(t("events.goLiveChecklist.understaffed"), checklist.understaffedPhases.map((item) => t("events.goLiveChecklist.understaffedItem", {
            time: item.startTime,
            arena: item.arenaName,
            tournament: item.tournamentName,
            stage: item.stageName,
            role: t(`events.officialRole.${item.role}`),
            assigned: item.assigned,
            required: item.required,
          }))),
          list(t("events.goLiveChecklist.notCheckedIn"), (checklist.notCheckedIn ?? []).map((item) => item.name)),
        ].join("");
        return warnings.trim() === ""
          ? `<p>${escapeHtml(t("events.goLiveChecklist.allClear"))}</p>`
          : `<p>${escapeHtml(t("events.goLiveChecklist.intro"))}</p>${warnings}`;
      })();
    return `
      <div class="modal-backdrop">
        <div class="modal go-live-dialog" role="dialog" aria-modal="true">
          <h3>${escapeHtml(t("events.goLiveChecklist.title"))}</h3>
          ${body}
          <div class="modal-actions">
            <button type="button" class="btn-secondary lifecycle-cancel">${escapeHtml(t("events.cancel"))}</button>
            <button type="button" class="btn-primary-action go-live-confirm"${checklist ? busy : " disabled"}>${escapeHtml(t("events.goLiveChecklist.confirm"))}</button>
          </div>
        </div>
      </div>
    `;
  }

  /** "New fighters are not in a pool yet" with a way to the planner; nothing when every checked-in fighter has a pool. */
  #renderPoolNotice(): string {
    const fighters = poolNoticeFighters(this.#poolNotices);
    if (!fighters) return "";
    return `
      <div class="pool-notice" role="status">
        <span>${escapeHtml(t("events.poolNotice.text", { fighters }))}</span>
        <button type="button" class="btn-secondary-action pool-notice-open">${escapeHtml(t("events.poolNotice.open"))}</button>
      </div>
    `;
  }

  #renderDetails(evt: ApiEvent): string {
    const busy = this.#details.busy ? " disabled" : "";
    return `
      <form class="event-details-form" data-action="event-details-save">
        <div class="details-grid">
          <label>${escapeHtml(t("events.date"))} <input name="date" type="date" value="${escapeHtml(evt.date ?? "")}"></label>
          <label>${escapeHtml(t("events.venueName"))} <input name="venueName" value="${escapeHtml(evt.venueName ?? "")}"></label>
          <label class="details-wide">${escapeHtml(t("events.address"))} <input name="address" value="${escapeHtml(evt.address ?? "")}"></label>
          <label>${escapeHtml(t("events.startTime"))} <input name="startTime" type="time" required value="${timeOfDay(evt.startTimeMinutes)}"></label>
          <label>${escapeHtml(t("events.endTime"))} <input name="endTime" type="time" value="${evt.endTimeMinutes === null ? "" : timeOfDay(evt.endTimeMinutes)}"></label>
        </div>
        <fieldset class="details-officials">
          <legend>${escapeHtml(t("events.minimumOfficials"))}</legend>
          ${OFFICIAL_ROLES.map((role) => `
            <label>${escapeHtml(t(`events.officialRole.${role}`))} <input name="min-${role}" type="number" min="0" step="1" required value="${evt.minimumOfficials[role]}"></label>
          `).join("")}
        </fieldset>
        <fieldset class="details-checks">
          <label class="checkbox-row"><input type="checkbox" name="doorAddsAllowed"${evt.doorAddsAllowed ? " checked" : ""}> ${escapeHtml(t("events.settings.doorAdds"))}</label>
          <p class="hint">${escapeHtml(t("events.settings.doorAddsHint"))}</p>
          <label>${escapeHtml(t("events.protectionCheck"))}
            <select name="protectionCheckMode">
              ${PROTECTION_CHECK_MODES.map((mode) => `<option value="${mode}"${evt.protectionCheckMode === mode ? " selected" : ""}>${escapeHtml(t(`events.protectionCheck.${mode}`))}</option>`).join("")}
            </select>
          </label>
        </fieldset>
        ${this.#details.error ? `<p class="event-details-error" role="alert">${escapeHtml(this.#details.error)}</p>` : ""}
        ${this.#details.notice ? `<p class="event-details-notice" role="status">${escapeHtml(this.#details.notice)}</p>` : ""}
        <button type="submit" class="btn-primary-action"${busy}>${escapeHtml(t("events.saveDetails"))}</button>
      </form>
    `;
  }

  /**
   * Runs one change to the colour list and shows the new list. A changed hex also recolours arenas and live rings on
   * the server; this page shows neither, and other pages load the Event again when opened.
   */
  private async runColorAction(work: (eventId: string) => Promise<ApiEventColor[] | { invalid: string } | null>): Promise<void> {
    const event = this.#event;
    if (!event || this.#colors.busy) return;
    this.#colors = { busy: true, notice: null, error: null };
    this.renderView();
    try {
      const outcome = await work(event.id);
      if (outcome === null) this.#colors = { busy: false, notice: null, error: null };
      else if ("invalid" in outcome) this.#colors = { busy: false, notice: null, error: outcome.invalid };
      else {
        if (this.#event?.id === event.id) this.#event = { ...this.#event, colors: outcome };
        this.#colors = { busy: false, notice: t("eventColors.saved"), error: null };
      }
    } catch (error) {
      this.#colors = { busy: false, notice: null, error: eventColorErrorMessage(error) };
    }
    this.renderView();
  }

  /**
   * Runs one change to the arenas and shows the new list. `work` returns the arenas to show, a message for input
   * refused before asking the server, or null when nothing changed.
   */
  private async runArenaAction(work: (event: ApiEvent) => Promise<ApiArena[] | { invalid: string } | null>): Promise<void> {
    const event = this.#event;
    if (!event || this.#arenas.busy) return;
    this.#arenas = { busy: true, notice: null, error: null };
    this.renderView();
    try {
      const outcome = await work(event);
      if (outcome === null) this.#arenas = { busy: false, notice: null, error: null };
      else if ("invalid" in outcome) this.#arenas = { busy: false, notice: null, error: outcome.invalid };
      else {
        if (this.#event?.id === event.id) this.#event = { ...this.#event, arenas: outcome };
        this.#arenas = { busy: false, notice: t("eventArenas.saved"), error: null };
      }
    } catch (error) {
      this.#arenas = { busy: false, notice: null, error: arenaErrorMessage(error) };
    }
    this.renderView();
  }

  private saveArena(form: HTMLFormElement): Promise<void> {
    return this.runArenaAction(async (event) => {
      const arena = event.arenas.find((candidate) => candidate.id === form.dataset.arenaId);
      if (!arena) return null;
      const values = readArenaForm(new FormData(form), event.colors ?? []);
      if ("invalid" in values) return values;
      const changes = arenaChanges(arena, values);
      if (Object.keys(changes).length === 0) return null;
      const saved = await createApiClient().updateArena(arena.id, changes);
      return event.arenas.map((candidate) => (candidate.id === saved.id ? saved : candidate));
    });
  }

  private addArena(form: HTMLFormElement): Promise<void> {
    return this.runArenaAction(async (event) => {
      const values = readArenaForm(new FormData(form), event.colors ?? []);
      if ("invalid" in values) return values;
      const created = await createApiClient().createArena({ eventId: event.id, ...values, order: nextArenaOrder(event.arenas) });
      return [...event.arenas, created];
    });
  }

  private moveArena(arenaId: string, direction: "up" | "down"): Promise<void> {
    return this.runArenaAction(async (event) => {
      const orders = movedArenaOrders(event.arenas, arenaId, direction);
      if (!orders) return null;
      const api = createApiClient();
      const updated = await Promise.all(
        event.arenas.map((arena) => (orders.get(arena.id) === arena.order ? arena : api.updateArena(arena.id, { order: orders.get(arena.id)! }))),
      );
      return updated;
    });
  }

  private removeArena(arenaId: string): Promise<void> {
    const arena = this.#event?.arenas.find((candidate) => candidate.id === arenaId);
    if (!arena || !window.confirm(t("eventArenas.removeConfirm", { name: arena.name }))) return Promise.resolve();
    return this.runArenaAction(async (event) => {
      await createApiClient().deleteArena(arenaId);
      return event.arenas.filter((candidate) => candidate.id !== arenaId);
    });
  }

  private saveColor(form: HTMLFormElement): Promise<void> {
    const color = this.#event?.colors.find((candidate) => candidate.id === form.dataset.colorId);
    const values = readEventColorForm(new FormData(form));
    return this.runColorAction(async () => {
      if (!color) return null;
      if (!values) return { invalid: t("eventColors.nameRequired") };
      const changes = eventColorChanges(color, values);
      if (Object.keys(changes).length === 0) return null;
      const colors = await createApiClient().updateEventColor(color.id, changes);
      // The server recolours the arenas that used the old colour; show the same here.
      const newHex = changes.hex;
      if (newHex && this.#event) {
        this.#event = {
          ...this.#event,
          arenas: this.#event.arenas.map((arena) => ({
            ...arena,
            ...(arena.leftColor === color.hex ? { leftColor: newHex } : {}),
            ...(arena.rightColor === color.hex ? { rightColor: newHex } : {}),
          })),
        };
      }
      return colors;
    });
  }

  private addColor(form: HTMLFormElement): Promise<void> {
    const values = readEventColorForm(new FormData(form));
    return this.runColorAction(async (eventId) => (values ? createApiClient().addEventColor(eventId, values) : { invalid: t("eventColors.nameRequired") }));
  }

  private moveColor(colorId: string, direction: "up" | "down"): Promise<void> {
    const ids = movedColorIds(this.#event?.colors ?? [], colorId, direction);
    return this.runColorAction(async (eventId) => (ids ? createApiClient().reorderEventColors(eventId, ids) : null));
  }

  private removeColor(colorId: string): Promise<void> {
    const color = this.#event?.colors.find((candidate) => candidate.id === colorId);
    if (!color || !window.confirm(t("eventColors.removeConfirm", { name: eventColorLabel(color) }))) return Promise.resolve();
    return this.runColorAction(async () => createApiClient().deleteEventColor(colorId));
  }

  async #loadLiveRings(event: ApiEvent): Promise<void> {
    const api = createApiClient();
    try {
      const result = await api.arenaRings(event.id);
      if (result?.rings) {
        this.#liveRingsByTournament.set("event", result.rings);
      }
    } catch {
      // ignore
    }
    // Also load per-tournament live status for activate buttons.
    for (const tournament of event.tournaments ?? []) {
      try {
        const status = await api.databaseLiveStatus(tournament.id);
        this.#liveStatusByTournament.set(tournament.id, {
          active: !!status?.active,
          liveTournamentId: status?.liveTournamentId ?? null,
          rings: status?.rings ?? 0,
          bouts: status?.bouts ?? 0,
        });
        if (status?.active && status.liveTournamentId) {
          const rings = await api.liveRings(status.liveTournamentId);
          this.#liveRingsByTournament.set(tournament.id, rings);
        }
      } catch {
        // ignore
      }
    }
    if (this.#event?.id === event.id) this.renderView();
  }

  #scoreKeeperBaseUrl(): string {
    return scoreKeeperBaseUrl(this.#scoreKeeperUrl, window.location.origin);
  }

  #renderMonitors(): string {
    const event = this.#event;
    if (!event) return "";
    // Prefer arena-bound rings (available before activation).
    const arenaRings = this.#liveRingsByTournament.get("event");
    if (arenaRings && arenaRings.length > 0) {
      return `
        <div class="monitors-tournament">
          <table class="entries-table">
            <thead>
              <tr>
                <th>${t("tournament.entryName")}</th>
                <th>${t("tournament.keeperToken")}</th>
                <th>${t("tournament.scoreboardToken")}</th>
              </tr>
            </thead>
            <tbody>
              ${arenaRings.map((ring: any) => `
                <tr>
                  <td>${escapeHtml(ring.name)}</td>
                  <td><invite-share heading="${escapeHtml(t("tournament.keeperToken"))}" link="${escapeHtml(ringKeeperLink(this.#scoreKeeperBaseUrl(), ring.keeperToken))}"></invite-share></td>
                  <td><invite-share heading="${escapeHtml(t("tournament.scoreboardToken"))}" link="${escapeHtml(ringScoreboardLink(this.#scoreKeeperBaseUrl(), ring.scoreboardToken))}"></invite-share></td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      `;
    }
    return (event.tournaments ?? [])
      .map((tournament) => {
        const status = this.#liveStatusByTournament.get(tournament.id);
        const rings = this.#liveRingsByTournament.get(tournament.id) ?? [];
        if (!status?.active) {
          return `
            <div class="monitors-tournament">
              <h3>${escapeHtml(tournament.name)}</h3>
              <p class="empty-state">${t("tournament.liveStartsWithEvent")}</p>
            </div>
          `;
        }
        if (rings.length === 0) {
          return `
            <div class="monitors-tournament">
              <h3>${escapeHtml(tournament.name)}</h3>
              <p class="empty-state">${t("events.noLiveRings")}</p>
            </div>
          `;
        }
        return `
          <div class="monitors-tournament">
            <h3>${escapeHtml(tournament.name)}</h3>
            <p class="token-note">${t("tournament.liveStatus", { status: `${status.rings} ${t("tournament.liveRings")}, ${status.bouts} bouts` })}</p>
            <table class="entries-table">
              <thead>
                <tr>
                  <th>${t("tournament.entryName")}</th>
                  <th>${t("tournament.keeperToken")}</th>
                  <th>${t("tournament.scoreboardToken")}</th>
                </tr>
              </thead>
              <tbody>
                ${rings.map((ring: any) => `
                  <tr>
                    <td>${escapeHtml(ring.name)}</td>
                    <td><invite-share heading="${escapeHtml(t("tournament.keeperToken"))}" link="${escapeHtml(ringKeeperLink(this.#scoreKeeperBaseUrl(), ring.keeperToken))}"></invite-share></td>
                    <td><invite-share heading="${escapeHtml(t("tournament.scoreboardToken"))}" link="${escapeHtml(ringScoreboardLink(this.#scoreKeeperBaseUrl(), ring.scoreboardToken))}"></invite-share></td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        `;
      })
      .join("");
  }
  /** Where everybody finds the Event: `<participantAppUrl>/e/<id>`; nothing while it is private. */
  #renderPublicLink(event: ApiEvent): string {
    const base = (this.getAttribute("participant-app-url") ?? "").replace(/\/+$/, "");
    if (!event.isPublic || base === "") return "";
    if (event.status === "DRAFT") return `<p class="public-link">${escapeHtml(t("events.publicLink.draft"))}</p>`;
    const url = `${base}/e/${encodeURIComponent(event.id)}`;
    return `<p class="public-link">
        <span>${escapeHtml(t("events.publicLink"))}:</span>
        <a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(url)}</a>
        <button type="button" class="btn-secondary-action copy-public-link" data-url="${escapeHtml(url)}">${escapeHtml(t("events.publicLink.copy"))}</button>
        <span class="public-link-result" role="status"></span>
      </p>`;
  }

  async #copyPublicLink(url: string): Promise<void> {
    const copied = await Promise.resolve().then(() => navigator.clipboard.writeText(url)).then(() => true, () => false);
    const result = this.root.querySelector(".public-link-result");
    if (result) result.textContent = t(copied ? "events.publicLink.copied" : "events.publicLink.copyFailed");
  }

  async #exportBouts(): Promise<void> {
    const event = this.#event;
    if (!event) return;
    try {
      const { bouts } = await createApiClient().exportEventBouts(event.id);
      this.#lifecycle.error = bouts.length === 0 ? t("events.exportBouts.none") : null;
      if (bouts.length > 0) downloadCsv(csvFileName(event.eventName, "bouts"), boutsCsv(bouts));
    } catch (error) {
      this.#lifecycle.error = error instanceof Error ? error.message : String(error);
    }
    this.renderView();
  }

  async #togglePublic(): Promise<void> {
    const event = this.#event;
    if (!event) return;
    try {
      const api = createApiClient();
      const updated = await api.updateEvent(event.id, { isPublic: !event.isPublic });
      this.#event = { ...event, isPublic: updated.isPublic };
      this.renderView();
    } catch (error) {
      this.#error = error instanceof Error ? error.message : "Failed to update event";
      this.renderView();
    }
  }

  #sectionsStorageKey(): string {
    return `event-overview-sections:${this.#event?.id ?? ""}`;
  }

  #isSectionOpen(name: string, defaultOpen: boolean): boolean {
    try {
      const raw = sessionStorage.getItem(this.#sectionsStorageKey());
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, boolean>;
        if (typeof parsed[name] === "boolean") return parsed[name];
      }
    } catch {
      // ignore
    }
    return defaultOpen;
  }

  #setSectionOpen(name: string, open: boolean): void {
    try {
      const raw = sessionStorage.getItem(this.#sectionsStorageKey());
      const parsed = raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
      parsed[name] = open;
      sessionStorage.setItem(this.#sectionsStorageKey(), JSON.stringify(parsed));
    } catch {
      // ignore
    }
  }

  private renderView(): void {
    if (this.#loading) {
      this.render(css, `<div class="event-loading">${t("events.loading")}</div>`);
      return;
    }

    if (this.#error) {
      this.render(css, `<div class="event-error" role="alert">${escapeHtml(this.#error)}</div>`);
      return;
    }

    if (!this.#event) {
      this.render(css, `<div class="event-empty">${t("events.empty")}</div>`);
      return;
    }

    const evt = this.#event;
    const tournamentList = evt.tournaments ?? [];
    const compList = this.#competitions;
    const attachable = this.#attachableCompetitions.filter((cmp) => cmp.eventId === null);
    const totalComponents = tournamentList.length + compList.length;

    const arenaCount = evt.arenas?.length ?? 0;
    const arenaText =
      arenaCount === 1 ? t("events.arenasCountOne") : t("events.arenasCount", { count: arenaCount });

    const rulesetName = evt.ruleset?.name ?? t("events.noRuleset");

    const html = `
      <div class="event-overview-container">
        <header class="event-overview-header">
          <div class="event-title-group">
            <h1 class="event-title">${escapeHtml(evt.eventName)}</h1>
            <div class="ruleset-info">
              <span>${t("events.rulesetLabel")}: <strong>${escapeHtml(rulesetName)}</strong></span>
            </div>
          </div>
          <div class="header-actions">
            <span class="event-status status-${evt.status.toLowerCase()}">${escapeHtml(t(`events.status.${evt.status}`))}</span>
            ${(evt.allowedActions ?? []).map((action) => `
              <button type="button" class="${action === "GO_LIVE" || action === "PUBLISH" ? "btn-primary-action" : "btn-secondary-action"} transition-btn" data-transition="${action}"${this.#lifecycle.busy ? " disabled" : ""}>
                ${escapeHtml(t(`events.action.${action}`))}
              </button>
            `).join("")}
            <button type="button" class="btn-primary-action public-toggle-btn ${this.#event?.isPublic ? "is-private" : "is-public"}">
              ${this.#event?.isPublic ? t("events.makePrivate") : t("events.makePublic")}
            </button>
            ${evt.status === "FINISHED" || evt.status === "ARCHIVED" ? `<button type="button" class="btn-secondary-action export-bouts-btn">${escapeHtml(t("events.exportBouts"))}</button>` : ""}
            <button type="button" class="planning-link-btn">
              ${t("events.planningLink")}
            </button>
            <button type="button" class="planning-link-btn participants-link-btn">
              ${t("events.participantsLink")}
            </button>
            <button type="button" class="planning-link-btn roles-link-btn">
              ${t("eventRoles.navLink")}
            </button>
          </div>
        </header>
        ${this.#lifecycle.error ? `<p class="transition-error" role="alert">${escapeHtml(this.#lifecycle.error)}</p>` : ""}
        ${this.#renderPublicLink(evt)}
        ${this.#renderPoolNotice()}
        ${this.#renderLifecycleDialog()}

        <details class="collapsible-section" data-section="details" ${this.#isSectionOpen("details", evt.status === "DRAFT") ? "open" : ""}>
          <summary class="section-summary">${t("events.detailsSection")}${evt.date ? ` — ${escapeHtml(evt.date)}` : ""}${evt.venueName ? `, ${escapeHtml(evt.venueName)}` : ""}</summary>
          <section class="details-section">
            ${this.#renderDetails(evt)}
          </section>
        </details>

        <details class="collapsible-section" data-section="program" ${this.#isSectionOpen("program", false) ? "open" : ""}>
          <summary class="section-summary">${t("events.programSection")} — ${tournamentList.length} ${t("events.tournaments")}, ${compList.length} ${t("events.competitions")}</summary>
          <div class="components-container">
            <section class="tournaments-section">
            <div class="section-header">
              <h2>${t("events.tournaments")}</h2>
              <button type="button" class="btn-secondary-action create-tournament-btn">
                + ${t("events.addTournament")}
              </button>
            </div>

            ${
              tournamentList.length === 0
                ? `<p class="empty-subtext">${t("events.zeroComponents")}</p>`
                : `
                  <div class="cards-grid">
                    ${tournamentList
                      .map((trn) => {
                        const fighterCount = trn.entries?.filter((e) => e.participantStatus !== "WITHDRAWN").length ?? 0;
                        const stagesCount = trn.stages?.length ?? 0;
                        const participantText =
                          fighterCount === 1
                            ? t("events.participantsOne")
                            : t("events.participants", { count: fighterCount });
                        const stageText =
                          stagesCount === 1
                            ? t("events.stagesOne")
                            : t("events.stages", { count: stagesCount });

                        return `
                          <div class="tournament-card-row">
                            <button type="button" class="tournament-card" data-tournament-id="${escapeHtml(trn.id)}">
                              <h3 class="card-title">${escapeHtml(trn.name)}</h3>
                              <div class="card-meta">
                                <span class="badge">${escapeHtml(participantText)}</span>
                                <span class="badge">${escapeHtml(stageText)}</span>
                              </div>
                            </button>
                            <button type="button" class="tournament-delete-btn" data-tournament-id="${escapeHtml(trn.id)}" aria-label="${escapeHtml(t("tournament.deleteTournamentNamed", { name: trn.name }))}">
                              ${escapeHtml(t("tournament.deleteTournament"))}
                            </button>
                          </div>
                        `;
                      })
                      .join("")}
                  </div>
                `
            }
          </section>

          <section class="competitions-section">
            <div class="section-header">
              <h2>${t("events.competitions")}</h2>
              <button type="button" class="btn-secondary-action attach-competition-btn">
                + ${t("events.addCompetition")}
              </button>
            </div>

            ${
              compList.length === 0
                ? `<p class="empty-subtext">${t("events.zeroComponents")}</p>`
                : `
                  <div class="cards-grid">
                    ${compList
                      .map((cmp) => {
                        return `
                          <div
                            class="competition-card"
                            data-competition-id="${escapeHtml(cmp.id)}"
                            role="button"
                            tabindex="0"
                          >
                            <h3 class="card-title">${escapeHtml(cmp.name)}</h3>
                            <div class="card-meta">
                              <span class="badge">${escapeHtml(cmp.status)}</span>
                              <span class="badge">${escapeHtml(cmp.date)}</span>
                            </div>
                          </div>
                        `;
                      })
                      .join("")}
                  </div>
                `
            }
          </section>
        </div>
        </details>

        <details class="collapsible-section" data-section="rulesets" ${this.#isSectionOpen("rulesets", false) ? "open" : ""}>
          <summary class="section-summary">${t("events.rulesetsSection")}</summary>
          <section class="rulesets-section">
            <ruleset-view event-id="${escapeHtml(evt.id)}"></ruleset-view>
          </section>
        </details>

        <details class="collapsible-section" data-section="monitors" ${this.#isSectionOpen("monitors", false) ? "open" : ""}>
          <summary class="section-summary">${t("events.monitorsSection")}</summary>
          <section class="monitors-section">
            ${this.#renderMonitors()}
          </section>
        </details>

        <details class="collapsible-section" data-section="displays" ${this.#isSectionOpen("displays", false) ? "open" : ""}>
          <summary class="section-summary">${t("events.additionalDisplaysSection")}</summary>
          <section class="displays-section">
            <displays-view event-id="${escapeHtml(evt.id)}" display-url="${escapeHtml(`${window.location.origin}/display`)}"></displays-view>
          </section>
        </details>

        ${
          totalComponents === 0
            ? `
              <div class="zero-components-notice">
                <p>${t("events.zeroComponents")}</p>
              </div>
            `
            : ""
        }

        <details class="collapsible-section" data-section="arenas" ${this.#isSectionOpen("arenas", false) ? "open" : ""}>
          <summary class="section-summary">${t("events.arenasSection")} — ${evt.arenas?.length ?? 0} arenas</summary>
        <div class="event-settings-section">
          ${renderEventArenas({ arenas: evt.arenas ?? [], palette: evt.colors ?? [], ...this.#arenas })}
        </div>
        </details>

        <details class="collapsible-section" data-section="colors" ${this.#isSectionOpen("colors", false) ? "open" : ""}>
          <summary class="section-summary">${t("events.colorsSection")} — ${evt.colors?.length ?? 0} colors</summary>
        <div class="event-settings-section">
          ${renderEventColors({ palette: evt.colors ?? [], ...this.#colors })}
        </div>
        </details>

        <dialog class="create-tournament-dialog">
          <form method="dialog" class="create-tournament-form">
            <h2>${t("events.addTournament")}</h2>
            <div class="form-group">
              <label for="tournamentNameInput">${t("tournament.nameLabel")}</label>
              <input id="tournamentNameInput" name="tournamentName" required autocomplete="off" />
            </div>
            <div class="form-group">
              <label for="tournamentStructureInput">${t("tournament.structure")}</label>
              <select id="tournamentStructureInput" name="structure">
                ${TOURNAMENT_STRUCTURES.map((value) => `<option value="${value}">${t(`tournament.structure.${value}`)}</option>`).join("")}
              </select>
            </div>
            <div class="structure-elimination-fields">
              <div class="form-group structure-count-field">
                <label for="tournamentEliminationCount">${t("tournament.eliminationCount")}</label>
                <input id="tournamentEliminationCount" name="eliminationParticipantCount" type="number" min="2" step="1" placeholder="${t("tournament.eliminationEveryone")}" />
              </div>
              <label class="checkbox-row"><input type="checkbox" name="bronzeMatch" /> ${t("tournament.bronzeMatch")}</label>
              <label class="checkbox-row structure-separate-field"><input type="checkbox" name="separateFinalStages" /> ${t("tournament.separateFinalStages")}</label>
            </div>
            <div class="form-actions">
              <button type="button" class="btn-cancel cancel-tournament-btn">${t("events.cancel")}</button>
              <button type="submit" class="btn-submit">${t("tournament.createSubmit")}</button>
            </div>
          </form>
        </dialog>

        <dialog class="attach-competition-dialog">
          <form method="dialog" class="attach-competition-form">
            <h2>${t("events.addCompetition")}</h2>
            <fieldset class="competition-mode">
              <label><input type="radio" name="compMode" value="create" checked /> ${t("events.competitionModeCreate")}</label>
              <label><input type="radio" name="compMode" value="attach" /> ${t("events.competitionModeAttach")}</label>
            </fieldset>
            <div class="competition-create-fields">
              <div class="form-group">
                <label for="compNameInput">${t("events.competitionNameLabel")}</label>
                <input id="compNameInput" name="compName" autocomplete="off" />
              </div>
              <div class="form-group">
                <label for="compSlugInput">${t("events.slugLabel")}</label>
                <input id="compSlugInput" name="compSlug" autocomplete="off" />
              </div>
              <div class="form-group">
                <label for="compDateInput">${t("events.dateLabel")}</label>
                <input id="compDateInput" name="compDate" type="date" />
              </div>
            </div>
            <div class="competition-attach-fields" hidden>
              ${
                attachable.length === 0
                  ? `<p class="empty-subtext no-attachable-competitions">${t("events.noAttachableCompetitions")}</p>`
                  : `<div class="form-group">
                      <label for="compAttachSelect">${t("events.competitionSelectLabel")}</label>
                      <select id="compAttachSelect" name="compAttach">
                        ${attachable
                          .map((cmp) => `<option value="${escapeHtml(cmp.id)}">${escapeHtml(cmp.name)} (${escapeHtml(cmp.date)})</option>`)
                          .join("")}
                      </select>
                    </div>`
              }
            </div>
            <div class="form-actions">
              <button type="button" class="btn-cancel cancel-competition-btn">${t("events.cancel")}</button>
              <button type="submit" class="btn-submit competition-submit-btn">${t("events.createCompetitionSubmit")}</button>
            </div>
          </form>
        </dialog>
      </div>
    `;

    this.render(css, html);
    this.attachEventListeners();
  }

  private attachEventListeners(): void {
    this.root.querySelector<HTMLButtonElement>(".participants-link-btn")?.addEventListener("click", () => {
      if (!this.#event) return;
      this.dispatchEvent(new CustomEvent("participants-requested", { detail: { eventId: this.#event.id }, bubbles: true, composed: true }));
    });

    this.root.querySelector<HTMLButtonElement>(".export-bouts-btn")?.addEventListener("click", () => void this.#exportBouts());
    const copy = this.root.querySelector<HTMLButtonElement>(".copy-public-link");
    copy?.addEventListener("click", () => void this.#copyPublicLink(copy.dataset.url!));

    this.root.querySelector<HTMLButtonElement>(".roles-link-btn")?.addEventListener("click", () => {
      if (!this.#event) return;
      this.dispatchEvent(new CustomEvent("roles-requested", { detail: { eventId: this.#event.id }, bubbles: true, composed: true }));
    });

    this.root.querySelector<HTMLButtonElement>(".pool-notice-open")?.addEventListener("click", () => {
      if (!this.#event) return;
      this.dispatchEvent(new CustomEvent("planning-requested", { detail: { eventId: this.#event.id }, bubbles: true, composed: true }));
    });

    const planningBtn = this.root.querySelector<HTMLButtonElement>(".planning-link-btn:not(.participants-link-btn):not(.roles-link-btn)");
    planningBtn?.addEventListener("click", () => {
      if (!this.#event) return;
      this.dispatchEvent(
        new CustomEvent("planning-requested", {
          detail: { eventId: this.#event.id },
          bubbles: true,
          composed: true,
        }),
      );
    });

    const tournamentCards = this.root.querySelectorAll<HTMLElement>(".tournament-card");
    tournamentCards.forEach((card) => {
      const tournamentId = card.dataset.tournamentId;
      if (!tournamentId) return;

      card.addEventListener("click", () => {
        this.dispatchEvent(
          new CustomEvent("tournament-selected", {
            detail: { tournamentId },
            bubbles: true,
            composed: true,
          }),
        );
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>(".tournament-delete-btn").forEach((button) => {
      button.addEventListener("click", () => {
        const tournamentId = button.dataset.tournamentId;
        const tournament = this.#event?.tournaments.find((item) => item.id === tournamentId);
        if (!tournament || !window.confirm(t("tournament.deleteTournamentConfirm", { name: tournament.name }))) return;
        this.dispatchEvent(
          new CustomEvent("tournament-delete-requested", {
            detail: { tournamentId },
            bubbles: true,
            composed: true,
          }),
        );
      });
    });

    const competitionCards = this.root.querySelectorAll<HTMLElement>(".competition-card");
    competitionCards.forEach((card) => {
      const competitionId = card.dataset.competitionId;
      if (!competitionId) return;

      const select = () => {
        this.dispatchEvent(
          new CustomEvent("competition-selected", {
            detail: { competitionId },
            bubbles: true,
            composed: true,
          }),
        );
      };
      card.addEventListener("click", select);
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          select();
        }
      });
    });

    // Tournament dialog
    const createTournamentBtn = this.root.querySelector<HTMLButtonElement>(".create-tournament-btn");
    const tournamentDialog = this.root.querySelector<HTMLDialogElement>("dialog.create-tournament-dialog");
    const cancelTournamentBtn = this.root.querySelector<HTMLButtonElement>(".cancel-tournament-btn");
    const tournamentForm = this.root.querySelector<HTMLFormElement>("form.create-tournament-form");

    createTournamentBtn?.addEventListener("click", () => {
      tournamentForm?.reset();
      this.#fillStructureFields(tournamentForm, structureChoiceFrom(previousTournament(this.#event?.tournaments ?? [])));
      tournamentDialog?.showModal();
      tournamentDialog?.querySelector<HTMLInputElement>("input[name='tournamentName']")?.focus();
    });

    cancelTournamentBtn?.addEventListener("click", () => {
      tournamentDialog?.close();
    });

    tournamentForm?.querySelector<HTMLSelectElement>("select[name='structure']")?.addEventListener("change", () => {
      if (tournamentForm) this.#syncStructureFields(tournamentForm);
    });

    tournamentForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      const input = tournamentForm.querySelector<HTMLInputElement>("input[name='tournamentName']");
      const name = input?.value.trim();
      if (!name || !this.#event) return;
      tournamentDialog?.close();
      this.dispatchEvent(
        new CustomEvent("tournament-create-requested", {
          detail: { eventId: this.#event.id, name, ...this.#readStructureFields(tournamentForm) },
          bubbles: true,
          composed: true,
        }),
      );
    });

    // Competition dialog
    const attachCompetitionBtn = this.root.querySelector<HTMLButtonElement>(".attach-competition-btn");
    const compDialog = this.root.querySelector<HTMLDialogElement>("dialog.attach-competition-dialog");
    const cancelCompBtn = this.root.querySelector<HTMLButtonElement>(".cancel-competition-btn");
    const compForm = this.root.querySelector<HTMLFormElement>("form.attach-competition-form");

    const createFields = compDialog?.querySelector<HTMLElement>(".competition-create-fields");
    const attachFields = compDialog?.querySelector<HTMLElement>(".competition-attach-fields");
    const compSubmit = compDialog?.querySelector<HTMLButtonElement>(".competition-submit-btn");
    const selectedMode = () =>
      compForm?.querySelector<HTMLInputElement>("input[name='compMode']:checked")?.value === "attach" ? "attach" : "create";
    const showMode = () => {
      const attach = selectedMode() === "attach";
      if (createFields) createFields.hidden = attach;
      if (attachFields) attachFields.hidden = !attach;
      createFields?.querySelectorAll<HTMLInputElement>("input").forEach((input) => (input.required = !attach));
      if (compSubmit) {
        compSubmit.textContent = attach ? t("events.attachCompetitionSubmit") : t("events.createCompetitionSubmit");
        compSubmit.disabled = attach && !compForm?.querySelector("select[name='compAttach']");
      }
    };
    compForm?.querySelectorAll<HTMLInputElement>("input[name='compMode']").forEach((radio) => radio.addEventListener("change", showMode));

    attachCompetitionBtn?.addEventListener("click", () => {
      compForm?.reset();
      showMode();
      compDialog?.showModal();
      compDialog?.querySelector<HTMLInputElement>("input[name='compName']")?.focus();
    });

    cancelCompBtn?.addEventListener("click", () => {
      compDialog?.close();
    });

    compForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!this.#event) return;
      if (selectedMode() === "attach") {
        const competitionId = compForm.querySelector<HTMLSelectElement>("select[name='compAttach']")?.value;
        if (!competitionId) return;
        compDialog?.close();
        this.dispatchEvent(
          new CustomEvent("competition-attach-requested", {
            detail: { eventId: this.#event.id, competitionId },
            bubbles: true,
            composed: true,
          }),
        );
        return;
      }
      const name = compForm.querySelector<HTMLInputElement>("input[name='compName']")?.value.trim();
      const slug = compForm.querySelector<HTMLInputElement>("input[name='compSlug']")?.value.trim();
      const date = compForm.querySelector<HTMLInputElement>("input[name='compDate']")?.value.trim();
      if (!name || !slug || !date) return;
      compDialog?.close();
      this.dispatchEvent(
        new CustomEvent("competition-create-requested", {
          detail: { eventId: this.#event.id, name, slug, date },
          bubbles: true,
          composed: true,
        }),
      );
    });
  }

  /** Puts a structure choice into the "New tournament" form. */
  #fillStructureFields(form: HTMLFormElement | null, choice: TournamentStructureChoice): void {
    if (!form) return;
    form.querySelector<HTMLSelectElement>("select[name='structure']")!.value = choice.structure;
    form.querySelector<HTMLInputElement>("input[name='eliminationParticipantCount']")!.value =
      choice.eliminationParticipantCount === null ? "" : String(choice.eliminationParticipantCount);
    form.querySelector<HTMLInputElement>("input[name='bronzeMatch']")!.checked = choice.bronzeMatch;
    form.querySelector<HTMLInputElement>("input[name='separateFinalStages']")!.checked = choice.separateFinalStages;
    this.#syncStructureFields(form);
  }

  /** Shows only the fields that apply to the chosen structure. */
  #syncStructureFields(form: HTMLFormElement): void {
    const structure = form.querySelector<HTMLSelectElement>("select[name='structure']")!.value as TournamentStructure;
    const finalsStructure = structure === "POOLS_FINALS" || structure === "POOLS_SEMI_FINALS";
    form.querySelector<HTMLElement>(".structure-elimination-fields")!.hidden = structure === "POOLS_ONLY";
    form.querySelector<HTMLElement>(".structure-count-field")!.hidden = structure === "ELIMINATION_ONLY" || finalsStructure;
    form.querySelector<HTMLElement>(".structure-separate-field")!.hidden = structure !== "ELIMINATION_ONLY";
  }

  /** Reads the structure choice from the "New tournament" form. */
  #readStructureFields(form: HTMLFormElement): TournamentStructureChoice {
    const structure = form.querySelector<HTMLSelectElement>("select[name='structure']")!.value as TournamentStructure;
    const finalsStructure = structure === "POOLS_FINALS" || structure === "POOLS_SEMI_FINALS";
    const countText = form.querySelector<HTMLInputElement>("input[name='eliminationParticipantCount']")!.value.trim();
    const count = Number.parseInt(countText, 10);
    return {
      structure,
      eliminationParticipantCount: structure === "ELIMINATION_ONLY" || finalsStructure || countText === "" || !Number.isFinite(count) ? null : count,
      bronzeMatch: form.querySelector<HTMLInputElement>("input[name='bronzeMatch']")!.checked,
      separateFinalStages: structure === "ELIMINATION_ONLY"
        ? form.querySelector<HTMLInputElement>("input[name='separateFinalStages']")!.checked
        : structure === "POOLS_ELIMINATION_FINALS" || finalsStructure,
    };
  }
}

if (!customElements.get("event-overview-view")) {
  customElements.define("event-overview-view", EventOverviewView);
}
