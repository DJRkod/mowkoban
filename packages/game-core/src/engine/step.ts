/** Single-step legality and application. */
import type { Cell, Level } from '../level.js';
import { fenceSet, isFenced, mowTile, type BoardState } from './board.js';

/**
 * Moves are represented as directions: 'U' | 'D' | 'L' | 'R'.
 * 'U' decreases the row (towards the top of the board), 'D' increases it,
 * 'L' decreases the column, 'R' increases it. A full solution is simply a
 * `Direction[]` (compact, and every entry is orthogonal by construction).
 * Use `directionsToPath` / `pathToDirections` to convert to and from an
 * explicit cell path that starts on the start cell.
 */
export type Direction = 'U' | 'D' | 'L' | 'R';

export type IllegalReason =
  | 'invalid direction'
  | 'leaves the board'
  | 'enters a rock'
  | 'crosses a fence';

const DELTAS: Record<Direction, { dr: number; dc: number }> = {
  U: { dr: -1, dc: 0 },
  D: { dr: 1, dc: 0 },
  L: { dr: 0, dc: -1 },
  R: { dr: 0, dc: 1 },
};

export function isDirection(value: unknown): value is Direction {
  return value === 'U' || value === 'D' || value === 'L' || value === 'R';
}

export type StepCheck =
  | { legal: true; to: Cell }
  | { legal: false; reason: IllegalReason };

/**
 * Check one step from `from` without applying it. A step is illegal if the
 * direction token is invalid, it leaves the board, enters a Rock tile, or
 * crosses a fenced edge. `fences` should come from `fenceSet(level)` when
 * checking many steps; it is derived from the level if omitted.
 */
export function checkStep(
  level: Level,
  from: Cell,
  direction: Direction,
  fences: ReadonlySet<string> = fenceSet(level),
): StepCheck {
  if (!isDirection(direction)) return { legal: false, reason: 'invalid direction' };
  const delta = DELTAS[direction];
  const to: Cell = { row: from.row + delta.dr, col: from.col + delta.dc };
  const { rows, cols } = level.size;
  if (to.row < 0 || to.row >= rows || to.col < 0 || to.col >= cols) {
    return { legal: false, reason: 'leaves the board' };
  }
  if (level.grid[to.row]![to.col] === 'Rock') {
    return { legal: false, reason: 'enters a rock' };
  }
  if (isFenced(fences, from, to)) {
    return { legal: false, reason: 'crosses a fence' };
  }
  return { legal: true, to };
}

export type MoveResult =
  | {
      legal: true;
      state: BoardState;
      /** True when the destination tile was already Mowed (a wasted move). */
      wasted: boolean;
    }
  | { legal: false; reason: IllegalReason; state?: undefined };

/**
 * Apply one move to a board state, returning a new state (the input is not
 * mutated). Rock/fence/bounds legality is judged against the level; the
 * mowing transition is applied to the destination tile of `state.grid`.
 */
export function applyMove(
  level: Level,
  state: BoardState,
  direction: Direction,
  fences?: ReadonlySet<string>,
): MoveResult {
  const check = checkStep(level, state.player, direction, fences);
  if (!check.legal) return { legal: false, reason: check.reason };
  const { to } = check;
  const tile = state.grid[to.row]![to.col]!;
  const grid = state.grid.map((row, r) =>
    r === to.row ? row.map((t, c) => (c === to.col ? mowTile(t) : t)) : row,
  );
  return { legal: true, state: { grid, player: to }, wasted: tile === 'Mowed' };
}

/** Expand directions into the explicit cell path, starting at `start`. */
export function directionsToPath(start: Cell, directions: readonly Direction[]): Cell[] {
  const path: Cell[] = [{ row: start.row, col: start.col }];
  for (const d of directions) {
    const delta = DELTAS[d];
    const prev = path[path.length - 1]!;
    path.push({ row: prev.row + delta.dr, col: prev.col + delta.dc });
  }
  return path;
}

/**
 * Collapse an explicit cell path (start cell first) back into directions.
 * Throws if two consecutive cells are not a single orthogonal step apart.
 */
export function pathToDirections(path: readonly Cell[]): Direction[] {
  const directions: Direction[] = [];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    const dr = b.row - a.row;
    const dc = b.col - a.col;
    if (dr === -1 && dc === 0) directions.push('U');
    else if (dr === 1 && dc === 0) directions.push('D');
    else if (dr === 0 && dc === -1) directions.push('L');
    else if (dr === 0 && dc === 1) directions.push('R');
    else throw new Error(`path step ${i} is not a single orthogonal move`);
  }
  return directions;
}
