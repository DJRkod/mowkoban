/* The tutorial legend: what each thing on a lawn looks like, and its rule.
 *
 * FUTURE-PROOFING (the reason this file is data rather than markup):
 *
 * 1. Art comes from the ACTIVE THEME, with no theme lookup here. Themes swap
 *    sprites by layering scoped CSS over the board's own class names —
 *    `[data-theme='x'] .tile`, `.board__fence`, `.board__player` (see
 *    styles/theme-inverted.dev.ts). Every row below therefore renders with the
 *    exact classes the board uses, so a new theme restyles the legend for free
 *    and needs no legend-side change. Minting legend-only class names would
 *    silently orphan the legend the first time a theme shipped without
 *    remembering to cover them.
 *
 * 2. Each row still names the theme `SpriteSlot` its art comes from. Nothing
 *    reads it at runtime; it is the seam that makes the coupling checkable, so
 *    the `tutorial legend` suite can fail if a slot is renamed away. Note the
 *    seam is only as wide as what a row enumerates: the fence row names one
 *    slot but paints two half-fences, so renaming `fenceLeft` would slip past
 *    it. Widening this to a slot list would close that.
 *
 * 3. Rows that identify a playable tile carry the engine's `TileState`. The
 *    same test asserts every `TileState` the engine can produce has a row, so
 *    adding a tile type to game-core fails until the legend explains it.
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
  /** What the thing is called. */
  name: string;
  /** What it does to your run. */
  rule: string;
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
    rule: 'Step on it once to mow it.',
    tile: 'Grass',
  },
  {
    id: 'tallgrass',
    slot: 'tallgrass1',
    swatch: 'tile',
    className: tileClass('tallgrass'),
    name: 'Tall grass',
    rule: 'Needs two passes — you have to come back to it.',
    tile: 'TallGrass',
  },
  {
    id: 'mowed',
    slot: 'mowed1',
    swatch: 'tile',
    className: tileClass('mowed'),
    name: 'Cut grass',
    rule: 'Already mown. Stepping here again just spends a move.',
    tile: 'Mowed',
  },
  {
    id: 'rock',
    slot: 'rock1',
    swatch: 'tile',
    className: tileClass('rock'),
    name: 'Rock',
    rule: 'You cannot enter it. Mow around it.',
    tile: 'Rock',
  },
  {
    id: 'fence',
    slot: 'fenceRight',
    swatch: 'fence',
    className: 'board__fence',
    name: 'Fence',
    rule: 'Sits on the edge between two tiles and blocks that crossing.',
  },
  {
    id: 'mowrio',
    slot: 'mowrioD',
    swatch: 'player',
    className: 'board__player board__player--d',
    name: 'Mowrio',
    rule: "That's you. He turns to face wherever you last tried to go.",
  },
];
