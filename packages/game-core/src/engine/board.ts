/** Board state, mowing transitions, and completion detection. */
import { canonicalFence, type Cell, type Fence, type Level, type TileState } from '../level.js';

/** A snapshot of an in-progress game: tile states plus the player position. */
export interface BoardState {
  grid: TileState[][];
  player: Cell;
}

/** Fresh state for a level: the stored grid with the player on the start cell. */
export function createBoardState(level: Level): BoardState {
  return {
    grid: level.grid.map((row) => [...row]),
    player: { row: level.start.row, col: level.start.col },
  };
}

/**
 * Stepping on a tile lowers it one step: TallGrass -> Grass -> Mowed.
 * Mowed stays Mowed (a legal but wasted move); Rock is never stepped on.
 */
export function mowTile(tile: TileState): TileState {
  switch (tile) {
    case 'TallGrass':
      return 'Grass';
    case 'Grass':
      return 'Mowed';
    default:
      return tile;
  }
}

/** The board is complete when no Grass or TallGrass remains. */
export function isComplete(grid: readonly (readonly TileState[])[]): boolean {
  return grid.every((row) => row.every((t) => t !== 'Grass' && t !== 'TallGrass'));
}

/**
 * Theoretical minimum number of moves for a level:
 * grassCount + 2 * tallGrassCount (standing on the start tile is not a move).
 */
export function optimalLowerBound(level: Level): number {
  let lb = 0;
  for (const row of level.grid) {
    for (const t of row) {
      if (t === 'Grass') lb += 1;
      else if (t === 'TallGrass') lb += 2;
    }
  }
  return lb;
}

function fenceKey(fence: Fence): string {
  const [a, b] = canonicalFence(fence);
  return `${a.row},${a.col}|${b.row},${b.col}`;
}

/** O(1)-lookup set of a level's fenced edges. */
export function fenceSet(level: Level): ReadonlySet<string> {
  return new Set(level.fences.map(fenceKey));
}

/** Whether the edge between two adjacent cells is fenced. */
export function isFenced(fences: ReadonlySet<string>, a: Cell, b: Cell): boolean {
  return fences.has(fenceKey([a, b]));
}
