import type { DisplayContent, DisplayValues, ScreenKind, ViewLayout } from "@hema/display-domain";
import { DisplayClient, LOST_AFTER_MS, openDisplaySocket, type ClientSnapshot } from "./display-client";

/**
 * The screen itself: what to show for the latest data (pure, testable in Node) and the page that shows it. Kept free
 * of `@hema/ui` imports; `main.ts` loads the `<display-view>` element and passes the translator in.
 */

export type MessageKey = "display.loading" | "display.connectionLost" | "display.linkInvalid";

export interface ScreenModel {
  message: MessageKey | null;
  lost: boolean;
  kind: ScreenKind;
  layout: ViewLayout | null;
  values: DisplayValues | null;
}

/** The overlay canvas OBS captures. */
export const CANVAS_WIDTH = 1920;
export const CANVAS_HEIGHT = 1080;
const TICK_MS = 250;

/** `/display/<token>` (the app's base path), or null. */
export function tokenFromPath(pathname: string): string | null {
  const match = /^\/display\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return null;
  }
}

/** The view on screen: a fixed view, or (until rotation arrives in phase 3) a collection's first view. */
export function layoutOf(content: DisplayContent): ViewLayout | null {
  return content.type === "VIEW" ? content.view.layout : (content.items[0]?.view.layout ?? null);
}

/**
 * The values `elapsedMs` after they arrived: a running bout clock counts down, sudden death counts on (wall time),
 * a timeout or a paused clock stands still.
 */
export function tickValues(values: DisplayValues, elapsedMs: number): DisplayValues {
  const current = values.current;
  if (!current || current.timeout) return values;
  const seconds = Math.max(0, Math.floor(elapsedMs / 1000));
  if (seconds === 0) return values;
  const display = current.display;
  if (display.period === "SUDDEN_DEATH") {
    return { ...values, current: { ...current, display: { ...display, overtimeSeconds: (display.overtimeSeconds ?? 0) + seconds } } };
  }
  if (!display.running) return values;
  return { ...values, current: { ...current, display: { ...display, remainingSeconds: Math.max(0, display.remainingSeconds - seconds) } } };
}

export function screenModel(snapshot: Readonly<ClientSnapshot>, now: number): ScreenModel {
  const lost = now - snapshot.lastSuccess > LOST_AFTER_MS;
  const data = snapshot.data;
  if (snapshot.invalid) return { message: "display.linkInvalid", lost: false, kind: data?.screen.kind ?? "HALL", layout: null, values: null };
  if (!data) return { message: lost ? "display.connectionLost" : "display.loading", lost, kind: "HALL", layout: null, values: null };
  return { message: null, lost, kind: data.screen.kind, layout: layoutOf(data.content), values: tickValues(data.values, now - snapshot.receivedAt) };
}

/** Page look per kind: an overlay is transparent, so OBS shows the camera image through it. */
export function pageStyleFor(kind: ScreenKind): { className: string; background: string } {
  return kind === "OVERLAY"
    ? { className: "display-page display-overlay", background: "transparent" }
    : { className: "display-page display-hall", background: "#0a0f13" };
}

/** How far the fixed 1920×1080 overlay canvas is scaled to fit the window. */
export function canvasScale(width: number, height: number): number {
  return Math.min(width / CANVAS_WIDTH, height / CANVAS_HEIGHT);
}

type Translate = (key: string) => string;

interface DisplayViewElement extends HTMLElement {
  kind: ScreenKind;
  layout: ViewLayout | null;
  values: DisplayValues | null;
}

/** Takes over the page for one screen: polls, ticks the clock locally and keeps the display awake. No controls. */
export class DisplayScreen {
  readonly #client: DisplayClient;
  readonly #t: Translate;
  readonly #canvas: HTMLElement;
  readonly #view: DisplayViewElement;
  readonly #message: HTMLElement;
  readonly #lost: HTMLElement;
  #layoutJson = "";
  #kind: ScreenKind | null = null;
  #tick: number | null = null;

  constructor(baseUrl: string, token: string, t: Translate) {
    this.#t = t;
    this.#client = new DisplayClient({ baseUrl, token, onChange: () => this.render(), openSocket: (onData) => openDisplaySocket(baseUrl, token, onData) });
    this.#canvas = document.createElement("div");
    this.#canvas.className = "display-canvas";
    this.#view = document.createElement("display-view") as DisplayViewElement;
    this.#message = document.createElement("p");
    this.#message.className = "display-message";
    this.#lost = document.createElement("p");
    this.#lost.className = "display-lost";
    this.#lost.setAttribute("role", "status");
    this.#canvas.append(this.#view, this.#message, this.#lost);
    document.body.replaceChildren(this.#canvas);
    window.addEventListener("resize", () => this.#fit());
  }

  start(): void {
    this.#client.start();
    this.#tick = window.setInterval(() => this.render(), TICK_MS);
    this.render();
  }

  stop(): void {
    this.#client.stop();
    if (this.#tick !== null) window.clearInterval(this.#tick);
  }

  render(): void {
    const model = screenModel(this.#client.snapshot, Date.now());
    if (model.kind !== this.#kind) {
      this.#kind = model.kind;
      const page = pageStyleFor(model.kind);
      document.body.className = page.className;
      document.body.style.background = page.background;
      document.documentElement.style.background = page.background;
      this.#fit();
    }
    this.#message.hidden = model.message === null;
    this.#message.textContent = model.message ? this.#t(model.message) : "";
    this.#lost.hidden = !(model.lost && model.message === null);
    this.#lost.textContent = this.#t("display.connectionLost");
    this.#view.hidden = model.layout === null;
    if (model.layout && model.values) {
      this.#view.kind = model.kind;
      const json = JSON.stringify(model.layout);
      if (json !== this.#layoutJson) {
        this.#layoutJson = json;
        this.#view.layout = model.layout;
      }
      this.#view.values = model.values;
    }
  }

  /** Overlay: a fixed 1920×1080 canvas scaled to the window. Hall: the whole window. */
  #fit(): void {
    if (this.#kind === "OVERLAY") {
      const scale = canvasScale(window.innerWidth, window.innerHeight);
      Object.assign(this.#canvas.style, { width: `${CANVAS_WIDTH}px`, height: `${CANVAS_HEIGHT}px`, transform: `scale(${scale})`, transformOrigin: "0 0" });
    } else {
      Object.assign(this.#canvas.style, { width: "100vw", height: "100dvh", transform: "", transformOrigin: "" });
    }
  }
}

/** Keeps the screen awake while the page is visible. */
export function keepAwake(): void {
  const request = () => {
    if (document.visibilityState === "visible" && "wakeLock" in navigator) {
      void navigator.wakeLock.request("screen").catch(() => undefined);
    }
  };
  request();
  document.addEventListener("visibilitychange", request);
}
