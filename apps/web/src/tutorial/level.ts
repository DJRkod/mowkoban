/* The tutorial lawn — a baked copy of
 *
 *   generateLevel(3, 3, 0.95, 2, { seed: 1 })
 *
 * i.e. the prototype's `MowGenerateLevel[3, 3, 0.95, 2, "Seed" -> 1]`
 * (Algorithm/Mowkoban.nb), the smallest board the generator will produce.
 *
 * WHY BAKED RATHER THAN GENERATED AT RUNTIME: the client is not allowed to
 * contain generator code. `apps/web/scripts/bundle-guard.mjs` fails the build
 * if `generateLevel` (or any `game-core/src/generate/` source) reaches `dist/`,
 * because shipping the generator would let a client derive future puzzles.
 * So the level is a constant here, and `test/tutorial-level.test.ts` re-runs
 * the generator (tests are not bundled) and asserts this constant still equals
 * its output. Change the generator and that test fails loudly rather than the
 * tutorial silently teaching a different board.
 *
 * The board it produces:
 *
 *     Mowed   Rock        Grass          start: top-left, on cut grass
 *     Grass   Grass       TallGrass      optimal: 9 moves, D D R R U U D L D
 *     Grass   TallGrass   Grass          fences: none (see LEGEND note)
 *
 * Every rule except fences is demonstrable on it: the rock is unenterable,
 * both tall-grass tiles force a second pass, and the optimal route never
 * re-crosses a cut tile.
 */
import type { Level } from '@mowkoban/game-core/engine';

/** The generator call this level is a copy of; the test re-runs exactly this. */
export const TUTORIAL_GENERATOR_ARGS = {
  rows: 3,
  cols: 3,
  density: 0.95,
  tallGrass: 2,
  seed: 1,
} as const;

export const TUTORIAL_LEVEL: Level = {
  size: { rows: 3, cols: 3 },
  grid: [
    ['Mowed', 'Rock', 'Grass'],
    ['Grass', 'Grass', 'TallGrass'],
    ['Grass', 'TallGrass', 'Grass'],
  ],
  start: { row: 0, col: 0 },
  fences: [],
};

/** Known-minimal move count: grass (5) + 2 x tall grass (2). */
export const TUTORIAL_OPTIMAL_MOVES = 9;
