/**
 * `MowSolveLevel`: the two solvers, composed as the notebook composes them
 * (Algorithm/Mowkoban 2.0.nb).
 *
 * THE ORDER IS THE POINT. The integer program runs first with three quarters
 * of the time budget; the depth-first search takes whatever is left. Both are
 * exact, and each is strong where the other is weak:
 *
 *   INTEGER PROGRAM  works on per-edge traversal counts, so board shape barely
 *                    matters. Settles a filled 12x12 silhouette in about two
 *                    seconds.
 *   SEARCH           works on the sequence of tiles to cut, with bounds that
 *                    read structure. Instant on a generated board, and the
 *                    fallback when no solver is available at all.
 *
 * That difference is not theoretical. The jack-o'-lantern -- 12x12, 117
 * walkable tiles, eight wasted moves -- ran the search for fifteen minutes
 * and 974 million nodes without settling it, because an open blob has one
 * grass patch and balanced parity, so three of the four bounds return nothing
 * and almost no branch is pruned. The integer program proved the same board
 * optimal in 1.9 seconds over 30 rounds of connectivity cuts. Porting only
 * the search, as a first pass at this did, left a real board unprovable and
 * made the ILP look like an optional accelerator. It is not.
 *
 * Lower bounds from both are kept and the better one reported, so a run that
 * proves nothing still narrows the answer rather than shrugging.
 */
import { solveLevel as searchSolveLevel } from '@mowkoban/game-core/solve';
import { buildSolveGraph } from '@mowkoban/game-core/solve';
import { optimalLowerBound, pathToDirections, type Direction } from '@mowkoban/game-core/engine';
import type { Level } from '@mowkoban/game-core/engine';

import { solveLevelIlp } from './ilp.js';

export { solveLevelIlp, edgeList, eulerWalk, type IlpOutcome } from './ilp.js';

/** Share of the budget the integer program gets, as the notebook allots it. */
const ILP_BUDGET_SHARE = 0.75;

export type SolveMethod = 'integer-program' | 'search';

export interface ExactSolveOptions {
  timeLimitMs: number;
  /**
   * `'search'` skips the integer program, mirroring the notebook's
   * `Method -> "Search"`. Useful to exercise the dependency-free path.
   */
  method?: 'auto' | 'search' | undefined;
  /** Progress from whichever solver is running. */
  onAttempt?: ((info: { budget: number; bestWaste: number; provenWaste: number }) => void) | undefined;
}

export interface ExactSolveResult {
  solvable: true;
  directions: Direction[];
  moves: number;
  wasted: number;
  /** `grass + 2 * tallGrass`: a floor, tight only when a perfect route exists. */
  floor: number;
  /** The best PROVEN floor on any route's length, from either solver. */
  lowerBound: number;
  /** True when `moves === lowerBound`: proven minimal. */
  optimal: boolean;
  /** Which solver produced the route. */
  method: SolveMethod;
  elapsedMs: number;
}

export type ExactSolveOutcome =
  | ExactSolveResult
  | {
      solvable: false;
      reason: string;
      /** Best bound proven before giving up. */
      lowerBound: number;
      elapsedMs: number;
    };

/**
 * Solve `level` exactly: the fewest moves anyone can finish it in, and a route
 * that achieves them.
 *
 * A result with `optimal: false` is a legal complete route whose minimality is
 * UNPROVEN. Never store it as a day's optimum -- that number is what every
 * player is scored against.
 */
export async function solveLevelExact(
  level: Level,
  options: ExactSolveOptions,
): Promise<ExactSolveOutcome> {
  const startedAt = Date.now();
  const floor = optimalLowerBound(level);
  let bestBound = 0;

  if (options.method !== 'search') {
    const ilpBudget = Math.max(1, Math.round(options.timeLimitMs * ILP_BUDGET_SHARE));
    let ilp;
    try {
      ilp = await solveLevelIlp(level, { timeLimitMs: ilpBudget });
    } catch (error) {
      // A solver that will not load must not take the whole command with it:
      // the search still gives an exact answer on many boards, which is
      // precisely why the notebook keeps a second method.
      ilp = {
        solved: false as const,
        reason: `integer program unavailable: ${error instanceof Error ? error.message : String(error)}`,
        lowerBound: 0,
        rounds: 0,
        elapsedMs: 0,
      };
    }
    bestBound = Math.max(bestBound, ilp.lowerBound);

    if (ilp.solved) {
      const graph = buildSolveGraph(level);
      const directions = pathToDirections(ilp.route.map((node) => graph.cells[node]!));
      const moves = directions.length;
      const lowerBound = Math.max(bestBound, floor);
      return {
        solvable: true,
        directions,
        moves,
        wasted: moves - floor,
        floor,
        lowerBound: Math.min(lowerBound, moves),
        optimal: lowerBound >= moves,
        method: 'integer-program',
        elapsedMs: Date.now() - startedAt,
      };
    }
  }

  // Whatever time is left goes to the search.
  const remaining = Math.max(1, options.timeLimitMs - (Date.now() - startedAt));
  const search = searchSolveLevel(level, {
    timeLimitMs: remaining,
    ...(options.onAttempt === undefined ? {} : { onAttempt: options.onAttempt }),
  });

  if (!search.solvable) {
    return {
      solvable: false,
      reason: search.reason,
      lowerBound: Math.max(bestBound, floor),
      elapsedMs: Date.now() - startedAt,
    };
  }

  // Keep the better of the two proofs, as `MowSolveLevel` does.
  const lowerBound = Math.max(search.lowerBound, bestBound);
  return {
    solvable: true,
    directions: search.directions,
    moves: search.moves,
    wasted: search.wasted,
    floor,
    lowerBound: Math.min(lowerBound, search.moves),
    optimal: lowerBound >= search.moves,
    method: 'search',
    elapsedMs: Date.now() - startedAt,
  };
}
