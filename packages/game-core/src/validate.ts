/**
 * Level validation: the port of `MowValidateLevel` from the Wolfram
 * prototype (Algorithm/Mowkoban 2.0.nb).
 *
 * Replays the stored solution against the stored level - it checks a route
 * we already have, it never searches for one. The movement and mowing rules
 * are not duplicated here: the engine's `replay` judges bounds, rocks,
 * fences, wasted steps, and completion. This module adds the checks replay
 * does not cover: the route starts on the start cell, the start tile is
 * mowed, no fence is placed against a rock, and the stored move counts
 * agree with the route.
 *
 * Two of the complaints only make sense for a level built from its own
 * route - a wasted step, and a move count above the theoretical minimum
 * `grass + 2 * tallGrass`. The generator derives every level from a route
 * that crosses each grass tile once and each tall-grass tile twice, so for
 * its output those are true by construction and worth enforcing. A board
 * drawn by hand as a picture need not admit such a route at all: whether a
 * silhouette does is a property of the drawing. `perfect: false` drops
 * exactly those two, which is what lets an imperfect authored board be
 * placed (see `MowValidateLevel`'s "Perfect" option in the notebook).
 *
 * The floor is still computed and reported as `lowerBound` either way. It is
 * not re-checked: a route replayed to completion cannot take fewer moves
 * than the floor, because every move cuts at most one level, so such a check
 * could never fail.
 */
import { optimalLowerBound } from './engine/board.js';
import { replay } from './engine/replay.js';
import { pathToDirections, type Direction } from './engine/step.js';
import type { Cell, Level } from './level.js';

export interface ValidatableLevel {
  level: Level;
  /** Every tile the player stands on, start first (and/or directions). */
  solution: { cells?: readonly Cell[]; directions?: readonly Direction[] };
  /** Stored move count. */
  moves: number;
  /**
   * Stored optimal move count - the fewest moves anyone can finish this board
   * in. For a generated level that is the theoretical floor, reached by
   * construction. For a hand-authored board it is carried from an external
   * solver, and this module checks it equals the stored route's length: the
   * route we ship IS the best one, so a mismatch means the number was never
   * proven (or the route is not the one it was proven for).
   *
   * Absent means no claim was made, which is different from a wrong claim -
   * the check is skipped rather than failed.
   */
  optimalMoves?: number;
}

export interface ValidateOptions {
  /**
   * Whether to require a route with no wasted step that lands exactly on the
   * theoretical floor. True for a level built from its own route (the
   * default, so an unaudited caller gets the strict rule); false for a board
   * drawn by hand, whose silhouette may admit no such route.
   */
  perfect: boolean;
}

export interface ValidationResult {
  valid: boolean;
  issues: string[];
  moves: number;
  lowerBound: number;
}

/**
 * Validate a level and its stored solution.
 *
 * `opts` is omitted for a level built from its own route, which is the strict
 * default. Pass `{ perfect: false }` for a hand-authored board.
 */
export function validateLevel(lv: ValidatableLevel, opts?: ValidateOptions): ValidationResult {
  const issues: string[] = [];
  const { level } = lv;
  const lb = optimalLowerBound(level);
  const perfect = opts?.perfect ?? true;

  // Resolve the solution to directions, checking route shape on the way.
  let directions: readonly Direction[] | null = lv.solution.directions ?? null;
  const cells = lv.solution.cells;
  if (cells !== undefined) {
    if (
      cells.length === 0 ||
      cells[0]!.row !== level.start.row ||
      cells[0]!.col !== level.start.col
    ) {
      issues.push('route does not start on the start cell');
    }
    try {
      const fromCells = pathToDirections(cells);
      if (directions !== null && directions.join('') !== fromCells.join('')) {
        issues.push('stored directions disagree with the stored cell path');
      }
      directions ??= fromCells;
    } catch {
      issues.push('a step is not a single orthogonal move');
    }
  }
  if (directions === null) {
    issues.push('no usable solution to replay');
    return { valid: false, issues, moves: lv.moves, lowerBound: lb };
  }

  if (level.grid[level.start.row]?.[level.start.col] !== 'Mowed') {
    issues.push('starting tile is not mowed');
  }

  // Fences must separate two walkable tiles; against a rock they do nothing.
  for (const [a, b] of level.fences) {
    if (level.grid[a.row]?.[a.col] === 'Rock' || level.grid[b.row]?.[b.col] === 'Rock') {
      issues.push('a fence is placed against a rock');
      break;
    }
  }

  // The engine judges bounds, rocks, fences, wasted steps, and completion.
  const result = replay(level, directions);
  if (!result.legal) issues.push(`illegal move: ${result.illegalReason ?? 'unknown'}`);
  if (!result.complete) issues.push('board is not fully mowed at the end');
  if (perfect && result.wasted > 0) {
    issues.push(`${result.wasted} wasted step(s): not a perfect run`);
  }

  if (lv.moves !== directions.length) {
    issues.push('stored move count disagrees with the route');
  }
  if (perfect && lv.moves !== lb) issues.push('move count is above the theoretical minimum');
  // Compared against the route, not the floor: on an imperfect board the
  // optimum sits above the floor, and the route we ship is the proven-best
  // one. A mismatch is an unproven number, not an imperfect board.
  if (lv.optimalMoves !== undefined && lv.optimalMoves !== directions.length) {
    issues.push('stored optimal move count is not the length of the stored route');
  }

  return { valid: issues.length === 0, issues, moves: lv.moves, lowerBound: lb };
}
