import "@hema/ui";
import { escapeHtml, LOCALE_CHANGE_EVENT, t, type MatchEventDetail, type MessageKey } from "@hema/ui";
import type { ApiSession } from "@hema/api-session";
import type { LiveUser } from "./live-client";
import { RingMode } from "./ring-mode";
import "./ring.css";

/**
 * Ring mode inside another app (the participant app): the ring screen and the scoring screen on a full-screen layer
 * over the host's own page, with the host's sign-in. The host decides whether leaving is allowed (`isKeeper`).
 */
export interface HostedRingOptions {
  /** The host app's session, so both share one sign-in and one refresh. */
  session: ApiSession<LiveUser>;
  ringToken: string;
  /** "Leave ring" was pressed. The host closes the ring. */
  leave(): void;
}

export interface HostedRing {
  /** This device keeps the ring now: ask before leaving. */
  readonly isKeeper: boolean;
  /** Removes the layer and ends full screen. Unsent scores stay stored and are sent when the ring is opened again. */
  close(): void;
}

const FONTS_URL = "https://fonts.googleapis.com/css2?family=Oswald:wght@400;500;600;700&family=JetBrains+Mono:wght@500;700&display=swap";

export async function openHostedRing(options: HostedRingOptions): Promise<HostedRing> {
  installFonts();
  const root = document.createElement("div");
  root.className = "ring-host";
  root.dataset.mode = "ring";
  root.innerHTML = layerHtml();
  document.body.append(root);

  const get = <T extends Element>(selector: string): T => root.querySelector<T>(selector)!;
  const ringScreen = get<HTMLElement>(".ring-screen");
  const fightView = get<HTMLElementTagNameMap["fight-view"]>("fight-view");
  const scoreView = get<HTMLElementTagNameMap["score-view"]>("score-view");
  const warningView = get<HTMLElementTagNameMap["warning-view"]>("warning-view");
  const wakeLock = new ScreenWakeLock((active) => fightView.setWakeLockActive(active));
  const listeners = new AbortController();
  const { signal } = listeners;

  const showRingScreen = () => {
    ringScreen.hidden = false;
    fightView.hidden = true;
    root.dataset.mode = "ring";
  };
  const ring = new RingMode(
    options.session,
    {
      loginForm: get<HTMLFormElement>(".competition-login"),
      loginError: get<HTMLElement>(".competition-error"),
      body: get<HTMLElement>(".ring-body"),
      bar: get<HTMLElement>(".ring-bar"),
      fightView,
      scoreView,
      warningView,
    },
    {
      showRingScreen,
      showFightScreen: () => {
        ringScreen.hidden = true;
        fightView.hidden = false;
        root.dataset.mode = "fight";
      },
      enterFightMode: async () => {
        await enterFullScreen();
        await wakeLock.request();
      },
      // Full screen stays on between bouts; it ends when the ring is left.
      exitFightMode: async () => {
        await wakeLock.release();
        fightView.setMatchStarted(false);
        fightView.setMatchCompleted(false);
        scoreView.close();
        warningView.close();
      },
    },
  );

  fightView.setMatchActive(false);
  fightView.addEventListener("hit-requested", (event) => scoreView.open(event.detail.elapsedTimeSeconds));
  fightView.addEventListener("warning-requested", (event) => warningView.open(event.detail.elapsedTimeSeconds));
  fightView.addEventListener("end-match-requested", () => void ring.endBout());
  window.addEventListener("match-event", (event: CustomEvent<MatchEventDetail>) => ring.matchEvent(event.detail), { signal });
  get<HTMLButtonElement>(".ring-leave").addEventListener("click", () => options.leave());
  // Browsers only allow full screen from a tap, so it starts with the first ring action.
  get<HTMLElement>(".ring-body").addEventListener("click", (event) => {
    if ((event.target as Element).closest('[data-action="take"], [data-action="open"]')) void enterFullScreen();
  });
  document.addEventListener("visibilitychange", () => void wakeLock.resume(), { signal });
  window.addEventListener(LOCALE_CHANGE_EVENT, () => applyTexts(root), { signal });
  window.addEventListener(
    "beforeunload",
    (event) => {
      if (ring.isKeeper) event.preventDefault();
    },
    { signal },
  );

  // Not awaited: the layer shows its own loading, sign-in and error states.
  void ring.open(options.ringToken);
  return {
    get isKeeper() {
      return ring.isKeeper;
    },
    close() {
      ring.dispose();
      listeners.abort();
      void wakeLock.release();
      root.remove();
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    },
  };
}

function layerHtml(): string {
  const text = (key: MessageKey) => `data-ring-text="${key}">${escapeHtml(t(key))}`;
  return `<div class="ring-rotate" aria-live="polite" ${text("ring.rotate")}</div>
    <section class="mode-screen ring-screen">
      <div class="mode-card ring-card">
        <button type="button" class="ring-bar-button ring-leave" ${text("ring.leave")}</button>
        <form class="competition-login" hidden>
          <h1 ${text("ring.signInTitle")}</h1>
          <label class="mode-field"><span ${text("scorekeeper.username")}</span>
            <input name="username" type="text" autocomplete="username" required /></label>
          <label class="mode-field"><span ${text("scorekeeper.password")}</span>
            <input name="password" type="password" autocomplete="current-password" required /></label>
          <p class="mode-copy competition-error" role="alert" hidden></p>
          <div class="mode-actions"><button type="submit" class="mode-button mode-button-primary" ${text("scorekeeper.signIn")}</button></div>
        </form>
        <div class="ring-body"></div>
      </div>
    </section>
    <fight-view hidden><div class="ring-bar" slot="ring-bar" hidden></div></fight-view>
    <score-view></score-view>
    <warning-view></warning-view>`;
}

function applyTexts(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>("[data-ring-text]").forEach((element) => {
    element.textContent = t(element.dataset.ringText as MessageKey);
  });
}

function installFonts(): void {
  if (document.querySelector(`link[href="${FONTS_URL}"]`)) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = FONTS_URL;
  document.head.append(link);
}

/** Full screen and portrait, where the browser has them (not on an iPhone). */
async function enterFullScreen(): Promise<void> {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
    // Not in TypeScript's DOM types; only works in full screen on a phone or tablet.
    await (screen.orientation as ScreenOrientation & { lock?(orientation: "portrait"): Promise<void> }).lock?.("portrait");
  } catch {
    // Ring mode works without it.
  }
}

/** Keeps the screen on during a bout, also after the tab was hidden for a moment. */
class ScreenWakeLock {
  #lock: WakeLockSentinel | null = null;
  #wanted = false;

  constructor(private readonly changed: (active: boolean) => void) {}

  async request(): Promise<void> {
    this.#wanted = true;
    await this.resume();
  }

  async resume(): Promise<void> {
    if (!this.#wanted || this.#lock || !("wakeLock" in navigator) || document.visibilityState !== "visible") return;
    try {
      const lock = await navigator.wakeLock.request("screen");
      if (!this.#wanted || this.#lock) {
        await lock.release();
        return;
      }
      this.#lock = lock;
      this.changed(true);
      lock.addEventListener("release", () => {
        if (this.#lock !== lock) return;
        this.#lock = null;
        this.changed(false);
        void this.resume();
      });
    } catch {
      this.changed(false);
    }
  }

  async release(): Promise<void> {
    this.#wanted = false;
    const lock = this.#lock;
    this.#lock = null;
    this.changed(false);
    await lock?.release().catch(() => undefined);
  }
}
