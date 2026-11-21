import type { DisplayData } from "@hema/display-domain";

/** The screen asks the backend this often; the clock ticks on screen in between. */
export const POLL_MS = 1000;
/** A link that is no longer valid is still tried now and then (a restored screen comes back by itself). */
export const INVALID_POLL_MS = 10_000;
export const REQUEST_TIMEOUT_MS = 4000;
/** No answer for this long: "connection lost" (the last data stays on screen). */
export const LOST_AFTER_MS = 5000;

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
}

const windowTimers: PollTimers = {
  every: (run, ms) => window.setInterval(run, ms),
  cancel: (handle) => window.clearInterval(handle as number),
};

/** Polls the screen's display data. View only, no sign-in: the token is the access. */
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

  constructor(options: DisplayClientOptions) {
    this.#url = `${options.baseUrl}/display/${encodeURIComponent(options.token)}`;
    this.#fetch = options.fetcher ?? ((...args) => fetch(...args));
    this.#timers = options.timers ?? windowTimers;
    this.#now = options.now ?? (() => Date.now());
    this.#onChange = options.onChange ?? (() => undefined);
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

  #schedule(ms: number): void {
    if (this.#interval === ms) return;
    if (this.#handle !== null) this.#timers.cancel(this.#handle);
    this.#interval = ms;
    this.#handle = this.#timers.every(() => void this.poll(), ms);
  }

  async #request(): Promise<void> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await this.#fetch(this.#url, { signal: controller.signal, cache: "no-store" });
      if (response.status === 404) {
        this.#snapshot = { ...this.#snapshot, invalid: true, lastSuccess: this.#now() };
        if (this.#handle !== null) this.#schedule(INVALID_POLL_MS);
      } else if (response.ok) {
        const data = (await response.json()) as DisplayData;
        const now = this.#now();
        this.#snapshot = { data, receivedAt: now, lastSuccess: now, invalid: false };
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
