import css from "./event-roles-view.css?raw";
import {
  ApiError,
  type ApiEvent,
  type ApiEventAdmin,
  type ApiEventParticipant,
  type ApiEventRole,
  type EventRoleName,
} from "@hema/event-admin-api";
import { BaseComponent } from "../base-component/base-component.js";
import { refusalMessage } from "../event-overview-view/event-overview-view.js";
import { t } from "../../i18n/i18n.js";
import { escapeHtml } from "../../utils/escape-html.js";

/** The per-Event roles in the order the page lists them (spec 2026-12-08 section 3.5). */
export const EVENT_ROLE_ORDER: readonly EventRoleName[] = [
  "HEAD_REFEREE",
  "VOLUNTEER_COORDINATOR",
  "DIRECTOR",
  "CHECK_IN_DESK",
  "GEAR_CHECKER",
];

/** A person who may get a role: a participant who has not withdrawn, or an Event admin. */
export interface EventRoleCandidate {
  id: string;
  name: string;
  username: string;
  isEventAdmin: boolean;
}

export interface EventRolesData {
  event: ApiEvent;
  roles: ApiEventRole[];
  candidates: EventRoleCandidate[];
  /** Whether the signed-in user may add and remove roles (an Event admin). */
  canEdit: boolean;
}

export interface EventRoleAddDetail {
  userId: string;
  role: EventRoleName;
  /** Only for HEAD_REFEREE; null is the whole Event. */
  tournamentId: string | null;
}

/** Refusals of the roles API with their own explanation in `eventRoles.refusal.*`. */
const ROLE_REFUSALS = ["ROLE_EXISTS", "NOT_IN_EVENT"] as const;

/** The server's refusal in words: role refusals first, then the Event refusals (such as EVENT_READ_ONLY). */
export function eventRoleRefusalMessage(error: unknown): string {
  const reason = error instanceof ApiError ? error.body.reason : undefined;
  const known = ROLE_REFUSALS.find((candidate) => candidate === reason);
  return known ? t(`eventRoles.refusal.${known}`) : refusalMessage(error);
}

/**
 * The people a role can go to: the Event's participants that have not withdrawn plus its Event admins, once each
 * (an admin who also takes part is marked as admin), sorted by name.
 */
export function eventRoleCandidates(
  participants: readonly ApiEventParticipant[],
  admins: readonly ApiEventAdmin[],
): EventRoleCandidate[] {
  const byId = new Map<string, EventRoleCandidate>();
  for (const participant of participants) {
    if (participant.status === "WITHDRAWN") continue;
    const { id, name, username } = participant.user;
    byId.set(id, { id, name, username, isEventAdmin: false });
  }
  for (const admin of admins) {
    const { id, name, username } = admin.user;
    byId.set(id, { id, name, username, isEventAdmin: true });
  }
  return [...byId.values()].sort((a, b) => (a.name || a.username).localeCompare(b.name || b.username));
}

interface AddDraft {
  userId: string;
  role: EventRoleName;
  tournamentId: string;
}

const EMPTY_DRAFT: AddDraft = { userId: "", role: "HEAD_REFEREE", tournamentId: "" };

function personName(person: { name: string; username: string }): string {
  return person.name || person.username;
}

/**
 * The Event's roles on the day, grouped by role with a one-line description each, with an add form (person, role and,
 * for a head referee, the tournament) and remove buttons. It saves nothing itself: the host listens to
 * `event-role-add` ({@link EventRoleAddDetail}) and `event-role-remove` (`{ id }`), then sets `data` again or `error`.
 */
export class EventRolesView extends BaseComponent {
  #data: EventRolesData | null = null;
  #error: string | null = null;
  #loading = false;
  #adding = false;
  #draft: AddDraft = EMPTY_DRAFT;
  /** An add was dispatched: the next `data` closes the form, an `error` keeps it open. */
  #addPending = false;

  get data(): EventRolesData | null {
    return this.#data;
  }

  set data(value: EventRolesData | null) {
    if (value?.event.id !== this.#data?.event.id) {
      this.#adding = false;
      this.#draft = EMPTY_DRAFT;
    }
    if (this.#addPending) {
      this.#addPending = false;
      this.#adding = false;
      this.#draft = EMPTY_DRAFT;
    }
    this.#data = value;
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
    this.registerEvent(this.root, "click", (event) => this.#onClick(event));
    this.registerEvent(this.root, "change", (event) => this.#onChange(event));
    this.registerEvent(this.root, "submit", (event) => {
      const form = event.target instanceof HTMLFormElement ? event.target : null;
      if (form?.dataset.form !== "add-role") return;
      event.preventDefault();
      this.#submit(form);
    });
  }

  #emit(name: string, detail: unknown): void {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  }

  #onClick(event: Event): void {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button") : null;
    if (!button) return;
    switch (button.dataset.action) {
      case "show-add":
        this.#adding = true;
        this.renderView();
        this.root.querySelector<HTMLSelectElement>("form[data-form='add-role'] select[name='userId']")?.focus();
        return;
      case "cancel-add":
        this.#adding = false;
        this.#draft = EMPTY_DRAFT;
        this.renderView();
        return;
      case "remove": {
        const id = button.closest<HTMLElement>("[data-role-id]")?.dataset.roleId;
        if (id) this.#emit("event-role-remove", { id });
        return;
      }
    }
  }

  /** Keeps the form's choices; a role change re-renders so the tournament field shows only for a head referee. */
  #onChange(event: Event): void {
    const form = event.target instanceof Element ? event.target.closest<HTMLFormElement>("form[data-form='add-role']") : null;
    if (!form) return;
    const before = this.#draft.role;
    this.#draft = this.#readForm(form);
    if (this.#draft.role !== before) this.renderView();
  }

  #readForm(form: HTMLFormElement): AddDraft {
    const data = new FormData(form);
    const role = String(data.get("role") ?? "");
    return {
      userId: String(data.get("userId") ?? ""),
      role: EVENT_ROLE_ORDER.includes(role as EventRoleName) ? (role as EventRoleName) : "HEAD_REFEREE",
      tournamentId: String(data.get("tournamentId") ?? ""),
    };
  }

  #submit(form: HTMLFormElement): void {
    const draft = this.#readForm(form);
    this.#draft = draft;
    if (!draft.userId || this.#addPending) return;
    this.#addPending = true;
    const detail: EventRoleAddDetail = {
      userId: draft.userId,
      role: draft.role,
      tournamentId: draft.role === "HEAD_REFEREE" && draft.tournamentId ? draft.tournamentId : null,
    };
    this.#emit("event-role-add", detail);
  }

  private renderView(): void {
    if (this.#loading) {
      this.render(css, `<div class="roles-loading">${escapeHtml(t("eventRoles.loading"))}</div>`);
      return;
    }
    const data = this.#data;
    if (!data) {
      this.render(css, this.#error ? `<p class="roles-error" role="alert">${escapeHtml(this.#error)}</p>` : "");
      return;
    }
    this.render(css, `
      <div class="event-roles-view">
        <header class="roles-header">
          <div>
            <h1>${escapeHtml(t("eventRoles.title"))}</h1>
            <p class="roles-event">${escapeHtml(data.event.eventName)}</p>
          </div>
          ${data.canEdit ? `
            <div class="header-actions">
              <button type="button" class="btn-primary-action" data-action="show-add"${this.#adding ? " disabled" : ""}>+ ${escapeHtml(t("eventRoles.add"))}</button>
            </div>
          ` : ""}
        </header>
        <p class="roles-intro">${escapeHtml(t("eventRoles.intro"))}</p>
        ${this.#error ? `<p class="roles-error" role="alert">${escapeHtml(this.#error)}</p>` : ""}
        ${data.canEdit ? "" : `<p class="roles-note">${escapeHtml(t("eventRoles.readOnly"))}</p>`}
        ${data.canEdit && this.#adding ? this.#renderAddForm(data) : ""}
        <div class="role-groups">
          ${EVENT_ROLE_ORDER.map((role) => this.#renderGroup(role, data)).join("")}
        </div>
        <p class="roles-note">${escapeHtml(t("eventRoles.ringmasterNote"))}</p>
      </div>
    `);
  }

  #renderGroup(role: EventRoleName, data: EventRolesData): string {
    const holders = data.roles.filter((candidate) => candidate.role === role);
    return `
      <section class="role-group" data-role="${role}">
        <h2>${escapeHtml(t(`eventRoles.role.${role}`))} <span class="role-count">${holders.length}</span></h2>
        <p class="role-description">${escapeHtml(t(`eventRoles.description.${role}`))}</p>
        ${holders.length === 0
          ? `<p class="empty-state">${escapeHtml(t("eventRoles.empty"))}</p>`
          : `<ul class="role-holders">${holders.map((holder) => this.#renderHolder(holder, data.canEdit)).join("")}</ul>`}
      </section>
    `;
  }

  #renderHolder(holder: ApiEventRole, canEdit: boolean): string {
    const name = personName(holder.user);
    const roleLabel = t(`eventRoles.role.${holder.role}`);
    return `
      <li class="role-holder" data-role-id="${escapeHtml(holder.id)}">
        <div class="holder-main">
          <strong>${escapeHtml(name)}</strong>
          ${holder.user.name && holder.user.name !== holder.user.username ? `<span class="muted">${escapeHtml(holder.user.username)}</span>` : ""}
          ${holder.role === "HEAD_REFEREE"
            ? `<span class="badge">${escapeHtml(holder.tournament?.name ?? t("eventRoles.wholeEvent"))}</span>`
            : ""}
        </div>
        ${holder.addedBy ? `<span class="holder-meta">${escapeHtml(t("eventRoles.addedBy", { name: holder.addedBy.name, date: holder.createdAt.slice(0, 10) }))}</span>` : ""}
        ${canEdit ? `<button type="button" class="btn-link-danger" data-action="remove" aria-label="${escapeHtml(t("eventRoles.removeLabel", { role: roleLabel, name }))}">${escapeHtml(t("eventRoles.remove"))}</button>` : ""}
      </li>
    `;
  }

  #renderAddForm(data: EventRolesData): string {
    const draft = this.#draft;
    if (data.candidates.length === 0) {
      return `
        <div class="add-role-form">
          <p class="empty-state">${escapeHtml(t("eventRoles.noCandidates"))}</p>
          <div class="form-actions">
            <button type="button" class="btn-secondary-action" data-action="cancel-add">${escapeHtml(t("events.cancel"))}</button>
          </div>
        </div>
      `;
    }
    return `
      <form class="add-role-form" data-form="add-role">
        <h2>${escapeHtml(t("eventRoles.addTitle"))}</h2>
        <div class="form-fields">
          <label class="form-field">${escapeHtml(t("eventRoles.person"))}
            <select name="userId" required>
              <option value="">${escapeHtml(t("eventRoles.choosePerson"))}</option>
              ${data.candidates.map((candidate) => {
                const label = candidate.isEventAdmin ? t("eventRoles.eventAdmin", { name: personName(candidate) }) : personName(candidate);
                return `<option value="${escapeHtml(candidate.id)}"${candidate.id === draft.userId ? " selected" : ""}>${escapeHtml(label)}</option>`;
              }).join("")}
            </select>
          </label>
          <label class="form-field">${escapeHtml(t("eventRoles.role"))}
            <select name="role">
              ${EVENT_ROLE_ORDER.map((role) => `<option value="${role}"${role === draft.role ? " selected" : ""}>${escapeHtml(t(`eventRoles.role.${role}`))}</option>`).join("")}
            </select>
          </label>
          ${draft.role === "HEAD_REFEREE" ? `
            <label class="form-field">${escapeHtml(t("eventRoles.tournament"))}
              <select name="tournamentId">
                <option value="">${escapeHtml(t("eventRoles.wholeEvent"))}</option>
                ${data.event.tournaments.map((tournament) => `<option value="${escapeHtml(tournament.id)}"${tournament.id === draft.tournamentId ? " selected" : ""}>${escapeHtml(tournament.name)}</option>`).join("")}
              </select>
            </label>
          ` : ""}
        </div>
        <p class="hint">${escapeHtml(t(`eventRoles.description.${draft.role}`))}</p>
        <div class="form-actions">
          <button type="button" class="btn-secondary-action" data-action="cancel-add">${escapeHtml(t("events.cancel"))}</button>
          <button type="submit" class="btn-primary-action">${escapeHtml(t("eventRoles.addSubmit"))}</button>
        </div>
      </form>
    `;
  }
}

if (!customElements.get("event-roles-view")) {
  customElements.define("event-roles-view", EventRolesView);
}

declare global {
  interface HTMLElementTagNameMap {
    "event-roles-view": EventRolesView;
  }
}
