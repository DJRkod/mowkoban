/* Tile state class helpers for the placeholder art system (see tiles.css). */

export const TILE_STATES = ['rock', 'mowed', 'grass', 'tallgrass'] as const;
export type TileState = (typeof TILE_STATES)[number];

/** Class list for a board tile in the given state, e.g. "tile tile--grass". */
export function tileClass(state: TileState): string {
  return `tile tile--${state}`;
}
