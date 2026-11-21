import { createApiClient, type ApiClient, type ApiDisplayKind, type ApiDisplays, type ApiDisplayScreen } from "@hema/event-admin-api";
import { formatDateTime, t } from "../../i18n/i18n.js";
import { escapeHtml } from "../../utils/escape-html.js";
import { BaseComponent } from "../base-component/base-component.js";
import "../invite-share/invite-share.js";
import css from "./displays-view.css?raw";

/** What the page needs from the API (`createApiClient()` by default; tests pass a fake). */
export type DisplaysApi = Pick<
  ApiClient,
  "getEvent" | "getDisplays" | "createDisplayScreen" | "updateDisplayScreen" | "deleteDisplayScreen" | "rotateDisplayScreenToken" | "uploadLogo" | "deleteLogo"
>;

/** A screen that asked for its data this recently counts as connected (screens report at most every 30 s). */
const CONNECTED_WITHIN_MS = 60_000;
const REFRESH_MS = 15_000;
const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];
const MAX_LOGO_BYTES = 2 * 1024 * 1024;

interface ArenaOption {
  id: string;
  name: string;
}

/**
 * The Event's display screens (spec 5.3, phase 1): the screens with their ring or "free", kind, link with QR code,
 * connected state and last seen; add, rename, change ring, delete and regenerate a link; upload and delete logos.
 * Views and state rules are edited in a later phase. Set the `event-id` attribute; `display-url` is the display app's
 * address (default: this site's `/display`).
 */
export class DisplaysView extends BaseComponent {
  static observedAttributes = ["event-id", "display-url"];

  #api: DisplaysApi | null = null;
  #data: ApiDisplays | null = null;
  #arenas: ArenaOption[] = [];
  #editing: string | null = null;
  #error = "";
  #logoError = "";
  #busy = false;
  #loadedFor = "";
  #refresh: ReturnType<typeof setInterval> | undefined;
  now: () => number = () => Date.now();

  set api(api: DisplaysApi) {
    this.#api = api;
  }

  get api(): DisplaysApi {
    this.#api ??= createApiClient();
    return this.#api;
  }

  get #eventId(): string {
    return this.getAttribute("event-id") ?? "";
  }

  get #displayUrl(): string {
    return (this.getAttribute("display-url") ?? `${window.location.origin}/display`).replace(/\/$/, "");
  }

  connectedCallback(): void {
    this.registerEvent<MouseEvent>(this.root, "click", (event) => this.#click(event));
    this.registerEvent<SubmitEvent>(this.root, "submit", (event) => {
      event.preventDefault();
      const form = event.target as HTMLFormElement;
      if (form.classList.contains("add-form")) void this.#add(form);
      if (form.classList.contains("edit-form")) void this.#saveEdit(form);
    });
    this.registerEvent<Event>(this.root, "change", (event) => {
      const input = event.target as HTMLInputElement;
      if (input.classList.contains("logo-file")) void this.#upload(input);
    });
    this.onLocaleChange(() => this.#draw());
    this.#refresh = setInterval(() => void this.#load(false), REFRESH_MS);
    void this.#load(true);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    clearInterval(this.#refresh);
  }

  attributeChangedCallback(): void {
    if (this.isConnected && this.#eventId !== this.#loadedFor) void this.#load(true);
    else this.#draw();
  }

  async #load(withArenas: boolean): Promise<void> {
    const eventId = this.#eventId;
    if (!eventId || this.#editing) return;
    try {
      if (withArenas || this.#loadedFor !== eventId) {
        const event = await this.api.getEvent(eventId);
        this.#arenas = event.arenas.map((arena) => ({ id: arena.id, name: arena.name }));
      }
      this.#data = await this.api.getDisplays(eventId);
      this.#loadedFor = eventId;
      this.#error = "";
    } catch (error) {
      this.#error = error instanceof Error ? error.message : t("displays.loadFailed");
    }
    this.#draw();
  }

  async #run(action: () => Promise<unknown>): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    this.#error = "";
    try {
      await action();
      this.#editing = null;
      await this.#load(false);
    } catch (error) {
      this.#error = error instanceof Error ? error.message : t("displays.saveFailed");
      this.#draw();
    } finally {
      this.#busy = false;
    }
  }

  #click(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    const row = target.closest<HTMLElement>("[data-screen]");
    const screen = row ? this.#data?.screens.find((candidate) => candidate.id === row.dataset.screen) : undefined;
    if (screen && target.closest("button.rotate")) {
      if (window.confirm(t("displays.confirmRotate", { name: screen.name }))) void this.#run(() => this.api.rotateDisplayScreenToken(screen.id));
    } else if (screen && target.closest("button.delete")) {
      if (window.confirm(t("displays.confirmDelete", { name: screen.name }))) void this.#run(() => this.api.deleteDisplayScreen(screen.id));
    } else if (screen && target.closest("button.edit")) {
      this.#editing = screen.id;
      this.#draw();
    } else if (target.closest("button.cancel-edit")) {
      this.#editing = null;
      this.#draw();
    } else if (target.closest("button.delete-logo")) {
      const logo = target.closest<HTMLElement>("[data-logo]");
      if (logo?.dataset.logo && window.confirm(t("displays.confirmDeleteLogo"))) {
        const id = logo.dataset.logo;
        void this.#run(() => this.api.deleteLogo(id));
      }
    }
  }

  async #add(form: HTMLFormElement): Promise<void> {
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    if (!name) {
      this.#error = t("displays.nameRequired");
      this.#draw();
      return;
    }
    const kind = (data.get("kind") === "OVERLAY" ? "OVERLAY" : "HALL") as ApiDisplayKind;
    const arenaId = String(data.get("arenaId") ?? "") || null;
    await this.#run(() => this.api.createDisplayScreen(this.#eventId, { name, kind, arenaId }));
  }

  async #saveEdit(form: HTMLFormElement): Promise<void> {
    const id = this.#editing;
    if (!id) return;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    if (!name) {
      this.#error = t("displays.nameRequired");
      this.#draw();
      return;
    }
    const arenaId = String(data.get("arenaId") ?? "") || null;
    await this.#run(() => this.api.updateDisplayScreen(id, { name, arenaId }));
  }

  /** Checks type and size here first, so a wrong file never travels; the backend checks again. */
  async #upload(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    if (!file) return;
    input.value = "";
    if (!LOGO_TYPES.includes(file.type)) {
      this.#logoError = t("displays.logoType");
    } else if (file.size > MAX_LOGO_BYTES) {
      this.#logoError = t("displays.logoSize");
    } else {
      this.#logoError = "";
      await this.#run(() => this.api.uploadLogo(this.#eventId, file, file.name));
      return;
    }
    this.#draw();
  }

  #arenaSelect(selected: string | null): string {
    const options = [`<option value=""${selected === null ? " selected" : ""}>${escapeHtml(t("displays.free"))}</option>`]
      .concat(this.#arenas.map((arena) => `<option value="${escapeHtml(arena.id)}"${arena.id === selected ? " selected" : ""}>${escapeHtml(arena.name)}</option>`))
      .join("");
    return `<select name="arenaId" aria-label="${escapeHtml(t("displays.ring"))}">${options}</select>`;
  }

  #status(screen: ApiDisplayScreen): string {
    const seen = screen.lastSeenAt ? Date.parse(screen.lastSeenAt) : null;
    const connected = seen !== null && this.now() - seen < CONNECTED_WITHIN_MS;
    const lastSeen = seen === null ? t("displays.never") : formatDateTime(screen.lastSeenAt!);
    return `<span class="screen-status${connected ? " connected" : ""}">
        <span class="dot" aria-hidden="true"></span>${escapeHtml(connected ? t("displays.connected") : t("displays.notConnected"))}
      </span>
      <span class="screen-seen">${escapeHtml(t("displays.lastSeen", { time: lastSeen }))}</span>`;
  }

  #screenRow(screen: ApiDisplayScreen): string {
    const link = `${this.#displayUrl}/${encodeURIComponent(screen.token)}`;
    if (this.#editing === screen.id) {
      return `<li class="screen-row editing" data-screen="${escapeHtml(screen.id)}">
        <form class="edit-form">
          <label><span>${escapeHtml(t("displays.name"))}</span><input name="name" type="text" maxlength="100" required value="${escapeHtml(screen.name)}" /></label>
          <label><span>${escapeHtml(t("displays.ring"))}</span>${this.#arenaSelect(screen.arenaId)}</label>
          <div class="actions">
            <button type="submit" class="primary">${escapeHtml(t("displays.save"))}</button>
            <button type="button" class="cancel-edit">${escapeHtml(t("displays.cancel"))}</button>
          </div>
        </form>
      </li>`;
    }
    return `<li class="screen-row" data-screen="${escapeHtml(screen.id)}">
      <div class="screen-main">
        <div class="screen-title">
          <strong class="screen-name">${escapeHtml(screen.name)}</strong>
          <span class="tag kind-${screen.kind.toLowerCase()}">${escapeHtml(t(screen.kind === "OVERLAY" ? "displays.kindOverlay" : "displays.kindHall"))}</span>
        </div>
        <div class="screen-ring">${escapeHtml(screen.arenaName ?? t("displays.free"))}</div>
        <div class="screen-state">${this.#status(screen)}</div>
      </div>
      <div class="actions">
        <a class="open" href="${escapeHtml(link)}" target="_blank" rel="noopener">${escapeHtml(t("displays.open"))}</a>
        <button type="button" class="edit">${escapeHtml(t("displays.edit"))}</button>
        <button type="button" class="rotate">${escapeHtml(t("displays.rotate"))}</button>
        <button type="button" class="delete danger">${escapeHtml(t("displays.delete"))}</button>
      </div>
      <details class="screen-link">
        <summary>${escapeHtml(t("displays.linkAndQr"))}</summary>
        <invite-share heading="${escapeHtml(t("displays.screenLink"))}" link="${escapeHtml(link)}"></invite-share>
      </details>
    </li>`;
  }

  #draw(): void {
    if (!this.isConnected) return;
    const data = this.#data;
    const screens = data?.screens ?? [];
    const logos = data?.logos ?? [];
    const kindOptions = (["HALL", "OVERLAY"] as const)
      .map((kind) => `<option value="${kind}">${escapeHtml(t(kind === "OVERLAY" ? "displays.kindOverlay" : "displays.kindHall"))}</option>`)
      .join("");
    this.render(
      css,
      `<div class="displays">
        <header class="displays-header">
          <h2>${escapeHtml(t("displays.title"))}</h2>
          <p>${escapeHtml(t("displays.intro"))}</p>
        </header>
        ${this.#error ? `<p class="error" role="alert">${escapeHtml(this.#error)}</p>` : ""}
        <section class="card">
          <h3>${escapeHtml(t("displays.screens"))}</h3>
          ${
            data === null
              ? `<p class="muted">${escapeHtml(t("displays.loading"))}</p>`
              : screens.length === 0
                ? `<p class="muted">${escapeHtml(t("displays.none"))}</p>`
                : `<ul class="screen-list">${screens.map((screen) => this.#screenRow(screen)).join("")}</ul>`
          }
          <form class="add-form">
            <h4>${escapeHtml(t("displays.add"))}</h4>
            <label><span>${escapeHtml(t("displays.name"))}</span><input name="name" type="text" maxlength="100" placeholder="${escapeHtml(t("displays.namePlaceholder"))}" /></label>
            <label><span>${escapeHtml(t("displays.kind"))}</span><select name="kind">${kindOptions}</select></label>
            <label><span>${escapeHtml(t("displays.ring"))}</span>${this.#arenaSelect(this.#arenas[0]?.id ?? null)}</label>
            <button type="submit" class="primary">${escapeHtml(t("displays.addButton"))}</button>
          </form>
        </section>
        <section class="card">
          <h3>${escapeHtml(t("displays.logos"))}</h3>
          <p class="muted">${escapeHtml(t("displays.logoHint"))}</p>
          <ul class="logo-list">${logos
            .map(
              (logo) => `<li class="logo" data-logo="${escapeHtml(logo.id)}">
                <img src="${escapeHtml(logo.url)}" alt="${escapeHtml(logo.fileName)}" />
                <span class="logo-name">${escapeHtml(logo.fileName)}</span>
                <button type="button" class="delete-logo danger">${escapeHtml(t("displays.delete"))}</button>
              </li>`,
            )
            .join("")}</ul>
          <label class="upload">
            <span>${escapeHtml(t("displays.uploadLogo"))}</span>
            <input class="logo-file" type="file" accept="image/png,image/jpeg,image/webp" />
          </label>
          ${this.#logoError ? `<p class="logo-error error" role="alert">${escapeHtml(this.#logoError)}</p>` : ""}
        </section>
      </div>`,
    );
  }
}

if (!customElements.get("displays-view")) {
  customElements.define("displays-view", DisplaysView);
}
