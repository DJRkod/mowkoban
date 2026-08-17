import { describe, expect, it } from 'vitest';

import type { Cell, Level } from '../src/level.js';
import {
  bucketForSize,
  bucketPopulation,
  computeMetrics,
  DEFAULT_WEIGHTS_V1,
  difficultyScore,
  sizeForDate,
  weekdayOfDate,
  type SizedScoredLevel,
} from '../src/difficulty/index.js';
import { generateLevel, Prng } from '../src/generate/index.js';

/**
 * Difficulty suite (U4): proxy metrics, data-driven scoring, and weekday
 * bucketing. All randomness is seeded, so the suite is deterministic.
 */

function cellPath(pairs: [number, number][]): Cell[] {
  return pairs.map(([row, col]) => ({ row, col }));
}

describe('proxy metrics on hand-built fixtures', () => {
  it('fixture A: fences, one tall-grass revisit, mixed branching', () => {
    // 3x3, no rocks, tall grass at (1,2), one fence between (0,0) and (1,0).
    const level: Level = {
      size: { rows: 3, cols: 3 },
      grid: [
        ['Mowed', 'Grass', 'Grass'],
        ['Grass', 'Grass', 'TallGrass'],
        ['Grass', 'Grass', 'Grass'],
      ],
      start: { row: 0, col: 0 },
      fences: [
        [
          { row: 0, col: 0 },
          { row: 1, col: 0 },
        ],
      ],
    };
    // 9-move route; (1,2) is stood on twice (it is tall grass).
    const route = cellPath([
      [0, 0],
      [0, 1],
      [0, 2],
      [1, 2],
      [1, 1],
      [1, 0],
      [2, 0],
      [2, 1],
      [2, 2],
      [1, 2],
    ]);
    const m = computeMetrics(level, route);
    expect(m.tallGrassCount).toBe(1);
    expect(m.fenceCount).toBe(1);
    expect(m.routeSelfCrossings).toBe(1);
    // Legal onward moves per origin cell (fence blocks (0,0)-(1,0)):
    // (0,0):1 (0,1):3 (0,2):2 (1,2):3 (1,1):4 (1,0):2 (2,0):2 (2,1):3 (2,2):2
    // Steps from cells with >= 3 legal moves: origins (0,1),(1,2),(1,1),(2,1)
    // = 4 of the 9 steps.
    expect(m.decisionPointDensity).toBeCloseTo(4 / 9, 12);
  });

  it('fixture B: a rock ring-walk with no fences, no tall grass, no choices', () => {
    // 3x3 with a rock in the center: the route is a forced ring.
    const level: Level = {
      size: { rows: 3, cols: 3 },
      grid: [
        ['Mowed', 'Grass', 'Grass'],
        ['Grass', 'Rock', 'Grass'],
        ['Grass', 'Grass', 'Grass'],
      ],
      start: { row: 0, col: 0 },
      fences: [],
    };
    const route = cellPath([
      [0, 0],
      [0, 1],
      [0, 2],
      [1, 2],
      [2, 2],
      [2, 1],
      [2, 0],
      [1, 0],
    ]);
    const m = computeMetrics(level, route);
    expect(m.tallGrassCount).toBe(0);
    expect(m.fenceCount).toBe(0);
    expect(m.routeSelfCrossings).toBe(0);
    // Every ring cell has exactly 2 legal onward moves, so no step starts
    // from a decision point.
    expect(m.decisionPointDensity).toBe(0);
  });

  it('metrics agree with the generator on a generated level', () => {
    const gl = generateLevel(7, 7, 0.8, 3, { seed: 12345 });
    const m = computeMetrics(gl.level, gl.solution.cells);
    expect(m.tallGrassCount).toBe(gl.counts.tallGrass);
    expect(m.fenceCount).toBe(gl.level.fences.length);
    // Each tall-grass tile is entered twice by construction, so the route
    // revisits at least that many tiles.
    expect(m.routeSelfCrossings).toBeGreaterThanOrEqual(gl.counts.tallGrass);
    expect(m.decisionPointDensity).toBeGreaterThanOrEqual(0);
    expect(m.decisionPointDensity).toBeLessThanOrEqual(1);
  });
});

/**
 * Deterministic population across the eleven square pool sizes
 * (6x6 Monday ... 11x11 Saturday, 12x12..16x16 Sundays by month ordinal),
 * with density/tall-grass variety.
 */
function makePopulation(count: number): SizedScoredLevel[] {
  const rng = new Prng(0xbadd1ce);
  const out: SizedScoredLevel[] = [];
  for (let i = 0; i < count; i++) {
    const size = 6 + (i % 11);
    const d = 0.6 + 0.35 * rng.real();
    const t = rng.int(0, size);
    const gl = generateLevel(size, size, d, t, { seed: rng.uint32() });
    const score = difficultyScore(computeMetrics(gl.level, gl.solution.cells), DEFAULT_WEIGHTS_V1);
    out.push({ signature: gl.signature, score, rows: size, cols: size });
  }
  return out;
}

describe('bucketForSize', () => {
  it('maps square sizes 6..16 to buckets 0..10 (bucket = size - 6)', () => {
    for (let size = 6; size <= 16; size++) {
      expect(bucketForSize(size, size)).toBe(size - 6);
    }
  });

  it('rejects non-square boards and sizes outside 6..16', () => {
    expect(() => bucketForSize(6, 7)).toThrow();
    expect(() => bucketForSize(5, 5)).toThrow();
    expect(() => bucketForSize(17, 17)).toThrow();
    expect(() => bucketForSize(6.5, 6.5)).toThrow();
  });
});

describe('sizeForDate (monthly Sunday ramp)', () => {
  it('serves weekdays their fixed sizes: Monday 6x6 ... Saturday 11x11', () => {
    // 2026-08-31 is a Monday in a five-Sunday month — the Sunday arc resets
    // nothing about weekdays (AE4).
    expect(sizeForDate('2026-08-31')).toBe(6);
    expect(sizeForDate('2026-09-01')).toBe(7); // Tuesday
    expect(sizeForDate('2026-09-02')).toBe(8); // Wednesday
    expect(sizeForDate('2026-09-03')).toBe(9); // Thursday
    expect(sizeForDate('2026-09-04')).toBe(10); // Friday
    expect(sizeForDate('2026-09-05')).toBe(11); // Saturday
  });

  it('AE1: September 2026 (four Sundays) serves 12, 13, 14, 15 — no 16x16', () => {
    expect(sizeForDate('2026-09-06')).toBe(12);
    expect(sizeForDate('2026-09-13')).toBe(13);
    expect(sizeForDate('2026-09-20')).toBe(14);
    expect(sizeForDate('2026-09-27')).toBe(15);
  });

  it('AE2: November 2026 (five Sundays) serves 12..16, with 16x16 on the 29th', () => {
    expect(sizeForDate('2026-11-01')).toBe(12);
    expect(sizeForDate('2026-11-08')).toBe(13);
    expect(sizeForDate('2026-11-15')).toBe(14);
    expect(sizeForDate('2026-11-22')).toBe(15);
    expect(sizeForDate('2026-11-29')).toBe(16);
  });

  it('AE3: the August 2026 transition overrides formal ordinals', () => {
    // 4th and 5th Sundays of August 2026, deliberately below their formal
    // ordinal sizes (15/16) because the ramp starts mid-month.
    expect(sizeForDate('2026-08-23')).toBe(12);
    expect(sizeForDate('2026-08-30')).toBe(13);
  });

  it('month boundary: last Sunday of one month, first Sunday of the next', () => {
    expect(sizeForDate('2026-09-27')).toBe(15); // 4th Sunday of September
    expect(sizeForDate('2026-10-04')).toBe(12); // 1st Sunday of October
  });

  it('pre-ramp Sundays before the transition keep 12x12', () => {
    expect(sizeForDate('2026-08-16')).toBe(12); // beta Sunday
  });

  it('rejects invalid dates like weekdayOfDate does', () => {
    expect(() => sizeForDate('2026-13-01')).toThrow();
    expect(() => sizeForDate('not-a-date')).toThrow();
  });
});

describe('size bucketing of a generated population (KTD5 size ramp)', () => {
  const population = makePopulation(220);

  it('scores are finite and within [0, 1]', () => {
    for (const { score } of population) {
      expect(Number.isFinite(score)).toBe(true);
      expect(score).toBeGreaterThanOrEqual(0);
      expect(score).toBeLessThanOrEqual(1);
    }
  });

  it("assigns every level its size's bucket: 6x6 -> 0 ... 16x16 -> 10, all pools non-empty", () => {
    const assignments = bucketPopulation(population);
    expect(assignments).toHaveLength(population.length);

    const counts = new Array<number>(11).fill(0);
    for (const { item, bucket } of assignments) {
      expect(bucket).toBe(item.rows - 6);
      expect(bucket).toBe(bucketForSize(item.rows, item.cols));
      counts[bucket]! += 1;
    }
    for (const n of counts) expect(n).toBeGreaterThan(0);
  });

  it('orders assignments by bucket, then ascending score within each pool (easiest first)', () => {
    const assignments = bucketPopulation(population);
    for (let i = 1; i < assignments.length; i++) {
      const prev = assignments[i - 1]!;
      const curr = assignments[i]!;
      expect(curr.bucket).toBeGreaterThanOrEqual(prev.bucket);
      if (curr.bucket === prev.bucket) {
        expect(curr.item.score).toBeGreaterThanOrEqual(prev.item.score);
      }
    }
  });

  it('shuffled input order produces the identical assignment sequence', () => {
    const straight = bucketPopulation(population);
    const shuffled = [...population];
    const rng = new Prng(7);
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = rng.int(0, i);
      [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
    }
    const reshuffled = bucketPopulation(shuffled);

    expect(reshuffled.map((a) => a.item.signature)).toEqual(straight.map((a) => a.item.signature));
    expect(reshuffled.map((a) => a.bucket)).toEqual(straight.map((a) => a.bucket));
  });

  it('a degenerate population (100 identical 9x9 levels) lands wholly in bucket 3, deterministically', () => {
    const clone: SizedScoredLevel = { signature: 'a'.repeat(64), score: 0.5, rows: 9, cols: 9 };
    const degenerate = Array.from({ length: 100 }, () => ({ ...clone }));
    const first = bucketPopulation(degenerate);
    const second = bucketPopulation(degenerate);

    expect(first).toHaveLength(100);
    for (const { bucket } of first) expect(bucket).toBe(3);
    // Deterministic: the same population always buckets identically.
    expect(second.map((a) => a.bucket)).toEqual(first.map((a) => a.bucket));
  });
});

describe('weekdayOfDate', () => {
  it('maps known dates correctly (UTC, Monday = 0)', () => {
    expect(weekdayOfDate('2026-08-17')).toBe(0); // Monday
    expect(weekdayOfDate('2026-08-18')).toBe(1); // Tuesday
    expect(weekdayOfDate('2026-08-14')).toBe(4); // Friday
    expect(weekdayOfDate('2026-08-15')).toBe(5); // beta Saturday -> 11x11 pool
    expect(weekdayOfDate('2026-08-16')).toBe(6); // beta Sunday -> 12x12 pool
    expect(weekdayOfDate('2024-02-29')).toBe(3); // leap-day Thursday
  });
});
