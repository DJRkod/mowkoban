/* Tile state class helpers for the pixel-art tile system (see tiles.css). */

export const TILE_STATES = ['rock', 'mowed', 'grass', 'tallgrass'] as const;
export type TileState = (typeof TILE_STATES)[number];

/**
 * Class list for a board tile, e.g. "tile tile--mowed tile--mowed-3".
 * The bare state class carries variant 1's art, so a variant is optional.
 *
 * How MANY variants exist is not knowable here: it is a property of the active
 * theme, declared on the theme entry and read through `activeVariantCount`
 * (themes.ts). This module stays registry-agnostic so the one-way dependency
 * themes.ts -> tiles.ts holds.
 */
export function tileClass(state: TileState, variant?: number): string {
  const base = `tile tile--${state}`;
  return variant && variant > 1 ? `${base} ${tileVariantClass(state, variant)}` : base;
}

/** The single class carrying a given variant's art. Variant 1 lives on the bare
 * state class, so there is deliberately no `tile--<state>-1` rule anywhere.
 * themes.ts generates a theme's scoped overrides through this same function, so
 * what the board paints and what a theme can restyle cannot drift apart. */
export function tileVariantClass(state: TileState, variant: number): string {
  return variant > 1 ? `tile--${state}-${variant}` : `tile--${state}`;
}

/** Every sprite the board can render (tiles.css + board.css).
 *
 * Built from the build's base rather than written root-absolute. Vite rewrites
 * url() inside CSS to the base, but not string literals in JS — so under the
 * bench's non-root base a hardcoded root-absolute path here would warm a URL
 * from the LIVE origin while the stylesheet fetches the bench's own. The preload
 * would appear to work and do nothing, which defeats the one thing it exists
 * for: art in cache before the attempt clock starts. BASE_URL is `/` for the
 * live build, so those strings are unchanged. */
const SPRITE_BASE = import.meta.env.BASE_URL;

export const TILE_SPRITE_URLS = [
  `${SPRITE_BASE}tiles/mowed1.png`,
  `${SPRITE_BASE}tiles/mowed2.png`,
  `${SPRITE_BASE}tiles/mowed3.png`,
  `${SPRITE_BASE}tiles/mowed4.png`,
  `${SPRITE_BASE}tiles/grass1.png`,
  `${SPRITE_BASE}tiles/tallgrass1.png`,
  `${SPRITE_BASE}tiles/rock1.png`,
  `${SPRITE_BASE}tiles/rock2.png`,
  `${SPRITE_BASE}tiles/mowrio-u.png`,
  `${SPRITE_BASE}tiles/mowrio-d.png`,
  `${SPRITE_BASE}tiles/mowrio-l.png`,
  `${SPRITE_BASE}tiles/mowrio-r.png`,
  `${SPRITE_BASE}tiles/fence-left.png`,
  `${SPRITE_BASE}tiles/fence-right.png`,
  `${SPRITE_BASE}tiles/fence-top.png`,
  `${SPRITE_BASE}tiles/fence-bottom.png`,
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
