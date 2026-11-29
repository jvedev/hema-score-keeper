import { t } from "@hema/ui";
import { DEFAULT_SCOREBOARD_SETTINGS, headerText, renderMessage, renderScoreboard, scoreboardClasses, settingsOf, type Connection, type ScoreboardData } from "./scoreboard-view";
import "./scoreboard.css";

export const POLL_MS = 1000;
const TICK_MS = 250;
const REQUEST_TIMEOUT_MS = 4000;
export const LOST_AFTER_MS = 5000;

export interface ScoreboardOptions {
  baseUrl: string;
  token: string;
  root: HTMLElement;
  fetcher?: typeof fetch;
  now?: () => number;
}

export class Scoreboard {
  readonly #options: Required<Omit<ScoreboardOptions, "fetcher" | "now">>;
  readonly #title: HTMLElement;
  readonly #body: HTMLElement;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  #data: ScoreboardData | null = null;
  #receivedAt = 0;
  #lastSuccess = 0;
  #invalid = false;
  #html = "";
  #timers: number[] = [];
  #inFlight = false;
  #socket: any = null;

  constructor(options: ScoreboardOptions) {
    this.#options = { baseUrl: options.baseUrl, token: options.token, root: options.root };
    this.#fetch = options.fetcher ?? ((...args) => fetch(...args));
    this.#now = options.now ?? (() => Date.now());
    this.#lastSuccess = this.#now();
    const header = document.createElement("header");
    header.className = "sb-header";
    this.#title = document.createElement("span");
    header.append(this.#title);
    this.#body = document.createElement("div");
    this.#body.className = "sb-body";
    options.root.className = scoreboardClasses(DEFAULT_SCOREBOARD_SETTINGS);
    options.root.replaceChildren(header, this.#body);
  }

  start(): void {
    void this.poll();
    this.#timers.push(window.setInterval(() => void this.poll(), POLL_MS));
    this.#timers.push(window.setInterval(() => this.render(), TICK_MS));
    this.#connectSocket();
  }

  stop(): void {
    for (const timer of this.#timers) window.clearInterval(timer);
    this.#timers = [];
    if (this.#socket) { try { this.#socket.close(); } catch { /* ignore */ } this.#socket = null; }
  }

  async poll(): Promise<void> {
    if (this.#inFlight || this.#invalid) return;
    this.#inFlight = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await this.#fetch(`${this.#options.baseUrl}/scoreboard/${encodeURIComponent(this.#options.token)}`, { signal: controller.signal, cache: "no-store" });
      if (response.status === 404) {
        this.#invalid = true;
        this.stop();
      } else if (response.ok) {
        this.#data = (await response.json()) as ScoreboardData;
        this.#receivedAt = this.#now();
        this.#lastSuccess = this.#receivedAt;
      }
    } catch {
      // offline
    } finally {
      window.clearTimeout(timeout);
      this.#inFlight = false;
    }
    this.render();
  }

  render(): void {
    const now = this.#now();
    let html: string;
    if (this.#invalid) {
      html = renderMessage(t("scoreboard.linkInvalid"));
    } else if (!this.#data) {
      html = renderMessage(t(now - this.#lastSuccess > LOST_AFTER_MS ? "scoreboard.connectionLost" : "scoreboard.loading"));
    } else {
      const connection: Connection = now - this.#lastSuccess > LOST_AFTER_MS ? "lost" : "ok";
      html = renderScoreboard(this.#data, connection, now - this.#receivedAt, t as any);
    }
    const classes = scoreboardClasses(this.#data ? settingsOf(this.#data) : DEFAULT_SCOREBOARD_SETTINGS);
    if (this.#options.root.className !== classes) this.#options.root.className = classes;
    this.#title.textContent = this.#data ? headerText(this.#data) : "";
    if (html !== this.#html) {
      this.#body.innerHTML = html;
      this.#html = html;
    }
  }

  #connectSocket(): void {
    try {
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = proto + "//" + window.location.host + "/ws/ring/" + encodeURIComponent(this.#options.token);
      this.#socket = new WebSocket(wsUrl);
      this.#socket.onmessage = (ev: any) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg && msg.type === "reproject") {
            void this.poll();
            return;
          }
          if (msg && msg.type === "state") {
            if (!this.#data || !this.#data.current) return;
            if (msg.current && msg.current.display) {
              this.#data.current.display = { ...this.#data.current.display, ...msg.current.display };
            }
            if (msg.ring && this.#data.ring) this.#data.ring = { ...this.#data.ring, ...msg.ring };
            this.#receivedAt = this.#now();
            this.#lastSuccess = this.#receivedAt;
            this.render();
          }
        } catch { /* ignore */ }
      };
      this.#socket.onclose = () => { this.#socket = null; };
    } catch { /* ignore */ }
  }


}

export function openScoreboard(baseUrl: string, token: string): Scoreboard {
  document.body.className = "scoreboard-page";
  const root = document.createElement("div");
  document.body.replaceChildren(root);
  const board = new Scoreboard({ baseUrl, token, root });
  board.start();
  const keepAwake = () => {
    if (document.visibilityState === "visible" && "wakeLock" in navigator) {
      void navigator.wakeLock.request("screen").catch(() => undefined);
    }
  };
  document.addEventListener("visibilitychange", keepAwake);
  return board;
}