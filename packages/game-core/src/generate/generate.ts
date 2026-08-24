/**
 * Putting a level together. Port of `MowGenerateLevel` from the Wolfram
 * prototype (Algorithm/Mowkoban.nb).
 *
 * Every level is built from its solution, so nothing here ever has to solve
 * a level: the route is made first (it crosses every grass tile once and
 * every tall-grass tile twice, and never steps on a mowed tile), and the
 * level is read off the route. That route is optimal by construction.
 */
import { pathToDirections, type Direction } from '../engine/step.js';
import type { Cell, Fence, Level, TileState } from '../level.js';
import { canonicalFences } from '../level.js';
import { levelSignature } from '../signature.js';
import { basePath, type Dim, type RC } from './basePath.js';
import { fences as buildFences } from './fences.js';
import { attachLoops } from './loops.js';
import { Prng } from './prng.js';

/**
 * Which generator built a level, stamped onto every banked puzzle beside
 * `weightsVersion` (services/pipeline/src/layout.ts).
 *
 * `v1` is never written: it is the original generator, which shipped
 * before this constant existed, so **absence means v1**. Roughly 1,410
 * banked items carry no stamp and are read as v1 rather than backfilled.
 * `v2` is the first generator whose boards carry the grass density they
 * were asked for.
 *
 * THIS VALUE AND THE GENERATOR'S BEHAVIOUR ARE A HAND-MAINTAINED PAIR.
 * Nothing can test that a future change remembers to bump it, and the
 * failure is silent in three places at once: the refresh command's
 * predicate stops finding stale dates, `assign-calendar` keeps handing out
 * boards it should skip, and `depth-report` counts them as assignable. If
 * you change what a level looks like for a given seed and arguments, bump
 * this. See docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md.
 */
export const GENERATOR_VERSION = 'v2';

/** Thrown for boards smaller than 3x3: they leave nothing to generate. */
export class BoardTooSmallError extends Error {
  constructor(rows: number, cols: number) {
    super(`A board smaller than 3 x 3 leaves nothing to generate (got ${rows} x ${cols}).`);
    this.name = 'BoardTooSmallError';
  }
}

/** Thrown when the grass density is not in (0, 1]. */
export class InvalidDensityError extends Error {
  constructor(d: number) {
    super(
      `Grass density ${d} should be between 0 and 1. ` +
        '(A tall-grass count goes in the fourth argument: generateLevel(rows, cols, density, tallGrass).)',
    );
    this.name = 'InvalidDensityError';
  }
}

export interface GenerateOptions {
  /** Integer for a reproducible level; random when omitted. */
  seed?: number;
  /** Roughly, the fraction of free edges that get fenced. Default 0.18. */
  fenceDensity?: number;
  /** Longest single fence, in tiles. Default 4. */
  maxFenceLength?: number;
  /** Tiles in a spliced loop. Default 8. */
  maxCycleLength?: number;
  /** Depth of a dead-end corridor. Default 3. */
  maxSpurLength?: number;
  /** Chance of preferring a dead end over a loop. Default 0.35. */
  spurProbability?: number;
  /** Fraction of rocks turned into already-mowed floor. Default 0. */
  preMowedFraction?: number;
  /** Shuffling effort; higher is more random and slower. Default 2 * area. */
  mixingSteps?: number;
}

export interface TileCounts {
  grass: number;
  tallGrass: number;
  mowed: number;
  rock: number;
}

export interface GeneratedLevel {
  level: Level;
  /** The optimal solution: every tile the player stands on, start first. */
  solution: { cells: Cell[]; directions: Direction[] };
  /** Length of the stored solution in moves (standing on the start is not a move). */
  moves: number;
  /** Theoretical minimum: grass + 2 * tallGrass. Equals `moves` by construction. */
  optimalMoves: number;
  counts: TileCounts;
  /** (grass + tallGrass) / area. */
  grassDensity: number;
  /** rock / area. */
  rockDensity: number;
  seed: number;
  /** Identifies the level itself, not the route to it (via levelSignature). */
  signature: string;
}

function clip(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

/**
 * Build a `rows` x `cols` level whose optimal solution is known. `d` is the
 * approximate fraction of the board that is grass (default 0.85, the rest
 * is rock) and `t` is the approximate number of tall-grass tiles (default
 * 0, exact unless the board runs out of room for loops). Pass
 * `options.seed` for a reproducible level: the same seed and arguments give
 * a byte-identical level and signature every time.
 */
export function generateLevel(
  rows: number,
  cols: number,
  d = 0.85,
  t = 0,
  options: GenerateOptions = {},
): GeneratedLevel {
  if (rows < 3 || cols < 3) throw new BoardTooSmallError(rows, cols);
  if (!(d > 0 && d <= 1)) throw new InvalidDensityError(d);

  const dim: Dim = { rows, cols };
  const area = rows * cols;
  const seed = (options.seed ?? Math.floor(Math.random() * 0x80000000)) >>> 0;
  const rng = new Prng(seed);
  const mix = options.mixingSteps ?? Math.round(2 * area);
  const fenceDensity = options.fenceDensity ?? 0.18;
  const maxFenceLength = options.maxFenceLength ?? 4;
  const maxCycleLength = options.maxCycleLength ?? 8;
  const maxSpurLength = options.maxSpurLength ?? 3;
  const spurProbability = options.spurProbability ?? 0.35;
  const preMowedFraction = options.preMowedFraction ?? 0;

  // Splicing loops turns rocks back into grass, so the first path has to be
  // carved smaller than the target. How much smaller depends on which loops
  // happen to fit, so aim, measure, correct - and keep the closest attempt.
  //
  // The route is one tile longer than the lawn it produces: `target` is
  // measured against route-covered tiles (`playable` below), but the start
  // tile is turned to Mowed afterwards and stops being grass. Aim one tile
  // high so the finished board carries the requested count. Without the +1
  // every board came out about 1.5 tiles short of what it was asked for.
  // At d = 1 the clip absorbs the extra and the board lands one short, which
  // is correct - the player has to stand somewhere, and that tile is mowed.
  const target = clip(Math.round(d * area) + 1, 2, area);
  const reserve = t > 0 ? Math.max(4, Math.ceil(2.5 * t)) : 0;
  const lo = 2;
  const hi = Math.max(2, area - reserve);
  let m0 = clip(target - 2 * t, lo, hi);

  let best: { route: RC[]; vis: number[][]; playable: number } | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const P = basePath(dim, m0, mix, rng);
    const { route, vis } = attachLoops(
      P,
      dim,
      t,
      maxCycleLength,
      maxSpurLength,
      spurProbability,
      rng,
    );
    const playable = vis.reduce((acc, row) => acc + row.filter((v) => v > 0).length, 0);
    if (best === null || Math.abs(playable - target) < Math.abs(best.playable - target)) {
      best = { route, vis, playable };
    }
    if (Math.abs(playable - target) <= Math.max(1, Math.round(0.01 * area))) break;
    m0 = clip(m0 + (target - playable), lo, hi);
  }
  const { route, vis } = best!;

  const grid: TileState[][] = vis.map((row) =>
    row.map((v): TileState => (v === 2 ? 'TallGrass' : v === 1 ? 'Grass' : 'Rock')),
  );
  grid[0]![0] = 'Mowed'; // the player starts here, and starts on cut grass

  // Optionally turn some rocks into already-mowed floor. This can never
  // shorten a solution, because a step onto a mowed tile mows nothing.
  if (preMowedFraction > 0) {
    const rocks: RC[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) if (grid[r]![c] === 'Rock') rocks.push([r, c]);
    }
    const nMowed = Math.round(preMowedFraction * rocks.length);
    if (nMowed > 0) {
      for (const [r, c] of rng.sample(rocks, nMowed)) grid[r]![c] = 'Mowed';
    }
  }

  const fencePairs = buildFences(grid, route, dim, fenceDensity, maxFenceLength, rng);

  const counts: TileCounts = { grass: 0, tallGrass: 0, mowed: 0, rock: 0 };
  for (const row of grid) {
    for (const tile of row) {
      if (tile === 'Grass') counts.grass++;
      else if (tile === 'TallGrass') counts.tallGrass++;
      else if (tile === 'Mowed') counts.mowed++;
      else counts.rock++;
    }
  }
  const lb = counts.grass + 2 * counts.tallGrass;

  const toCell = ([row, col]: RC): Cell => ({ row, col });
  const level: Level = {
    size: { rows, cols },
    grid,
    start: { row: 0, col: 0 },
    fences: canonicalFences(fencePairs.map(([a, b]): Fence => [toCell(a), toCell(b)])),
  };
  const cells = route.map(toCell);

  return {
    level,
    solution: { cells, directions: pathToDirections(cells) },
    moves: route.length - 1,
    optimalMoves: lb,
    counts,
    grassDensity: (counts.grass + counts.tallGrass) / area,
    rockDensity: counts.rock / area,
    seed,
    signature: levelSignature(level),
  };
}
