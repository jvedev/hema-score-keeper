/** What a ring is doing, as screens see it. An open list: stored as text, so later states can be added. */
export type RingState = "RUNNING" | "TIMEOUT" | "ENDED" | "BETWEEN" | "IDLE";
export const RING_STATES: readonly RingState[] = ["RUNNING", "TIMEOUT", "ENDED", "BETWEEN", "IDLE"];

export function isRingState(value: unknown): value is RingState {
  return typeof value === "string" && (RING_STATES as readonly string[]).includes(value);
}

/** What a screen shows in a state: a view or a collection. `key` is a default template key or a stored id. */
export type ContentRef = { type: "VIEW" | "COLLECTION"; key: string };

/** The screen's own rule for the state, else the fallback (the defaults for its kind). */
export function contentFor(rules: Partial<Record<RingState, ContentRef>>, state: RingState, fallback: Record<RingState, ContentRef>): ContentRef {
  return rules[state] ?? fallback[state];
}
