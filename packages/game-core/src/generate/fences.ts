/**
 * Fences. Port of `mowRuns` and `mowFences` from the Wolfram prototype
 * (Algorithm/Mowkoban.nb).
 *
 * Fences sit on edges the route never crosses, between two walkable tiles -
 * so never along a rock, and never on the board edge, where they would do
 * nothing. Each fence is a straight run of at least two tiles.
 */
import type { TileState } from '../level.js';
import type { Dim, RC } from './basePath.js';
import type { Prng } from './prng.js';

/** One fenced edge, as the pair of tiles it separates. */
export type EdgePair = readonly [RC, RC];

/** Maximal runs of consecutive `true` positions, as index lists (mowRuns). */
export function runsOf(flags: readonly boolean[]): number[][] {
  const runs: number[][] = [];
  let cur: number[] | null = null;
  for (let i = 0; i < flags.length; i++) {
    if (flags[i]) {
      if (cur === null) {
        cur = [];
        runs.push(cur);
      }
      cur.push(i);
    } else {
      cur = null;
    }
  }
  return runs;
}

/**
 * Port of `mowFences`. Marks every edge the route `W` uses, collects the
 * maximal straight runs of free edges between two non-rock tiles, and fills
 * a density budget with random sub-runs of length >= 2 (capped at `maxLen`).
 * Returns a flat list of blocked tile pairs.
 */
export function fences(
  grid: readonly (readonly TileState[])[],
  W: readonly RC[],
  dim: Dim,
  density: number,
  maxLen: number,
  rng: Prng,
): EdgePair[] {
  const { rows: n, cols: m } = dim;
  // usedV[r][c]: edge (r,c)-(r,c+1); usedH[r][c]: edge (r,c)-(r+1,c).
  const usedV: boolean[][] = Array.from({ length: n }, () => new Array<boolean>(m).fill(false));
  const usedH: boolean[][] = Array.from({ length: n }, () => new Array<boolean>(m).fill(false));
  for (let i = 0; i < W.length - 1; i++) {
    const a = W[i]!;
    const b = W[i + 1]!;
    if (a[0] === b[0]) usedV[a[0]]![Math.min(a[1], b[1])] = true;
    else usedH[Math.min(a[0], b[0])]![a[1]] = true;
  }
  const ok = (a: RC, b: RC): boolean =>
    grid[a[0]]![a[1]] !== 'Rock' && grid[b[0]]![b[1]] !== 'Rock';

  const allRuns: EdgePair[][] = [];
  // Vertical edges, column by column: runs over the rows.
  for (let c = 0; c < m - 1; c++) {
    const flags: boolean[] = [];
    for (let r = 0; r < n; r++) flags.push(ok([r, c], [r, c + 1]) && !usedV[r]![c]!);
    for (const run of runsOf(flags)) {
      allRuns.push(run.map((r): EdgePair => [[r, c], [r, c + 1]]));
    }
  }
  // Horizontal edges, row by row: runs over the columns.
  for (let r = 0; r < n - 1; r++) {
    const flags: boolean[] = [];
    for (let c = 0; c < m; c++) flags.push(ok([r, c], [r + 1, c]) && !usedH[r]![c]!);
    for (const run of runsOf(flags)) {
      allRuns.push(run.map((c): EdgePair => [[r, c], [r + 1, c]]));
    }
  }

  // The budget counts every free edge, including the length-1 runs that can
  // never host a fence (faithful to the prototype).
  const total = allRuns.reduce((acc, run) => acc + run.length, 0);
  const usable = rng.sample(allRuns.filter((run) => run.length >= 2));
  let budget = Math.round(density * total);
  const out: EdgePair[] = [];
  for (const run of usable) {
    if (budget <= 0) break;
    const len = rng.int(2, Math.min(run.length, maxLen));
    const start = rng.int(0, run.length - len);
    out.push(...run.slice(start, start + len));
    budget -= len;
  }
  return out;
}
