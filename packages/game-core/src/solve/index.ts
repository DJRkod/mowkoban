/**
 * Exact solver: given a board, the fewest moves anyone can finish it in, and
 * a route that achieves them.
 *
 * This is the port of `MowSolveLevel` with `Method -> "Search"` from the
 * Wolfram prototype (Algorithm/Mowkoban 2.0.nb). See `search.ts` for the
 * algorithm and why it needs no linear-programming solver.
 *
 * WHAT IT IS FOR. A board built from its own route is optimal by
 * construction: the generator walks a route that crosses each grass tile once
 * and each tall-grass tile twice, so the route's length IS the floor. A board
 * drawn by hand has no such guarantee -- its best route may have to double
 * back, and the number of moves that takes is a property of the drawing that
 * nobody can read off the picture. `validateLevel` checks a stored
 * `optimalMoves` against the stored route's length, which catches a number
 * that does not match its route but cannot tell whether the route is the best
 * one. This module is what answers that, and it is the only thing that can.
 *
 * NEVER IN THE CLIENT OR THE REQUEST PATH. The optimal count is withheld
 * until a result is recorded, and no solution data ships in a puzzle payload.
 * A solver in the bundle would hand every player the answer, so this module
 * lives behind the same bundle-guard wall as `generate/`, `difficulty/` and
 * `signature` (`apps/web/scripts/bundle-guard.mjs`). It is also far too slow
 * for a request: the budget is in minutes. Operator tooling only.
 */
import { directionsToPath, pathToDirections, type Direction } from '../engine/step.js';
import type { Level } from '../level.js';
import { buildSolveGraph } from './graph.js';
import { DEFAULT_SEARCH_OPTIONS, searchRoute, type SearchOptions } from './search.js';

export { buildSolveGraph, NO_NODE, type SolveGraph } from './graph.js';
export {
  DEFAULT_SEARCH_OPTIONS,
  searchRoute,
  type SearchOptions,
  type SearchResult,
} from './search.js';

export interface SolveResult {
  /** The best route found, as directions from `level.start`. */
  directions: Direction[];
  /** `directions.length`. */
  moves: number;
  /** Moves spent on tiles that needed no cut. */
  wasted: number;
  /**
   * The theoretical floor, `grass + 2 * tallGrass`. Reported alongside the
   * answer because the gap between the two is the interesting part of a
   * hand-drawn board: it is what the picture costs.
   */
  floor: number;
  /**
   * The best PROVEN floor on any route's length. Equals `moves` when the
   * search finished, so `moves === lowerBound` is the proof obligation.
   */
  lowerBound: number;
  /**
   * True when `moves` is proven minimal. False means the search ran out of
   * time: `directions` is still a legal complete route, but something shorter
   * may exist, and `lowerBound` says how much shorter it could possibly be.
   *
   * Never store an `optimalMoves` taken from a result with `optimal: false`.
   */
  optimal: boolean;
  /** Search nodes expanded, for reporting what a board cost to prove. */
  nodes: number;
  /** Milliseconds spent. */
  elapsedMs: number;
}

export type SolveOutcome =
  | ({ solvable: true } & SolveResult)
  | {
      solvable: false;
      /** Why no route exists: some tile needing a cut cannot be reached. */
      reason: string;
      nodes: number;
      elapsedMs: number;
    };

/**
 * Solve `level` exactly, within a time budget.
 *
 * The default budget is the notebook's own 300 seconds. A board that exhausts
 * it comes back with `optimal: false` rather than a guess dressed up as an
 * answer.
 */
export function solveLevel(level: Level, options?: Partial<SearchOptions>): SolveOutcome {
  const opts: SearchOptions = { ...DEFAULT_SEARCH_OPTIONS, ...options };
  const startedAt = Date.now();
  const graph = buildSolveGraph(level);
  const result = searchRoute(graph, opts);
  const elapsedMs = Date.now() - startedAt;

  if (result.unsolvable) {
    return {
      solvable: false,
      reason: 'a tile needing a cut cannot be reached from the start',
      nodes: result.nodes,
      elapsedMs,
    };
  }

  if (result.route.length === 0) {
    // Out of time before any route was found at all.
    return {
      solvable: false,
      reason: `no route found within ${opts.timeLimitMs}ms`,
      nodes: result.nodes,
      elapsedMs,
    };
  }

  const cells = result.route.map((node) => graph.cells[node]!);
  const directions = pathToDirections(cells);
  const moves = directions.length;

  return {
    solvable: true,
    directions,
    moves,
    wasted: result.wasted,
    floor: graph.totalNeed,
    lowerBound: graph.totalNeed + result.provenWasteBound,
    optimal: result.proven,
    nodes: result.nodes,
    elapsedMs,
  };
}

/**
 * Re-derive the cell path a solved route visits. A convenience for callers
 * that want to draw the route rather than replay it; `directionsToPath` is the
 * engine's own function and this just names the intent.
 */
export function solvedPath(level: Level, directions: readonly Direction[]) {
  return directionsToPath(level.start, directions);
}
