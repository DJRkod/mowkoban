/* What each thing on a lawn looks like: the mapping from a board element to
 * the art that depicts it.
 *
 * This was the tutorial's legend. The tutorial no longer explains tiles in
 * prose, so the rows now back the How-to-play pictures on the Ready screen
 * (attempt/AttemptFlow.tsx) — which is why the file lives beside the board's
 * own art rather than under tutorial/.
 *
 * FUTURE-PROOFING (the reason this file is data rather than markup):
 *
 * 1. Art comes from the ACTIVE THEME, with no theme lookup here. Themes swap
 *    sprites by layering scoped CSS over the board's own class names —
 *    `[data-theme='x'] .tile`, `.board__fence`, `.board__player` (see
 *    styles/theme-inverted.dev.ts). Every row below therefore renders with the
 *    exact classes the board uses, so a new theme restyles the swatches for
 *    free and needs no legend-side change. Minting swatch-only class names
 *    would silently orphan them the first time a theme shipped without
 *    remembering to cover them.
 *
 * 2. Each row still names the theme `SpriteSlot` its art comes from. Nothing
 *    reads it at runtime; it is the seam that makes the coupling checkable, so
 *    the `lawn legend` suite can fail if a slot is renamed away. Note the seam
 *    is only as wide as what a row enumerates: the fence row names one slot
 *    but paints two half-fences, so renaming `fenceLeft` would slip past it.
 *    Widening this to a slot list would close that.
 *
 * 3. Rows that identify a playable tile carry the engine's `TileState`. The
 *    same test asserts every `TileState` the engine can produce has a row, so
 *    adding a tile type to game-core fails until the legend depicts it. That
 *    guard covers every row, including the two the Ready screen does not
 *    currently picture (`mowed`, `mowrio`) — the mapping is the contract, not
 *    the set of rows some screen happens to show today.
 */
import type { TileState } from '@mowkoban/game-core/engine';
import type { SpriteSlot } from '../styles/themes';
import { tileClass } from '../styles/tiles';

/**
 * How a row's swatch is built. `tile` and `player` are one cell; `fence` is
 * two cells with the shared edge fenced, because a fence sits BETWEEN tiles
 * and a single cell cannot show that.
 */
export type LegendSwatch = 'tile' | 'fence' | 'player';

export interface LegendRow {
  /** Stable key, also the `data-legend` hook tests select on. */
  id: string;
  /** Theme sprite slot this row's art comes from (see note 2 above). */
  slot: SpriteSlot;
  swatch: LegendSwatch;
  /** Board CSS class carrying the sprite — already theme-scoped (note 1). */
  className: string;
  /** What the thing is called. Not rendered: every surface that shows a
   * swatch already names the thing in its own prose, so the swatch itself is
   * `aria-hidden`. Kept as the row's human label — it is what makes a failure
   * in the coverage test above readable. */
  name: string;
  /** The engine tile this row identifies, for rows that identify one. */
  tile?: TileState;
}

/**
 * Every element a player can meet on a lawn. Order is teaching order: the two
 * that cost moves first, then the two that block, then the mower.
 */
export const LEGEND_ROWS: readonly LegendRow[] = [
  {
    id: 'grass',
    slot: 'grass1',
    swatch: 'tile',
    className: tileClass('grass'),
    name: 'Grass',
    tile: 'Grass',
  },
  {
    id: 'tallgrass',
    slot: 'tallgrass1',
    swatch: 'tile',
    className: tileClass('tallgrass'),
    name: 'Tall grass',
    tile: 'TallGrass',
  },
  {
    id: 'mowed',
    slot: 'mowed1',
    swatch: 'tile',
    className: tileClass('mowed'),
    name: 'Cut grass',
    tile: 'Mowed',
  },
  {
    id: 'rock',
    slot: 'rock1',
    swatch: 'tile',
    className: tileClass('rock'),
    name: 'Rock',
    tile: 'Rock',
  },
  {
    id: 'fence',
    slot: 'fenceRight',
    swatch: 'fence',
    className: 'board__fence',
    name: 'Fence',
  },
  {
    id: 'mowrio',
    slot: 'mowrioD',
    swatch: 'player',
    className: 'board__player board__player--d',
    name: 'The mower',
  },
];

/**
 * A row by id. Throws rather than returning undefined: every call site is a
 * literal id in markup, so a miss means someone renamed a row and left a
 * blank space on screen — a loud failure is the useful one.
 */
export function legendRow(id: string): LegendRow {
  const row = LEGEND_ROWS.find((r) => r.id === id);
  if (!row) throw new Error(`no legend row with id "${id}"`);
  return row;
}
