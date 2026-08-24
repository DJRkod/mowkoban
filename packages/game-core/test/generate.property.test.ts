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

/**
 * The four density/tall-grass recipes the daily bank generates from
 * (`services/pipeline/src/generate.ts`), across the eleven banked square
 * sizes. This is the exact population the density assertions below are
 * calibrated against — not a random sweep.
 */
const BANK_RECIPES: readonly { d: number; t: number }[] = [
  { d: 0.85, t: 2 },
  { d: 0.7, t: 4 },
  { d: 0.9, t: 6 },
  { d: 0.75, t: 8 },
];
const BANK_SIZES: readonly number[] = Array.from({ length: 11 }, (_, i) => i + 6);
const DENSITY_SEEDS = 12;

/** Mowable tiles on the finished board: grass plus tall grass, start tile excluded. */
function mowableCount(gl: GeneratedLevel): number {
  const { grass, tall } = countTiles(gl);
  return grass + tall;
}

/** What the generator was asked for, in whole tiles. */
function requestedTiles(size: number, d: number): number {
  return Math.round(d * size * size);
}

/**
 * `d` is the fraction of the FINISHED board that is mowable — counted after
 * the tile the player starts on is turned to Mowed. Nothing asserted this
 * until now, which is why a deterministic every-board shortfall survived
 * three years: the sibling `t` parameter has an exactness test above, `d`
 * had none.
 *
 * Mutation that kills these tests: drop the `+ 1` from `target` in
 * `src/generate/generate.ts`. Run 2026-08-23 — mean signed error goes to
 * -1.542 tiles over 528 boards, and exactly three tests fail, all of them
 * in this block. The rest of the repo stays green: pipeline 44/44, api
 * 216/216, web 243/243, and the other 43 tests in this package. So these
 * are the only guards in the repo standing between the generator and a
 * silent density drift.
 */
describe('density targeting', () => {
  it('lands unbiased against the requested tile count across the bank recipes', () => {
    const errors: number[] = [];
    for (const { d, t } of BANK_RECIPES) {
      for (const size of BANK_SIZES) {
        const asked = requestedTiles(size, d);
        for (let seed = 1; seed <= DENSITY_SEEDS; seed++) {
          errors.push(mowableCount(generateLevel(size, size, d, t, { seed })) - asked);
        }
      }
    }
    const mean = errors.reduce((a, b) => a + b, 0) / errors.length;
    expect(
      Math.abs(mean),
      `mean signed error ${mean.toFixed(3)} tiles over ${errors.length} boards`,
    ).toBeLessThanOrEqual(0.5);
  }, PROPERTY_TIMEOUT_MS);

  it('no single size-and-recipe combination drifts past the convergence tolerance', () => {
    for (const { d, t } of BANK_RECIPES) {
      for (const size of BANK_SIZES) {
        const asked = requestedTiles(size, d);
        // The generator accepts any attempt within 1% of board area
        // (src/generate/generate.ts:141) and keeps its closest of three, so
        // a combination may sit up to that tolerance off, plus one tile of
        // rounding. Beyond that is a convergence regression the population
        // mean above would average away.
        const bound = Math.max(1, Math.round(0.01 * size * size)) + 1;
        let total = 0;
        for (let seed = 1; seed <= DENSITY_SEEDS; seed++) {
          total += mowableCount(generateLevel(size, size, d, t, { seed })) - asked;
        }
        const mean = total / DENSITY_SEEDS;
        expect(Math.abs(mean), `${size}x${size} d=${d} mean error ${mean.toFixed(2)}`).toBeLessThanOrEqual(bound);
      }
    }
  }, PROPERTY_TIMEOUT_MS);

  it('centres on the requested count where the board cannot represent the request exactly', () => {
    // 85% of 36 is 30.6, which rounds to 31 mowable tiles. The smallest
    // board is the hardest case: one tile is 2.8% of it, and splicing a
    // loop adds tiles two at a time, so the reachable counts near the
    // target are 29 / 31 / 33 - 30 and 32 do not occur at all. The right
    // property is therefore distributional, not per-board (see KTD3): the
    // requested count is where boards land, and the misses sit one loop
    // either side. Measured over 200 seeds: 29 x20, 31 x178, 33 x2,
    // mean 30.82. The pre-fix generator averaged 29.97 and never centred.
    const asked = requestedTiles(6, 0.85);
    const counts: number[] = [];
    for (let seed = 1; seed <= 60; seed++) {
      counts.push(mowableCount(generateLevel(6, 6, 0.85, 2, { seed })));
    }
    const onTarget = counts.filter((c) => c === asked).length;
    expect(onTarget / counts.length, `${onTarget}/${counts.length} boards hit ${asked} exactly`).toBeGreaterThan(0.75);

    const mean = counts.reduce((a, b) => a + b, 0) / counts.length;
    expect(Math.abs(mean - asked), `mean ${mean.toFixed(2)} vs asked ${asked}`).toBeLessThanOrEqual(0.5);

    // A miss is one spliced loop off, never a systematic drift downward.
    for (const [i, c] of counts.entries()) {
      expect(Math.abs(c - asked), `seed ${i + 1} landed on ${c}`).toBeLessThanOrEqual(2);
    }
  });

  it('at d=1.0 falls exactly one tile short, because the player has to stand somewhere', () => {
    // Not a defect and not fixable: the start tile is always Mowed, so a
    // board can never be 100% mowable. Pinned so a future sweep that runs
    // up to d=1.0 reads this as the boundary rather than as this bug.
    for (const size of [6, 9, 12]) {
      const gl = generateLevel(size, size, 1, 0, { seed: 7 });
      expect(mowableCount(gl), `${size}x${size} at d=1.0`).toBe(size * size - 1);
    }
  });
});
