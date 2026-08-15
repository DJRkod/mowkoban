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

/** Every sprite the board can render (tiles.css + board.css). */
export const TILE_SPRITE_URLS = [
  '/tiles/mowed1.png',
  '/tiles/mowed2.png',
  '/tiles/mowed3.png',
  '/tiles/mowed4.png',
  '/tiles/grass1.png',
  '/tiles/tallgrass1.png',
  '/tiles/rock1.png',
  '/tiles/rock2.png',
  '/tiles/mowrio-u.png',
  '/tiles/mowrio-d.png',
  '/tiles/mowrio-l.png',
  '/tiles/mowrio-r.png',
  '/tiles/fence-left.png',
  '/tiles/fence-right.png',
  '/tiles/fence-top.png',
  '/tiles/fence-bottom.png',
] as const;

let preloaded = false;

/** Warm the sprite cache BEFORE the board first renders. CSS background
 * images only fetch when an element first uses them, which is after Start
 * has already stamped the clock — without this, the timer runs while the
 * browser fetches art and the lawn "loads late". Fire-and-forget.
 * Registry-agnostic: callers pass the URL set to warm (the theme registry's
 * union via preloadAllThemeArt); the default stays PH's list. */
export function preloadTileArt(urls: readonly string[] = TILE_SPRITE_URLS): void {
  if (preloaded || typeof Image === 'undefined') return;
  preloaded = true;
  for (const url of new Set(urls)) {
    const img = new Image();
    img.src = url;
  }
}
