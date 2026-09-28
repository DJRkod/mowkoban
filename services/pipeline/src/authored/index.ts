/* Hand-authored boards (U1).
 *
 * A puzzle the generator did not make: a board drawn on purpose, together
 * with the route that solves it. Everything here is validated on every
 * commit by `services/pipeline/test/authored.test.ts`, which is reached by
 * `pnpm test` and therefore by CI.
 *
 * WHY BOARD AND ROUTE TRAVEL TOGETHER. The generator builds a level FROM
 * its solution (`packages/game-core/src/generate/generate.ts`), so nothing
 * in this repo can solve a board. The author supplies the route; the
 * validator replays it and proves it is legal and completes the lawn.
 *
 * WHY THE OPTIMAL COUNT TRAVELS TOO. Replaying a route proves it works. It
 * cannot prove no shorter route exists -- that is a search, and this repo
 * does not have one. A drawn shape need not admit a route that mows every
 * grass tile once and every tall-grass tile twice, so `grass + 2 *
 * tallGrass` is a floor the true optimum may sit above, and on such a board
 * the floor is not the number a player should be scored against. So
 * `optimalMoves` carries the figure an external solver proved
 * (`Algorithm/Mowkoban 2.0.nb`), and the validator checks it equals the
 * route's length: the route shipped here IS the best one, so a mismatch
 * means the number was never proven.
 *
 * WHAT CAN BE DRAWN. Anything legal and completable. A shape whose only
 * solutions retrace a corridor -- a narrow neck between two lobes, tall
 * grass on a dead end -- used to be unshippable here, because the validator
 * required a route with no wasted step. It no longer does: the wasted steps
 * are simply part of that board's optimum.
 */
import type { Cell, Direction, Level } from '@mowkoban/game-core/engine';

/**
 * The largest board an authored puzzle may use, on each axis independently.
 *
 * DERIVATION. The binding constraint is per-tile legibility, not the wire
 * format: the daily playing surface in portrait at the smallest configured
 * viewport, with the closing-soon notice up, is the tightest case the app
 * ships. `.board` is sized by its container and carries
 * `aspect-ratio: cols / rows` (apps/web/src/board/board.css), so rendered
 * tile size reduces to `min(W / cols, H / rows)` -- monotone in each axis
 * independently, which is why one number bounds both and why a square board
 * at the cap is the worst case.
 *
 * This value is STATED here and FALSIFIED by the e2e legibility guard (U9),
 * which renders a board at this size at that viewport and measures. If the
 * guard cannot clear the floor, this number comes down; it is not computed
 * from the guard, because a constant derived from the thing that checks it
 * cannot be checked by it.
 *
 * The referee additionally rejects any submitted route longer than
 * MAX_DIRECTIONS (services/api/src/score/routes.ts). That is a much larger
 * ceiling and is asserted separately in the suite -- it is not what sets
 * this number.
 *
 * Provisional pending U9's measurement: 16 is the largest board the calendar
 * itself serves (a fifth Sunday), so it is the largest size already known to
 * render acceptably. Raising it is a measurement, not a preference.
 */
export const MAX_AUTHORED_DIMENSION = 16;

/** The smallest legal optimal count. A board completed in zero moves is
 * finished the instant Start is pressed; it ranks on reaction time alone. */
export const MIN_AUTHORED_OPTIMAL = 1;

export interface AuthoredBoard {
  /** Stable identifier, used by the local bench preview. Never the date --
   * the preview must not disclose which day a board is destined for. */
  readonly name: string;
  /** The calendar date this board is intended for (YYYY-MM-DD). */
  readonly date: string;
  /** One line on what the picture is, for a reader with no grid in front of them. */
  readonly subject: string;
  readonly level: Level;
  /** The route that solves it, from `level.start`. */
  readonly directions: readonly Direction[];
  /** Length of `directions`. */
  readonly moves: number;
  /**
   * The fewest moves anyone can finish this board in, as proved by the
   * external solver -- NOT derived here, and not `grass + 2 * tallGrass`,
   * which is only a floor. This is the number the referee scores every
   * player against, so it is the single most consequential field in this
   * file.
   *
   * It must equal `moves`: the route shipped alongside it is the proven-best
   * one. The validator enforces that, which is what catches a board whose
   * optimum the solver never actually proved -- the notebook reports a
   * lower figure than the achieved route in exactly that case.
   */
  readonly optimalMoves: number;
  /**
   * A board that exists to prove the pipeline, not to be played.
   *
   * Placement refuses these. Without the flag the only thing standing
   * between a scaffolding board and a real holiday is remembering to delete
   * it before the placement command is ever run against that date — and the
   * placeholders below deliberately claim real dates so the corpus's
   * one-board-per-date rule is exercised. Making them structurally
   * unplaceable removes the class rather than the instance.
   */
  readonly placeholder?: true;
}

const R = 'Rock' as const;
const M = 'Mowed' as const;
const G = 'Grass' as const;

/** `dir` repeated `n` times. Authoring routes by hand is error-prone; runs
 * are the part most likely to be miscounted, so they are built rather than
 * typed out. */
function run(dir: Direction, n: number): Direction[] {
  return Array.from({ length: n }, () => dir);
}

function cell(row: number, col: number): Cell {
  return { row, col };
}

/* ------------------------------------------------------------------ *
 * PLACEHOLDER. Both boards below exist to prove the ingestion path end
 * to end before the first real artwork arrives. They are deliberately
 * easy to route, and they are meant to be REPLACED rather than kept --
 * neither is a picture anyone would want to play on a holiday.
 * ------------------------------------------------------------------ */

/**
 * A 1x7 corridor: the degenerate shape, and the one the calendar can never
 * serve. Its whole job is to prove that a non-square board outside the
 * 6x6..16x16 pool range survives placement, rendering and scoring.
 *
 *   M G G G G G G      start, then six tiles of grass
 *
 * Route: straight down the corridor. Six moves, six grass tiles.
 */
export const CORRIDOR: AuthoredBoard = {
  name: 'corridor',
  date: '2027-04-01',
  subject: 'A single straight line of grass -- the April Fool\'s degenerate case.',
  level: {
    size: { rows: 1, cols: 7 },
    grid: [[M, G, G, G, G, G, G]],
    start: cell(0, 0),
    fences: [],
  },
  directions: run('R', 6),
  moves: 6,
  // Perfect by inspection: six grass tiles, six moves, no tile entered twice.
  optimalMoves: 6,
  placeholder: true,
};

/**
 * A 6x6 field with a hollow centre: the smallest board here whose rocks form
 * an interior silhouette rather than a border, which is what makes it a
 * (very plain) picture rather than a rectangle.
 *
 *   M G G G G G       start at the top-left corner
 *   G G G G G G
 *   G G R R G G       the hollow centre
 *   G G R R G G
 *   G G G G G G
 *   G G G G G G
 *
 * Route: out along the top edge, down the right, back along the bottom, up
 * the left to just under the start, then a spiral inwards around the rocks.
 * 31 grass tiles, 31 moves, no tall grass and no fences -- the simplest
 * shape that still exercises an interior obstacle.
 */
export const HOLLOW: AuthoredBoard = {
  name: 'hollow',
  date: '2026-10-31',
  subject: 'A square field with a hollow centre -- placeholder for the Halloween board.',
  level: {
    size: { rows: 6, cols: 6 },
    grid: [
      [M, G, G, G, G, G],
      [G, G, G, G, G, G],
      [G, G, R, R, G, G],
      [G, G, R, R, G, G],
      [G, G, G, G, G, G],
      [G, G, G, G, G, G],
    ],
    start: cell(0, 0),
    fences: [],
  },
  directions: [
    ...run('R', 5), // (0,1)..(0,5)  top edge
    ...run('D', 5), // (1,5)..(5,5)  right edge
    ...run('L', 5), // (5,4)..(5,0)  bottom edge
    ...run('U', 4), // (4,0)..(1,0)  left edge, stopping below the start
    ...run('R', 4), // (1,1)..(1,4)  inward along row 1
    ...run('D', 3), // (2,4)..(4,4)  down the inner right
    ...run('L', 3), // (4,3)..(4,1)  back along row 4
    ...run('U', 2), // (3,1),(2,1)   up the inner left
  ],
  moves: 31,
  // Perfect by inspection: 31 grass tiles, 31 moves, spiral never re-crosses.
  optimalMoves: 31,
  placeholder: true,
};

/** Every authored board, in no particular order. The suite asserts this is
 * non-empty -- an index that matched nothing would let an empty corpus pass
 * as a green gate. */
export const AUTHORED_BOARDS: readonly AuthoredBoard[] = [CORRIDOR, HOLLOW];
