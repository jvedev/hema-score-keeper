import type { BlockId, BlockPlacement, BlockStyle, DataNeed, DisplayValues } from "@hema/display-domain";

export type { DisplayValues } from "@hema/display-domain";

/** Translate as in `t` (injected, so blocks stay plain functions). */
export type Translate = (key: string, params?: Record<string, string | number>) => string;

/**
 * One view element of a display screen (spec 5.11): its id, the data it reads, the styles it has and how it draws.
 * The editor (later) and the display app list whatever is registered; a stored view naming a block that is not
 * registered simply shows nothing there.
 */
export interface DisplayBlock {
  id: BlockId;
  needs: readonly DataNeed[];
  styles: readonly BlockStyle[];
  /** HTML for the block, or "" when it has nothing to show. Every value must be escaped. */
  render(values: DisplayValues, placement: BlockPlacement, t: Translate): string;
}

const blocks = new Map<BlockId, DisplayBlock>();

export function registerBlock(block: DisplayBlock): void {
  blocks.set(block.id, block);
}

export function blockFor(id: BlockId): DisplayBlock | undefined {
  return blocks.get(id);
}

export function registeredBlocks(): DisplayBlock[] {
  return [...blocks.values()];
}

/** The placement drawn by its block; "" for a block this build does not know. */
export function renderPlacement(placement: BlockPlacement, values: DisplayValues, t: Translate): string {
  const block = blockFor(placement.block);
  return block ? block.render(values, placement, t) : "";
}
