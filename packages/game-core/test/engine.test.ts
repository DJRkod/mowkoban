import { describe, expect, it } from 'vitest';

import {
  applyMove,
  canonicalSerialize,
  createBoardState,
  directionsToPath,
  isComplete,
  mowTile,
  optimalLowerBound,
  pathToDirections,
  replay,
  type Direction,
  type Level,
} from '../src/index.js';
import { levelSignature } from '../src/signature.js';

/**
 * 3x3 reference level (0-based rows/cols, row 0 is the top):
 *
 *   Mowed     Grass  Grass
 *   TallGrass Grass  Grass
 *   Grass     Grass  Grass
 *
 * One fence between (0,1) and (1,1).
 * Lower bound: 7 grass + 2 * 1 tall grass = 9 moves.
 * Optimal solution: D D U R D R U U L
 */
function referenceLevel(): Level {
  return {
    size: { rows: 3, cols: 3 },
    grid: [
      ['Mowed', 'Grass', 'Grass'],
      ['TallGrass', 'Grass', 'Grass'],
      ['Grass', 'Grass', 'Grass'],
    ],
    start: { row: 0, col: 0 },
    fences: [
      [
        { row: 0, col: 1 },
        { row: 1, col: 1 },
      ],
    ],
  };
}

const solution: Direction[] = ['D', 'D', 'U', 'R', 'D', 'R', 'U', 'U', 'L'];

describe('replay: happy path', () => {
  it('replays the optimal solution of the reference level to completion', () => {
    const result = replay(referenceLevel(), solution);
    expect(result).toEqual({
      legal: true,
      moves: 9,
      wasted: 0,
      complete: true,
    });
  });

  it('matches the optimal lower bound grass + 2 * tallGrass', () => {
    expect(optimalLowerBound(referenceLevel())).toBe(9);
  });
});

describe('replay: wasted moves (AE4)', () => {
  it('stepping onto an already-mowed tile is legal, mows nothing, counts as a wasted move', () => {
    const level: Level = {
      size: { rows: 1, cols: 2 },
      grid: [['Mowed', 'Grass']],
      start: { row: 0, col: 0 },
      fences: [],
    };
    // R mows the only grass; L and R then walk on mowed tiles.
    const result = replay(level, ['R', 'L', 'R']);
    expect(result.legal).toBe(true);
    expect(result.moves).toBe(3);
    expect(result.wasted).toBe(2);
    expect(result.complete).toBe(true);
  });
});

describe('replay: illegal moves', () => {
  const rockLevel: Level = {
    size: { rows: 2, cols: 2 },
    grid: [
      ['Mowed', 'Rock'],
      ['Grass', 'Grass'],
    ],
    start: { row: 0, col: 0 },
    fences: [],
  };

  it('rejects a move into a rock', () => {
    const result = replay(rockLevel, ['R']);
    expect(result.legal).toBe(false);
    expect(result.illegalReason).toContain('rock');
    expect(result.moves).toBe(0);
    expect(result.complete).toBe(false);
  });

  it('rejects a move off the board', () => {
    const result = replay(rockLevel, ['U']);
    expect(result.legal).toBe(false);
    expect(result.illegalReason).toContain('board');
  });

  it('rejects a move across a fence', () => {
    const result = replay(referenceLevel(), ['R', 'D']);
    expect(result.legal).toBe(false);
    expect(result.illegalReason).toContain('fence');
    expect(result.moves).toBe(1);
  });

  it('rejects an invalid direction token', () => {
    const result = replay(rockLevel, ['X' as Direction]);
    expect(result.legal).toBe(false);
    expect(result.illegalReason).toContain('direction');
  });

  it('gives each failure mode a distinct reason', () => {
    const reasons = [
      replay(rockLevel, ['R']).illegalReason,
      replay(rockLevel, ['U']).illegalReason,
      replay(referenceLevel(), ['R', 'D']).illegalReason,
      replay(rockLevel, ['X' as Direction]).illegalReason,
    ];
    expect(new Set(reasons).size).toBe(4);
  });
});

describe('completion timing', () => {
  it('is complete exactly when the last grass tile is mowed, not before', () => {
    const level: Level = {
      size: { rows: 1, cols: 3 },
      grid: [['Mowed', 'Grass', 'Grass']],
      start: { row: 0, col: 0 },
      fences: [],
    };
    expect(replay(level, ['R']).complete).toBe(false);
    expect(replay(level, ['R', 'R']).complete).toBe(true);
  });

  it('tall grass needs two visits before it counts as mowed', () => {
    const level: Level = {
      size: { rows: 1, cols: 2 },
      grid: [['Mowed', 'TallGrass']],
      start: { row: 0, col: 0 },
      fences: [],
    };
    expect(replay(level, ['R']).complete).toBe(false);
    const done = replay(level, ['R', 'L', 'R']);
    expect(done.complete).toBe(true);
    expect(done.wasted).toBe(1); // the L back onto the mowed start
  });
});

describe('stepwise engine primitives', () => {
  it('mowTile lowers one step and leaves Mowed and Rock unchanged', () => {
    expect(mowTile('TallGrass')).toBe('Grass');
    expect(mowTile('Grass')).toBe('Mowed');
    expect(mowTile('Mowed')).toBe('Mowed');
    expect(mowTile('Rock')).toBe('Rock');
  });

  it('applyMove is pure: the input state is not mutated', () => {
    const level = referenceLevel();
    const state = createBoardState(level);
    const next = applyMove(level, state, 'D');
    expect(next.legal).toBe(true);
    expect(state.grid[1]?.[0]).toBe('TallGrass');
    expect(next.state?.grid[1]?.[0]).toBe('Grass');
    expect(next.state?.player).toEqual({ row: 1, col: 0 });
    expect(isComplete(state.grid)).toBe(false);
  });
});

describe('direction helpers', () => {
  it('directionsToPath and pathToDirections round-trip', () => {
    const path = directionsToPath({ row: 0, col: 0 }, solution);
    expect(path[0]).toEqual({ row: 0, col: 0 });
    expect(path).toHaveLength(10);
    expect(pathToDirections(path)).toEqual(solution);
  });
});

describe('canonical serialization and signature', () => {
  it('is byte-stable across runs and fence-order permutations', () => {
    const a = referenceLevel();
    const b: Level = {
      ...referenceLevel(),
      fences: [
        // extra fence pair, listed reversed and out of order
        [
          { row: 2, col: 2 },
          { row: 1, col: 2 },
        ],
        [
          { row: 1, col: 1 },
          { row: 0, col: 1 },
        ],
      ],
    };
    const a2: Level = {
      ...referenceLevel(),
      fences: [
        [
          { row: 1, col: 1 },
          { row: 0, col: 1 },
        ],
      ],
    };
    expect(canonicalSerialize(a)).toBe(canonicalSerialize(a));
    expect(canonicalSerialize(a)).toBe(canonicalSerialize(a2));
    const bStraight: Level = {
      ...referenceLevel(),
      fences: [
        [
          { row: 0, col: 1 },
          { row: 1, col: 1 },
        ],
        [
          { row: 1, col: 2 },
          { row: 2, col: 2 },
        ],
      ],
    };
    expect(canonicalSerialize(b)).toBe(canonicalSerialize(bStraight));
    expect(canonicalSerialize(a)).not.toBe(canonicalSerialize(b));
  });

  it('levelSignature is stable and 64 hex chars', () => {
    const s1 = levelSignature(referenceLevel());
    const s2 = levelSignature(referenceLevel());
    expect(s1).toBe(s2);
    expect(s1).toMatch(/^[0-9a-f]{64}$/);
  });
});
