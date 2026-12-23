import type { DisplayData } from "@hema/display-domain";

/** The screen asks the backend this often; the clock ticks on screen in between. */
export const POLL_MS = 1000;
/** A link that is no longer valid is still tried now and then (a restored screen comes back by itself). */
export const INVALID_POLL_MS = 10_000;
export const REQUEST_TIMEOUT_MS = 4000;
/** No answer for this long: "connection lost" (the last data stays on screen). */
export const LOST_AFTER_MS = 5000;

/** A socket that closed is opened again at most this often. */
export const RECONNECT_MS = 5000;

/** The open line on which the backend sends new data at once when somebody changes what the screen shows. */
export interface PushSocket {
  isClosed(): boolean;
  close(): void;
}

export interface PollTimers {
  every(run: () => void, ms: number): unknown;
  cancel(handle: unknown): void;
}

export interface ClientSnapshot {
  data: DisplayData | null;
  /** When `data` arrived (local clock), for the clock tick. */
  receivedAt: number;
  /** The last answer from the backend (or when polling started). */
  lastSuccess: number;
  /** The backend says the link is not valid (404). */
  invalid: boolean;
}

export interface DisplayClientOptions {
  baseUrl: string;
  token: string;
  fetcher?: typeof fetch;
  timers?: PollTimers;
  now?: () => number;
  onChange?: () => void;
  openSocket?: (onData: (data: DisplayData) => void) => PushSocket;
}

/** `/ws/display/<token>` on the backend's own address. */
export function openDisplaySocket(baseUrl: string, token: string, onData: (data: DisplayData) => void): PushSocket {
  const url = new URL(`/ws/display/${encodeURIComponent(token)}`, new URL(baseUrl, window.location.href));
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(url);
  socket.addEventListener("message", (event) => {
    try {
      const message = JSON.parse(String(event.data)) as { type?: unknown; data?: DisplayData };
      if (message.type === "data" && message.data) onData(message.data);
    } catch {
      // Not a message for this version; the next poll brings the data.
    }
  });
  return { isClosed: () => socket.readyState === WebSocket.CLOSING || socket.readyState === WebSocket.CLOSED, close: () => socket.close() };
}

const windowTimers: PollTimers = {
  every: (run, ms) => window.setInterval(run, ms),
  cancel: (handle) => window.clearInterval(handle as number),
};

/**
 * Polls the screen's display data, and takes the same data over a socket the moment it changes by hand. View only, no
 * sign-in: the token is the access. Without the socket everything still works, up to a second later.
 */
export class DisplayClient {
  readonly #url: string;
  readonly #fetch: typeof fetch;
  readonly #timers: PollTimers;
  readonly #now: () => number;
  readonly #onChange: () => void;
  #snapshot: ClientSnapshot;
  #handle: unknown = null;
  #interval = 0;
  #inFlight: Promise<void> | null = null;
  readonly #openSocket: DisplayClientOptions["openSocket"];
  #socket: PushSocket | null = null;
  #socketOpenedAt = -Infinity;
  #pushes = 0;

  constructor(options: DisplayClientOptions) {
    this.#url = `${options.baseUrl}/display/${encodeURIComponent(options.token)}`;
    this.#fetch = options.fetcher ?? ((...args) => fetch(...args));
    this.#timers = options.timers ?? windowTimers;
    this.#now = options.now ?? (() => Date.now());
    this.#onChange = options.onChange ?? (() => undefined);
    this.#openSocket = options.openSocket;
    const now = this.#now();
    this.#snapshot = { data: null, receivedAt: now, lastSuccess: now, invalid: false };
  }

  get snapshot(): Readonly<ClientSnapshot> {
    return this.#snapshot;
  }

  isLost(now: number): boolean {
    return now - this.#snapshot.lastSuccess > LOST_AFTER_MS;
  }

  start(): void {
    this.#schedule(POLL_MS);
    void this.poll();
  }

  stop(): void {
    if (this.#handle !== null) this.#timers.cancel(this.#handle);
    this.#handle = null;
    this.#interval = 0;
    this.#socket?.close();
    this.#socket = null;
  }

  /** Resolves when the request in flight (if any) is done. */
  async idle(): Promise<void> {
    await this.#inFlight;
  }

  poll(): Promise<void> {
    if (!this.#inFlight) {
      this.#inFlight = this.#request().finally(() => {
        this.#inFlight = null;
      });
    }
    return this.#inFlight;
  }

  #connect(): void {
    if (!this.#openSocket || this.#handle === null || (this.#socket && !this.#socket.isClosed())) return;
    const now = this.#now();
    if (now - this.#socketOpenedAt < RECONNECT_MS) return;
    this.#socketOpenedAt = now;
    this.#socket = this.#openSocket((data) => {
      this.#pushes += 1;
      const receivedAt = this.#now();
      this.#snapshot = { data, receivedAt, lastSuccess: receivedAt, invalid: false };
      this.#onChange();
    });
  }

  #schedule(ms: number): void {
    if (this.#interval === ms) return;
    if (this.#handle !== null) this.#timers.cancel(this.#handle);
    this.#interval = ms;
    this.#handle = this.#timers.every(() => void this.poll(), ms);
  }

  async #request(): Promise<void> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const pushes = this.#pushes;
    try {
      const response = await this.#fetch(this.#url, { signal: controller.signal, cache: "no-store" });
      if (response.status === 404) {
        this.#snapshot = { ...this.#snapshot, invalid: true, lastSuccess: this.#now() };
        if (this.#handle !== null) this.#schedule(INVALID_POLL_MS);
      } else if (response.ok) {
        const data = (await response.json()) as DisplayData;
        const now = this.#now();
        // Something was pushed while this answer was under way: the answer may be from before that.
        this.#snapshot = pushes === this.#pushes ? { data, receivedAt: now, lastSuccess: now, invalid: false } : { ...this.#snapshot, lastSuccess: now };
        this.#connect();
        if (this.#handle !== null) this.#schedule(POLL_MS);
      }
    } catch {
      // Offline or timed out: the last data stays, "connection lost" shows after a while.
    } finally {
      clearTimeout(timeout);
    }
    this.#onChange();
  }
}
