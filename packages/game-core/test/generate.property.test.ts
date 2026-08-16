import { describe, expect, it } from 'vitest';

import { fenceSet, isFenced, type Cell } from '../src/engine/index.js';
import {
  BoardTooSmallError,
  generateLevel,
  Prng,
  validateLevel,
  type GeneratedLevel,
} from '../src/generate/index.js';
import { canonicalSerialize } from '../src/level.js';

/**
 * Property suite for the generator port (U3). All randomness is seeded from
 * a fixed parameter stream, so the suite is deterministic run to run.
 */

interface Params {
  rows: number;
  cols: number;
  d: number;
  t: number;
  seed: number;
}

/** 500 deterministic parameter draws: rows/cols 5-12, d 0.4-1.0, t 0-16. */
function paramStream(count: number): Params[] {
  const rng = new Prng(0xc0ffee);
  const out: Params[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      rows: rng.int(5, 12),
      cols: rng.int(5, 12),
      d: 0.4 + 0.6 * rng.real(),
      t: rng.int(0, 16),
      seed: rng.uint32(),
    });
  }
  return out;
}

function countTiles(gl: GeneratedLevel): { grass: number; tall: number; playable: number } {
  let grass = 0;
  let tall = 0;
  let playable = 0;
  for (const row of gl.level.grid) {
    for (const tile of row) {
      if (tile === 'Grass') grass++;
      if (tile === 'TallGrass') tall++;
      if (tile !== 'Rock') playable++;
    }
  }
  return { grass, tall, playable };
}

/** BFS over non-rock tiles from the start, honoring fences. */
function reachableCount(gl: GeneratedLevel): number {
  const { rows, cols } = gl.level.size;
  const fences = fenceSet(gl.level);
  const seen = new Set<number>();
  const key = (c: Cell) => c.row * cols + c.col;
  const queue: Cell[] = [gl.level.start];
  seen.add(key(gl.level.start));
  while (queue.length > 0) {
    const cur = queue.pop()!;
    const nbrs: Cell[] = [
      { row: cur.row - 1, col: cur.col },
      { row: cur.row + 1, col: cur.col },
      { row: cur.row, col: cur.col - 1 },
      { row: cur.row, col: cur.col + 1 },
    ];
    for (const nb of nbrs) {
      if (nb.row < 0 || nb.row >= rows || nb.col < 0 || nb.col >= cols) continue;
      if (gl.level.grid[nb.row]![nb.col] === 'Rock') continue;
      if (isFenced(fences, cur, nb)) continue;
      const k = key(nb);
      if (seen.has(k)) continue;
      seen.add(k);
      queue.push(nb);
    }
  }
  return seen.size;
}

/* 500 levels now include 11x11/12x12 boards (weekday size ramp), which puts
 * the suite near vitest's 5s default on slow CI runners — it flaked once on
 * a merge-commit run. 30s bounds runaway hangs without borderline flakes. */
const PROPERTY_TIMEOUT_MS = 30_000;

describe('generator property suite (500 seeded random levels)', () => {
  const cases = paramStream(500);

  it('every level validates: solution replays perfectly at the optimal bound', () => {
    for (const p of cases) {
      const gl = generateLevel(p.rows, p.cols, p.d, p.t, { seed: p.seed });
      const v = validateLevel(gl);
      expect(v.issues, `params ${JSON.stringify(p)}`).toEqual([]);
      expect(v.valid).toBe(true);
      const { grass, tall } = countTiles(gl);
      expect(gl.moves, `moves for ${JSON.stringify(p)}`).toBe(grass + 2 * tall);
      expect(gl.optimalMoves).toBe(grass + 2 * tall);
      expect(gl.solution.directions.length).toBe(gl.moves);
    }
  }, PROPERTY_TIMEOUT_MS);

  it('the playable region of every level is fully connected (fences honored)', () => {
    for (const p of cases) {
      const gl = generateLevel(p.rows, p.cols, p.d, p.t, { seed: p.seed });
      const { playable } = countTiles(gl);
      expect(reachableCount(gl), `connectivity for ${JSON.stringify(p)}`).toBe(playable);
    }
  }, PROPERTY_TIMEOUT_MS);
});

describe('determinism', () => {
  it('same seed and args give a byte-identical level and signature', () => {
    for (const seed of [1, 42, 0xdeadbeef]) {
      const a = generateLevel(9, 7, 0.8, 4, { seed });
      const b = generateLevel(9, 7, 0.8, 4, { seed });
      expect(canonicalSerialize(a.level)).toBe(canonicalSerialize(b.level));
      expect(a.signature).toBe(b.signature);
      expect(a.solution.directions).toEqual(b.solution.directions);
      expect(a.seed).toBe(seed);
    }
  });

  it('different seeds are dedupable: 200 distinct seeds, no duplicate signatures', () => {
    const signatures = new Map<string, number>();
    for (let seed = 1; seed <= 200; seed++) {
      const gl = generateLevel(9, 9, 0.8, 4, { seed });
      expect(signatures.has(gl.signature), `seed ${seed} collides with ${signatures.get(gl.signature)}`).toBe(false);
      signatures.set(gl.signature, seed);
    }
    // An intentionally duplicated seed IS caught by the same dedup check.
    const dup = generateLevel(9, 9, 0.8, 4, { seed: 100 });
    expect(signatures.has(dup.signature)).toBe(true);
    expect(signatures.get(dup.signature)).toBe(100);
  });
});

describe('input validation', () => {
  it('rejects boards smaller than 3x3 with a typed error', () => {
    expect(() => generateLevel(2, 5)).toThrow(BoardTooSmallError);
    expect(() => generateLevel(5, 2)).toThrow(BoardTooSmallError);
    expect(() => generateLevel(2, 2)).toThrow(BoardTooSmallError);
    expect(() => generateLevel(3, 3)).not.toThrow();
  });

  it('rejects out-of-range densities', () => {
    expect(() => generateLevel(5, 5, 0)).toThrow();
    expect(() => generateLevel(5, 5, 1.5)).toThrow();
  });
});

describe('tall-grass targeting', () => {
  it('hits the requested tall-grass count exactly in comfortable cases (9x9 d=0.8 t=4)', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const gl = generateLevel(9, 9, 0.8, 4, { seed });
      expect(countTiles(gl).tall, `seed ${seed}`).toBe(4);
    }
  });

  it('t=0 produces no tall grass', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const gl = generateLevel(8, 8, 0.85, 0, { seed });
      expect(countTiles(gl).tall).toBe(0);
    }
  });
});
