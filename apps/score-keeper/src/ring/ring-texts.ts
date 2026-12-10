import type { LiveBoutRow } from "./live-client";

/** Translate as in @hema/ui (injected so this stays testable without the DOM). */
export type Translate = (key: string, params?: Record<string, string | number>) => string;

/** The error screen while the ring is reloaded by itself: "Can't reach the server — retrying…" and what is not sent yet. */
export function loadRetryText(unsent: number, translate: Translate): string {
  return unsent > 0 ? `${translate("ring.retrying")} · ${translate("ring.notSent", { count: unsent })}` : translate("ring.retrying");
}

/** The "vs" between the names and the doubles note (empty for none) on a ring bout row. */
export function boutRowText(doubles: number, translate: Translate): { vs: string; doubles: string } {
  const count = Number(doubles) || 0;
  return {
    vs: translate("ring.vs"),
    doubles: count === 0 ? "" : count === 1 ? translate("ring.doublesOne") : translate("ring.doubles", { count }),
  };
}

const STATUS_KEYS = { PENDING: "ring.statusPending", RUNNING: "ring.statusRunning", DONE: "ring.statusDone" } as const;

/** The status shown on a ring bout row; a bout whose fighter withdrew from the Event says so. */
export function boutRowStatus(bout: Pick<LiveBoutRow, "status" | "withdrawnSide">, translate: Translate): string {
  if (bout.withdrawnSide && bout.status !== "DONE") return translate("ring.statusWithdrawn");
  return translate(STATUS_KEYS[bout.status] ?? "ring.statusPending");
}

/** The open (keeper) or view button of a ring bout row: none for a finished bout, disabled for a withdrawn fighter's bout. */
export function boutRowAction(
  bout: Pick<LiveBoutRow, "status" | "withdrawnSide">,
  isKeeper: boolean,
  translate: Translate,
): { label: string; disabled: boolean } | null {
  if (bout.status === "DONE") return null;
  return { label: translate(isKeeper ? "ring.open" : "ring.view"), disabled: Boolean(bout.withdrawnSide) };
}
