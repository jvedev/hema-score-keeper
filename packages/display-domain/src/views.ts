/**
 * The stored form of a display view: blocks placed in fixed regions of a layout type. Versioned so a later block
 * option or region does not break saved views; unknown block ids and options are kept as they are.
 */

export const VIEW_VERSION = 1;

export type ScreenKind = "HALL" | "OVERLAY";
export const SCREEN_KINDS: readonly ScreenKind[] = ["HALL", "OVERLAY"];

export function isScreenKind(value: unknown): value is ScreenKind {
  return value === "HALL" || value === "OVERLAY";
}

/** FULL: top, left, centre, right, bottom. BARS (overlay): a top and a bottom bar, the middle stays free. */
export type LayoutType = "FULL" | "BARS";
export type RegionName = "top" | "left" | "centre" | "right" | "bottom";

export const REGIONS: Record<LayoutType, readonly RegionName[]> = {
  FULL: ["top", "left", "centre", "right", "bottom"],
  BARS: ["top", "bottom"],
};
const ALL_REGIONS: readonly RegionName[] = REGIONS.FULL;

/** An open list: a stored view may name a block this build does not know; it is then left out. */
export type BlockId = string;

export const BLOCKS: readonly BlockId[] = [
  "banner",
  "nameplate-left",
  "nameplate-right",
  "score",
  "warnings",
  "clock",
  "phase",
  "on-call",
  "result",
  "schedule",
  "overview",
];

/** Blocks that show live video; refused on hall screens (network load). */
export const VIDEO_BLOCKS: readonly BlockId[] = ["live-video"];

export type BlockStyle = "hall" | "overlay";
export type BlockSize = "S" | "M" | "L";

export interface BlockPlacement {
  block: BlockId;
  style: BlockStyle;
  size?: BlockSize;
  options?: Record<string, unknown>;
}

export interface ViewLayout {
  version: number;
  type: LayoutType;
  regions: Partial<Record<RegionName, BlockPlacement[]>>;
}

export class ViewParseError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePlacement(raw: unknown, where: string): BlockPlacement {
  if (!isRecord(raw)) throw new ViewParseError(`${where}: a placement must be an object.`);
  if (typeof raw.block !== "string" || raw.block.trim() === "") throw new ViewParseError(`${where}: a placement needs a block id.`);
  const placement: BlockPlacement = { block: raw.block, style: raw.style === "overlay" ? "overlay" : "hall" };
  if (raw.size === "S" || raw.size === "M" || raw.size === "L") placement.size = raw.size;
  if (isRecord(raw.options)) placement.options = { ...raw.options };
  return placement;
}

/**
 * Reads a stored view. Throws on structural errors (no type, regions not an object, a placement without a block);
 * keeps unknown block ids and options, and accepts a newer version. Region names this build does not know are dropped.
 */
export function parseView(json: unknown): ViewLayout {
  if (!isRecord(json)) throw new ViewParseError("A view must be an object.");
  const version = json.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) throw new ViewParseError("A view needs a version.");
  if (json.type !== "FULL" && json.type !== "BARS") throw new ViewParseError("A view needs a layout type (FULL or BARS).");
  if (!isRecord(json.regions)) throw new ViewParseError("A view needs regions.");
  const regions: ViewLayout["regions"] = {};
  for (const name of ALL_REGIONS) {
    const raw = json.regions[name];
    if (raw === undefined) continue;
    if (!Array.isArray(raw)) throw new ViewParseError(`Region ${name} must be a list.`);
    regions[name] = raw.map((placement, index) => parsePlacement(placement, `${name}[${index}]`));
  }
  return { version, type: json.type, regions };
}

function placements(layout: ViewLayout): BlockPlacement[] {
  return Object.values(layout.regions).flatMap((list) => list ?? []);
}

/** What is wrong with a view for a kind of screen; empty when it is fine. */
export function viewProblems(layout: ViewLayout, kind: ScreenKind): string[] {
  const problems: string[] = [];
  const allowed = REGIONS[layout.type];
  for (const [name, list] of Object.entries(layout.regions)) {
    if (list && list.length > 0 && !allowed.includes(name as RegionName)) problems.push(`Layout ${layout.type} has no region ${name}.`);
  }
  const all = placements(layout);
  if (all.filter((placement) => placement.block === "score").length > 1) problems.push("A view shows at most one scoreboard.");
  if (kind === "HALL" && all.some((placement) => VIDEO_BLOCKS.includes(placement.block))) problems.push("Live video is not shown on hall screens.");
  return problems;
}

/** A scoreboard-like view: it has a score block. */
export function isScoreboardView(layout: ViewLayout): boolean {
  return placements(layout).some((placement) => placement.block === "score");
}

/** Every block id the view uses, once each. */
export function blocksOf(layout: ViewLayout): BlockId[] {
  return [...new Set(placements(layout).map((placement) => placement.block))];
}
