import type { BoutChatView } from "../../models/competition-views.js";
import type { BoutChat } from "./bout-chat.js";

export interface BoutChatSource {
  load(): Promise<BoutChatView>;
  post(body: string): Promise<unknown>;
  /** Turns an API failure into the text shown under the composer. */
  errorText?(error: unknown): string;
}

/**
 * Keeps a `<bout-chat>` filled from an app's API: loads it, posts what the member writes (then reloads and
 * clears the composer), and refreshes every `refreshMs` while the screen is open. The view itself never
 * fetches (spec 7); this is the glue each app would otherwise repeat. Stops by itself once the element has
 * been on the page and is taken off it (the screen was left); also returns a function that stops it.
 */
export function connectBoutChat(element: BoutChat, source: BoutChatSource, refreshMs = 15_000): () => void {
  let stopped = false;
  let seenConnected = false;
  const errorText = source.errorText ?? ((error: unknown) => (error instanceof Error ? error.message : String(error)));

  const reload = async () => {
    const chat = await source.load();
    if (!stopped) {
      element.chat = chat;
    }
  };

  const onSubmit = async (event: CustomEvent<{ body: string }>) => {
    element.setBusy(true);
    element.setError(null);
    try {
      await source.post(event.detail.body);
      element.clearComposer();
      await reload();
    } catch (error) {
      element.setError(errorText(error));
      // The chat may have turned read-only meanwhile; show its current state.
      await reload().catch(() => undefined);
    } finally {
      element.setBusy(false);
    }
  };
  const listener = (event: Event) => void onSubmit(event as CustomEvent<{ body: string }>);
  element.addEventListener("chat-message-submitted", listener);

  const tick = () => {
    if (!element.isConnected) {
      if (seenConnected) {
        stop();
      }
      return;
    }
    seenConnected = true;
    void reload().catch(() => undefined);
  };
  const timer = refreshMs > 0 ? setInterval(tick, refreshMs) : null;
  void reload().catch((error: unknown) => element.setError(errorText(error)));

  function stop(): void {
    stopped = true;
    element.removeEventListener("chat-message-submitted", listener);
    if (timer !== null) {
      clearInterval(timer);
    }
  }
  return stop;
}
