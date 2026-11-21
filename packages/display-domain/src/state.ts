/** What a ring is doing, as screens see it. An open list: stored as text, so later states can be added. */
export type RingState = "RUNNING" | "TIMEOUT" | "ENDED" | "BETWEEN" | "IDLE";
export const RING_STATES: readonly RingState[] = ["RUNNING", "TIMEOUT", "ENDED", "BETWEEN", "IDLE"];

export function isRingState(value: unknown): value is RingState {
  return typeof value === "string" && (RING_STATES as readonly string[]).includes(value);
}

/**
 * A timeout switches a screen to its TIMEOUT content only once it has lasted longer than this; before that the screen
 * keeps its RUNNING content and only the clock reads "Timeout" (most pauses are short). A default for now; the editor
 * (phase 4) makes it a per-screen setting.
 */
export const TIMEOUT_SWITCH_AFTER_MS = 5000;

/** What a screen shows in a state: a view or a collection. `key` is a default template key or a stored id. */
export type ContentRef = { type: "VIEW" | "COLLECTION"; key: string };

/** The screen's own rule for the state, else the fallback (the defaults for its kind). */
export function contentFor(rules: Partial<Record<RingState, ContentRef>>, state: RingState, fallback: Record<RingState, ContentRef>): ContentRef {
  return rules[state] ?? fallback[state];
}
