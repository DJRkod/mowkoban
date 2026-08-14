/* Tile state class helpers for the pixel-art tile system (see tiles.css). */

export const TILE_STATES = ['rock', 'mowed', 'grass', 'tallgrass'] as const;
export type TileState = (typeof TILE_STATES)[number];

/** How many art variants each state has (variant classes are 1-based). */
export const TILE_VARIANTS: Record<TileState, number> = {
  rock: 2,
  mowed: 4,
  grass: 1,
  tallgrass: 1,
};

/**
 * Class list for a board tile, e.g. "tile tile--mowed tile--mowed-3".
 * The bare state class carries variant 1's art, so a variant is optional.
 */
export function tileClass(state: TileState, variant?: number): string {
  const base = `tile tile--${state}`;
  return variant && variant > 1 ? `${base} tile--${state}-${variant}` : base;
}
