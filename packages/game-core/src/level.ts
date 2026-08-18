/**
 * Level model for Mowkoban.
 *
 * A board is `rows` x `cols` tiles; indices are 0-based with row 0 at the
 * top, so the player's start is `{ row: 0, col: 0 }` (the prototype's
 * top-left `{1, 1}`). Fences sit on the edge between two orthogonally
 * adjacent tiles and are stored as a pair of those two cells.
 */

/** Every state a tile can be in. The type is derived from this list so the
 * two cannot drift, and so callers that must handle each state exhaustively
 * (the board's art mapping, the tutorial legend) can iterate it at runtime. */
export const TILE_STATES = ['Rock', 'Mowed', 'Grass', 'TallGrass'] as const;

export type TileState = (typeof TILE_STATES)[number];

export interface Cell {
  row: number;
  col: number;
}

/** A fence occupies the edge between two orthogonally adjacent cells. */
export type Fence = [Cell, Cell];

export interface Level {
  size: { rows: number; cols: number };
  /** `grid[row][col]`, row 0 at the top. */
  grid: TileState[][];
  /** The player's starting cell; it starts out Mowed. */
  start: Cell;
  fences: Fence[];
}

function compareCells(a: Cell, b: Cell): number {
  return a.row - b.row || a.col - b.col;
}

/** Sort the two cells of a fence pair into canonical order. */
export function canonicalFence(fence: Fence): Fence {
  const [a, b] = fence;
  return compareCells(a, b) <= 0 ? [a, b] : [b, a];
}

/**
 * Fences in canonical form: each pair's cells sorted, then the pair list
 * sorted, with exact duplicates removed.
 */
export function canonicalFences(fences: readonly Fence[]): Fence[] {
  const sorted = fences
    .map(canonicalFence)
    .sort((x, y) => compareCells(x[0], y[0]) || compareCells(x[1], y[1]));
  return sorted.filter(
    (f, i) =>
      i === 0 ||
      compareCells(f[0], sorted[i - 1]![0]) !== 0 ||
      compareCells(f[1], sorted[i - 1]![1]) !== 0,
  );
}

/**
 * Deterministic JSON serialization of a level: fixed key order, cells as
 * `[row, col]` pairs, and fences sorted canonically. Two levels with the
 * same board and the same fence set serialize to the same bytes, whatever
 * order their fences were listed in.
 */
export function canonicalSerialize(level: Level): string {
  return JSON.stringify({
    size: [level.size.rows, level.size.cols],
    grid: level.grid,
    start: [level.start.row, level.start.col],
    fences: canonicalFences(level.fences).map(([a, b]) => [
      [a.row, a.col],
      [b.row, b.col],
    ]),
  });
}
