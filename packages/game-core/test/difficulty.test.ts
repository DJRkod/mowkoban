import { describe, expect, it } from 'vitest';

import type { Cell, Level } from '../src/level.js';
import {
  bucketPopulation,
  computeMetrics,
  DEFAULT_WEIGHTS_V1,
  difficultyScore,
  weekdayOfDate,
  type ScoredLevel,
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

/** Deterministic 1,000-level population on small boards (fast to generate). */
function makePopulation(count: number): ScoredLevel[] {
  const rng = new Prng(0xbadd1ce);
  const out: ScoredLevel[] = [];
  for (let i = 0; i < count; i++) {
    const rows = rng.int(5, 7);
    const cols = rng.int(5, 7);
    const d = 0.5 + 0.5 * rng.real();
    const t = rng.int(0, 5);
    const gl = generateLevel(rows, cols, d, t, { seed: rng.uint32() });
    const score = difficultyScore(computeMetrics(gl.level, gl.solution.cells), DEFAULT_WEIGHTS_V1);
    out.push({ signature: gl.signature, score });
  }
  return out;
}

describe('weekday bucketing of a generated population', () => {
  const population = makePopulation(1000);

  it('scores are finite and within [0, 1]', () => {
    for (const { score } of population) {
      expect(Number.isFinite(score)).toBe(true);
      expect(score).toBeGreaterThanOrEqual(0);
      expect(score).toBeLessThanOrEqual(1);
    }
  });

  it('splits 1,000 levels into 7 non-empty pools ramping Monday -> Sunday', () => {
    const assignments = bucketPopulation(population);
    expect(assignments).toHaveLength(population.length);

    const sums = new Array<number>(7).fill(0);
    const counts = new Array<number>(7).fill(0);
    for (const { item, weekday } of assignments) {
      expect(weekday).toBeGreaterThanOrEqual(0);
      expect(weekday).toBeLessThanOrEqual(6);
      sums[weekday]! += item.score;
      counts[weekday]! += 1;
    }
    // Seven equal-count (within 1) non-empty pools.
    for (const n of counts) {
      expect(n).toBeGreaterThan(0);
      expect(Math.abs(n - 1000 / 7)).toBeLessThanOrEqual(1);
    }
    // Mean proxy score is monotonically non-decreasing Monday -> Sunday...
    const means = sums.map((s, i) => s / counts[i]!);
    for (let day = 1; day < 7; day++) {
      expect(means[day]!).toBeGreaterThanOrEqual(means[day - 1]!);
    }
    // ...and strictly increasing between Monday and Sunday overall.
    expect(means[6]!).toBeGreaterThan(means[0]!);
  });

  it('shuffled input order produces identical per-signature assignments', () => {
    const straight = bucketPopulation(population);
    const shuffled = [...population];
    const rng = new Prng(7);
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = rng.int(0, i);
      [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
    }
    const reshuffled = bucketPopulation(shuffled);

    const bySignature = new Map<string, number>();
    for (const { item, weekday } of straight) bySignature.set(item.signature, weekday);
    for (const { item, weekday } of reshuffled) {
      expect(weekday, `signature ${item.signature}`).toBe(bySignature.get(item.signature));
    }
  });

  it('a degenerate population (100 identical levels) still fills 7 buckets deterministically', () => {
    const clone: ScoredLevel = { signature: 'a'.repeat(64), score: 0.5 };
    const degenerate = Array.from({ length: 100 }, () => ({ ...clone }));
    const first = bucketPopulation(degenerate);
    const second = bucketPopulation(degenerate);

    const counts = new Array<number>(7).fill(0);
    for (const { weekday } of first) counts[weekday]! += 1;
    for (const n of counts) expect(n).toBeGreaterThan(0);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(100);
    // Deterministic: the same population always buckets identically.
    expect(second.map((a) => a.weekday)).toEqual(first.map((a) => a.weekday));
  });
});

describe('weekdayOfDate', () => {
  it('maps known dates correctly (UTC, Monday = 0)', () => {
    expect(weekdayOfDate('2026-08-17')).toBe(0); // Monday
    expect(weekdayOfDate('2026-08-18')).toBe(1); // Tuesday
    expect(weekdayOfDate('2026-08-14')).toBe(4); // Friday
    expect(weekdayOfDate('2026-08-16')).toBe(6); // Sunday
    expect(weekdayOfDate('2024-02-29')).toBe(3); // leap-day Thursday
  });
});
