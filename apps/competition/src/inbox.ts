import type { Inbox, InboxMessage } from "./api-types";
import { SessionExpiredError } from "./participant-client";

/**
 * The person's messages while the app is open (plan 2026-12-23 phase 8 decision 10). The server's socket only says that
 * something changed; the messages are read through the API: then, after (re)connecting, and once a minute.
 */

const POLL_MS = 60_000;
const RETRY_MS = 5_000;
const MAX_RETRY_MS = 60_000;

/** The message to show as a card: the newest one not seen anywhere and not shown here before; null when there is none. */
export function messageToShow(messages: readonly InboxMessage[], shown: ReadonlySet<string>): { message: InboxMessage; more: number } | null {
  const fresh = messages.filter((message) => !message.seen && !shown.has(message.id));
  return fresh.length > 0 ? { message: fresh[0]!, more: fresh.length - 1 } : null;
}

export interface InboxWatcher {
  /** Follows this person's messages; does nothing when it already does. */
  follow(userId: string): void;
  stop(): void;
  refresh(): Promise<void>;
}

export function createInboxWatcher(options: {
  load(): Promise<Inbox>;
  token(): string | null;
  socketUrl(): string;
  /** Every time the messages were read. */
  onInbox(inbox: Inbox): void;
  /** The server said that something changed, and the messages were read again. */
  onChange(): void;
}): InboxWatcher {
  let userId: string | null = null;
  let socket: WebSocket | null = null;
  let poll: number | undefined;
  let retry: number | undefined;
  let retryMs = RETRY_MS;
  // Raised whenever another person is followed: late answers for the previous one are dropped.
  let run = 0;

  const refresh = async (): Promise<void> => {
    const current = run;
    if (userId === null) return;
    try {
      const inbox = await options.load();
      if (current !== run) return;
      options.onInbox(inbox);
      if (inbox.active) connect();
    } catch (error) {
      // Offline: the next round tries again. Signed out: the screen that is open says so.
      if (current === run && error instanceof SessionExpiredError) stop();
    }
  };

  function connect(): void {
    const token = options.token();
    if (socket !== null || retry !== undefined || token === null) return;
    const current = run;
    const own = new WebSocket(options.socketUrl());
    socket = own;
    own.addEventListener("open", () => own.send(JSON.stringify({ type: "auth", token })));
    own.addEventListener("message", (event) => {
      if (current !== run) return;
      const { type } = JSON.parse(String(event.data)) as { type?: string };
      if (type === "ready") {
        retryMs = RETRY_MS;
        void refresh();
      } else if (type === "messages") {
        void refresh().then(() => {
          if (current === run) options.onChange();
        });
      }
    });
    own.addEventListener("close", () => {
      if (current !== run) return;
      socket = null;
      // Reading the messages first also renews an expired login, which the socket itself cannot.
      retry = window.setTimeout(() => {
        retry = undefined;
        void refresh();
      }, retryMs);
      retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    });
  }

  function stop(): void {
    run += 1;
    userId = null;
    window.clearInterval(poll);
    window.clearTimeout(retry);
    retry = undefined;
    retryMs = RETRY_MS;
    socket?.close();
    socket = null;
  }

  return {
    follow(next) {
      if (userId === next) return;
      stop();
      userId = next;
      poll = window.setInterval(() => void refresh(), POLL_MS);
      void refresh();
    },
    stop,
    refresh,
  };
}

let audio: AudioContext | null = null;

/** Browsers only play sound after a touch: call this on the first one. */
export function unlockSound(): void {
  try {
    audio ??= new AudioContext();
    void audio.resume();
  } catch {
    // No sound on this device.
  }
}

/** Two short tones and a vibration. */
export function alertPerson(): void {
  if (typeof navigator.vibrate === "function") navigator.vibrate([200, 100, 200]);
  if (!audio || audio.state !== "running") return;
  const start = audio.currentTime;
  for (const [index, frequency] of [660, 880].entries()) {
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    const at = start + index * 0.18;
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0.0001, at);
    volume.gain.exponentialRampToValueAtTime(0.25, at + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
    tone.connect(volume).connect(audio.destination);
    tone.start(at);
    tone.stop(at + 0.17);
  }
}
