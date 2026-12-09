import css from "./event-overview-view.css?raw";
import type { TournamentStructure } from "@hema/event-admin-api";
import { previousTournament, structureChoiceFrom, type TournamentStructureChoice } from "./tournament-structure-defaults.js";

const TOURNAMENT_STRUCTURES: readonly TournamentStructure[] = ["POOLS_ELIMINATION_FINALS", "POOLS_ELIMINATION", "POOLS_ONLY", "ELIMINATION_ONLY"];
import { BaseComponent } from "../base-component/base-component.js";
import { LOCALE_CHANGE_EVENT, t } from "../../i18n/i18n.js";
import { escapeHtml } from "../../utils/escape-html.js";
import { createApiClient, type ApiArena, type ApiEvent, type ApiEventColor, type ApiEventCompetition } from "@hema/event-admin-api";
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

export class EventOverviewView extends BaseComponent {
  static get observedAttributes(): string[] {
    return ["score-keeper-url"];
  }
  #scoreKeeperUrl: string | null = null;
  #liveStatusByTournament: Map<string, { active: boolean; liveTournamentId: string | null; rings: number; bouts: number }> = new Map();
  #liveRingsByTournament: Map<string, any[]> = new Map();
  #startingLive = false;
  #startLivePublic = false;
  #event: ApiEvent | null = null;
  #competitions: ApiEventCompetition[] = [];
  #attachableCompetitions: ApiEventCompetition[] = [];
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

      const startBtn = event.target instanceof Element ? event.target.closest<HTMLButtonElement>(".start-tournament-btn") : null;
      if (startBtn) {
        const evt = this.#event;
        this.#startingLive = true;
        this.#startLivePublic = evt?.isPublic ?? false;
        this.renderView();
        return;
      }
      const startOk = event.target instanceof Element ? event.target.closest<HTMLButtonElement>(".start-live-ok") : null;
      if (startOk) {
        const checkbox = this.root.querySelector<HTMLInputElement>(".start-live-public");
        this.#startLivePublic = checkbox?.checked ?? this.#startLivePublic;
        const tourn = (this.#event?.tournaments ?? []).find((t) => !this.#liveStatusByTournament.get(t.id)?.active);
        if (tourn) {
          if (this.#startLivePublic !== (this.#event?.isPublic ?? false)) {
            void this.#togglePublic();
          }
          void this.#activateLiveForTournament(tourn.id);
        }
        this.#startingLive = false;
        this.renderView();
        return;
      }
      const startCancel = event.target instanceof Element ? event.target.closest<HTMLButtonElement>(".start-live-cancel") : null;
      if (startCancel) {
        this.#startingLive = false;
        this.renderView();
        return;
      }
      const activateBtn = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button[data-action='activate-live-event']") : null;
      const activateTournamentId = activateBtn?.dataset.tournamentId;
      if (activateBtn && activateTournamentId) {
        void this.#activateLiveForTournament(activateTournamentId);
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
              <p class="empty-state">${t("events.noMonitorsYet")}</p>
              <button type="button" class="btn-primary" data-action="activate-live-event" data-tournament-id="${escapeHtml(tournament.id)}">
                ${t("events.activateLive")}
              </button>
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

  async #activateLiveForTournament(tournamentId: string): Promise<void> {
    try {
      const api = createApiClient();
      const result = await api.activateDatabaseLive(tournamentId);
      const status = await api.databaseLiveStatus(tournamentId);
      this.#liveStatusByTournament.set(tournamentId, {
        active: true,
        liveTournamentId: result.id,
        rings: result.projection.rings,
        bouts: result.projection.bouts,
      });
      if (status?.active && status.liveTournamentId) {
        const rings = await api.liveRings(status.liveTournamentId);
        this.#liveRingsByTournament.set(tournamentId, rings);
      }
    } catch (error) {
      this.#error = error instanceof Error ? error.message : "Failed to activate live";
    }
    this.renderView();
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
    const isLive = [...this.#liveStatusByTournament.values()].some((status) => status.active);
    const firstNonLiveTournament = (evt.tournaments ?? []).find((t) => !this.#liveStatusByTournament.get(t.id)?.active);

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
            <span class="event-status ${isLive ? "live" : "preparation"}">${isLive ? t("events.statusLive") : t("events.statusPreparation")}</span>
            ${firstNonLiveTournament ? `<button type="button" class="btn-primary-action start-tournament-btn">${t("events.startTournamentNow")}</button>` : ""}
            ${isLive ? `<button type="button" class="btn-primary-action public-toggle-btn ${this.#event?.isPublic ? "is-private" : "is-public"}">
              ${this.#event?.isPublic ? t("events.makePrivate") : t("events.makePublic")}
            </button>` : ""}
            <button type="button" class="planning-link-btn">
              ${t("events.planningLink")}
            </button>
          </div>
        </header>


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
                        const fighterCount = trn.entries?.filter((e) => e.kind !== "VOLUNTEER").length ?? 0;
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
                          <div
                            class="tournament-card"
                            data-tournament-id="${escapeHtml(trn.id)}"
                            role="button"
                            tabindex="0"
                          >
                            <h3 class="card-title">${escapeHtml(trn.name)}</h3>
                            <div class="card-meta">
                              <span class="badge">${escapeHtml(participantText)}</span>
                              <span class="badge">${escapeHtml(stageText)}</span>
                            </div>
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

        ${this.#startingLive ? `
          <div class="modal-backdrop">
            <div class="modal">
              <h3>${escapeHtml(t("events.startTournamentNow"))}</h3>
              <p>${escapeHtml(t("events.startTournamentConfirm"))}</p>
              <label class="modal-checkbox">
                <input type="checkbox" class="start-live-public" ${this.#startLivePublic ? "checked" : ""} />
                ${escapeHtml(t("events.makePublic"))}
              </label>
              <div class="modal-actions">
                <button type="button" class="btn-secondary start-live-cancel">Cancel</button>
                <button type="button" class="btn-primary-action start-live-ok">OK</button>
              </div>
            </div>
          </div>
        ` : ""}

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
    const planningBtn = this.root.querySelector<HTMLButtonElement>(".planning-link-btn");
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

      const select = () => {
        this.dispatchEvent(
          new CustomEvent("tournament-selected", {
            detail: { tournamentId },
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
    form.querySelector<HTMLElement>(".structure-elimination-fields")!.hidden = structure === "POOLS_ONLY";
    form.querySelector<HTMLElement>(".structure-count-field")!.hidden = structure === "ELIMINATION_ONLY";
    form.querySelector<HTMLElement>(".structure-separate-field")!.hidden = structure !== "ELIMINATION_ONLY";
  }

  /** Reads the structure choice from the "New tournament" form. */
  #readStructureFields(form: HTMLFormElement): TournamentStructureChoice {
    const structure = form.querySelector<HTMLSelectElement>("select[name='structure']")!.value as TournamentStructure;
    const countText = form.querySelector<HTMLInputElement>("input[name='eliminationParticipantCount']")!.value.trim();
    const count = Number.parseInt(countText, 10);
    return {
      structure,
      eliminationParticipantCount: structure === "ELIMINATION_ONLY" || countText === "" || !Number.isFinite(count) ? null : count,
      bronzeMatch: form.querySelector<HTMLInputElement>("input[name='bronzeMatch']")!.checked,
      separateFinalStages: structure === "ELIMINATION_ONLY"
        ? form.querySelector<HTMLInputElement>("input[name='separateFinalStages']")!.checked
        : structure === "POOLS_ELIMINATION_FINALS",
    };
  }
}

if (!customElements.get("event-overview-view")) {
  customElements.define("event-overview-view", EventOverviewView);
}
