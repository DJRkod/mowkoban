/**
 * The walkable graph a solve runs on: the port of the board preparation
 * `MowSolveLevel` does before handing off to `mowSolveCore`
 * (Algorithm/Mowkoban 2.0.nb).
 *
 * A level is turned into a flat node list -- one node per walkable tile, Rocks
 * excluded -- with 4-neighbour adjacency that already accounts for bounds,
 * rocks and fences. The search then works entirely in node indices and never
 * consults the `Level` again, which is what keeps its inner loop to integer
 * array reads.
 *
 * Neighbour order is up, down, left, right, matching both `mowNeighbors` in
 * the notebook and `DELTAS` in the engine's `step`. That order is not
 * cosmetic: it breaks ties in the search's candidate ordering, so changing it
 * changes which of several equally-short optimal routes is returned. The move
 * COUNT is unaffected -- that is a property of the board -- but a stored route
 * would churn, so the order is pinned deliberately.
 */
import type { Cell, Level } from '../level.js';
import { fenceSet, isFenced } from '../engine/board.js';

/** No neighbour in this slot (off-board, a rock, or across a fence). */
export const NO_NODE = -1;

export interface SolveGraph {
  /** Number of walkable tiles. Node indices run `0 .. nodeCount - 1`. */
  nodeCount: number;
  /** `adjacency[node * 4 + k]` for k in 0..3 (up, down, left, right), or `NO_NODE`. */
  adjacency: Int32Array;
  /**
   * Cuts each tile still needs: 1 for Grass, 2 for TallGrass, 0 otherwise.
   * This is the vector whose total is the theoretical floor.
   */
  need: Int32Array;
  /** `(row + col) & 1` per node -- every move flips it. Drives the parity bound. */
  color: Int32Array;
  /** Node index of the level's start cell. */
  start: number;
  /** Board cell for each node, for turning a route back into directions. */
  cells: Cell[];
  /** Total of `need`: `grass + 2 * tallGrass`, the floor on any route's length. */
  totalNeed: number;
}

/**
 * Build the solve graph for a level.
 *
 * Throws when the start cell is a Rock, which is not a solvable board rather
 * than a hard one -- the search would otherwise report "no route" for what is
 * really a malformed level.
 */
export function buildSolveGraph(level: Level): SolveGraph {
  const { rows, cols } = level.size;
  const fences = fenceSet(level);

  // Rocks are not nodes at all, so `index` is sparse over the grid.
  const index: Int32Array = new Int32Array(rows * cols).fill(NO_NODE);
  const cells: Cell[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (level.grid[row]![col] === 'Rock') continue;
      index[row * cols + col] = cells.length;
      cells.push({ row, col });
    }
  }

  const nodeCount = cells.length;
  const adjacency = new Int32Array(nodeCount * 4).fill(NO_NODE);
  const need = new Int32Array(nodeCount);
  const color = new Int32Array(nodeCount);
  let totalNeed = 0;

  // Up, down, left, right -- see the note on tie-breaking above.
  const deltas = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ] as const;

  for (let node = 0; node < nodeCount; node++) {
    const cell = cells[node]!;
    const tile = level.grid[cell.row]![cell.col];
    const cuts = tile === 'Grass' ? 1 : tile === 'TallGrass' ? 2 : 0;
    need[node] = cuts;
    totalNeed += cuts;
    color[node] = (cell.row + cell.col) & 1;

    for (let k = 0; k < 4; k++) {
      const [dr, dc] = deltas[k]!;
      const row = cell.row + dr;
      const col = cell.col + dc;
      if (row < 0 || row >= rows || col < 0 || col >= cols) continue;
      const neighbour = index[row * cols + col]!;
      if (neighbour === NO_NODE) continue; // a rock
      if (isFenced(fences, cell, { row, col })) continue;
      adjacency[node * 4 + k] = neighbour;
    }
  }

  const start = index[level.start.row * cols + level.start.col]!;
  if (start === NO_NODE) {
    throw new Error('start cell is a rock: the level is malformed, not merely hard');
  }

  return { nodeCount, adjacency, need, color, start, cells, totalNeed };
}
