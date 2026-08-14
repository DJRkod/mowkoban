/**
 * Level validation: the port of `MowValidateLevel` from the Wolfram
 * prototype (Algorithm/Mowkoban.nb).
 *
 * Replays the stored solution against the stored level - it checks a route
 * we already have, it never searches for one. The movement and mowing rules
 * are not duplicated here: the engine's `replay` judges bounds, rocks,
 * fences, wasted steps, and completion. This module adds the checks replay
 * does not cover: the route starts on the start cell, the start tile is
 * mowed, no fence is placed against a rock, and the stored move counts
 * agree with the route and land exactly on the theoretical minimum
 * (grass + 2 * tallGrass).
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
  /** Stored optimal move count. */
  optimalMoves?: number;
}

export interface ValidationResult {
  valid: boolean;
  issues: string[];
  moves: number;
  lowerBound: number;
}

/** Validate a generated level and its stored solution. */
export function validateLevel(lv: ValidatableLevel): ValidationResult {
  const issues: string[] = [];
  const { level } = lv;
  const lb = optimalLowerBound(level);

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
  if (result.wasted > 0) issues.push(`${result.wasted} wasted step(s): not a perfect run`);

  if (lv.moves !== directions.length) {
    issues.push('stored move count disagrees with the route');
  }
  if (lv.moves !== lb) issues.push('move count is above the theoretical minimum');
  if (lv.optimalMoves !== undefined && lv.optimalMoves !== lb) {
    issues.push('stored optimal move count disagrees with grass + 2 * tallGrass');
  }

  return { valid: issues.length === 0, issues, moves: lv.moves, lowerBound: lb };
}
