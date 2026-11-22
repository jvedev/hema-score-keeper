import {
  createApiClient,
  type ApiArena,
  type ApiDatabaseLiveResult,
  type ApiDatabaseLiveStatus,
  type ApiEntry,
  type ApiEvent,
  type ApiEventMutationResult,
  type ApiLiveRing,
  type ApiMatch,
  type ApiRound,
  type ApiRingRules,
  type ApiRuleset,
  type ApiUser,
  type ApiSkill,
  type ApiStage,
  type ApiTournament,
  type ApiTournamentAdmin,
  type ApiTournamentAdminCandidate,
  type EntryKind,
  type StageOfficialRole,
} from "@hema/event-admin-api";
import "./event-view-app.css";
import "../pool-results/pool-results.js";
import { t } from "../../i18n/i18n.js";
import {
  patchLiveRingCards,
  readScoreboardSettings,
  renderLiveRings,
  rotateKeeperConfirmMessage,
  rotateScoreboardConfirmMessage,
  scoreKeeperBaseUrl,
  type LiveRingCardView,
} from "./live-rings.js";
import { applyAdminChanges, formDefaults } from "./form-state.js";
import {
  defaultArenaColors,
  eventColorChanges,
  eventColorErrorMessage,
  eventColorLabel,
  movedColorIds,
  readEventColorForm,
  readPaletteColors,
  renderColorSelect,
  renderEventColors,
} from "../../admin-forms/event-colors.js";
import {
  parseRingRulesForm,
  readRingRulesForm,
  renderRingRulesForm,
  ringRulesFormValues,
  type RingRulesFeedback,
  type RingRulesFormValues,
} from "../../admin-forms/ring-rules-form.js";

type EventTab = "tournaments" | "arenas" | "officials" | "rulesets";
type TournamentTab = "entries" | "officials" | "stages" | "admins" | "live";
type StageTab = "overview" | "arenas" | "officials" | "rounds" | "matches" | "pool-results";
type EditorKind = "event" | "tournament" | "arena" | "entry" | "stage" | "stage-arena" | "stage-official";

interface EditorState {
  kind: EditorKind;
  id?: string;
  entryKind?: EntryKind;
  entryMode?: "single" | "bulk";
  stageType?: ApiStage["type"];
}

function captureScrollState(): ScrollState | undefined {
  const workspace = app.querySelector<HTMLElement>(".workspace");
  const modal = app.querySelector<HTMLElement>(".modal-card");
  if (!workspace && !modal) {
    return undefined;
  }

  return {
    workspaceTop: workspace?.scrollTop ?? 0,
    modalTop: modal?.scrollTop ?? 0,
  };
}

function restoreScrollState(scrollState: ScrollState): void {
  const workspace = app.querySelector<HTMLElement>(".workspace");
  if (workspace) {
    workspace.scrollTop = scrollState.workspaceTop;
  }

  const modal = app.querySelector<HTMLElement>(".modal-card");
  if (modal) {
    modal.scrollTop = scrollState.modalTop;
  }
}

/** Ring links, colours and ring rules of the activated live tournament (live tab). */
interface LiveRingAdminState {
  /** Null while loading, or when loading failed (`error` says why). */
  rings: ApiLiveRing[] | null;
  rules: ApiRingRules | null;
  /** What the rules form shows: the saved rules, or the admin's rejected input. */
  rulesValues: RingRulesFormValues | null;
  rulesFeedback: RingRulesFeedback | null;
  busy: boolean;
  notice: string | null;
  error: string | null;
}

function emptyLiveRingAdmin(): LiveRingAdminState {
  return { rings: null, rules: null, rulesValues: null, rulesFeedback: null, busy: false, notice: null, error: null };
}

interface VolunteerViewState {
  scope: "event" | "tournament";
  eventId: string;
  tournamentId?: string;
}

interface AppState {
  loading: boolean;
  error: string | null;
  events: ApiEvent[];
  tournamentAdmins: ApiTournamentAdmin[];
  tournamentAdminCandidates: ApiTournamentAdminCandidate[];
  tournamentAdminError: string | null;
  tournamentAdminsLoading: boolean;
  databaseLiveStatus: ApiDatabaseLiveStatus | null;
  databaseLiveResults: ApiDatabaseLiveResult[] | null;
  databaseLiveLoading: boolean;
  databaseLiveError: string | null;
  liveRingAdmin: LiveRingAdminState;
  /** The event palette editor on the arenas tab. */
  eventColors: { busy: boolean; notice: string | null; error: string | null };
  selectedEventId: string | null;
  selectedTournamentId: string | null;
  selectedStageId: string | null;
  editor: EditorState | undefined;
  volunteerView: VolunteerViewState | undefined;
  eventTab: EventTab;
  tournamentTab: TournamentTab;
  stageTab: StageTab;
  poolResultsFullscreen: boolean;
}

interface ScrollState {
  workspaceTop: number;
  modalTop: number;
}

const api = createApiClient();
let app: HTMLElement;
let pendingScrollState: ScrollState | undefined;

/** How often the live tab reloads the rings, so changes made at the tables show up without reopening the tab. */
export const LIVE_RING_REFRESH_MS = 5000;
let liveRingRefreshTimer: ReturnType<typeof setInterval> | undefined;
let liveRingRefreshInFlight = false;


const state: AppState = {
  loading: true,
  error: null,
  events: [],
  tournamentAdmins: [],
  tournamentAdminCandidates: [],
  tournamentAdminError: null,
  tournamentAdminsLoading: false,
  databaseLiveStatus: null,
  databaseLiveResults: null,
  databaseLiveLoading: false,
  databaseLiveError: null,
  liveRingAdmin: emptyLiveRingAdmin(),
  eventColors: { busy: false, notice: null, error: null },
  selectedEventId: null,
  selectedTournamentId: null,
  selectedStageId: null,
  editor: undefined,
  volunteerView: undefined,
  eventTab: "tournaments",
  tournamentTab: "stages",
  stageTab: "overview",
  poolResultsFullscreen: false,
};

export function mountEventView(host: HTMLElement): void {
  app = host;
  pendingScrollState = undefined;
  app.addEventListener("click", onAppClick);
  app.addEventListener("change", onAppChange);
  app.addEventListener("submit", onAppSubmit);
  app.addEventListener("rulesets-changed", onRulesetsChanged);
  window.addEventListener("focus", onWindowFocus);
  void bootstrap();
}

export function unmountEventView(host: HTMLElement): void {
  host.removeEventListener("click", onAppClick);
  host.removeEventListener("change", onAppChange);
  host.removeEventListener("submit", onAppSubmit);
  host.removeEventListener("rulesets-changed", onRulesetsChanged);
  window.removeEventListener("focus", onWindowFocus);
  stopLiveRingRefresh();
}

async function bootstrap(): Promise<void> {
  state.loading = true;
  render();
  try {
    state.events = await api.listEvents();
    if (state.events.length === 0) {
      state.editor = { kind: "event" };
      state.selectedEventId = null;
    }
    state.error = null;
  } catch (error) {
    state.error = toErrorMessage(error);
  } finally {
    state.loading = false;
    render();
  }
}

function onAppClick(event: MouseEvent): void {
  const origin = event.composedPath()[0];
  const target = origin instanceof Element ? origin.closest<HTMLElement>("[data-action]") : null;
  if (!target) {
    return;
  }

  switch (target.dataset.action) {
    case "refresh":
      state.loading = true;
      state.error = null;
      void bootstrap();
      return;
    case "select-event":
      selectEvent(target.dataset.id);
      return;
    case "new-event":
      openEditor({ kind: "event" });
      return;
    case "open-editor":
      openEditor({
        kind: target.dataset.editor as EditorKind,
        ...(target.dataset.id ? { id: target.dataset.id } : {}),
        ...(target.dataset.entryKind ? { entryKind: target.dataset.entryKind as EntryKind } : {}),
      });
      return;
    case "toggle-entry-mode":
      toggleEntryMode();
      return;
    case "open-volunteer-view":
      openVolunteerView(target.dataset.scope === "tournament" ? "tournament" : "event");
      return;
    case "open-rulesets":
      openRulesets();
      return;
    case "close-volunteer-view":
      closeVolunteerView();
      return;
    case "close-editor":
      closeEditor();
      return;
    case "delete-entry":
      void deleteEntry(target.dataset.id);
      return;
    case "remove-tournament-admin":
      void removeTournamentAdmin(target.dataset.userId);
      return;
    case "activate-database-live":
      void activateDatabaseLive();
      return;
    case "project-database-live":
      void projectDatabaseLive();
      return;
    case "rotate-live-ring-keeper-link":
      if (target.dataset.ringId) void rotateLiveRingKeeperLink(target.dataset.ringId);
      return;
    case "rotate-live-ring-scoreboard-link":
      if (target.dataset.ringId) void rotateLiveRingScoreboardLink(target.dataset.ringId);
      return;
    case "event-color-move":
      if (target.dataset.colorId) void moveEventColor(target.dataset.colorId, target.dataset.direction === "up" ? "up" : "down");
      return;
    case "event-color-remove":
      if (target.dataset.colorId) void removeEventColor(target.dataset.colorId);
      return;
    case "add-live-correction-exchange": {
      const form = target.closest<HTMLFormElement>("[data-action=\"database-live-correction\"]");
      form?.querySelector("[data-correction-exchanges]")?.insertAdjacentHTML("beforeend", renderCorrectionExchangeRow({
        clientExchangeId: newCorrectionExchangeId(),
        kind: "EXCHANGE",
        leftPoints: 1,
        rightPoints: 0,
        firstScorer: null,
        round: 1,
      }));
      return;
    }
    case "remove-live-correction-exchange":
      target.closest("[data-correction-row]")?.remove();
      return;
    case "delete-event":
      void deleteEvent(target.dataset.id);
      return;
    case "delete-tournament":
    case "delete-arena":
    case "delete-stage":
      void deleteResource(target.dataset.action, target.dataset.id);
      return;
    case "select-tournament":
      selectTournament(target.dataset.id);
      return;
    case "select-stage":
      selectStage(target.dataset.id);
      return;
    case "set-event-tab":
      setEventTab(target.dataset.tab as EventTab);
      return;
    case "set-tournament-tab":
      setTournamentTab(target.dataset.tab as TournamentTab);
      return;
    case "set-stage-tab":
      setStageTab(target.dataset.tab as StageTab);
      return;
    case "set-current-stage":
      void setTournamentCurrentStage(target.dataset.stageId);
      return;
    case "advance-stage":
      void setTournamentCurrentStage(target.dataset.nextStageId);
      return;
    case "open-pool-results-fullscreen":
      state.poolResultsFullscreen = true;
      render();
      return;
    case "close-pool-results-fullscreen":
      state.poolResultsFullscreen = false;
      render();
      return;
    default:
      return;
  }
}

function onAppChange(event: Event): void {
  const target = event.composedPath()[0];
  if (!(target instanceof Element)) {
    return;
  }

  const volunteerForm = target.closest<HTMLFormElement>("[data-action=\"volunteer-update\"]");
  if (volunteerForm) {
    void submitVolunteerUpdate(volunteerForm);
    return;
  }

  const editorForm = target.closest<HTMLFormElement>("[data-action=\"editor\"]");
  if (editorForm && target instanceof HTMLSelectElement && target.name === "type") {
    const editorKind = editorForm.querySelector<HTMLInputElement>('input[name="editorKind"]')?.value;
    if (editorKind === "stage" && state.editor?.kind === "stage") {
      state.editor = { ...state.editor, stageType: target.value as ApiStage["type"] };
      render();
    }
  }

  const matchScheduleForm = target.closest<HTMLFormElement>("[data-action=\"match-schedule\"]");
  if (matchScheduleForm && target instanceof HTMLSelectElement && target.name === "scheduledPhaseId" && target.value) {
    const orderInput = matchScheduleForm.querySelector<HTMLInputElement>('input[name="order"]');
    const nextOrder = target.selectedOptions[0]?.dataset.nextOrder;
    if (orderInput && nextOrder) {
      orderInput.value = nextOrder;
    }
  }
}

function onAppSubmit(event: SubmitEvent): void {
  const origin = event.composedPath()[0];
  const form = origin instanceof HTMLFormElement ? origin : null;
  if (!form || (
    form.dataset.action !== "editor"
    && form.dataset.action !== "volunteer-update"
    && form.dataset.action !== "tournament-admin-add"
    && form.dataset.action !== "match-schedule"
    && form.dataset.action !== "database-live-correction"
    && form.dataset.action !== "live-ring-colors"
    && form.dataset.action !== "live-ring-scoreboard"
    && form.dataset.action !== "live-ring-rules"
    && form.dataset.action !== "event-color-save"
    && form.dataset.action !== "event-color-add"
  )) {
    return;
  }

  event.preventDefault();
  if (form.dataset.action === "editor") {
    void submitEditor(form);
  } else if (form.dataset.action === "volunteer-update") {
    void submitVolunteerUpdate(form);
  } else if (form.dataset.action === "match-schedule") {
    void submitMatchSchedule(form);
  } else if (form.dataset.action === "database-live-correction") {
    void submitDatabaseLiveCorrection(form);
  } else if (form.dataset.action === "live-ring-colors") {
    void submitLiveRingColors(form);
  } else if (form.dataset.action === "live-ring-scoreboard") {
    void submitLiveRingScoreboard(form);
  } else if (form.dataset.action === "event-color-save") {
    void saveEventColor(form);
  } else if (form.dataset.action === "event-color-add") {
    void addEventColor(form);
  } else if (form.dataset.action === "live-ring-rules") {
    void submitLiveRingRules(form);
  } else {
    void submitTournamentAdminAdd(form);
  }
}

function onRulesetsChanged(): void {
  void bootstrap();
}

function render(): void {
  renderApp();
  syncLiveRingRefresh();
}

function renderApp(): void {
  if (pendingScrollState === undefined) {
    pendingScrollState = captureScrollState();
  }

  if (state.loading) {
    app.innerHTML = renderLoading();
    return;
  }

  if (state.error) {
    app.innerHTML = renderError(state.error);
    return;
  }

  app.innerHTML = renderShell();
  hydratePoolResults();
  if (pendingScrollState) {
    restoreScrollState(pendingScrollState);
    pendingScrollState = undefined;
  }
}

function hydratePoolResults(): void {
  const event = currentEvent();
  const tournament = event ? currentTournament(event) : undefined;
  const stage = currentStage(tournament);

  for (const element of app.querySelectorAll("pool-results")) {
    const poolResults = element as HTMLElement & {
      setData?: (event: ApiEvent, stage: ApiStage, tournament?: ApiTournament) => void;
    };
    if (event && stage) {
      poolResults.setData?.(event, stage, tournament);
    }
  }
}

function renderLoading(): string {
  return `
    <main class="app-shell">
      <section class="empty-state">
        <div class="badge badge-muted">Laden</div>
        <h1>Event admin wordt geladen</h1>
        <p class="loading-note">We halen de events op uit de bestaande backend.</p>
      </section>
    </main>
  `;
}

function renderTournamentCreateForm(event: ApiEvent, tournament: ApiTournament | undefined): string {
  const name = tournament?.name ?? "";
  const rulesetId = tournament?.ruleset?.id ?? event.ruleset?.id ?? "";
  const order = tournament ? String(tournament.order) : String(event.tournaments.length);

  return `
    <section class="editor-card">
      <header class="editor-card-header">
        <div>
          <div class="eyebrow">Toernooi toevoegen</div>
          <p class="editor-note">Nieuw toernooi aan dit event koppelen.</p>
        </div>
      </header>
      <form class="editor-form" data-action="tournament-create">
        <input type="hidden" name="eventId" value="${escapeHtml(event.id)}" />
        <label class="field">
          <span>Naam</span>
          <input class="text-input" name="name" type="text" value="${escapeHtml(name)}" placeholder="Bijv. Heren staal" required />
        </label>
        <label class="field">
          <span>Ruleset</span>
          ${renderRulesetField(event, rulesetId, "Erft van event")}
        </label>
        <label class="field">
          <span>Volgorde</span>
          <input class="text-input" name="order" type="number" min="0" step="1" value="${escapeHtml(order)}" />
        </label>
        <div class="field-actions">
          <button type="submit" class="button">Toernooi aanmaken</button>
        </div>
      </form>
    </section>
  `;
}

function renderArenaCreateForm(event: ApiEvent): string {
  const order = String(event.arenas.length);
  return `
    <section class="editor-card">
      <header class="editor-card-header">
        <div>
          <div class="eyebrow">Arena toevoegen</div>
          <p class="editor-note">Nieuwe arena aan dit event koppelen.</p>
        </div>
      </header>
      <form class="editor-form" data-action="arena-create">
        <input type="hidden" name="eventId" value="${escapeHtml(event.id)}" />
        ${renderTextFields([
          ["name", "Naam", "", "Bijv. Arena 1", true],
          ["order", "Volgorde", order, "", true, "number"],
        ])}
        ${renderColorSelect("leftColor", "Linker kleur", event.colors, defaultArenaColors(event.colors).leftColor)}
        ${renderColorSelect("rightColor", "Rechter kleur", event.colors, defaultArenaColors(event.colors).rightColor)}
        <div class="field-actions">
          <button type="submit" class="button">Arena toevoegen</button>
        </div>
      </form>
    </section>
  `;
}

function renderEntryCreateForm(
  event: ApiEvent,
  kind: EntryKind,
  tournamentId?: string,
): string {
  const tournaments = event.tournaments;
  if (tournaments.length === 0) {
    return renderEmptyCard("Maak eerst een toernooi aan.");
  }

  const defaultTournamentId = tournamentId ?? currentTournament(event)?.id ?? tournaments[0]?.id ?? "";
  const title = kind === "VOLUNTEER" ? "Vrijwilliger toevoegen" : "Inschrijving toevoegen";
  const description =
    kind === "VOLUNTEER"
      ? "Maak een vrijwilliger aan voor een toernooi."
      : "Maak een fighter-inschrijving aan voor een toernooi.";
  const buttonLabel = kind === "VOLUNTEER" ? "Vrijwilliger toevoegen" : "Inschrijving toevoegen";

  return `
    <section class="editor-card">
      <header class="editor-card-header">
        <div>
          <div class="eyebrow">${escapeHtml(title)}</div>
          <p class="editor-note">${escapeHtml(description)}</p>
        </div>
      </header>
      <form class="editor-form" data-action="entry-create">
        <input type="hidden" name="kind" value="${escapeHtml(kind)}" />
        <label class="field">
          <span>Naam</span>
          <input class="text-input" name="username" type="text" placeholder="Bijv. Jan Jansen" required />
        </label>
        <label class="field">
          <span>Toernooi</span>
          <select class="text-input" name="tournamentId">
            ${tournaments
              .map(
                (tournament) => `
                  <option value="${escapeHtml(tournament.id)}" ${tournament.id === defaultTournamentId ? "selected" : ""}>
                    ${escapeHtml(tournament.name)}
                  </option>
                `,
              )
              .join("")}
          </select>
        </label>
        ${kind === "FIGHTER"
          ? `
            <label class="field">
              <span>Seed</span>
              <input class="text-input" name="seed" type="number" min="0" step="1" placeholder="Optioneel" />
            </label>
          `
          : ""}
        <div class="field-actions">
          <button type="submit" class="button">${escapeHtml(buttonLabel)}</button>
        </div>
      </form>
    </section>
  `;
}

function renderStageCreateForm(event: ApiEvent, tournament: ApiTournament, stage?: ApiStage): string {
  const name = stage?.name ?? "";
  const rulesetId = stage?.ruleset?.id ?? tournament.ruleset?.id ?? "";
  const type = stage?.type ?? "POOL";
  const title = stage ? "Stage bijwerken" : "Stage toevoegen";
  const buttonLabel = stage ? "Stage bijwerken" : "Stage toevoegen";

  return `
    <section class="editor-card">
      <header class="editor-card-header">
        <div>
          <div class="eyebrow">${escapeHtml(title)}</div>
          <p class="editor-note">${stage ? "Werk deze stage bij." : "Nieuwe stage aan dit toernooi koppelen."}</p>
        </div>
      </header>
      <form class="editor-form" data-action="stage-create">
        <input type="hidden" name="tournamentId" value="${escapeHtml(tournament.id)}" />
        <label class="field">
          <span>Type</span>
          <select class="text-input" name="type">
            <option value="POOL" ${type === "POOL" ? "selected" : ""}>POOL</option>
            <option value="ELIMINATION" ${type === "ELIMINATION" ? "selected" : ""}>ELIMINATION</option>
            <option value="SEMI_FINAL" ${type === "SEMI_FINAL" ? "selected" : ""}>SEMI_FINAL</option>
            <option value="FINAL" ${type === "FINAL" ? "selected" : ""}>FINAL</option>
          </select>
        </label>
        <label class="field">
          <span>Naam</span>
          <input class="text-input" name="name" type="text" value="${escapeHtml(name)}" placeholder="Optioneel" />
        </label>
        <label class="field">
          <span>Ruleset</span>
          ${renderRulesetField(event, rulesetId, "Erft van tournament")}
        </label>
        <div class="field-actions">
          <button type="submit" class="button">${escapeHtml(buttonLabel)}</button>
        </div>
      </form>
    </section>
  `;
}

function renderRulesetSelect(event: ApiEvent, selectedRulesetId: string, inheritLabel: string): string {
  const rulesets = event.rulesets;
  return `
    <select class="text-input" name="rulesetId" ${rulesets.length === 0 ? "disabled" : ""}>
      <option value="" ${selectedRulesetId === "" ? "selected" : ""}>${escapeHtml(inheritLabel)}</option>
      ${rulesets.map((ruleset) => `
        <option value="${escapeHtml(ruleset.id)}" ${ruleset.id === selectedRulesetId ? "selected" : ""}>
          ${escapeHtml(rulesetLabel(ruleset))}
        </option>
      `).join("")}
    </select>
  `;
}

function renderRulesetField(event: ApiEvent | undefined, selectedRulesetId: string, inheritLabel: string): string {
  if (!event) {
    return `<div class="empty-card">Maak eerst een event aan om rulesets te kiezen.</div>`;
  }

  return `
    <div class="field-inline">
      ${renderRulesetSelect(event, selectedRulesetId, inheritLabel)}
      <button type="button" class="button secondary icon-button" data-action="open-rulesets" title="Nieuwe ruleset" aria-label="Nieuwe ruleset">+</button>
    </div>
  `;
}

function renderStageArenaCreateForm(event: ApiEvent, stage: ApiStage): string {
  if (event.arenas.length === 0) {
    return renderEmptyCard("Maak eerst een arena aan.");
  }

  const assignedArenaIds = new Set(stage.arenas.map((assignment) => assignment.arenaId));
  const availableArenas = event.arenas.filter((arena) => !assignedArenaIds.has(arena.id));

  return `
    <section class="editor-card">
      <header class="editor-card-header">
        <div>
          <div class="eyebrow">Arena koppelen</div>
          <p class="editor-note">Koppel een arena aan deze stage.</p>
        </div>
      </header>
      <form class="editor-form" data-action="stage-arena-create">
        <input type="hidden" name="stageId" value="${escapeHtml(stage.id)}" />
        <label class="field">
          <span>Arena</span>
          <select class="text-input" name="arenaId">
            ${availableArenas.length > 0
              ? availableArenas
                  .map(
                    (arena) => `
                      <option value="${escapeHtml(arena.id)}">${escapeHtml(arena.name)}</option>
                    `,
                  )
                  .join("")
              : `<option value="">Geen vrije arenas</option>`}
          </select>
        </label>
        <div class="field-actions">
          <button type="submit" class="button" ${availableArenas.length === 0 ? "disabled" : ""}>Arena koppelen</button>
        </div>
      </form>
    </section>
  `;
}

function renderStageOfficialCreateForm(tournament: ApiTournament, stage: ApiStage): string {
  const officials = tournament.entries.filter((entry) => entry.kind !== "FIGHTER");
  if (officials.length === 0) {
    return renderEmptyCard("Maak eerst een vrijwilliger aan in deze categorie.");
  }

  const assignedEntryIds = new Set(stage.officials.map((official) => official.entryId));
  const availableOfficials = officials.filter((entry) => !assignedEntryIds.has(entry.id));

  return `
    <section class="editor-card">
      <header class="editor-card-header">
        <div>
          <div class="eyebrow">Vrijwilliger koppelen</div>
          <p class="editor-note">Koppel een vrijwilliger aan deze stage.</p>
        </div>
      </header>
      <form class="editor-form" data-action="stage-official-create">
        <input type="hidden" name="stageId" value="${escapeHtml(stage.id)}" />
        <label class="field">
          <span>Vrijwilliger</span>
          <select class="text-input" name="entryId">
            ${availableOfficials.length > 0
              ? availableOfficials
                  .map(
                    (entry) => `
                      <option value="${escapeHtml(entry.id)}">${escapeHtml(entry.user.username)}</option>
                    `,
                  )
                  .join("")
              : `<option value="">Geen vrije vrijwilligers</option>`}
          </select>
        </label>
        <label class="field">
          <span>Rol</span>
          <select class="text-input" name="role">
            <option value="JUDGE">Scheids</option>
            <option value="JURY">Jury</option>
            <option value="TABLE">Tafel</option>
          </select>
        </label>
        <div class="field-actions">
          <button type="submit" class="button" ${availableOfficials.length === 0 ? "disabled" : ""}>Vrijwilliger koppelen</button>
        </div>
      </form>
    </section>
  `;
}

function renderError(message: string): string {
  return `
    <main class="app-shell">
      <section class="empty-state error-state">
        <div class="badge badge-danger">Fout</div>
        <h1>Kan de backend niet lezen</h1>
        <p>${escapeHtml(message)}</p>
        <button type="button" class="button" data-action="refresh">Opnieuw proberen</button>
      </section>
    </main>
  `;
}

function renderShell(): string {
  const event = currentEvent();
  const tournament = event ? currentTournament(event) : undefined;
  const stage = currentStage(tournament);
  const activeStage = activeTournamentStage(tournament);
  const eventSummary = event ? summarizeEvent(event) : null;
  const tournamentSummary = event && tournament ? summarizeTournament(event, tournament) : null;
  return `
    <main class="app-shell">
      <header class="topbar">
        <div class="topbar-copy">
          <div class="eyebrow">HEMA Event Admin</div>
          <h1>${escapeHtml(event ? event.eventName : "Nog geen events")}</h1>
          <p class="topbar-breadcrumb">
            ${event ? escapeHtml(event.eventName) : "Maak het eerste event aan"}
            ${event && tournament ? ` / ${escapeHtml(tournament.name)}` : ""}
            ${event && stage ? ` / ${escapeHtml(stageLabel(stage))}` : ""}
          </p>
        </div>
        <div class="topbar-actions">
          ${event
            ? `<div class="badge">${escapeHtml(activeStage ? `Actieve fase: ${stageLabel(activeStage)}` : "Geen actieve fase")}</div>`
            : ""}
          <div class="badge">${escapeHtml(eventSummary ? eventSummary.ruleset : "Geen ruleset")}</div>
          <div class="badge badge-muted">${eventSummary ? `${eventSummary.tournaments} toernooien` : "0 toernooien"}</div>
          <div class="badge badge-muted">${eventSummary ? `${eventSummary.arenas} arenas` : "0 arenas"}</div>
          <button type="button" class="button secondary" data-action="refresh">Verversen</button>
        </div>
      </header>

      <section class="workspace">
        <article class="panel">
          <header class="panel-header">
            <div>
              <div class="eyebrow">Events</div>
              <h2>Overzicht</h2>
            </div>
            <div class="panel-actions">
              <div class="panel-meta">${state.events.length} events</div>
              <button type="button" class="button icon-button" data-action="new-event" title="New event" aria-label="New event">+</button>
            </div>
          </header>
          <div class="panel-body">
            ${renderEventList(event)}
          </div>
        </article>

        <article class="panel">
          <header class="panel-header">
            <div>
              <div class="eyebrow">Event</div>
              <h2>${escapeHtml(event ? event.eventName : "Geen events")}</h2>
              <p class="panel-meta">${event ? "Beheer de onderdelen van dit event." : "Maak een event aan in het overzicht."}</p>
            </div>
            ${event ? `<div class="panel-actions">${renderEventCreateAction()}</div>` : ""}
          </header>
          ${renderTabBar(
            "event",
            state.eventTab,
            [
              { value: "tournaments", label: "Toernooien" },
              { value: "arenas", label: "Arenas" },
              { value: "officials", label: "Vrijwilligers" },
              { value: "rulesets", label: "Rulesets" },
            ],
          )} 
          <div class="panel-body">
            ${event ? renderEventTab(event) : renderEmptyCard("Maak eerst een event aan.")}
          </div>
        </article>

        <article class="panel">
          <header class="panel-header">
            <div>
              <div class="eyebrow">Toernooi</div>
              <h2>${tournament ? escapeHtml(tournament.name) : "Geen toernooi geselecteerd"}</h2>
            </div>
            <div class="panel-actions">
              <div class="panel-meta">${tournamentSummary ? `${tournamentSummary.entries} inschrijvingen` : "Geen data"}</div>
              ${event && tournament ? renderTournamentCreateAction() : ""}
            </div>
          </header>
          ${renderTabBar(
            "tournament",
            state.tournamentTab,
            [
              { value: "entries", label: "Deelnemers" },
              { value: "officials", label: "Vrijwilligers" },
              { value: "stages", label: "Stages" },
              { value: "admins", label: "Admins" },
              { value: "live", label: "Live score" },
            ],
          )}
          <div class="panel-body">
            ${event && tournament ? renderTournamentTab(event, tournament) : renderEmptyCard("Selecteer een toernooi.")}
          </div>
        </article>

      </section>
      ${renderEditor()}
      ${renderVolunteerView()}
      ${renderPoolResultsFullscreen()}
    </main>
  `;
}

function renderEventList(selectedEvent: ApiEvent | undefined): string {
  if (state.events.length === 0) {
    return renderEmptyCard("Nog geen events aangemaakt.");
  }

  const activeEventId = selectedEvent?.id ?? state.events[0]?.id;

  return `
    <div class="list">
      ${state.events
        .map((event) => {
          const summary = summarizeEvent(event);
          return `
            <div
                class="info-card list-item ${event.id === activeEventId ? "is-active" : ""}"
                data-action="select-event"
                data-id="${escapeHtml(event.id)}"
              >
                <span class="list-title">${escapeHtml(event.eventName)}</span>
                <span class="list-meta">${escapeHtml(summary.ruleset)}</span>
                <span class="list-stats">${summary.tournaments} toernooien · ${summary.arenas} arenas</span>
              ${renderEventActions(event)}
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderEventActions(event: ApiEvent): string {
  const name = escapeHtml(event.eventName);
  return `
    <div class="card-actions">
      <a class="button secondary icon-button" data-route href="/planning?eventId=${encodeURIComponent(event.id)}" title="Planning" aria-label="Planning">&#128339;</a>
      <button type="button" class="button secondary icon-button" data-action="open-editor" data-editor="event" data-id="${escapeHtml(event.id)}" title="Bewerk ${name}" aria-label="Bewerk ${name}">&#9998;</button>
      <button type="button" class="button secondary icon-button danger-button" data-action="delete-event" data-id="${escapeHtml(event.id)}" title="Verwijder ${name}" aria-label="Verwijder ${name}">&#128465;</button>
    </div>
  `;
}

function renderEditor(): string {
  const editor = state.editor;
  if (!editor) {
    return "";
  }

  const event = currentEvent();
  const tournament = event ? currentTournament(event) : undefined;
  const stage = currentStage(tournament);
  const isEdit = Boolean(editor.id);
  const isBulkEntry = editor.kind === "entry" && !isEdit && editor.entryMode === "bulk";
  const title = editor.kind === "entry"
    ? `${isBulkEntry ? "Bulk import" : isEdit ? "Edit" : "New"} ${editorLabel(editor.kind, editor.entryKind)}`
    : `${isEdit ? "Bewerk" : "Nieuw"} ${editorLabel(editor.kind, editor.entryKind)}`;
  const body = renderEditorFields(editor, event, tournament, stage);

  return `
    <event-editor-view>
      <section class="modal-backdrop" role="presentation">
        <form class="modal-card" data-action="editor" aria-modal="true" aria-labelledby="editor-title">
        <header class="modal-header">
          <div>
            <div class="eyebrow">Event admin</div>
            <h2 id="editor-title">${escapeHtml(title)}</h2>
          </div>
          <button type="button" class="button secondary" data-action="close-editor">Sluiten</button>
        </header>
        <input type="hidden" name="editorKind" value="${escapeHtml(editor.kind)}" />
        ${editor.id ? `<input type="hidden" name="id" value="${escapeHtml(editor.id)}" />` : ""}
        ${editor.entryKind ? `<input type="hidden" name="entryKind" value="${escapeHtml(editor.entryKind)}" />` : ""}
        ${editor.kind === "entry" && !editor.id ? `<input type="hidden" name="entryMode" value="${escapeHtml(editor.entryMode ?? "single")}" />` : ""}
        <div class="editor-form">${body}</div>
        <div class="modal-actions">
          ${editor.kind === "entry" && !isEdit
            ? `<button type="button" class="button secondary" data-action="toggle-entry-mode" aria-pressed="${isBulkEntry}">${isBulkEntry ? "Enkel" : "Bulk"}</button>`
            : ""}
          <button type="submit" class="button">${editor.kind === "entry" ? (isBulkEntry ? "Bulk importeren" : isEdit ? "Save changes" : `Create ${editorLabel(editor.kind, editor.entryKind)}`) : (isEdit ? "Wijzigingen opslaan" : `${editorLabel(editor.kind, editor.entryKind)} aanmaken`)}</button>
          <button type="button" class="button secondary" data-action="close-editor">Sluiten</button>
        </div>
        </form>
      </section>
    </event-editor-view>
  `;
}

function renderVolunteerView(): string {
  const view = state.volunteerView;
  if (!view) {
    return "";
  }

  const event = state.events.find((candidate) => candidate.id === view.eventId) ?? currentEvent();
  if (!event) {
    return "";
  }

  const tournament = view.scope === "tournament"
    ? event.tournaments.find((candidate) => candidate.id === view.tournamentId)
    : undefined;
  const volunteers = collectVolunteerCards(event, tournament);
  const title = view.scope === "tournament"
    ? `Vrijwilligers · ${escapeHtml(tournament?.name ?? "Toernooi")}`
    : `Vrijwilligers · ${escapeHtml(event.eventName)}`;
  const description = view.scope === "tournament"
    ? `Vrijwilligers in ${escapeHtml(tournament?.name ?? "dit toernooi")}`
    : `Vrijwilligers in ${escapeHtml(event.eventName)}`;

  return `
    <event-editor-view>
      <section class="modal-backdrop" role="presentation">
        <div class="modal-card volunteer-modal-card" role="dialog" aria-modal="true" aria-labelledby="volunteer-view-title">
          <header class="modal-header">
            <div>
              <div class="eyebrow">Vrijwilligersoverzicht</div>
              <h2 id="volunteer-view-title">${title}</h2>
              <p class="editor-note">${description}</p>
            </div>
            <button type="button" class="button secondary" data-action="close-volunteer-view">Sluiten</button>
          </header>
          <div class="volunteer-view-body">
            ${volunteers.length > 0
              ? `<div class="volunteer-view-grid">
                  ${volunteers.map((volunteer) => renderVolunteerCard(volunteer)).join("")}
                </div>`
              : renderEmptyCard("Geen vrijwilligers gevonden voor deze selectie.")}
          </div>
        </div>
      </section>
    </event-editor-view>
  `;
}

function renderEditorFields(
  editor: EditorState,
  event: ApiEvent | undefined,
  tournament: ApiTournament | undefined,
  stage: ApiStage | undefined,
): string {
  const selectedTournamentId = tournament?.id ?? event?.tournaments[0]?.id ?? "";
  switch (editor.kind) {
    case "event": {
      const item = state.events.find((candidate) => candidate.id === editor.id);
      return renderTextFields([
        ["eventName", "Event naam", item?.eventName ?? "", "Bijv. HEMA Open 2026", true],
      ]) + `
        <label class="field">
          <span>Ruleset</span>
          ${renderRulesetField(event, item?.ruleset?.id ?? "", "Geen ruleset")}
        </label>
        <label class="checkbox-field">
          <input name="allFightersAreVolunteers" type="checkbox" ${item?.allFightersAreVolunteers ? "checked" : ""} />
          <span>All fighters are volunteers</span>
        </label>
      `;
    }
    case "tournament": {
      const item = event?.tournaments.find((candidate) => candidate.id === editor.id);
      return renderTextFields([
        ["name", "Naam", item?.name ?? "", "Bijv. Heren staal", true],
        ["order", "Volgorde", String(item?.order ?? event?.tournaments.length ?? 0), "", true, "number"],
      ]) + `
        <label class="field">
          <span>Ruleset</span>
          ${renderRulesetField(event, item?.ruleset?.id ?? event?.ruleset?.id ?? "", "Erft van event")}
        </label>
      `;
    }
    case "arena": {
      const item = event?.arenas.find((candidate) => candidate.id === editor.id);
      const palette = event?.colors ?? [];
      const defaults = defaultArenaColors(palette);
      return renderTextFields([
        ["name", "Naam", item?.name ?? "", "Bijv. Arena 1", true],
        ["order", "Volgorde", String(item?.order ?? event?.arenas.length ?? 0), "", true, "number"],
      ])
        + renderColorSelect("leftColor", "Linker kleur", palette, item?.leftColor ?? defaults.leftColor)
        + renderColorSelect("rightColor", "Rechter kleur", palette, item?.rightColor ?? defaults.rightColor);
    }
    case "entry": {
      const item = findEntryInEvent(event, editor.id);
      const kind = item?.kind ?? editor.entryKind ?? "FIGHTER";
      if (!item) {
        const isBulkEntry = editor.entryMode === "bulk";
        return `
          <input type="hidden" name="entryKind" value="${escapeHtml(kind)}" />
          ${isBulkEntry
            ? renderTextAreaField("usernames", "Namen", "", "Een naam per regel", true, 6)
            : renderTextFields([["username", "Name", "", "For example, Jane Doe", true]])}
          ${renderVolunteerPreferences(emptyVolunteerPreferences(), [], "entry-new")}
          ${kind === "FIGHTER" && !event?.allFightersAreVolunteers
            ? `<label class="checkbox-field"><input name="alsoVolunteer" type="checkbox" /> <span>Also Volunteer</span></label>`
            : ""}
        `;
      }
      return `
        ${renderTextFields([["username", "Name", item.user.username, "For example, Jane Doe", true]])}
        ${renderVolunteerPreferences(item.user, item.user.skills ?? [], `entry-${item.id}`)}
        ${renderTournamentSelect(event, item.tournamentId ?? selectedTournamentId)}
        <label class="field">
          <span>Entry type</span>
          <select class="text-input" name="entryKind">
            <option value="FIGHTER" ${kind === "FIGHTER" ? "selected" : ""}>Fighter</option>
            <option value="VOLUNTEER" ${kind === "VOLUNTEER" ? "selected" : ""}>Volunteer</option>
            <option value="BOTH" ${kind === "BOTH" ? "selected" : ""}>Fighter and Volunteer</option>
          </select>
        </label>
        <label class="field">
          <span>Seed</span>
          <input class="text-input" name="seed" type="number" min="0" step="1" value="${item.seed ?? ""}" placeholder="Optional" />
        </label>
      `;
    }
    case "stage": {
      const item = tournament?.stages.find((candidate) => candidate.id === editor.id);
      const type = editor.stageType ?? item?.type ?? "POOL";
      return `
        <label class="field"><span>Type</span><select class="text-input" name="type">
          <option value="POOL" ${type === "POOL" ? "selected" : ""}>POOL</option>
          <option value="ELIMINATION" ${type === "ELIMINATION" ? "selected" : ""}>ELIMINATION</option>
          <option value="SEMI_FINAL" ${type === "SEMI_FINAL" ? "selected" : ""}>SEMI_FINAL</option>
          <option value="FINAL" ${type === "FINAL" ? "selected" : ""}>FINAL</option>
        </select></label>
        ${renderTextFields([
          ["name", "Naam", item?.name ?? "", "Optioneel", false],
        ])}
        <label class="field">
          <span>Ruleset</span>
          ${renderRulesetField(event, item?.ruleset?.id ?? tournament?.ruleset?.id ?? event?.ruleset?.id ?? "", "Erft van tournament")}
        </label>
        ${renderStageTypeFields(type, item, tournament)}
      `;
    }
    case "stage-arena": {
      const assignedArenaIds = new Set(stage?.arenas.map((assignment) => assignment.arenaId));
      const availableArenas = event?.arenas.filter((arena) => !assignedArenaIds.has(arena.id)) ?? [];
      return renderSelect("arenaId", "Arena", availableArenas.map((arena) => [arena.id, arena.name]), "Geen vrije arenas");
    }
    case "stage-official": {
      const assignedEntryIds = new Set(stage?.officials.map((official) => official.entryId));
      const availableOfficials = tournament?.entries.filter((entry) => entry.kind !== "FIGHTER" && !assignedEntryIds.has(entry.id)) ?? [];
      return `
        ${renderSelect("entryId", "Vrijwilliger", availableOfficials.map((entry) => [entry.id, entry.user.username]), "Geen vrije vrijwilligers")}
        ${renderSelect("role", "Rol", [["JUDGE", "Scheids"], ["JURY", "Jury"], ["TABLE", "Tafel"]])}
      `;
    }
  }
}

function renderEventTab(event: ApiEvent): string {
  switch (state.eventTab) {
    case "tournaments":
      return renderTournamentList(event, currentTournament(event));
    case "arenas":
      return renderEventColors({ palette: event.colors, ...state.eventColors }) + renderArenaList(event, event.arenas);
    case "officials":
      return renderEventOfficials(event);
    case "rulesets":
      return `<ruleset-view event-id="${escapeHtml(event.id)}"></ruleset-view>`;
  }
}

function renderEventCreateAction(): string {
  switch (state.eventTab) {
    case "tournaments":
      return renderCreateButton("tournament", "Nieuw toernooi");
    case "arenas":
      return renderCreateButton("arena", "Nieuwe arena");
    case "officials":
      return `${renderVolunteerViewButton("event")}${renderCreateButton("entry", "Nieuwe vrijwilliger", "VOLUNTEER")}`;
    case "rulesets":
      return "";
  }
}

function renderTournamentCreateAction(): string {
  switch (state.tournamentTab) {
    case "entries":
      return renderCreateButton("entry", "Nieuwe deelnemer", "FIGHTER");
    case "officials":
      return `${renderVolunteerViewButton("tournament")}${renderCreateButton("entry", "Nieuwe vrijwilliger", "VOLUNTEER")}`;
    case "stages":
      return renderCreateButton("stage", "Nieuwe stage");
    case "admins":
      return "";
    case "live":
      return "";
  }
}

function renderVolunteerViewButton(scope: "event" | "tournament"): string {
  return `
    <button
      type="button"
      class="button secondary icon-button"
      data-action="open-volunteer-view"
      data-scope="${scope}"
      title="Vrijwilligersoverzicht openen"
      aria-label="Vrijwilligersoverzicht openen"
    >↗</button>
  `;
}

function renderCreateButton(editor: EditorKind, label: string, entryKind?: EntryKind): string {
  return `
    <button type="button" class="button icon-button" data-action="open-editor" data-editor="${editor}" ${entryKind ? `data-entry-kind="${entryKind}"` : ""} title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">+</button>
  `;
}

function renderTournamentTab(event: ApiEvent, tournament: ApiTournament): string {
  switch (state.tournamentTab) {
    case "entries":
      return renderEntryList(tournament.entries.filter((entry) => entry.kind !== "VOLUNTEER"));
    case "officials":
      return renderTournamentOfficials(tournament);
    case "admins":
      return renderTournamentAdmins();
    case "live":
      return renderDatabaseLive();
    case "stages":
      return `
        <div class="stage-workspace">
          ${renderStageList(event, tournament, currentStage(tournament))}
          <div class="stage-detail">
            ${currentStage(tournament)
              ? renderTabBar(
                  "stage",
                  state.stageTab,
                  [
                    { value: "overview", label: "Overzicht" },
                    { value: "arenas", label: "Arenas" },
                    { value: "officials", label: "Vrijwilligers" },
                    { value: "rounds", label: "Rondes" },
                    { value: "matches", label: "Matches" },
                    { value: "pool-results", label: "Pool resultaten" },
                  ],
                ) + `<div class="panel-body">${renderStageTab(event, tournament, currentStage(tournament)!)}</div>`
              : renderEmptyCard("Selecteer een stage.")}
          </div>
        </div>
      `;
  }
}

function renderStageTab(event: ApiEvent, tournament: ApiTournament, stage: ApiStage): string {
  switch (state.stageTab) {
    case "overview":
      return `
        <div class="section-actions">
          <button type="button" class="button" data-action="open-editor" data-editor="stage" data-id="${escapeHtml(stage.id)}">Stage bewerken</button>
        </div>
        ${renderStageOverview(event, tournament, stage)}
      `;
    case "arenas":
      return `
        <div class="section-actions">
          <button type="button" class="button icon-button" data-action="open-editor" data-editor="stage-arena" title="Nieuwe arena-koppeling" aria-label="Nieuwe arena-koppeling">+</button>
        </div>
        ${renderArenaAssignments(stage)}
      `;
    case "officials":
      return `
        <div class="section-actions">
          <button type="button" class="button icon-button" data-action="open-editor" data-editor="stage-official" title="Nieuwe vrijwilliger-koppeling" aria-label="Nieuwe vrijwilliger-koppeling">+</button>
        </div>
        ${renderStageOfficials(tournament, stage)}
      `;
    case "rounds":
      return renderRounds(stage);
    case "matches":
      return renderMatches(event, tournament, stage);
    case "pool-results":
      return renderPoolResults(event, tournament, stage);
  }
}

function renderPoolResults(event: ApiEvent, tournament: ApiTournament, stage: ApiStage): string {
  return `
    <div class="section-actions">
      <div class="badge badge-muted">Overzicht per pool</div>
      <button type="button" class="button secondary" data-action="open-pool-results-fullscreen">Volledig scherm</button>
    </div>
    <div class="info-card">
      <div class="info-card-title">Pool uitslagen</div>
      <div class="info-card-subtitle">Bekijk per pool alle gespeelde wedstrijden en resultaten.</div>
    </div>
    <pool-results></pool-results>
  `;
}

function renderPoolResultsFullscreen(): string {
  if (!state.poolResultsFullscreen) {
    return "";
  }

  const event = currentEvent();
  const tournament = event ? currentTournament(event) : undefined;
  const stage = currentStage(tournament);

  if (!event || !stage) {
    return "";
  }

  return `
    <div class="pool-results-fullscreen-overlay" role="dialog" aria-modal="true" aria-label="Pool resultaten volledig scherm">
      <div class="pool-results-fullscreen-panel">
        <div class="pool-results-fullscreen-header">
          <div>
            <div class="eyebrow">Pool resultaten</div>
            <h2>${escapeHtml(stageLabel(stage))}</h2>
          </div>
          <button type="button" class="button secondary" data-action="close-pool-results-fullscreen">Sluiten</button>
        </div>
        <div class="pool-results-fullscreen-body">
          <pool-results></pool-results>
        </div>
      </div>
    </div>
  `;
}

function renderTournamentList(event: ApiEvent, selectedTournament: ApiTournament | undefined): string {
  if (event.tournaments.length === 0) {
    return renderEmptyCard("Geen toernooien in dit event.");
  }

  return `
    <div class="list">
      ${event.tournaments
        .map((tournament) => {
          const summary = summarizeTournament(event, tournament);
          return `
            <div class="info-card list-item ${selectedTournament?.id === tournament.id ? "is-active" : ""}" data-action="select-tournament" data-id="${escapeHtml(tournament.id)}">
                <span class="tournament-title"><span class="tournament-color" style="background-color: ${escapeHtml(tournament.color)}" title="Tournament color: ${escapeHtml(tournament.color)}"></span><span class="list-title">${escapeHtml(tournament.name)}</span></span>
                <span class="list-meta">${escapeHtml(summary.ruleset)}</span>
                <span class="list-stats">${summary.entries} inschrijvingen · ${summary.stages} stages</span>
              ${renderResourceActions("tournament", tournament.id, tournament.name)}
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderArenaList(event: ApiEvent, arenas: ApiArena[]): string {
  if (arenas.length === 0) {
    return renderEmptyCard("Geen arenas in dit event.");
  }

  return `
    <div class="list">
      ${arenas
        .map((arena) => {
          const usages = event.tournaments.flatMap((tournament) =>
            tournament.stages.flatMap((stage) =>
              stage.arenas
                .filter((assignment) => assignment.arenaId === arena.id)
                .map((assignment) => stageLabel(stage)),
            ),
          );

          return `
            <div class="info-card">
              <div class="info-card-title">${escapeHtml(arena.name)}</div>
              <div class="info-card-subtitle">Volgorde ${arena.order + 1}</div>
              <div class="badge-row">
              <span class="tournament-color" style="background-color: ${escapeHtml(arena.leftColor ?? "")}" title="Linker kleur"></span>
              <span class="tournament-color" style="background-color: ${escapeHtml(arena.rightColor ?? "")}" title="Rechter kleur"></span>
            </div>
            <div class="badge-row">
              ${usages.length > 0
                ? usages.map((usage) => `<span class="badge badge-muted">${escapeHtml(usage)}</span>`).join("")
                : `<span class="badge badge-muted">Nog niet gekoppeld</span>`}
              </div>
              ${renderResourceActions("arena", arena.id, arena.name)}
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderEventOfficials(event: ApiEvent): string {
  const officials = collectEventOfficials(event);
  if (officials.length === 0) {
    return renderEmptyCard("Geen officials in dit event.");
  }

  return `
    <div class="list">
      ${officials
        .map(({ entry, assignments }) => `
          <div class="info-card">
            <div class="info-card-title">${escapeHtml(entry.user.username)}</div>
            <div class="info-card-subtitle">${escapeHtml(roleLabel(entry.kind))}</div>
            <div class="badge-row">
              ${assignments.length > 0
                ? assignments.map((assignment) => `<span class="badge badge-muted">${escapeHtml(assignment)}</span>`).join("")
                : `<span class="badge badge-muted">Geen stage-assignments</span>`}
            </div>
            ${renderEntryActions(entry)}
          </div>
        `)
        .join("")}
    </div>
  `;
}

function renderEntryList(entries: ApiEntry[]): string {
  if (entries.length === 0) {
    return renderEmptyCard("Geen deelnemers gevonden.");
  }

  return `
    <div class="list">
      ${entries.map((entry) => renderEntryCard(entry)).join("")}
    </div>
  `;
}

function renderEntryCard(entry: ApiEntry): string {
  return `
    <div class="info-card">
      <div class="info-card-title">${escapeHtml(entry.user.username)}</div>
      <div class="info-card-subtitle">Seed ${entry.seed ?? "n.v.t."}</div>
      <div class="badge-row">
        <span class="badge badge-muted">${escapeHtml(roleLabel(entry.kind))}</span>
      </div>
      ${renderEntryActions(entry)}
    </div>
  `;
}

function renderEntryActions(entry: ApiEntry): string {
  const name = escapeHtml(entry.user.username);
  return `
    <div class="card-actions">
      <button type="button" class="button secondary icon-button" data-action="open-editor" data-editor="entry" data-id="${escapeHtml(entry.id)}" title="Bewerk ${name}" aria-label="Bewerk ${name}">&#9998;</button>
      <button type="button" class="button secondary icon-button danger-button" data-action="delete-entry" data-id="${escapeHtml(entry.id)}" title="Verwijder ${name}" aria-label="Verwijder ${name}">&#128465;</button>
    </div>
  `;
}

function renderResourceActions(kind: "tournament" | "arena" | "stage", id: string, name: string): string {
  const escapedName = escapeHtml(name);
  return `
    <div class="card-actions list-row-actions">
      <button type="button" class="button secondary icon-button" data-action="open-editor" data-editor="${kind}" data-id="${escapeHtml(id)}" title="Bewerk ${escapedName}" aria-label="Bewerk ${escapedName}">&#9998;</button>
      <button type="button" class="button secondary icon-button danger-button" data-action="delete-${kind}" data-id="${escapeHtml(id)}" title="Verwijder ${escapedName}" aria-label="Verwijder ${escapedName}">&#128465;</button>
    </div>
  `;
}

function renderTournamentOfficials(tournament: ApiTournament): string {
  const officials = tournament.entries.filter((entry) => entry.kind !== "FIGHTER");
  if (officials.length === 0) {
    return renderEmptyCard("Geen vrijwilligers in dit toernooi.");
  }

  return `
    <div class="list">
      ${officials
        .map((entry) => {
          const assignments = collectEntryAssignments(tournament, entry.id);
          return `
            <div class="info-card">
              <div class="info-card-title">${escapeHtml(entry.user.username)}</div>
              <div class="info-card-subtitle">${escapeHtml(roleLabel(entry.kind))}</div>
              <div class="badge-row">
                ${assignments.length > 0
                  ? assignments.map((assignment) => `<span class="badge badge-muted">${escapeHtml(assignment)}</span>`).join("")
                  : `<span class="badge badge-muted">Nog niet toegewezen</span>`}
              </div>
              ${renderEntryActions(entry)}
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderTournamentAdmins(): string {
  if (state.tournamentAdminsLoading) {
    return renderEmptyCard("Toernooi-admins laden...");
  }
  if (state.tournamentAdminError) {
    return renderEmptyCard(state.tournamentAdminError);
  }
  const admins = state.tournamentAdmins
    .map((admin) => `
      <div class="info-card list-item">
        <div>
          <div class="info-card-title">${escapeHtml(admin.user.name)}</div>
          <div class="info-card-subtitle">${escapeHtml(admin.user.username)}</div>
        </div>
        <button type="button" class="button secondary danger-button" data-action="remove-tournament-admin" data-user-id="${escapeHtml(admin.userId)}" aria-label="Verwijder ${escapeHtml(admin.user.username)} als toernooi-admin">Verwijderen</button>
      </div>
    `)
    .join("");
  const currentIds = new Set(state.tournamentAdmins.map((admin) => admin.userId));
  const candidates = state.tournamentAdminCandidates.filter((candidate) => !currentIds.has(candidate.id));
  return `
    <section class="list">
      ${admins || renderEmptyCard("Er zijn nog geen toernooi-admins toegewezen.")}
    </section>
    <form class="editor-form" data-action="tournament-admin-add">
      <label class="field">
        <span>Admin toevoegen</span>
        <select class="text-input" name="userId" required ${candidates.length === 0 ? "disabled" : ""}>
          <option value="">Selecteer een account</option>
          ${candidates.map((candidate) => `<option value="${escapeHtml(candidate.id)}">${escapeHtml(candidate.username)}</option>`).join("")}
        </select>
      </label>
      <div class="field-actions">
        <button type="submit" class="button" ${candidates.length === 0 ? "disabled" : ""}>Toevoegen</button>
      </div>
      ${candidates.length === 0 ? `<p class="panel-meta">Geen andere accounts beschikbaar om toe te voegen.</p>` : ""}
    </form>
  `;
}

function renderStageList(event: ApiEvent, tournament: ApiTournament, selectedStage: ApiStage | undefined): string {
  if (tournament.stages.length === 0) {
    return renderEmptyCard("Geen stages in dit toernooi.");
  }

  const activeStage = activeTournamentStage(tournament);
  return `
    <div class="list">
      ${tournament.stages
        .map((stage) => {
          const summary = summarizeStage(event, tournament, stage);
          const isActive = activeStage?.id === stage.id;
          return `
            <div class="info-card list-item ${selectedStage?.id === stage.id ? "is-active" : ""}" data-action="select-stage" data-id="${escapeHtml(stage.id)}">
                <span class="list-title">${escapeHtml(stageLabel(stage))}</span>
                <span class="list-meta">${escapeHtml(summary.ruleset)}</span>
                <span class="list-stats">${summary.rounds} rondes · ${summary.matches} matches</span>
                <div class="badge-row">
                  ${isActive ? `<span class="badge badge-muted">Huidige fase</span>` : ""}
                </div>
              ${renderResourceActions("stage", stage.id, stageLabel(stage))}
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderStageOverview(event: ApiEvent, tournament: ApiTournament, stage: ApiStage): string {
  const summary = summarizeStage(event, tournament, stage);
  const activeStage = activeTournamentStage(tournament);
  const nextStage = activeStage?.id === stage.id ? nextTournamentStage(tournament, stage) : undefined;
  return `
    <div class="detail-grid">
      <div class="metric-card">
        <div class="metric-label">Type</div>
        <div class="metric-value">${escapeHtml(stage.type)}</div>
      </div>
      <div class="metric-card">
        <div class="metric-label">Ruleset</div>
        <div class="metric-value">${escapeHtml(summary.ruleset)}</div>
      </div>
      <div class="metric-card">
        <div class="metric-label">Tussen matches</div>
        <div class="metric-value">${stage.timeBetweenMatchesMinutes} min</div>
      </div>
      <div class="metric-card">
        <div class="metric-label">Arenas</div>
        <div class="metric-value">${summary.arenas}</div>
      </div>
      <div class="metric-card">
        <div class="metric-label">Vrijwilligers</div>
        <div class="metric-value">${summary.officials}</div>
      </div>
      <div class="metric-card">
        <div class="metric-label">Rondes</div>
        <div class="metric-value">${summary.rounds}</div>
      </div>
      <div class="metric-card">
        <div class="metric-label">Matches</div>
        <div class="metric-value">${summary.matches}</div>
      </div>
    </div>
    <div class="info-card">
      <div class="info-card-title">${escapeHtml(stageLabel(stage))}</div>
      <div class="info-card-subtitle">${escapeHtml(tournament.name)} in ${escapeHtml(event.eventName)}</div>
      <div class="badge-row">
        <span class="badge badge-muted">${escapeHtml(stage.type)}</span>
        <span class="badge badge-muted">${summary.matches} matches</span>
        <span class="badge badge-muted">${activeStage?.id === stage.id ? "Huidige fase" : `Actieve fase: ${escapeHtml(stageLabel(activeStage ?? stage))}`}</span>
        ${stage.type === "POOL"
          ? `<span class="badge badge-muted">Pool ${stage.minPoolSize ?? 4}-${stage.maxPoolSize ?? 6} · voorkeur ${stage.preferredPoolSize ?? 5}</span>`
          : ""}
        ${stage.type === "ELIMINATION"
          ? `<span class="badge badge-muted">Naar eliminatie ${stage.eliminationParticipantCount ?? 5}</span>`
          : ""}
      </div>
      <div class="card-actions">
        ${activeStage?.id === stage.id
          ? nextStage
            ? `<button type="button" class="button" data-action="advance-stage" data-next-stage-id="${escapeHtml(nextStage.id)}">Volgende fase</button>`
            : `<span class="badge badge-muted">Laatste fase</span>`
          : `<button type="button" class="button" data-action="set-current-stage" data-stage-id="${escapeHtml(stage.id)}">Maak actief</button>`}
      </div>
    </div>
  `;
}

function renderArenaAssignments(stage: ApiStage): string {
  if (stage.arenas.length === 0) {
    return renderEmptyCard("Geen arena-koppelingen voor deze stage.");
  }

  return `
    <div class="list">
      ${stage.arenas
        .map((assignment) => `
          <div class="info-card">
            <div class="info-card-title">${escapeHtml(assignment.arena.name)}</div>
            <div class="info-card-subtitle">Volgorde ${assignment.arena.order + 1}</div>
          </div>
        `)
        .join("")}
    </div>
  `;
}

function renderStageOfficials(tournament: ApiTournament, stage: ApiStage): string {
  if (stage.officials.length === 0) {
    return renderEmptyCard("Geen stage officials toegewezen.");
  }

  return `
    <div class="list">
      ${stage.officials
        .map((official) => {
          const entry = findEntry(tournament, official.entryId);
          return `
            <div class="info-card">
              <div class="info-card-title">${escapeHtml(entry?.user.username ?? official.entryId)}</div>
              <div class="info-card-subtitle">${escapeHtml(roleName(official.role))}</div>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderRounds(stage: ApiStage): string {
  if (stage.rounds.length === 0) {
    return renderEmptyCard("Geen rondes gevonden.");
  }

  return `
    <div class="list">
      ${stage.rounds
        .map((round) => `
          <div class="info-card">
            <div class="info-card-title">Ronde ${round.roundNumber + 1}</div>
            <div class="info-card-subtitle">${round.matches.length} matches</div>
          </div>
        `)
        .join("")}
    </div>
  `;
}

function renderMatches(event: ApiEvent, tournament: ApiTournament, stage: ApiStage): string {
  const matches = stage.rounds.flatMap((round) => round.matches.map((match) => ({ round, match })));
  if (matches.length === 0) {
    return renderEmptyCard("Geen matches gevonden.");
  }
  if (stage.type === "POOL") {
    return `
      <div class="info-card">
        <div class="info-card-title">Automatische poolplanning</div>
        <div class="info-card-subtitle">Poolbouts volgen automatisch hun gegenereerde ronde en arena. Hun ringvolgorde wordt bij activering aangemaakt en kan daarna hier worden aangepast.</div>
      </div>
      ${renderMatchList(tournament, stage, matches)}
    `;
  }

  const allPhaseOptions = event.schedule?.timeSlots.flatMap((timeSlot) =>
    timeSlot.scheduledPhases.map((phase) => ({
        phase,
        timeSlotId: timeSlot.id,
        label: `${timeSlot.label} · ${phase.arena.name}`,
      })),
  ) ?? [];
  const phaseOptions = allPhaseOptions.filter(({ phase }) => phase.stageId === stage.id);
  const phaseIdsByRingAndSlot = new Map<string, Set<string>>();
  for (const { phase, timeSlotId } of allPhaseOptions) {
    const key = `${phase.arenaId}:${timeSlotId}`;
    const ids = phaseIdsByRingAndSlot.get(key) ?? new Set<string>();
    ids.add(phase.id);
    phaseIdsByRingAndSlot.set(key, ids);
  }
  const nextOrderFor = (phaseId: string): number => {
    const selected = phaseOptions.find(({ phase }) => phase.id === phaseId);
    if (!selected) return 1;
    const sameRingSlotIds = phaseIdsByRingAndSlot.get(`${selected.phase.arenaId}:${selected.timeSlotId}`) ?? new Set();
    const orders = event.tournaments
      .flatMap((item) => item.stages)
      .flatMap((item) => item.rounds)
      .flatMap((round) => round.matches)
      .flatMap((match) => match.scheduledMatch && sameRingSlotIds.has(match.scheduledMatch.scheduledPhaseId)
        ? [match.scheduledMatch.order]
        : []);
    return Math.max(0, ...orders) + 1;
  };

  return `
    <div class="info-card">
      <div class="info-card-title">Bracketplanning</div>
      <div class="info-card-subtitle">Plaats elke bout in een geplande fase en geef de volgorde op de ring binnen het tijdslot aan. De volgorde wordt gedeeld met andere fases op dezelfde ring en in hetzelfde tijdslot.</div>
    </div>
    ${phaseOptions.length === 0 ? renderEmptyCard("Maak voor deze stage eerst een geplande fase aan via Planning.") : ""}
    <div class="list">
      ${matches
        .map(({ round, match }) => {
          const entryA = findEntryById(tournament, match.entryAId);
          const entryB = findEntryById(tournament, match.entryBId);
          const winner = findEntryById(tournament, match.winnerEntryId);
          const scheduledPhase = phaseOptions.find(({ phase }) => phase.id === match.scheduledMatch?.scheduledPhaseId);
          const arena = scheduledPhase?.phase.arena ?? findArena(stage, match.arenaId);
          return `
            <div class="info-card">
              <div class="info-card-title">Ronde ${round.roundNumber + 1}</div>
              <div class="info-card-subtitle">
                ${escapeHtml(entryName(entryA) ?? "Onbekend")}
                vs
                ${escapeHtml(entryName(entryB) ?? "Onbekend")}
              </div>
              <div class="badge-row">
                <span class="badge badge-muted">${escapeHtml(arena?.name ?? "Geen arena")}</span>
                <span class="badge badge-muted">${match.scoreA ?? "?"}-${match.scoreB ?? "?"}</span>
                <span class="badge badge-muted">${escapeHtml(entryName(winner) ?? "Geen winnaar")}</span>
                ${scheduledPhase && match.scheduledMatch
                  ? `<span class="badge badge-muted">${escapeHtml(scheduledPhase.label)} · volgorde ${match.scheduledMatch.order}</span>`
                  : ""}
              </div>
              <form class="editor-form" data-action="match-schedule">
                <input type="hidden" name="matchId" value="${escapeHtml(match.id)}" />
                <label class="field">
                  <span>Geplande fase</span>
                  <select class="text-input" name="scheduledPhaseId">
                    <option value="">Niet ingepland</option>
                    ${phaseOptions.map(({ phase, label }) => `
                      <option value="${escapeHtml(phase.id)}" data-next-order="${nextOrderFor(phase.id)}" ${match.scheduledMatch?.scheduledPhaseId === phase.id ? "selected" : ""}>
                        ${escapeHtml(label)}
                      </option>
                    `).join("")}
                  </select>
                </label>
                <label class="field">
                  <span>Volgorde op ring binnen tijdslot</span>
                  <input class="text-input" name="order" type="number" min="1" step="1" required
                    value="${match.scheduledMatch?.order ?? nextOrderFor(phaseOptions[0]?.phase.id ?? "")}" />
                </label>
                <button type="submit" class="button" ${phaseOptions.length === 0 ? "disabled" : ""}>Planning opslaan</button>
              </form>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderMatchList(
  tournament: ApiTournament,
  stage: ApiStage,
  matches: Array<{ round: ApiRound; match: ApiMatch }>,
): string {
  return `
    <div class="list">
      ${matches.map(({ round, match }) => {
        const entryA = findEntryById(tournament, match.entryAId);
        const entryB = findEntryById(tournament, match.entryBId);
        const winner = findEntryById(tournament, match.winnerEntryId);
        const arena = findArena(stage, match.arenaId);
        return `
          <div class="info-card">
            <div class="info-card-title">Ronde ${round.roundNumber + 1}</div>
            <div class="info-card-subtitle">
              ${escapeHtml(entryName(entryA) ?? "Onbekend")}
              vs
              ${escapeHtml(entryName(entryB) ?? "Onbekend")}
            </div>
            <div class="badge-row">
              <span class="badge badge-muted">${escapeHtml(arena?.name ?? "Geen arena")}</span>
              <span class="badge badge-muted">${match.scoreA ?? "?"}-${match.scoreB ?? "?"}</span>
              <span class="badge badge-muted">${escapeHtml(entryName(winner) ?? "Geen winnaar")}</span>
              ${match.scheduledMatch
                ? `<span class="badge badge-muted">Volgorde ${match.scheduledMatch.order}</span>`
                : ""}
            </div>
            ${match.scheduledMatch
              ? `
                <form class="editor-form" data-action="match-schedule">
                  <input type="hidden" name="matchId" value="${escapeHtml(match.id)}" />
                  <input type="hidden" name="scheduledPhaseId" value="${escapeHtml(match.scheduledMatch.scheduledPhaseId)}" />
                  <label class="field">
                    <span>Volgorde op ring binnen tijdslot</span>
                    <input class="text-input" name="order" type="number" min="1" step="1" required
                      value="${match.scheduledMatch.order}" />
                  </label>
                  <button type="submit" class="button">Volgorde opslaan</button>
                </form>
              `
              : `<div class="info-card-subtitle">De ringvolgorde wordt aangemaakt zodra live scoring wordt geactiveerd.</div>`}
          </div>
        `;
      }).join("")}
    </div>
  `;
}
function renderTabBar(kind: "event" | "tournament" | "stage", value: string, tabs: Array<{ value: string; label: string }>): string {
  return `
    <nav class="tabs" style="--tab-count: ${tabs.length};" aria-label="${escapeHtml(kind)} tabs">
      ${tabs
        .map(
          (tab) => `
            <button
              type="button"
              class="tab ${tab.value === value ? "is-active" : ""}"
              data-action="set-${kind}-tab"
              data-tab="${escapeHtml(tab.value)}"
            >
              ${escapeHtml(tab.label)}
            </button>
          `,
        )
        .join("")}
    </nav>
  `;
}

function renderEmptyCard(message: string): string {
  return `<div class="empty-card">${escapeHtml(message)}</div>`;
}

function selectEvent(id?: string): void {
  if (!id) {
    return;
  }

  state.selectedEventId = id;
  state.selectedTournamentId = null;
  state.selectedStageId = null;
  state.tournamentAdmins = [];
  state.tournamentAdminCandidates = [];
  state.tournamentAdminError = null;
  state.tournamentAdminsLoading = false;
  render();
  if (state.tournamentTab === "admins") void loadTournamentAdmins();
}

function openEditor(editor: EditorState): void {
  if (editor.kind !== "event" && !currentEvent()) {
    return;
  }

  state.volunteerView = undefined;
  if (editor.kind === "entry" && !editor.id && !editor.entryMode) {
    state.editor = { ...editor, entryMode: "single" };
  } else if (editor.kind === "stage" && !editor.stageType) {
    const event = currentEvent();
    const tournament = event ? currentTournament(event) : undefined;
    const stage = currentStage(tournament);
    state.editor = { ...editor, stageType: stage?.type ?? "POOL" };
  } else {
    state.editor = editor;
  }
  render();
}

function closeEditor(): void {
  state.editor = state.events.length === 0 ? { kind: "event" } : undefined;
  render();
}

function openVolunteerView(scope: "event" | "tournament"): void {
  const event = currentEvent();
  if (!event) {
    return;
  }

  state.editor = undefined;
  const volunteerView: VolunteerViewState = { scope, eventId: event.id };
  if (scope === "tournament") {
    const tournament = currentTournament(event);
    if (tournament) {
      volunteerView.tournamentId = tournament.id;
    }
  }

  state.volunteerView = volunteerView;
  render();
}

function openRulesets(): void {
  const event = currentEvent();
  if (!event) {
    return;
  }

  state.editor = undefined;
  state.volunteerView = undefined;
  state.eventTab = "rulesets";
  render();
}

function closeVolunteerView(): void {
  state.volunteerView = undefined;
  render();
}

function toggleEntryMode(): void {
  const editor = state.editor;
  if (!editor || editor.kind !== "entry" || editor.id) {
    return;
  }

  state.editor = {
    ...editor,
    entryMode: editor.entryMode === "bulk" ? "single" : "bulk",
  };
  render();
}

async function deleteEntry(id?: string): Promise<void> {
  const entry = findEntryInEvent(currentEvent(), id);
  if (!entry) {
    return;
  }

  if (!window.confirm(`Weet je zeker dat je ${entry.user.username} wilt verwijderen?`)) {
    return;
  }

  state.loading = true;
  state.error = null;
  render();
  try {
    await api.deleteEntry(entry.id);
    await bootstrap();
  } catch (error) {
    state.loading = false;
    state.error = toErrorMessage(error);
    render();
  }
}

async function deleteEvent(id?: string): Promise<void> {
  const event = state.events.find((candidate) => candidate.id === id);
  if (!event) {
    return;
  }

  if (!window.confirm(`Weet je zeker dat je ${event.eventName} wilt verwijderen?`)) {
    return;
  }

  state.loading = true;
  state.error = null;
  render();
  try {
    await api.deleteEvent(event.id);
    if (state.selectedEventId === event.id) {
      state.selectedEventId = null;
      state.selectedTournamentId = null;
      state.selectedStageId = null;
    }
    await bootstrap();
  } catch (error) {
    state.loading = false;
    state.error = toErrorMessage(error);
    render();
  }
}

async function deleteResource(action: string | undefined, id?: string): Promise<void> {
  const event = currentEvent();
  const tournament = event?.tournaments.find((item) => item.id === id);
  const arena = event?.arenas.find((item) => item.id === id);
  const stage = event?.tournaments.flatMap((item) => item.stages).find((item) => item.id === id);
  const name = action === "delete-tournament"
    ? tournament?.name
    : action === "delete-arena"
      ? arena?.name
      : stage
        ? stageLabel(stage)
        : undefined;
  if (!id || !name || !window.confirm(`Weet je zeker dat je ${name} wilt verwijderen?`)) {
    return;
  }

  state.loading = true;
  state.error = null;
  render();
  try {
    if (action === "delete-tournament") await api.deleteTournament(id);
    if (action === "delete-arena") await api.deleteArena(id);
    if (action === "delete-stage") await api.deleteStage(id);
    await bootstrap();
  } catch (error) {
    state.loading = false;
    state.error = toErrorMessage(error);
    render();
  }
}

function selectTournament(id?: string): void {
  if (!id) {
    return;
  }

  state.selectedTournamentId = id;
  state.selectedStageId = null;
  state.databaseLiveStatus = null;
  state.databaseLiveResults = null;
  state.databaseLiveLoading = false;
  state.databaseLiveError = null;
  state.liveRingAdmin = emptyLiveRingAdmin();
  render();
  if (state.tournamentTab === "admins") void loadTournamentAdmins();
  if (state.tournamentTab === "live") void loadDatabaseLiveStatus();
}

function selectStage(id?: string): void {
  if (!id) {
    return;
  }

  state.selectedStageId = id;
  render();
}

async function setTournamentCurrentStage(stageId?: string): Promise<void> {
  const event = currentEvent();
  const tournament = event ? currentTournament(event) : undefined;
  if (!event || !tournament || !stageId) {
    return;
  }

  state.loading = true;
  state.error = null;
  render();

  try {
    await api.updateTournament(tournament.id, { currentStageId: stageId });
    state.selectedStageId = stageId;
    await bootstrap();
  } catch (error) {
    state.loading = false;
    state.error = toErrorMessage(error);
    render();
  }
}

function setEventTab(tab: EventTab): void {
  state.eventTab = tab;
  render();
}

function setTournamentTab(tab: TournamentTab): void {
  state.tournamentTab = tab;
  state.tournamentAdminError = null;
  state.databaseLiveError = null;
  state.liveRingAdmin = { ...state.liveRingAdmin, notice: null, error: null, rulesFeedback: null };
  render();
  if (tab === "admins") void loadTournamentAdmins();
  if (tab === "live") void loadDatabaseLiveStatus();
}

async function loadTournamentAdmins(): Promise<void> {
  const tournament = currentTournament(currentEvent());
  if (!tournament) return;
  state.tournamentAdminsLoading = true;
  state.tournamentAdminError = null;
  render();
  try {
    const [admins, candidates] = await Promise.all([
      api.tournamentAdmins(tournament.id),
      api.tournamentAdminCandidates(tournament.id),
    ]);
    if (currentTournament(currentEvent())?.id !== tournament.id) return;
    state.tournamentAdmins = admins;
    state.tournamentAdminCandidates = candidates;
  } catch (error) {
    if (currentTournament(currentEvent())?.id !== tournament.id) return;
    state.tournamentAdminError = toErrorMessage(error);
    state.tournamentAdmins = [];
    state.tournamentAdminCandidates = [];
  } finally {
    if (currentTournament(currentEvent())?.id === tournament.id) {
      state.tournamentAdminsLoading = false;
      render();
    }
  }
}

function renderDatabaseLive(): string {
  if (state.databaseLiveLoading) return renderEmptyCard("Live scoringstatus laden...");
  if (state.databaseLiveError) return renderEmptyCard(state.databaseLiveError);
  const live = state.databaseLiveStatus;
  if (!live) return renderEmptyCard("De live scoringstatus is nog niet geladen.");
  if (!live.active) {
    return `
      <div class="info-card">
        <div class="info-card-title">Live scoring</div>
        <div class="info-card-subtitle">Activeer live scoring op basis van dit toernooi en de huidige planning. Poolbouts zonder arena worden overgeslagen.</div>
        <button type="button" class="button" data-action="activate-database-live">Live scoring activeren</button>
      </div>
    `;
  }
  return `
    <div class="info-card">
      <div class="info-card-title">Live scoring actief</div>
      <div class="info-card-subtitle">${live.rings} ringen · ${live.bouts} bouts</div>
      <button type="button" class="button secondary" data-action="project-database-live">Planning veilig bijwerken</button>
    </div>
    ${renderLiveRingAdmin()}
    ${renderDatabaseLiveResults()}
  `;
}

function renderDatabaseLiveResults(): string {
  const results = state.databaseLiveResults;
  if (results === null) return renderEmptyCard("Voltooide livebouts laden...");
  if (results.length === 0) return renderEmptyCard("Er zijn nog geen voltooide livebouts om te corrigeren.");
  return `
    <div class="list">
      ${results.map((result) => `
        <div class="info-card">
          <div class="info-card-title">${escapeHtml(result.label)} · ${result.score.left}-${result.score.right}</div>
          <div class="info-card-subtitle">${escapeHtml(result.fighterLeft)} vs ${escapeHtml(result.fighterRight)}</div>
          <form class="editor-form" data-action="database-live-correction" data-bout-id="${escapeHtml(result.boutId)}">
            <div class="info-card-subtitle">Beheerdercorrectie van exchanges (ronde, type en punten)</div>
            <div class="list" data-correction-exchanges>
              ${result.exchanges.map(renderCorrectionExchangeRow).join("")}
            </div>
            <div class="card-actions">
              <button type="button" class="button secondary" data-action="add-live-correction-exchange">Exchange toevoegen</button>
              <button type="submit" class="button">Correctie opslaan</button>
            </div>
          </form>
        </div>
      `).join("")}
    </div>
  `;
}

function renderCorrectionExchangeRow(
  exchange: Omit<ApiDatabaseLiveResult["exchanges"][number], "isDouble">,
): string {
  return `
    <div class="info-card" data-correction-row>
      <input type="hidden" name="clientExchangeId" value="${escapeHtml(exchange.clientExchangeId)}" />
      <label class="field">
        <span>Type</span>
        <select class="text-input" name="kind">
          <option value="EXCHANGE" ${exchange.kind === "EXCHANGE" ? "selected" : ""}>Exchange</option>
          <option value="DEDUCTION" ${exchange.kind === "DEDUCTION" ? "selected" : ""}>Aftrek</option>
        </select>
      </label>
      <label class="field">
        <span>Punten links</span>
        <input class="text-input" name="leftPoints" type="number" min="-10" max="10" step="1" value="${exchange.leftPoints}" required />
      </label>
      <label class="field">
        <span>Punten rechts</span>
        <input class="text-input" name="rightPoints" type="number" min="-10" max="10" step="1" value="${exchange.rightPoints}" required />
      </label>
      <label class="field">
        <span>Eerste scorer</span>
        <select class="text-input" name="firstScorer">
          <option value="" ${exchange.firstScorer === null ? "selected" : ""}>Geen</option>
          <option value="LEFT" ${exchange.firstScorer === "LEFT" ? "selected" : ""}>Links</option>
          <option value="RIGHT" ${exchange.firstScorer === "RIGHT" ? "selected" : ""}>Rechts</option>
        </select>
      </label>
      <label class="field">
        <span>Ronde</span>
        <input class="text-input" name="round" type="number" min="1" max="9" step="1" value="${exchange.round}" required />
      </label>
      <button type="button" class="button secondary" data-action="remove-live-correction-exchange">Exchange verwijderen</button>
    </div>
  `;
}

function newCorrectionExchangeId(): string {
  return `correction-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function isCorrectionExchangeKind(value: string | undefined): value is "EXCHANGE" | "DEDUCTION" {
  return value === "EXCHANGE" || value === "DEDUCTION";
}

function isCorrectionFirstScorer(value: string | null | undefined): value is "LEFT" | "RIGHT" | null {
  return value === null || value === "LEFT" || value === "RIGHT";
}

async function loadDatabaseLiveStatus(): Promise<void> {
  const tournament = currentTournament(currentEvent());
  if (!tournament) return;
  state.databaseLiveLoading = true;
  state.databaseLiveError = null;
  render();
  try {
    const status = await api.databaseLiveStatus(tournament.id);
    const liveTournamentId = status.active ? status.liveTournamentId : null;
    const [results, ringAdmin]: [ApiDatabaseLiveResult[], LiveRingAdminState] = liveTournamentId
      ? await Promise.all([api.databaseLiveResults(tournament.id), fetchLiveRingAdmin(liveTournamentId)])
      : [[], emptyLiveRingAdmin()];
    if (currentTournament(currentEvent())?.id !== tournament.id) return;
    state.databaseLiveStatus = status;
    state.databaseLiveResults = results;
    state.liveRingAdmin = ringAdmin;
  } catch (error) {
    if (currentTournament(currentEvent())?.id !== tournament.id) return;
    state.databaseLiveError = toErrorMessage(error);
  } finally {
    if (currentTournament(currentEvent())?.id === tournament.id) {
      state.databaseLiveLoading = false;
      render();
    }
  }
}

async function activateDatabaseLive(): Promise<void> {
  const tournament = currentTournament(currentEvent());
  if (!tournament) return;
  state.databaseLiveLoading = true;
  state.databaseLiveError = null;
  render();
  try {
    const result = await api.activateDatabaseLive(tournament.id);
    const ringAdmin = await fetchLiveRingAdmin(result.id);
    if (currentTournament(currentEvent())?.id !== tournament.id) return;
    state.liveRingAdmin = ringAdmin;
    state.databaseLiveStatus = {
      active: true,
      liveTournamentId: result.id,
      rings: result.projection.rings,
      bouts: result.projection.bouts,
    };
    state.databaseLiveResults = [];
  } catch (error) {
    if (currentTournament(currentEvent())?.id !== tournament.id) return;
    state.databaseLiveError = toErrorMessage(error);
  } finally {
    if (currentTournament(currentEvent())?.id === tournament.id) {
      state.databaseLiveLoading = false;
      render();
    }
  }
}

async function projectDatabaseLive(): Promise<void> {
  const tournamentId = currentTournament(currentEvent())?.id;
  const liveTournamentId = state.databaseLiveStatus?.liveTournamentId;
  if (!tournamentId || !liveTournamentId) return;
  state.databaseLiveLoading = true;
  state.databaseLiveError = null;
  render();
  try {
    const projection = await api.projectDatabaseLive(liveTournamentId);
    if (currentTournament(currentEvent())?.id !== tournamentId) return;
    const [results, rings] = await Promise.all([api.databaseLiveResults(tournamentId), api.liveRings(liveTournamentId)]);
    if (currentTournament(currentEvent())?.id !== tournamentId) return;
    state.liveRingAdmin = { ...state.liveRingAdmin, rings, error: null };
    state.databaseLiveStatus = {
      active: true,
      liveTournamentId,
      rings: projection.rings,
      bouts: projection.bouts,
    };
    state.databaseLiveResults = results;
  } catch (error) {
    if (currentTournament(currentEvent())?.id !== tournamentId) return;
    state.databaseLiveError = toErrorMessage(error);
  } finally {
    if (currentTournament(currentEvent())?.id === tournamentId) {
      state.databaseLiveLoading = false;
      render();
    }
  }
}

async function submitDatabaseLiveCorrection(form: HTMLFormElement): Promise<void> {
  const tournament = currentTournament(currentEvent());
  const boutId = form.dataset.boutId;
  if (!tournament || !boutId) return;
  const formData = new FormData(form);
  state.databaseLiveLoading = true;
  state.databaseLiveError = null;
  render();
  try {
    const ids = formData.getAll("clientExchangeId").map(String);
    const kinds = formData.getAll("kind").map(String);
    const numberValues = (name: string) => formData.getAll(name).map((value) => {
      const raw = String(value).trim();
      return raw === "" ? Number.NaN : Number(raw);
    });
    const left = numberValues("leftPoints");
    const right = numberValues("rightPoints");
    const firstScorers = formData.getAll("firstScorer").map((value) => String(value) || null);
    const rounds = numberValues("round");
    if ([kinds, left, right, firstScorers, rounds].some((values) => values.length !== ids.length)) {
      throw new Error("De exchangecorrectie bevat onvolledige regels.");
    }
    const exchanges = ids.map((clientExchangeId, index) => {
      const kind = kinds[index];
      const firstScorer = firstScorers[index];
      const leftPoints = left[index];
      const rightPoints = right[index];
      const round = rounds[index];
      if (
        !clientExchangeId ||
        clientExchangeId.length > 100 ||
        !isCorrectionExchangeKind(kind) ||
        !isCorrectionFirstScorer(firstScorer) ||
        typeof leftPoints !== "number" ||
        !Number.isInteger(leftPoints) ||
        leftPoints < -10 ||
        leftPoints > 10 ||
        typeof rightPoints !== "number" ||
        !Number.isInteger(rightPoints) ||
        rightPoints < -10 ||
        rightPoints > 10 ||
        typeof round !== "number" ||
        !Number.isInteger(round) ||
        round < 1 ||
        round > 9
      ) {
        throw new Error("Controleer type, punten en ronde van elke exchange.");
      }
      return {
        clientExchangeId,
        kind,
        leftPoints,
        rightPoints,
        firstScorer,
        round,
      };
    });
    if (new Set(exchanges.map((exchange) => exchange.clientExchangeId)).size !== exchanges.length) {
      throw new Error("Elke exchange moet een unieke ID hebben.");
    }
    await api.correctDatabaseLiveResult(boutId, { exchanges });
    const results = await api.databaseLiveResults(tournament.id);
    if (currentTournament(currentEvent())?.id !== tournament.id) return;
    state.databaseLiveResults = results;
  } catch (error) {
    if (currentTournament(currentEvent())?.id === tournament.id) {
      state.databaseLiveError = toErrorMessage(error);
    }
  } finally {
    if (currentTournament(currentEvent())?.id === tournament.id) {
      state.databaseLiveLoading = false;
      render();
    }
  }
}

function renderLiveRingAdmin(): string {
  const ringAdmin = state.liveRingAdmin;
  const rings = renderLiveRings({
    ...liveRingCardView(),
    rings: ringAdmin.rings,
    notice: ringAdmin.notice,
    error: ringAdmin.error,
  });
  const rules = ringAdmin.rulesValues ? renderRingRulesForm(ringAdmin.rulesValues, ringAdmin.rulesFeedback, ringAdmin.busy) : "";
  return `${rings}${rules}`;
}

function liveRingCardView(): LiveRingCardView {
  return {
    palette: currentEvent()?.colors ?? [],
    scoreKeeperUrl: scoreKeeperBaseUrl(app.getAttribute("score-keeper-url"), window.location.origin),
    busy: state.liveRingAdmin.busy,
  };
}

/** Keeps the ring refresh running exactly while ring cards are on screen (live tab of an activated tournament). */
function syncLiveRingRefresh(): void {
  const showingRings = app.isConnected && app.querySelector("section.live-rings") !== null;
  if (showingRings && liveRingRefreshTimer === undefined) {
    liveRingRefreshTimer = setInterval(() => void refreshLiveRings(), LIVE_RING_REFRESH_MS);
  } else if (!showingRings) {
    stopLiveRingRefresh();
  }
}

function stopLiveRingRefresh(): void {
  if (liveRingRefreshTimer !== undefined) clearInterval(liveRingRefreshTimer);
  liveRingRefreshTimer = undefined;
}

function onWindowFocus(): void {
  if (liveRingRefreshTimer !== undefined) void refreshLiveRings();
}

/**
 * Reloads the rings and updates the cards in place (keeper, links, colours, scoreboard settings), leaving any form
 * the admin is editing untouched. Skipped while a ring action runs; a failed reload just waits for the next tick.
 */
async function refreshLiveRings(): Promise<void> {
  const tournamentId = currentTournament(currentEvent())?.id;
  const liveTournamentId = state.databaseLiveStatus?.liveTournamentId;
  if (!tournamentId || !liveTournamentId || state.liveRingAdmin.busy || liveRingRefreshInFlight) return;
  liveRingRefreshInFlight = true;
  let rings: ApiLiveRing[];
  try {
    rings = await api.liveRings(liveTournamentId);
  } catch {
    return;
  } finally {
    liveRingRefreshInFlight = false;
  }
  const stillShown = liveRingRefreshTimer !== undefined
    && currentTournament(currentEvent())?.id === tournamentId
    && state.databaseLiveStatus?.liveTournamentId === liveTournamentId;
  if (!stillShown || state.liveRingAdmin.busy) return;
  state.liveRingAdmin = { ...state.liveRingAdmin, rings };
  patchLiveRingCards(app, rings, liveRingCardView());
}

/** Rings and ring rules together; a failure is kept in the ring section instead of hiding the whole live tab. */
async function fetchLiveRingAdmin(liveTournamentId: string): Promise<LiveRingAdminState> {
  try {
    const [rings, rules] = await Promise.all([api.liveRings(liveTournamentId), api.liveRingRules(liveTournamentId)]);
    return { ...emptyLiveRingAdmin(), rings, rules, rulesValues: ringRulesFormValues(rules) };
  } catch (error) {
    return { ...emptyLiveRingAdmin(), error: toErrorMessage(error) };
  }
}

type LiveRingActionOutcome = Partial<Pick<LiveRingAdminState, "rings" | "notice" | "error">>;

/** Runs one ring action with the ring section busy; drops the outcome when another tournament was opened meanwhile. */
async function runLiveRingAction(work: (liveTournamentId: string) => Promise<LiveRingActionOutcome>): Promise<void> {
  const tournamentId = currentTournament(currentEvent())?.id;
  const liveTournamentId = state.databaseLiveStatus?.liveTournamentId;
  if (!tournamentId || !liveTournamentId || state.liveRingAdmin.busy) return;
  state.liveRingAdmin = { ...state.liveRingAdmin, busy: true, notice: null, error: null, rulesFeedback: null };
  render();
  let outcome: LiveRingActionOutcome;
  try {
    outcome = await work(liveTournamentId);
  } catch (error) {
    outcome = { error: toErrorMessage(error) };
  }
  if (currentTournament(currentEvent())?.id !== tournamentId) return;
  state.liveRingAdmin = { ...state.liveRingAdmin, ...outcome, busy: false };
  render();
}

function rotateLiveRingKeeperLink(ringId: string): Promise<void> {
  return runLiveRingAction(async (liveTournamentId) => {
    // Confirm against fresh rings, so the message names whoever keeps the ring now.
    const fresh = await api.liveRings(liveTournamentId);
    const ring = fresh.find((candidate) => candidate.id === ringId);
    if (!ring) return { rings: fresh, error: t("liveRings.ringGone") };
    if (!window.confirm(rotateKeeperConfirmMessage(ring))) return { rings: fresh };
    await api.rotateLiveRingKeeperToken(ring.id);
    return { rings: await api.liveRings(liveTournamentId), notice: t("liveRings.newLinkMade", { ring: ring.name }) };
  });
}

function rotateLiveRingScoreboardLink(ringId: string): Promise<void> {
  const ring = state.liveRingAdmin.rings?.find((candidate) => candidate.id === ringId);
  if (!ring || state.liveRingAdmin.busy || !window.confirm(rotateScoreboardConfirmMessage(ring))) return Promise.resolve();
  return runLiveRingAction(async (liveTournamentId) => {
    await api.rotateLiveRingScoreboardToken(ring.id);
    return { rings: await api.liveRings(liveTournamentId), notice: t("liveRings.newLinkMade", { ring: ring.name }) };
  });
}

/*
 * The table can change a ring's colours and scoreboard settings at any time, so a ring form may be older than the
 * server. Saving reloads the rings and puts only the fields the admin changed (against what the form showed) on
 * the ring's current values; a field changed on both sides takes the admin's choice.
 */

function submitLiveRingColors(form: HTMLFormElement): Promise<void> {
  const ringId = form.dataset.ringId;
  const palette = currentEvent()?.colors ?? [];
  const colors = readPaletteColors(new FormData(form), palette);
  const rendered = readPaletteColors(formDefaults(form), palette);
  return runLiveRingAction(async (liveTournamentId) => {
    if (!colors) return { error: t("liveRings.invalidColor") };
    const fresh = await api.liveRings(liveTournamentId);
    const ring = fresh.find((candidate) => candidate.id === ringId);
    if (!ring) return { rings: fresh, error: t("liveRings.ringGone") };
    const current = { leftColor: ring.leftColor, rightColor: ring.rightColor };
    const merged = applyAdminChanges(current, rendered, colors);
    if (merged.leftColor === merged.rightColor) return { rings: fresh, error: t("liveRings.invalidColor") };
    const saved = await api.setLiveRingColors(ring.id, merged);
    return {
      rings: fresh.map((candidate) => (candidate.id === ring.id ? { ...candidate, ...saved } : candidate)),
      notice: t("liveRings.colorsSaved", { ring: ring.name }),
    };
  });
}

function submitLiveRingScoreboard(form: HTMLFormElement): Promise<void> {
  const ringId = form.dataset.ringId;
  const settings = readScoreboardSettings(new FormData(form));
  const rendered = readScoreboardSettings(formDefaults(form));
  return runLiveRingAction(async (liveTournamentId) => {
    // The form only offers valid choices; nothing to send otherwise.
    if (!settings) return {};
    const fresh = await api.liveRings(liveTournamentId);
    const ring = fresh.find((candidate) => candidate.id === ringId);
    if (!ring) return { rings: fresh, error: t("liveRings.ringGone") };
    const scoreboard = await api.setLiveRingScoreboardSettings(ring.id, applyAdminChanges(ring.scoreboard, rendered, settings));
    return {
      rings: fresh.map((candidate) => (candidate.id === ring.id ? { ...candidate, scoreboard } : candidate)),
      notice: t("liveRings.scoreboardSaved", { ring: ring.name }),
    };
  });
}

/** What one palette change did: new colours, nothing (null), or input refused before asking the backend. */
type EventColorOutcome = { colors: ApiEvent["colors"]; reload?: boolean } | { invalid: string } | null;

/**
 * Runs one palette change for the open event; a changed hex also changed arenas and rings, so everything is reloaded.
 * Failures are shown in the palette editor, in the admin's language (by the backend's reason code).
 */
async function runEventColorAction(work: (eventId: string) => Promise<EventColorOutcome>): Promise<void> {
  const event = currentEvent();
  if (!event || state.eventColors.busy) return;
  state.eventColors = { busy: true, notice: null, error: null };
  render();
  try {
    const outcome = await work(event.id);
    if (!outcome) {
      state.eventColors = { busy: false, notice: null, error: null };
    } else if ("invalid" in outcome) {
      state.eventColors = { busy: false, notice: null, error: outcome.invalid };
    } else {
      state.events = state.events.map((candidate) => (candidate.id === event.id ? { ...candidate, colors: outcome.colors } : candidate));
      state.eventColors = { busy: false, notice: t("eventColors.saved"), error: null };
      if (outcome.reload) await bootstrap();
    }
  } catch (error) {
    state.eventColors = { busy: false, notice: null, error: eventColorErrorMessage(error) };
  }
  render();
}

function saveEventColor(form: HTMLFormElement): Promise<void> {
  const color = currentEvent()?.colors.find((candidate) => candidate.id === form.dataset.colorId);
  const values = readEventColorForm(new FormData(form));
  return runEventColorAction(async () => {
    if (!color) return null;
    if (!values) return { invalid: t("eventColors.nameRequired") };
    const changes = eventColorChanges(color, values);
    if (Object.keys(changes).length === 0) return null;
    return { colors: await api.updateEventColor(color.id, changes), reload: changes.hex !== undefined };
  });
}

function addEventColor(form: HTMLFormElement): Promise<void> {
  const values = readEventColorForm(new FormData(form));
  return runEventColorAction(async (eventId) => {
    if (!values) return { invalid: t("eventColors.nameRequired") };
    return { colors: await api.addEventColor(eventId, values) };
  });
}

function moveEventColor(colorId: string, direction: "up" | "down"): Promise<void> {
  const ids = movedColorIds(currentEvent()?.colors ?? [], colorId, direction);
  return runEventColorAction(async (eventId) => (ids ? { colors: await api.reorderEventColors(eventId, ids) } : null));
}

function removeEventColor(colorId: string): Promise<void> {
  const color = currentEvent()?.colors.find((candidate) => candidate.id === colorId);
  if (!color || !window.confirm(t("eventColors.removeConfirm", { name: eventColorLabel(color) }))) return Promise.resolve();
  return runEventColorAction(async () => ({ colors: await api.deleteEventColor(colorId) }));
}

async function submitLiveRingRules(form: HTMLFormElement): Promise<void> {
  const tournamentId = currentTournament(currentEvent())?.id;
  const liveTournamentId = state.databaseLiveStatus?.liveTournamentId;
  const current = state.liveRingAdmin.rules;
  if (!tournamentId || !liveTournamentId || !current || state.liveRingAdmin.busy) return;
  const values = readRingRulesForm(new FormData(form));
  const parsed = parseRingRulesForm(values, current);
  if (!parsed.ok) {
    state.liveRingAdmin = { ...state.liveRingAdmin, rulesValues: values, rulesFeedback: { kind: "invalid", fields: parsed.invalidFields } };
    render();
    return;
  }
  state.liveRingAdmin = { ...state.liveRingAdmin, rulesValues: values, rulesFeedback: null, notice: null, error: null, busy: true };
  render();
  let update: Partial<LiveRingAdminState>;
  try {
    const rules = await api.saveLiveRingRules(liveTournamentId, parsed.rules);
    update = { rules, rulesValues: ringRulesFormValues(rules), rulesFeedback: { kind: "saved" } };
  } catch (error) {
    update = { rulesFeedback: { kind: "error", message: toErrorMessage(error) } };
  }
  if (currentTournament(currentEvent())?.id !== tournamentId) return;
  state.liveRingAdmin = { ...state.liveRingAdmin, ...update, busy: false };
  render();
}

async function submitTournamentAdminAdd(form: HTMLFormElement): Promise<void> {
  const tournament = currentTournament(currentEvent());
  if (!tournament) return;
  const userId = requireFormString(new FormData(form).get("userId"), "Account");
  try {
    state.tournamentAdmins = await api.addTournamentAdmin(tournament.id, userId);
    state.tournamentAdminError = null;
  } catch (error) {
    state.tournamentAdminError = toErrorMessage(error);
  }
  render();
}

async function submitMatchSchedule(form: HTMLFormElement): Promise<void> {
  const formData = new FormData(form);
  const matchId = requireFormString(formData.get("matchId"), "Match");
  const scheduledPhaseId = optionalFormString(formData.get("scheduledPhaseId"));
  const orderValue = formData.get("order");
  state.loading = true;
  state.error = null;
  render();

  try {
    if (scheduledPhaseId) {
      const order = requireFormNumber(orderValue, "Volgorde");
      if (order < 1) throw new Error("Volgorde moet minimaal 1 zijn.");
      await api.scheduleMatch(matchId, {
        scheduledPhaseId,
        order,
      });
    } else {
      await api.unscheduleMatch(matchId);
    }
    await bootstrap();
  } catch (error) {
    state.loading = false;
    state.error = toErrorMessage(error);
    render();
  }
}

async function removeTournamentAdmin(userId?: string): Promise<void> {
  const tournament = currentTournament(currentEvent());
  if (!tournament || !userId) return;
  try {
    await api.removeTournamentAdmin(tournament.id, userId);
    state.tournamentAdmins = await api.tournamentAdmins(tournament.id);
    state.tournamentAdminError = null;
  } catch (error) {
    state.tournamentAdminError = toErrorMessage(error);
  }
  render();
}

function setStageTab(tab: StageTab): void {
  state.stageTab = tab;
  render();
}

async function submitEditor(form: HTMLFormElement): Promise<void> {
  const formData = new FormData(form);
  const kind = requireFormString(formData.get("editorKind"), "Onderdeel") as EditorKind;
  const id = optionalFormString(formData.get("id"));
  const event = currentEvent();
  const tournament = event ? currentTournament(event) : undefined;
  const stage = currentStage(tournament);

  state.loading = true;
  render();

  try {
    await saveEditor(kind, id, formData, event, tournament, stage);
    await bootstrap();
  } catch (error) {
    state.loading = false;
    state.error = toErrorMessage(error);
    render();
  }
}

async function submitVolunteerUpdate(form: HTMLFormElement): Promise<void> {
  const userId = form.dataset.userId;
  if (!userId) {
    return;
  }

  const event = currentEvent();
  if (!event) {
    return;
  }

  const volunteer = findVolunteerEntry(event, userId, state.volunteerView?.tournamentId);
  if (!volunteer) {
    return;
  }

  state.loading = true;
  render();

  try {
    const formData = new FormData(form);
    await saveVolunteerPreferences(userId, formData);
    await saveVolunteerSkills(userId, formData, volunteer.user.skills ?? []);
    await bootstrap();
  } catch (error) {
    state.loading = false;
    state.error = toErrorMessage(error);
    render();
  }
}

async function saveEditor(
  kind: EditorKind,
  id: string | undefined,
  formData: FormData,
  event: ApiEvent | undefined,
  tournament: ApiTournament | undefined,
  stage: ApiStage | undefined,
): Promise<void> {
  switch (kind) {
    case "event": {
      const eventName = requireFormString(formData.get("eventName"), "Event naam");
      const rulesetId = optionalFormString(formData.get("rulesetId")) ?? null;
      const allFightersAreVolunteers = formData.get("allFightersAreVolunteers") === "on";
      const result = id
        ? await api.updateEvent(id, { eventName, rulesetId, allFightersAreVolunteers })
        : await api.createEvent({ eventName, rulesetId, allFightersAreVolunteers });
      state.selectedEventId = result.id;
      state.selectedTournamentId = null;
      state.selectedStageId = null;
      return;
    }
    case "tournament": {
      const eventId = event?.id ?? resultEventIdFallback();
      const body = {
        eventId,
        name: requireFormString(formData.get("name"), "Naam"),
        order: requireFormNumber(formData.get("order"), "Volgorde"),
        rulesetId: optionalFormString(formData.get("rulesetId")) ?? null,
      };
      const result = id ? await api.updateTournament(id, body) : await api.createTournament(body);
      state.selectedTournamentId = result.id;
      state.selectedStageId = null;
      return;
    }
    case "arena": {
      const eventId = event?.id ?? resultEventIdFallback();
      const body = {
        eventId,
        name: requireFormString(formData.get("name"), "Naam"),
        order: requireFormNumber(formData.get("order"), "Volgorde"),
        leftColor: requireFormString(formData.get("leftColor"), "Linker kleur"),
        rightColor: requireFormString(formData.get("rightColor"), "Rechter kleur"),
      };
      await (id ? api.updateArena(id, body) : api.createArena(body));
      return;
    }
    case "entry": {
      const tournamentId = id
        ? requireFormString(formData.get("tournamentId"), "Tournament")
        : tournament?.id ?? (() => { throw new Error("Select a tournament first."); })();
      const entryKind = requireFormString(formData.get("entryKind"), "Entry type") as EntryKind;
      if (id) {
        const username = requireFormString(formData.get("username"), "Naam");
        const seed = optionalFormNumber(formData.get("seed"), "Seed");
        const entry = findEntryInEvent(event, id);
        if (!entry) throw new Error("Inschrijving niet gevonden.");
        await api.updateUser(entry.userId, { username });
        await api.updateEntry(id, { tournamentId, kind: entryKind, seed: seed ?? null });
        await saveVolunteerPreferences(entry.userId, formData);
        await saveVolunteerSkills(entry.userId, formData, entry.user.skills ?? []);
      } else {
        const entryMode = optionalFormString(formData.get("entryMode")) === "bulk" ? "bulk" : "single";
        if (entryMode === "bulk") {
          const usernames = parseBulkUsernames(requireFormString(formData.get("usernames"), "Namen"));
          const users = await api.listUsers();
          for (const username of usernames) {
            let user = findUserByUsername(users, username);
            const isNewUser = !user;
            if (!user) {
              user = await api.createUser({ username });
              users.push(user);
            }
            const role = entryKind === "FIGHTER" && (formData.get("alsoVolunteer") === "on" || event?.allFightersAreVolunteers)
              ? "BOTH"
              : entryKind;
            const existingEntry = tournament?.entries.find((entry) => entry.userId === user.id);
            if (existingEntry) {
              await api.updateEntry(existingEntry.id, { tournamentId, kind: role });
            } else {
              await api.createEntry({ tournamentId, userId: user.id, kind: role });
            }
            if (isNewUser) {
              await saveVolunteerPreferences(user.id, formData);
              await saveVolunteerSkills(user.id, formData, user.skills ?? []);
            }
          }
          return;
        }

        const username = requireFormString(formData.get("username"), "Naam");
        const existingUser = (await api.listUsers()).find(
          (candidate) => candidate.username.localeCompare(username, undefined, { sensitivity: "accent" }) === 0,
        );
        const user = existingUser ?? await api.createUser({ username });
        const role = entryKind === "FIGHTER" && (formData.get("alsoVolunteer") === "on" || event?.allFightersAreVolunteers)
          ? "BOTH"
          : entryKind;
        const existingEntry = tournament?.entries.find((entry) => entry.userId === user.id);
        if (existingEntry) {
          await api.updateEntry(existingEntry.id, { tournamentId, kind: role });
        } else {
          await api.createEntry({ tournamentId, userId: user.id, kind: role });
        }
        if (!existingUser) {
          await saveVolunteerPreferences(user.id, formData);
          await saveVolunteerSkills(user.id, formData, user.skills ?? []);
        }
      }
      return;
    }
    case "stage": {
      const tournamentId = tournament?.id;
      if (!tournamentId) throw new Error("Selecteer eerst een toernooi.");
      const stageType = requireFormString(formData.get("type"), "Type") as ApiStage["type"];
      const body = {
        tournamentId,
        type: stageType,
        name: optionalFormString(formData.get("name")) ?? null,
        rulesetId: optionalFormString(formData.get("rulesetId")) ?? null,
        timeBetweenMatchesMinutes: requireFormNumber(formData.get("timeBetweenMatchesMinutes"), "Time between matches"),
        minPoolSize: stageType === "POOL" ? requireFormNumber(formData.get("minPoolSize"), "Minimum pool size") : null,
        maxPoolSize: stageType === "POOL" ? requireFormNumber(formData.get("maxPoolSize"), "Maximum pool size") : null,
        preferredPoolSize: stageType === "POOL" ? requireFormNumber(formData.get("preferredPoolSize"), "Preferred pool size") : null,
        eliminationParticipantCount: stageType === "ELIMINATION"
          ? requireFormNumber(formData.get("eliminationParticipantCount"), "Deelnemers naar eliminatie")
          : null,
      };
      const result = id ? await api.updateStage(id, body) : await api.createStage(body);
      state.selectedStageId = result.id;
      return;
    }
    case "stage-arena": {
      if (!stage) throw new Error("Selecteer eerst een stage.");
      await api.createStageArena(stage.id, { arenaId: requireFormString(formData.get("arenaId"), "Arena") });
      return;
    }
    case "stage-official": {
      if (!stage) throw new Error("Selecteer eerst een stage.");
      await api.createStageOfficial(stage.id, {
        entryId: requireFormString(formData.get("entryId"), "Vrijwilliger"),
        role: requireFormString(formData.get("role"), "Rol") as StageOfficialRole,
      });
      return;
    }
  }
}

function renderTextFields(fields: Array<[string, string, string, string, boolean, string?]>): string {
  return fields
    .map(([name, label, value, placeholder, required, type = "text"]) => `
      <label class="field">
        <span>${escapeHtml(label)}</span>
        <input class="text-input" name="${escapeHtml(name)}" type="${escapeHtml(type)}" value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}" ${required ? "required" : ""} ${type === "number" ? 'min="0" step="1"' : ""} />
      </label>
    `)
    .join("");
}

function renderTextAreaField(
  name: string,
  label: string,
  value: string,
  placeholder: string,
  required: boolean,
  rows = 6,
): string {
  return `
    <label class="field">
      <span>${escapeHtml(label)}</span>
      <textarea class="text-input bulk-text-input" name="${escapeHtml(name)}" rows="${rows}" placeholder="${escapeHtml(placeholder)}" ${required ? "required" : ""}>${escapeHtml(value)}</textarea>
    </label>
  `;
}

function renderTournamentSelect(event: ApiEvent | undefined, selectedTournamentId: string): string {
  return renderSelect(
    "tournamentId",
    "Toernooi",
    (event?.tournaments ?? []).map((candidate) => [candidate.id, candidate.name]),
    "Maak eerst een toernooi aan.",
    selectedTournamentId,
  );
}

function renderVolunteerPreferences(
  preferences: Pick<ApiUser, "judgeVolunteer" | "juryVolunteer" | "tableVolunteer" | "otherVolunteer">,
  skills: ApiSkill[],
  idPrefix: string,
): string {
  return `
    <div class="volunteer-preferences">
      <span>Volunteer preferences:</span>
      <div class="volunteer-checkboxes">
        <label class="checkbox-field"><input name="judgeVolunteer" type="checkbox" ${preferences.judgeVolunteer ? "checked" : ""} /><span>Judge</span></label>
        <label class="checkbox-field"><input name="juryVolunteer" type="checkbox" ${preferences.juryVolunteer ? "checked" : ""} /><span>Jury</span></label>
        <label class="checkbox-field"><input name="tableVolunteer" type="checkbox" ${preferences.tableVolunteer ? "checked" : ""} /><span>Table</span></label>
        <label class="checkbox-field"><input name="otherVolunteer" type="checkbox" ${preferences.otherVolunteer ? "checked" : ""} /><span>Other volunteer work</span></label>
      </div>
      <div class="volunteer-skills">
        <span>Skills</span>
        ${renderSkillRating(idPrefix, "judgeSkill", "Judge", skillLevelFor(skills, "JUDGE"))}
        ${renderSkillRating(idPrefix, "jurySkill", "Jury", skillLevelFor(skills, "JURY"))}
      </div>
    </div>
  `;
}

function renderVolunteerSummary(
  preferences: Pick<ApiUser, "judgeVolunteer" | "juryVolunteer" | "tableVolunteer" | "otherVolunteer">,
  skills: ApiSkill[],
): string {
  const judge = skills.find((skill) => skill.skillName === "JUDGE" && skill.skillLevel > 0);
  const jury = skills.find((skill) => skill.skillName === "JURY" && skill.skillLevel > 0);
  const wishes = renderVolunteerPreferenceBadges(preferences);
  const skillSummary = [judge, jury]
    .filter((skill): skill is ApiSkill => Boolean(skill))
    .map((skill) => `${escapeHtml(skill.skillName === "JUDGE" ? "Judge" : "Jury")} ${"&#9733;".repeat(skill.skillLevel)}`)
    .join(" · ");

  return `
    <div class="volunteer-summary">
      <div class="volunteer-summary-line">${skillSummary || "Geen skills"}</div>
      ${wishes ? `<div class="badge-row">${wishes}</div>` : ""}
    </div>
  `;
}

function renderVolunteerPreferenceBadges(
  preferences: Pick<ApiUser, "judgeVolunteer" | "juryVolunteer" | "tableVolunteer" | "otherVolunteer">,
): string {
  return ([
    [preferences.judgeVolunteer, "Judge"],
    [preferences.juryVolunteer, "Jury"],
    [preferences.tableVolunteer, "Table"],
    [preferences.otherVolunteer, "Other volunteer work"],
  ] as Array<[boolean, string]>)
    .filter(([selected]) => selected)
    .map(([, label]) => `<span class="badge badge-muted">${escapeHtml(label)}</span>`)
    .join("");
}

function renderSkillRating(idPrefix: string, name: string, label: string, selectedLevel: number): string {
  return `
    <fieldset class="field skill-rating">
      <span>${escapeHtml(label)} skill</span>
      <div class="star-picker" role="radiogroup" aria-label="${escapeHtml(label)} skill">
        ${Array.from({ length: 5 }, (_value, index) => {
          const level = 5 - index;
          const id = `${idPrefix}-${name}-${level}`;
          return `
            <input id="${escapeHtml(id)}" name="${escapeHtml(name)}" type="radio" value="${level}" ${level === selectedLevel ? "checked" : ""} />
            <label for="${escapeHtml(id)}" title="${level} ${level === 1 ? "star" : "stars"}" aria-label="${level} ${level === 1 ? "star" : "stars"}">&#9733;</label>
          `;
        }).join("")}
      </div>
    </fieldset>
  `;
}

function emptyVolunteerPreferences(): Pick<ApiUser, "judgeVolunteer" | "juryVolunteer" | "tableVolunteer" | "otherVolunteer"> {
  return {
    judgeVolunteer: false,
    juryVolunteer: false,
    tableVolunteer: false,
    otherVolunteer: false,
  };
}

function skillLevelFor(skills: ApiSkill[], skillName: ApiSkill["skillName"]): number {
  const skill = skills.find((candidate) => candidate.skillName === skillName && candidate.skillLevel > 0);
  return skill?.skillLevel ?? 0;
}

async function saveVolunteerPreferences(userId: string, formData: FormData): Promise<void> {
  await api.updateUser(userId, {
    judgeVolunteer: formData.get("judgeVolunteer") === "on",
    juryVolunteer: formData.get("juryVolunteer") === "on",
    tableVolunteer: formData.get("tableVolunteer") === "on",
    otherVolunteer: formData.get("otherVolunteer") === "on",
  });
}

async function saveVolunteerSkills(userId: string, formData: FormData, skills: ApiSkill[]): Promise<void> {
  const skillMappings: Array<[ApiSkill["skillName"], string]> = [
    ["JUDGE", "judgeSkill"],
    ["JURY", "jurySkill"],
  ];

  for (const [skillName, ratingName] of skillMappings) {
    const existingSkills = skills.filter((skill) => skill.skillName === skillName);
    const existing = existingSkills[0];
    const rating = optionalFormNumber(formData.get(ratingName), `${skillName} skill`);
    if (rating === undefined) {
      if (existingSkills.length > 1) {
        for (const skill of existingSkills.slice(1)) {
          await api.deleteSkill(skill.id);
        }
      }
      continue;
    }

    if (existing) {
      if (existing.skillLevel !== rating) await api.updateSkill(existing.id, { skillLevel: rating });
      for (const skill of existingSkills.slice(1)) {
        await api.deleteSkill(skill.id);
      }
    } else {
      await api.createSkill({ userId, skillName, skillLevel: rating });
    }
  }
}

function renderSelect(
  name: string,
  label: string,
  options: Array<[string, string]>,
  emptyLabel = "Geen opties beschikbaar",
  selectedValue?: string,
): string {
  return `
    <label class="field">
      <span>${escapeHtml(label)}</span>
      <select class="text-input" name="${escapeHtml(name)}" ${options.length === 0 ? "disabled" : ""}>
        ${options.length > 0
          ? options.map(([value, text]) => `<option value="${escapeHtml(value)}" ${value === selectedValue ? "selected" : ""}>${escapeHtml(text)}</option>`).join("")
          : `<option value="">${escapeHtml(emptyLabel)}</option>`}
      </select>
    </label>
  `;
}

function renderStageTypeFields(
  type: ApiStage["type"],
  stage: ApiStage | undefined,
  tournament: ApiTournament | undefined,
): string {
  const timeBetweenMatchesMinutes = stage?.timeBetweenMatchesMinutes ?? 2;
  const poolMin = stage?.minPoolSize ?? 4;
  const poolMax = stage?.maxPoolSize ?? 6;
  const poolPreferred = stage?.preferredPoolSize ?? 5;
  const eliminationParticipants = stage?.eliminationParticipantCount
    ?? defaultEliminationParticipantCount(tournament, stage)
    ?? 5;

  return `
    <label class="field">
      <span>Time between matches (minutes)</span>
      <input class="text-input" name="timeBetweenMatchesMinutes" type="number" min="0" step="1" value="${timeBetweenMatchesMinutes}" required />
    </label>
    ${type === "POOL"
      ? `
        <div class="field-grid">
          <label class="field">
            <span>Min pool size</span>
            <input class="text-input" name="minPoolSize" type="number" min="1" step="1" value="${poolMin}" required />
          </label>
          <label class="field">
            <span>Max pool size</span>
            <input class="text-input" name="maxPoolSize" type="number" min="1" step="1" value="${poolMax}" required />
          </label>
          <label class="field">
            <span>Preferred pool size</span>
            <input class="text-input" name="preferredPoolSize" type="number" min="1" step="1" value="${poolPreferred}" required />
          </label>
        </div>
      `
      : ""}
    ${type === "ELIMINATION"
      ? `
        <label class="field">
          <span>Deelnemers naar eliminatie</span>
          <input class="text-input" name="eliminationParticipantCount" type="number" min="1" step="1" value="${eliminationParticipants}" required />
        </label>
      `
      : ""}
  `;
}

function defaultEliminationParticipantCount(
  tournament: ApiTournament | undefined,
  stage: ApiStage | undefined,
): number | undefined {
  if (stage?.type === "POOL" && stage.preferredPoolSize !== null) {
    return stage.preferredPoolSize;
  }

  const poolStage = tournament?.stages.find((candidate) => candidate.type === "POOL" && candidate.preferredPoolSize !== null);
  if (poolStage?.preferredPoolSize !== null && poolStage?.preferredPoolSize !== undefined) {
    return poolStage.preferredPoolSize;
  }

  return undefined;
}

function editorLabel(kind: EditorKind, entryKind?: EntryKind): string {
  switch (kind) {
    case "event": return "event";
    case "tournament": return "toernooi";
    case "arena": return "arena";
    case "entry": return entryKind === "VOLUNTEER" ? "Volunteer" : entryKind === "BOTH" ? "Fighter and Volunteer" : "Fighter";
    case "stage": return "stage";
    case "stage-arena": return "arena-koppeling";
    case "stage-official": return "vrijwilliger-koppeling";
  }
}

function collectVolunteerCards(event: ApiEvent, tournament: ApiTournament | undefined): ApiEntry[] {
  const entries = tournament ? tournament.entries : event.tournaments.flatMap((candidate) => candidate.entries);
  const cards = new Map<string, ApiEntry>();
  for (const entry of entries) {
    if (entry.kind === "FIGHTER") {
      continue;
    }

    const existing = cards.get(entry.userId);
    if (!existing || (existing.kind !== "BOTH" && entry.kind === "BOTH")) {
      cards.set(entry.userId, entry);
    }
  }

  return [...cards.values()].sort((left, right) => left.user.username.localeCompare(right.user.username));
}

function renderVolunteerCard(entry: ApiEntry): string {
  return `
    <article class="editor-card volunteer-card">
      <header class="editor-card-header">
        <div>
          <div class="volunteer-name">${escapeHtml(entry.user.username)}</div>
          <p class="editor-note">${escapeHtml(roleLabel(entry.kind))}</p>
        </div>
        ${renderVolunteerSummary(entry.user, entry.user.skills ?? [])}
      </header>
      <form class="editor-form volunteer-update-form" data-action="volunteer-update" data-user-id="${escapeHtml(entry.userId)}">
        ${renderVolunteerPreferences(entry.user, entry.user.skills ?? [], `volunteer-${entry.userId}`)}
      </form>
    </article>
  `;
}

function findVolunteerEntry(event: ApiEvent, userId: string, tournamentId?: string): ApiEntry | undefined {
  const tournaments = tournamentId ? event.tournaments.filter((candidate) => candidate.id === tournamentId) : event.tournaments;
  return tournaments.flatMap((tournament) => tournament.entries).find((entry) => entry.userId === userId && entry.kind !== "FIGHTER");
}

function findEntryInEvent(event: ApiEvent | undefined, id: string | undefined): ApiEntry | undefined {
  if (!id) return undefined;
  return event?.tournaments.flatMap((candidate) => candidate.entries).find((entry) => entry.id === id);
}

function requireFormNumber(value: FormDataEntryValue | null, label: string): number {
  const number = optionalFormNumber(value, label);
  if (number === undefined) throw new Error(`${label} is verplicht.`);
  return number;
}

function optionalFormNumber(value: FormDataEntryValue | null, label: string): number | undefined {
  const text = optionalFormString(value);
  if (text === undefined) return undefined;
  const number = Number(text);
  if (!Number.isInteger(number) || number < 0) throw new Error(`${label} moet een positief geheel getal zijn.`);
  return number;
}

function parseBulkUsernames(value: string): string[] {
  return [...new Set(value.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0))];
}

function findUserByUsername(users: ApiUser[], username: string): ApiUser | undefined {
  return users.find((candidate) => candidate.username.localeCompare(username, undefined, { sensitivity: "accent" }) === 0);
}

function currentEvent(): ApiEvent | undefined {
  return state.events.find((event) => event.id === state.selectedEventId) ?? state.events[0];
}

function currentTournament(event: ApiEvent | undefined): ApiTournament | undefined {
  if (!event) return undefined;
  return event.tournaments.find((tournament) => tournament.id === state.selectedTournamentId) ?? event.tournaments[0];
}

function currentStage(tournament: ApiTournament | undefined): ApiStage | undefined {
  if (!tournament) {
    return undefined;
  }

  return tournament.stages.find((stage) => stage.id === state.selectedStageId) ?? activeTournamentStage(tournament);
}

function activeTournamentStage(tournament: ApiTournament | undefined): ApiStage | undefined {
  if (!tournament) {
    return undefined;
  }

  if (tournament.currentStageId) {
    const active = tournament.stages.find((stage) => stage.id === tournament.currentStageId);
    if (active) {
      return active;
    }
  }

  for (const type of stageProgression) {
    const candidate = tournament.stages.find((stage) => stage.type === type);
    if (candidate) {
      return candidate;
    }
  }

  return tournament.stages[0];
}

function nextTournamentStage(tournament: ApiTournament, stage: ApiStage): ApiStage | undefined {
  const startIndex = stageProgression.indexOf(stage.type);
  const nextTypes = stageProgression.slice(startIndex + 1);
  for (const type of nextTypes) {
    const candidate = tournament.stages.find((item) => item.type === type);
    if (candidate) {
      return candidate;
    }
  }

  return undefined;
}

function summarizeEvent(event: ApiEvent): {
  ruleset: string;
  tournaments: number;
  arenas: number;
  fighters: number;
  officials: number;
} {
  const fighters = event.tournaments.flatMap((tournament) => tournament.entries.filter((entry) => entry.kind !== "VOLUNTEER"));
  const officials = collectEventOfficials(event);
  return {
    ruleset: event.ruleset ? rulesetLabel(event.ruleset) : "Geen ruleset",
    tournaments: event.tournaments.length,
    arenas: event.arenas.length,
    fighters: fighters.length,
    officials: officials.length,
  };
}

function summarizeTournament(event: ApiEvent, tournament: ApiTournament): {
  ruleset: string;
  entries: number;
  stages: number;
} {
  return {
    ruleset: rulesetLabel(tournament.ruleset ?? event.ruleset),
    entries: tournament.entries.length,
    stages: tournament.stages.length,
  };
}

function summarizeStage(event: ApiEvent, tournament: ApiTournament, stage: ApiStage): {
  ruleset: string;
  arenas: number;
  officials: number;
  rounds: number;
  matches: number;
} {
  const arenas = stage.arenas ?? [];
  const officials = stage.officials ?? [];
  const rounds = stage.rounds ?? [];
  return {
    ruleset: rulesetLabel(stage.ruleset ?? tournament.ruleset ?? event.ruleset),
    arenas: arenas.length,
    officials: officials.length,
    rounds: rounds.length,
    matches: rounds.reduce((count, round) => count + (round.matches ?? []).length, 0),
  };
}

function collectEventOfficials(event: ApiEvent): Array<{ entry: ApiEntry; assignments: string[] }> {
  return event.tournaments
    .flatMap((tournament) =>
      tournament.entries
        .filter((entry) => entry.kind !== "FIGHTER")
        .map((entry) => ({ entry, assignments: collectEntryAssignments(tournament, entry.id) })),
    )
    .sort((left, right) => left.entry.user.username.localeCompare(right.entry.user.username));
}

function collectEntryAssignments(tournament: ApiTournament, entryId: string): string[] {
  const assignments: string[] = [];
  for (const stage of tournament.stages) {
    for (const official of stage.officials) {
      if (official.entryId === entryId) {
        assignments.push(`${stageLabel(stage)} · ${roleName(official.role)}`);
      }
    }
  }

  return assignments;
}

function findEntry(tournament: ApiTournament, entryId: string): ApiEntry | undefined {
  return tournament.entries.find((entry) => entry.id === entryId);
}

function findEntryById(tournament: ApiTournament, entryId: string | null): ApiEntry | undefined {
  if (!entryId) {
    return undefined;
  }

  return findEntry(tournament, entryId);
}

function findArena(stage: ApiStage, arenaId: string | null): ApiArena | undefined {
  if (!arenaId) {
    return undefined;
  }

  return stage.arenas.map((assignment) => assignment.arena).find((arena) => arena.id === arenaId);
}

function entryName(entry: ApiEntry | undefined): string | undefined {
  return entry?.user.username;
}

function rulesetLabel(value: ApiRuleset | null | undefined): string {
  return value ? `${value.name} v${value.version}` : "Erft ruleset";
}

function roleLabel(kind: EntryKind): string {
  return kind === "VOLUNTEER" ? "Volunteer" : kind === "BOTH" ? "Fighter and Volunteer" : "Fighter";
}

function roleName(role: StageOfficialRole): string {
  switch (role) {
    case "JUDGE":
      return "Scheids";
    case "JURY":
      return "Jury";
    case "TABLE":
      return "Tafel";
  }
}

function stageLabel(stage: ApiStage): string {
  return stage.name ? stage.name : stage.type;
}

const stageProgression: ApiStage["type"][] = ["POOL", "ELIMINATION", "SEMI_FINAL", "FINAL"];

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return "Onbekende fout.";
}

function requireFormString(value: FormDataEntryValue | null, label: string): string {
  if (typeof value !== "string") {
    throw new Error(`${label} is verplicht.`);
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new Error(`${label} is verplicht.`);
  }

  return trimmed;
}

function optionalFormString(value: FormDataEntryValue | null): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function resultEventIdFallback(): string {
  const existing = currentEvent();
  if (!existing) {
    throw new Error("No event is selected.");
  }

  return existing.id;
}

function requireElement<ElementType extends Element>(selector: string): ElementType {
  const element = document.querySelector<ElementType>(selector);
  if (!element) {
    throw new Error(`Required element not found: ${selector}`);
  }

  return element;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
