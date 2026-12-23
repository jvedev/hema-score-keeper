import css from "./event-participants-view.css?raw";
import type {
  ApiEvent,
  ApiEventParticipant,
  ApiParticipantSkill,
  ParticipantPreferenceRole,
  ParticipantSkillName,
  RegistrationStatus,
} from "@hema/event-admin-api";
import { BaseComponent } from "../base-component/base-component.js";
import { t } from "../../i18n/i18n.js";
import { escapeHtml } from "../../utils/escape-html.js";
import "../invite-share/invite-share.js";
import { participantLinkUrl, participantsCsv, participantsCsvFileName } from "./participants-csv.js";

const PREFERENCE_ROLES: readonly ParticipantPreferenceRole[] = ["JUDGE", "JURY", "TABLE", "OTHER"];
const SKILL_NAMES: readonly ParticipantSkillName[] = ["JUDGE", "JURY"];
const SKILL_LEVELS = [1, 2, 3, 4, 5] as const;
/** The statuses an admin sets by hand; WITHDRAWN goes through the withdraw dialog. */
const ACTIVE_STATUSES: readonly RegistrationStatus[] = ["CONFIRMED", "REGISTERED"];
const FILTERS = ["all", "fighters", "volunteers", "notCheckedIn", "withdrawn"] as const;

export type ParticipantFilter = (typeof FILTERS)[number];

export interface EventParticipantsData {
  event: ApiEvent;
  participants: ApiEventParticipant[];
  /** Whether the signed-in user may change registration status, withdraw and remove (an Event admin). */
  canChangeStatus: boolean;
}

/** A person the add form can offer; a typed name that matches none creates a new person (`userId` null). */
export interface ParticipantCandidate {
  id: string;
  username: string;
}

export interface ParticipantAddDetail {
  userId: string | null;
  username: string;
  isVolunteer: boolean;
  tournamentIds: string[];
}

/**
 * Bulk import: one or more names, all with the same defaults (tournaments, volunteering, volunteer roles and this
 * Event's assessed Judge/Jury levels). Duplicates are removed.
 */
export interface ParticipantBulkAddDetail {
  usernames: string[];
  isVolunteer: boolean;
  tournamentIds: string[];
  /** Only the ticked roles; unticked roles keep the person's own defaults. */
  preferences: Partial<Record<ParticipantPreferenceRole, boolean>>;
  assessedSkills: Array<{ skillName: ParticipantSkillName; skillLevel: number }>;
}

export type ParticipantChanges = {
  status?: RegistrationStatus;
  isVolunteer?: boolean;
  preferences?: Partial<Record<ParticipantPreferenceRole, boolean>>;
  assessedSkills?: Array<{ skillName: ParticipantSkillName; skillLevel: number | null }>;
};

type ParticipantDialog = { kind: "withdraw" | "undo" | "delete" | "link"; id: string };
type AssessedField = "assessedJudge" | "assessedJury";

interface AddDraft {
  username: string;
  usernames: string;
  tournamentIds: string[];
  isVolunteer: boolean;
  preferences: ParticipantPreferenceRole[];
  assessedJudge: string;
  assessedJury: string;
}

const EMPTY_DRAFT: AddDraft = {
  username: "",
  usernames: "",
  tournamentIds: [],
  isVolunteer: false,
  preferences: [],
  assessedJudge: "",
  assessedJury: "",
};

type AddMode = "single" | "bulk";

function assessedFieldName(skillName: ParticipantSkillName): AssessedField {
  return skillName === "JUDGE" ? "assessedJudge" : "assessedJury";
}

/** One name per line, trimmed, blanks dropped and duplicates (ignoring case) removed. */
export function parseBulkUsernames(value: string): string[] {
  const names: string[] = [];
  for (const line of value.split(/\r?\n/)) {
    const name = line.trim();
    if (!name) continue;
    if (names.some((existing) => existing.localeCompare(name, undefined, { sensitivity: "accent" }) === 0)) continue;
    names.push(name);
  }
  return names;
}

/** Five read-only stars: the first `level` in the tone's colour, the rest gray. */
function skillStars(level: number | null, tone: "self" | "assessed"): string {
  return SKILL_LEVELS.map(
    (value) => `<span class="star${level !== null && value <= level ? ` star-${tone}` : " star-empty"}" aria-hidden="true">★</span>`,
  ).join("");
}

/** Five star buttons that set the assessed level; clicking the star of the current level clears it again. */
function assessedStarButtons(skillName: ParticipantSkillName, skillLabel: string, name: string, level: number | null): string {
  return SKILL_LEVELS.map((value) => {
    const filled = level !== null && value <= level;
    const current = level === value;
    const label = current
      ? t("participants.skill.clearAssessed", { skill: skillLabel, name })
      : t("participants.skill.setAssessed", { skill: skillLabel, name, level: value });
    return `<button type="button" class="star-button${filled ? " star-assessed" : " star-empty"}${current ? " is-current" : ""}" data-assess="${skillName}" data-level="${value}" aria-pressed="${current}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">★</button>`;
  }).join("");
}

function day(iso: string): string {
  return iso.slice(0, 10);
}

/** Matches the filter buttons: fighters and volunteers leave out who withdrew. */
export function matchesFilter(participant: ApiEventParticipant, filter: ParticipantFilter): boolean {
  const active = participant.status !== "WITHDRAWN";
  switch (filter) {
    case "all":
      return true;
    case "fighters":
      return active && participant.entries.length > 0;
    case "volunteers":
      return active && participant.isVolunteer;
    case "notCheckedIn":
      return active && participant.checkedInAt === null;
    case "withdrawn":
      return !active;
  }
}

function filterLabel(filter: ParticipantFilter): string {
  return filter === "notCheckedIn" ? t("checkIn.filterNotCheckedIn") : t(`participants.filter.${filter}`);
}

/** Local time of day (HH:MM) of an ISO time. */
function timeOfDay(iso: string): string {
  const date = new Date(iso);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** Check-in at the desk is open while the Event is in check-in or live (the server refuses it otherwise). */
function checkInOpen(event: ApiEvent): boolean {
  return event.status === "CHECK_IN" || event.status === "LIVE";
}

/**
 * The Event's participants: status, tournaments, volunteering, role preferences and judge/jury skills, with an add
 * form and the withdraw dialog. It saves nothing itself; the host listens to `participant-add`, `participant-update`,
 * `participant-withdraw`, `participant-delete`, `participant-new-link`, `participant-check-in` and
 * `participant-undo-check-in` (all with `{ id }`), then sets `data` again or `error` with the
 * refusal. Event admins also get each person's single-use linking link (dialog with link and QR) and a CSV export; set
 * `linkBase` to the participant app's address, links are `<linkBase>/link/<code>`.
 */
export class EventParticipantsView extends BaseComponent {
  #data: EventParticipantsData | null = null;
  #people: ParticipantCandidate[] = [];
  #clubs = new Map<string, string>();
  #linkBase = "";
  #filter: ParticipantFilter = "all";
  #error: string | null = null;
  #loading = false;
  #dialog: ParticipantDialog | null = null;
  #addMode: AddMode | null = null;
  #draft: AddDraft = EMPTY_DRAFT;
  /** An add was dispatched: the next `data` closes the form, an `error` keeps it open. */
  #addPending = false;

  get data(): EventParticipantsData | null {
    return this.#data;
  }

  set data(value: EventParticipantsData | null) {
    if (value?.event.id !== this.#data?.event.id) {
      this.#dialog = null;
      this.#addMode = null;
      this.#draft = EMPTY_DRAFT;
    }
    if (this.#addPending) {
      this.#addPending = false;
      this.#addMode = null;
      this.#draft = EMPTY_DRAFT;
    }
    this.#data = value;
    this.renderView();
  }

  /** People the add form suggests while typing. */
  set people(value: ParticipantCandidate[]) {
    this.#people = value;
    this.renderView();
  }

  /** Club names by id, for the club column. */
  set clubs(value: ReadonlyArray<{ id: string; name: string }>) {
    this.#clubs = new Map(value.map((club) => [club.id, club.name]));
    this.renderView();
  }

  /** The participant app's address; a person's link is `<linkBase>/link/<code>`. */
  get linkBase(): string {
    return this.#linkBase;
  }

  set linkBase(value: string) {
    this.#linkBase = value;
    this.renderView();
  }

  get error(): string | null {
    return this.#error;
  }

  set error(value: string | null) {
    this.#error = value;
    if (value !== null) this.#addPending = false;
    this.renderView();
  }

  set loading(value: boolean) {
    this.#loading = value;
    this.renderView();
  }

  connectedCallback(): void {
    this.renderView();
    this.onLocaleChange(() => this.renderView());
    this.registerEvent(this.root, "change", (event) => this.#onChange(event));
    this.registerEvent(this.root, "input", (event) => this.#onDraftInput(event));
    this.registerEvent(this.root, "click", (event) => this.#onClick(event));
    this.registerEvent(this.root, "submit", (event) => {
      const form = event.target instanceof HTMLFormElement ? event.target : null;
      if (form?.dataset.form !== "add-participant" && form?.dataset.form !== "bulk-add-participant") return;
      event.preventDefault();
      if (form.dataset.form === "bulk-add-participant") this.#submitBulk(form);
      else this.#submitAdd(form);
    });
  }

  #participant(id: string | undefined): ApiEventParticipant | undefined {
    return this.#data?.participants.find((participant) => participant.id === id);
  }

  #emit(name: string, detail: unknown): void {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  }

  #update(id: string, changes: ParticipantChanges): void {
    this.#emit("participant-update", { id, changes });
  }

  #onChange(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    if (target.closest("form[data-form='add-participant'], form[data-form='bulk-add-participant']")) {
      this.#onDraftInput(event);
      return;
    }
    const id = target.closest<HTMLElement>("tr[data-participant-id]")?.dataset.participantId;
    if (!id) return;
    if (target instanceof HTMLInputElement && target.dataset.field === "isVolunteer") {
      this.#update(id, { isVolunteer: target.checked });
    } else if (target instanceof HTMLInputElement && target.dataset.preference) {
      this.#update(id, { preferences: { [target.dataset.preference as ParticipantPreferenceRole]: target.checked } });
    } else if (target instanceof HTMLSelectElement && target.dataset.field === "status") {
      this.#update(id, { status: target.value as RegistrationStatus });
    }
  }

  #onClick(event: Event): void {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button") : null;
    if (!button) return;
    const filter = button.dataset.filter as ParticipantFilter | undefined;
    if (filter && FILTERS.includes(filter)) {
      this.#filter = filter;
      this.renderView();
      return;
    }
    const id = button.closest<HTMLElement>("tr[data-participant-id]")?.dataset.participantId;
    const adopt = button.dataset.adopt as ParticipantSkillName | undefined;
    if (id && adopt) {
      const suggestion = this.#participant(id)?.skills[adopt].suggestion;
      if (suggestion) this.#update(id, { assessedSkills: [{ skillName: adopt, skillLevel: suggestion.level }] });
      return;
    }
    const assess = button.dataset.assess as ParticipantSkillName | undefined;
    if (id && assess) {
      const level = Number(button.dataset.level);
      const current = this.#participant(id)?.skills[assess].assessed?.level;
      this.#update(id, { assessedSkills: [{ skillName: assess, skillLevel: current === level ? null : level }] });
      return;
    }
    switch (button.dataset.action) {
      case "withdraw":
      case "delete":
        if (id) this.#openDialog({ kind: button.dataset.action, id });
        return;
      case "undo-withdraw":
        if (id) this.#openDialog({ kind: "undo", id });
        return;
      case "show-link":
        if (id) this.#openDialog({ kind: "link", id });
        return;
      case "check-in":
        if (id && this.#data?.canChangeStatus) this.#emit("participant-check-in", { id });
        return;
      case "undo-check-in":
        if (id && this.#data?.canChangeStatus) this.#emit("participant-undo-check-in", { id });
        return;
      case "export-csv":
        this.#exportCsv();
        return;
      case "show-add":
        this.#addMode = "single";
        this.renderView();
        this.root.querySelector<HTMLInputElement>("form[data-form='add-participant'] input[name='username']")?.focus();
        return;
      case "show-bulk":
        this.#addMode = "bulk";
        this.renderView();
        this.root.querySelector<HTMLTextAreaElement>("form[data-form='bulk-add-participant'] textarea[name='usernames']")?.focus();
        return;
      case "cancel-add":
        this.#addMode = null;
        this.#draft = EMPTY_DRAFT;
        this.renderView();
        return;
    }
    if (button.classList.contains("dialog-cancel")) {
      this.#dialog = null;
      this.renderView();
    } else if (button.classList.contains("withdraw-confirm") && this.#dialog?.kind === "withdraw") {
      this.#closeDialogAndEmit("participant-withdraw", { id: this.#dialog.id });
    } else if (button.classList.contains("new-link-confirm") && this.#dialog?.kind === "link") {
      // The dialog stays open: the next `data` shows the new link.
      this.#emit("participant-new-link", { id: this.#dialog.id });
    } else if (button.classList.contains("delete-confirm") && this.#dialog?.kind === "delete") {
      this.#closeDialogAndEmit("participant-delete", { id: this.#dialog.id });
    } else if (button.classList.contains("undo-confirm") && this.#dialog?.kind === "undo") {
      const status = this.root.querySelector<HTMLSelectElement>(".undo-dialog select[name='status']")?.value as RegistrationStatus | undefined;
      const id = this.#dialog.id;
      this.#dialog = null;
      this.renderView();
      this.#update(id, { status: status ?? "CONFIRMED" });
    }
  }

  #openDialog(dialog: ParticipantDialog): void {
    if (!this.#data?.canChangeStatus) return;
    this.#dialog = dialog;
    this.renderView();
  }

  #closeDialogAndEmit(name: string, detail: { id: string }): void {
    this.#dialog = null;
    this.renderView();
    this.#emit(name, detail);
  }

  /** Downloads the participants (all, withdrawn included) as `<event-name>-participants.csv`. */
  #exportCsv(): void {
    const data = this.#data;
    if (!data) return;
    const csv = participantsCsv(data.participants, {
      linkBase: this.#linkBase,
      clubs: this.#clubs,
      labels: {
        name: t("participants.csv.name"),
        username: t("participants.csv.username"),
        club: t("participants.csv.club"),
        status: t("participants.csv.status"),
        link: t("participants.csv.link"),
        statusLabel: (status) => t(`participants.status.${status}`),
      },
    });
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = participantsCsvFileName(data.event.eventName);
    anchor.hidden = true;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    // Give the browser time to start the download before the address is freed.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  /** Keeps what was typed in the add form, so a re-render (another row saved) does not lose it. */
  #onDraftInput(event: Event): void {
    const form = event.target instanceof Element
      ? event.target.closest<HTMLFormElement>("form[data-form='add-participant'], form[data-form='bulk-add-participant']")
      : null;
    if (form) this.#draft = this.#readAddForm(form);
  }

  #readAddForm(form: HTMLFormElement): AddDraft {
    const data = new FormData(form);
    return {
      username: String(data.get("username") ?? "").trim(),
      usernames: String(data.get("usernames") ?? ""),
      tournamentIds: data.getAll("tournamentIds").map(String),
      isVolunteer: data.get("isVolunteer") === "on",
      preferences: data.getAll("preferences").map(String).filter((role): role is ParticipantPreferenceRole =>
        PREFERENCE_ROLES.includes(role as ParticipantPreferenceRole)) as ParticipantPreferenceRole[],
      assessedJudge: String(data.get("assessedJudge") ?? ""),
      assessedJury: String(data.get("assessedJury") ?? ""),
    };
  }

  #submitAdd(form: HTMLFormElement): void {
    const draft = this.#readAddForm(form);
    this.#draft = draft;
    if (!draft.username) return;
    const person = this.#people.find((candidate) => candidate.username.localeCompare(draft.username, undefined, { sensitivity: "accent" }) === 0);
    this.#addPending = true;
    const detail: ParticipantAddDetail = {
      userId: person?.id ?? null,
      username: draft.username,
      isVolunteer: draft.isVolunteer,
      tournamentIds: draft.tournamentIds,
    };
    this.#emit("participant-add", detail);
  }

  #submitBulk(form: HTMLFormElement): void {
    const draft = this.#readAddForm(form);
    this.#draft = draft;
    const usernames = parseBulkUsernames(draft.usernames);
    if (usernames.length === 0 || this.#addPending) return;
    this.#addPending = true;
    const preferences: Partial<Record<ParticipantPreferenceRole, boolean>> = {};
    for (const role of draft.preferences) preferences[role] = true;
    const assessedSkills: Array<{ skillName: ParticipantSkillName; skillLevel: number }> = [];
    for (const skillName of SKILL_NAMES) {
      const level = Number(draft[assessedFieldName(skillName)]);
      if (draft[assessedFieldName(skillName)] !== "" && Number.isInteger(level) && level >= 1) {
        assessedSkills.push({ skillName, skillLevel: level });
      }
    }
    const detail: ParticipantBulkAddDetail = {
      usernames,
      isVolunteer: draft.isVolunteer,
      tournamentIds: draft.tournamentIds,
      preferences,
      assessedSkills,
    };
    this.#emit("participant-bulk-add", detail);
  }

  private renderView(): void {
    if (this.#loading) {
      this.render(css, `<div class="participants-loading">${escapeHtml(t("participants.loading"))}</div>`);
      return;
    }
    const data = this.#data;
    if (!data) {
      this.render(css, this.#error ? `<p class="participants-error" role="alert">${escapeHtml(this.#error)}</p>` : "");
      return;
    }
    const tournamentNames = new Map(data.event.tournaments.map((tournament) => [tournament.id, tournament.name]));
    const rows = data.participants.filter((participant) => matchesFilter(participant, this.#filter));
    const count = (filter: ParticipantFilter) => data.participants.filter((participant) => matchesFilter(participant, filter)).length;
    this.render(css, `
      <div class="event-participants-view">
        <header class="participants-header">
          <div>
            <h1>${escapeHtml(t("participants.title"))}</h1>
            <p class="participants-event">${escapeHtml(data.event.eventName)}</p>
          </div>
          <div class="header-actions">
            <button type="button" class="btn-secondary-action" data-action="export-csv"${data.participants.length === 0 ? " disabled" : ""}>${escapeHtml(t("participants.csv.export"))}</button>
            <button type="button" class="btn-secondary-action" data-action="show-bulk"${this.#addMode === "bulk" ? " disabled" : ""}>${escapeHtml(t("participants.addBulk"))}</button>
            <button type="button" class="btn-primary-action" data-action="show-add"${this.#addMode === "single" ? " disabled" : ""}>+ ${escapeHtml(t("participants.add"))}</button>
          </div>
        </header>
        ${this.#error ? `<p class="participants-error" role="alert">${escapeHtml(this.#error)}</p>` : ""}
        ${this.#addMode === "single" ? this.#renderAddForm(data) : ""}
        ${this.#addMode === "bulk" ? this.#renderBulkAddForm(data) : ""}
        <div class="participant-filters" role="group" aria-label="${escapeHtml(t("participants.filter.label"))}">
          ${FILTERS.map((filter) => `
            <button type="button" class="filter-btn${filter === this.#filter ? " active" : ""}" data-filter="${filter}" aria-pressed="${filter === this.#filter}">
              ${escapeHtml(filterLabel(filter))} <span class="filter-count">${count(filter)}</span>
            </button>
          `).join("")}
        </div>
        ${data.participants.length === 0
          ? `<p class="empty-state">${escapeHtml(t("participants.empty"))}</p>`
          : rows.length === 0
            ? `<p class="empty-state">${escapeHtml(t("participants.noMatches"))}</p>`
            : `
              <div class="table-scroll">
                <table class="participants-table">
                  <thead>
                    <tr>
                      <th>${escapeHtml(t("participants.column.name"))}</th>
                      <th>${escapeHtml(t("participants.column.club"))}</th>
                      <th>${escapeHtml(t("participants.column.status"))}</th>
                      <th>${escapeHtml(t("checkIn.column"))}</th>
                      <th>${escapeHtml(t("participants.column.tournaments"))}</th>
                      <th>${escapeHtml(t("participants.column.volunteer"))}</th>
                      <th>${escapeHtml(t("participants.column.preferences"))}</th>
                      <th>${escapeHtml(t("participants.column.judge"))}</th>
                      <th>${escapeHtml(t("participants.column.jury"))}</th>
                      ${data.canChangeStatus ? `<th><span class="visually-hidden">${escapeHtml(t("participants.column.actions"))}</span></th>` : ""}
                    </tr>
                  </thead>
                  <tbody>
                    ${rows.map((participant) => this.#renderRow(participant, tournamentNames, data.canChangeStatus, checkInOpen(data.event))).join("")}
                  </tbody>
                </table>
              </div>
            `}
        ${this.#renderDialog()}
      </div>
    `);
  }

  #renderRow(participant: ApiEventParticipant, tournamentNames: Map<string, string>, canChangeStatus: boolean, checkInIsOpen: boolean): string {
    const withdrawn = participant.status === "WITHDRAWN";
    const club = participant.user.clubId ? this.#clubs.get(participant.user.clubId) ?? "" : "";
    const tournaments = participant.entries.map((entry) => tournamentNames.get(entry.tournamentId) ?? entry.tournamentId);
    const name = participant.user.name || participant.user.username;
    return `
      <tr data-participant-id="${escapeHtml(participant.id)}" class="${withdrawn ? "is-withdrawn" : ""}">
        <td class="participant-name"><strong>${escapeHtml(name)}</strong></td>
        <td class="participant-club">${club ? escapeHtml(club) : `<span class="muted">${escapeHtml(t("participants.skill.none"))}</span>`}</td>
        <td class="participant-status">
          <div class="participant-status-content">
            <span class="status-badge status-${participant.status.toLowerCase()}">${escapeHtml(t(`participants.status.${participant.status}`))}</span>
            ${canChangeStatus && !withdrawn ? `
              <select data-field="status" aria-label="${escapeHtml(t("participants.statusSelect", { name }))}">
                ${ACTIVE_STATUSES.map((status) => `<option value="${status}"${status === participant.status ? " selected" : ""}>${escapeHtml(t(`participants.status.${status}`))}</option>`).join("")}
              </select>
            ` : ""}
            ${withdrawn && participant.withdrawnAt ? `<span class="withdrawn-note">${escapeHtml(t("participants.withdrawnBy", { date: day(participant.withdrawnAt), name: participant.withdrawnBy?.name ?? "?" }))}</span>` : ""}
          </div>
        </td>
        ${this.#renderCheckIn(participant, name, canChangeStatus && checkInIsOpen && !withdrawn)}
        <td class="participant-tournaments">
          ${tournaments.length === 0
            ? `<span class="muted">${escapeHtml(t("participants.noTournaments"))}</span>`
            : tournaments.map((tournament) => `<span class="badge">${escapeHtml(tournament)}</span>`).join(" ")}
        </td>
        <td class="participant-volunteer">
          <input type="checkbox" data-field="isVolunteer" aria-label="${escapeHtml(t("participants.column.volunteer"))}"${participant.isVolunteer ? " checked" : ""} />
        </td>
        <td class="participant-preferences">
          ${PREFERENCE_ROLES.map((role) => `
            <label class="preference"><input type="checkbox" data-preference="${role}"${participant.preferences[role] ? " checked" : ""} /> ${escapeHtml(t(`participants.preference.${role}`))}</label>
          `).join("")}
        </td>
        ${SKILL_NAMES.map((skillName) => this.#renderSkill(name, skillName, participant.skills[skillName])).join("")}
        ${canChangeStatus ? `
          <td class="participant-actions">
            ${participant.linkCode ? `<button type="button" class="btn-secondary-action" data-action="show-link" aria-label="${escapeHtml(t("participants.link.buttonLabel", { name }))}">${escapeHtml(t("participants.link.button"))}</button>` : ""}
            ${withdrawn
              ? `<button type="button" class="btn-secondary-action" data-action="undo-withdraw">${escapeHtml(t("participants.undoWithdraw"))}</button>`
              : `<button type="button" class="btn-secondary-action btn-warning" data-action="withdraw">${escapeHtml(t("participants.withdraw"))}</button>`}
            <button type="button" class="btn-link-danger" data-action="delete">${escapeHtml(t("participants.delete"))}</button>
          </td>
        ` : ""}
      </tr>
    `;
  }

  /** The check-in time, or "Not checked in"; Event admins check in and undo here while check-in is open. */
  #renderCheckIn(participant: ApiEventParticipant, name: string, mayCheckIn: boolean): string {
    const checkedInAt = participant.checkedInAt;
    if (checkedInAt) {
      return `
        <td class="participant-check-in is-checked-in">
          <span class="check-in-time">${escapeHtml(timeOfDay(checkedInAt))}</span>
          ${mayCheckIn ? `<button type="button" class="btn-link" data-action="undo-check-in" aria-label="${escapeHtml(t("checkIn.undoLabel", { name }))}">${escapeHtml(t("checkIn.undo"))}</button>` : ""}
        </td>
      `;
    }
    return `
      <td class="participant-check-in">
        ${mayCheckIn
          ? `<button type="button" class="btn-secondary-action btn-small" data-action="check-in" aria-label="${escapeHtml(t("checkIn.buttonLabel", { name }))}">${escapeHtml(t("checkIn.button"))}</button>`
          : `<span class="muted">${escapeHtml(t("checkIn.notYet"))}</span>`}
      </td>
    `;
  }

  /**
   * Three lines: the self level in red stars, the assessed level in clickable green stars, and who assessed it when.
   * A suggestion from an earlier Event adds the Adopt button.
   */
  #renderSkill(name: string, skillName: ParticipantSkillName, skill: ApiParticipantSkill): string {
    const skillLabel = t(`participants.skill.${skillName}`);
    const assessed = skill.assessed;
    const suggestion = skill.suggestion;
    const suggestionText = suggestion
      ? t("participants.skill.suggestion", {
        skill: skillLabel,
        level: suggestion.level,
        event: suggestion.eventName,
        date: suggestion.eventDate ?? day(suggestion.assessedAt),
      })
      : "";
    return `
      <td class="participant-skill" data-skill="${skillName}">
        <div class="skill-row skill-row-self">
          <span class="skill-label">${escapeHtml(t("participants.skill.self"))}</span>
          <span class="stars">${skillStars(skill.self, "self")}</span>
          <span class="visually-hidden">${escapeHtml(t("participants.skill.levelOf", { level: skill.self ?? 0 }))}</span>
        </div>
        <div class="skill-row skill-row-assessed">
          <span class="skill-label">${escapeHtml(t("participants.skill.assessed"))}</span>
          <span class="stars" role="group" aria-label="${escapeHtml(t("participants.skill.assessedLevel", { skill: skillLabel, name }))}">${assessedStarButtons(skillName, skillLabel, name, assessed?.level ?? null)}</span>
        </div>
        ${assessed ? `<div class="skill-by">${escapeHtml(t("participants.skill.assessedBy", { name: assessed.by?.name ?? "?", date: day(assessed.at) }))}</div>` : ""}
        ${suggestion ? `
          <div class="skill-suggestion">
            <span>${escapeHtml(suggestionText)}</span>
            <button type="button" class="btn-secondary-action btn-small" data-adopt="${skillName}" aria-label="${escapeHtml(t("participants.skill.adoptLabel", { suggestion: suggestionText }))}">${escapeHtml(t("participants.skill.adopt"))}</button>
          </div>
        ` : ""}
      </td>
    `;
  }

  /** The defaults shared by the single and the bulk add form: tournaments to fight in and volunteering. */
  #renderAddDefaults(data: EventParticipantsData): string {
    const draft = this.#draft;
    return `
      <fieldset class="add-tournaments">
        <legend>${escapeHtml(t("participants.addTournaments"))}</legend>
        ${data.event.tournaments.map((tournament) => `
          <label class="preference"><input type="checkbox" name="tournamentIds" value="${escapeHtml(tournament.id)}"${draft.tournamentIds.includes(tournament.id) ? " checked" : ""} /> ${escapeHtml(tournament.name)}</label>
        `).join("")}
      </fieldset>
      <label class="preference"><input type="checkbox" name="isVolunteer"${draft.isVolunteer ? " checked" : ""} /> ${escapeHtml(t("participants.addVolunteer"))}</label>
    `;
  }

  #renderAddForm(data: EventParticipantsData): string {
    const draft = this.#draft;
    return `
      <form class="add-participant-form" data-form="add-participant">
        <label class="add-person">${escapeHtml(t("participants.addPerson"))}
          <input name="username" list="participant-people" autocomplete="off" required value="${escapeHtml(draft.username)}" />
          <span class="hint">${escapeHtml(t("participants.addPersonHint"))}</span>
        </label>
        <datalist id="participant-people">
          ${this.#people.map((person) => `<option value="${escapeHtml(person.username)}"></option>`).join("")}
        </datalist>
        ${this.#renderAddDefaults(data)}
        <div class="form-actions">
          <button type="button" class="btn-secondary-action" data-action="cancel-add">${escapeHtml(t("events.cancel"))}</button>
          <button type="submit" class="btn-primary-action">${escapeHtml(t("participants.addSubmit"))}</button>
        </div>
      </form>
    `;
  }

  #renderBulkAddForm(data: EventParticipantsData): string {
    const draft = this.#draft;
    return `
      <form class="add-participant-form" data-form="bulk-add-participant">
        <label class="add-person">${escapeHtml(t("participants.bulkNames"))}
          <textarea name="usernames" rows="6" autocomplete="off" required>${escapeHtml(draft.usernames)}</textarea>
          <span class="hint">${escapeHtml(t("participants.bulkHint"))}</span>
        </label>
        ${this.#renderAddDefaults(data)}
        <fieldset class="add-tournaments">
          <legend>${escapeHtml(t("participants.column.preferences"))}</legend>
          ${PREFERENCE_ROLES.map((role) => `
            <label class="preference"><input type="checkbox" name="preferences" value="${role}"${draft.preferences.includes(role) ? " checked" : ""} /> ${escapeHtml(t(`participants.preference.${role}`))}</label>
          `).join("")}
          <span class="hint">${escapeHtml(t("participants.bulkPreferencesHint"))}</span>
        </fieldset>
        <div class="add-skill-defaults">
          ${SKILL_NAMES.map((skillName) => `
            <label class="preference">${escapeHtml(t("participants.bulkAssessed", { skill: t(`participants.skill.${skillName}`) }))}
              <select name="${assessedFieldName(skillName)}" aria-label="${escapeHtml(t("participants.bulkAssessed", { skill: t(`participants.skill.${skillName}`) }))}">
                <option value="">${escapeHtml(t("participants.bulkAssessedNone"))}</option>
                ${SKILL_LEVELS.map((level) => `<option value="${level}"${draft[assessedFieldName(skillName)] === String(level) ? " selected" : ""}>${level} ★</option>`).join("")}
              </select>
            </label>
          `).join("")}
        </div>
        <div class="form-actions">
          <button type="button" class="btn-secondary-action" data-action="cancel-add">${escapeHtml(t("events.cancel"))}</button>
          <button type="submit" class="btn-primary-action">${escapeHtml(t("participants.bulkSubmit"))}</button>
        </div>
      </form>
    `;
  }

  #renderDialog(): string {
    const dialog = this.#dialog;
    const participant = this.#participant(dialog?.id);
    if (!dialog || !participant) return "";
    const name = participant.user.name || participant.user.username;
    const actions = (confirmClass: string, label: string, danger: boolean) => `
      <div class="modal-actions">
        <button type="button" class="btn-secondary-action dialog-cancel">${escapeHtml(t("events.cancel"))}</button>
        <button type="button" class="${danger ? "btn-danger-action" : "btn-primary-action"} ${confirmClass}">${escapeHtml(label)}</button>
      </div>
    `;
    let body: string;
    switch (dialog.kind) {
      case "withdraw":
        body = `
          <div class="modal withdraw-dialog" role="dialog" aria-modal="true" aria-labelledby="participant-dialog-title">
            <h3 id="participant-dialog-title">${escapeHtml(t("participants.withdrawTitle", { name }))}</h3>
            <p>${escapeHtml(t("participants.withdrawIntro"))}</p>
            <ul>
              <li>${escapeHtml(t("participants.withdrawBeforeFights"))}</li>
              <li>${escapeHtml(t("participants.withdrawPools"))}</li>
              <li>${escapeHtml(t("participants.withdrawBeforeElimination"))}</li>
              <li>${escapeHtml(t("participants.withdrawElimination"))}</li>
              <li>${escapeHtml(t("participants.withdrawFinals"))}</li>
            </ul>
            <p>${escapeHtml(t("participants.withdrawRunning"))}</p>
            ${actions("withdraw-confirm", t("participants.withdrawConfirm"), true)}
          </div>
        `;
        break;
      case "undo":
        body = `
          <div class="modal undo-dialog" role="dialog" aria-modal="true" aria-labelledby="participant-dialog-title">
            <h3 id="participant-dialog-title">${escapeHtml(t("participants.undoTitle", { name }))}</h3>
            <p>${escapeHtml(t("participants.undoText"))}</p>
            <label class="modal-field">${escapeHtml(t("participants.undoStatus"))}
              <select name="status">
                ${ACTIVE_STATUSES.map((status) => `<option value="${status}">${escapeHtml(t(`participants.status.${status}`))}</option>`).join("")}
              </select>
            </label>
            ${actions("undo-confirm", t("participants.undoConfirm"), false)}
          </div>
        `;
        break;
      case "link":
        body = this.#renderLinkDialog(participant, name);
        break;
      case "delete":
        body = `
          <div class="modal delete-dialog" role="dialog" aria-modal="true" aria-labelledby="participant-dialog-title">
            <h3 id="participant-dialog-title">${escapeHtml(t("participants.deleteTitle", { name }))}</h3>
            <p>${escapeHtml(t("participants.deleteText"))}</p>
            ${actions("delete-confirm", t("participants.deleteConfirm"), true)}
          </div>
        `;
        break;
    }
    return `<div class="modal-backdrop">${body}</div>`;
  }

  /** The person's linking link with copy button and QR, whether it was used, and New link. */
  #renderLinkDialog(participant: ApiEventParticipant, name: string): string {
    const link = participantLinkUrl(this.#linkBase, participant.linkCode);
    const status = participant.linkedAt
      ? t("participants.link.linkedOn", { date: day(participant.linkedAt) })
      : t("participants.link.notLinked");
    return `
      <div class="modal link-dialog" role="dialog" aria-modal="true" aria-labelledby="participant-dialog-title">
        <h3 id="participant-dialog-title">${escapeHtml(t("participants.link.title", { name }))}</h3>
        <p>${escapeHtml(t("participants.link.intro"))}</p>
        <p class="link-status${participant.linkedAt ? " is-linked" : ""}">${escapeHtml(status)}</p>
        <invite-share link="${escapeHtml(link)}" heading="${escapeHtml(t("participants.link.heading"))}"></invite-share>
        <p class="hint">${escapeHtml(t("participants.link.newLinkHint"))}</p>
        <div class="modal-actions">
          <button type="button" class="btn-secondary-action new-link-confirm">${escapeHtml(t("participants.link.newLink"))}</button>
          <button type="button" class="btn-primary-action dialog-cancel">${escapeHtml(t("participants.link.close"))}</button>
        </div>
      </div>
    `;
  }
}

if (!customElements.get("event-participants-view")) {
  customElements.define("event-participants-view", EventParticipantsView);
}
