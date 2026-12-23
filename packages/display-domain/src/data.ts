import type { BoutDisplay, SideScore } from "@hema/competition-domain";
import type { RingState } from "./state.js";
import type { BlockId, ScreenKind, ViewLayout } from "./views.js";

/** What kind of fight the current bout is; finals are named on screen, other bouts show `phaseLabel`. */
export type PhaseKind = "POOL" | "BRACKET" | "QUARTER_FINAL" | "SEMI_FINAL" | "FINAL" | "BRONZE_FINAL";

export interface DisplayViewData {
  id: string;
  name: string;
  layout: ViewLayout;
}

export type DisplayContent =
  | { type: "VIEW"; view: DisplayViewData }
  | { type: "COLLECTION"; items: { view: DisplayViewData; seconds: number }[] };

export interface BoutNames {
  label: string;
  fighterLeft: string;
  fighterRight: string;
}

export interface CurrentBout extends BoutNames {
  /** The stage and pool or bracket round, e.g. "Pools · Slot 1" (shown when `phaseKind` is POOL or BRACKET). */
  phaseLabel: string;
  phaseKind: PhaseKind;
  display: BoutDisplay;
  timeout: boolean;
}

export interface ScheduleItem {
  /** "HH:MM", or null when the Event has no schedule start. */
  time: string | null;
  label: string;
  arenaName: string;
}

export interface OverviewStanding {
  rank: number;
  name: string;
  wins: number;
  ties: number;
  losses: number;
  netPoints: number;
  matchPoints: number;
}

export interface OverviewMatch {
  /** Null while it is not known who gets here. */
  fighterLeft: string | null;
  fighterRight: string | null;
  score: SideScore | null;
  winner: "left" | "right" | null;
  running: boolean;
}

/** How the ring's tournament stands: the pool being fought, or the rounds around the current elimination match. */
export type Overview =
  | { type: "STANDINGS"; title: string; rows: OverviewStanding[] }
  | { type: "MATCHES"; title: string; groups: { phaseKind: PhaseKind; label: string; matches: OverviewMatch[] }[] };

export interface DisplayValues {
  event: { name: string; logos: { id: string; url: string }[] };
  ring: { leftColor: string; rightColor: string } | null;
  current: CurrentBout | null;
  /** The next bouts (up to 2). */
  onCall: BoutNames[];
  lastResult: { fighterLeft: string; fighterRight: string; score: SideScore } | null;
  /** Null when no block on the screen shows the schedule. */
  schedule: ScheduleItem[] | null;
  /** Null when no block on the screen shows it, or the ring has no matches. */
  overview: Overview | null;
}

/** What `GET /api/v1/display/:token` answers. The screen draws it and works nothing out itself. */
export interface DisplayData {
  serverTime: string;
  screen: { id: string; name: string; kind: ScreenKind; arenaName: string | null; settings: Record<string, unknown> };
  state: RingState;
  content: DisplayContent;
  /** Every view this screen may switch to (for an instant switch later). */
  ready: { id: string; layout: ViewLayout }[];
  values: DisplayValues;
}

/** The data providers a value needs; the backend runs a provider only when a block on the screen needs it. */
export type DataNeed = "event" | "ring" | "current" | "onCall" | "lastResult" | "schedule" | "overview";

/** What each block reads. Unknown blocks need nothing. */
export const BLOCK_NEEDS: Readonly<Record<BlockId, readonly DataNeed[]>> = {
  banner: ["event"],
  "nameplate-left": ["current", "ring"],
  "nameplate-right": ["current", "ring"],
  score: ["current", "ring"],
  warnings: ["current"],
  clock: ["current"],
  phase: ["current"],
  "on-call": ["onCall"],
  result: ["lastResult", "ring"],
  schedule: ["schedule"],
  overview: ["overview"],
};

export function needsOf(blocks: readonly BlockId[]): Set<DataNeed> {
  return new Set(blocks.flatMap((block) => BLOCK_NEEDS[block] ?? []));
}
