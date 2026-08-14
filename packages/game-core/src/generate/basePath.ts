/**
 * Route shape, and carving out the rocks. Port of `mowSnakePath` and
 * `mowBasePath` from the Wolfram prototype (Algorithm/Mowkoban.nb).
 *
 * Internally the generator works on 0-based `[row, col]` tuples; the public
 * API converts to the engine's `Cell` objects at the end.
 */
import type { Prng } from './prng.js';

/** Internal cell representation: `[row, col]`, 0-based. */
export type RC = readonly [number, number];

export interface Dim {
  rows: number;
  cols: number;
}

/** In-bounds orthogonal neighbors of a cell (mowNeighbors). */
export function neighbors([r, c]: RC, dim: Dim): RC[] {
  const out: RC[] = [];
  if (r > 0) out.push([r - 1, c]);
  if (r < dim.rows - 1) out.push([r + 1, c]);
  if (c > 0) out.push([r, c - 1]);
  if (c < dim.cols - 1) out.push([r, c + 1]);
  return out;
}

/** Boustrophedon path covering the whole grid, starting at [0, 0] (mowSnakePath). */
export function snakePath(dim: Dim): RC[] {
  const path: RC[] = [];
  for (let r = 0; r < dim.rows; r++) {
    if (r % 2 === 0) {
      for (let c = 0; c < dim.cols; c++) path.push([r, c]);
    } else {
      for (let c = dim.cols - 1; c >= 0; c--) path.push([r, c]);
    }
  }
  return path;
}

/**
 * Port of `mowBasePath`: returns a path that starts at [0, 0], never repeats
 * a tile, and covers exactly `mTarget` tiles. Everything it misses becomes
 * rock. The path always covers the whole surviving region, so that region is
 * always connected.
 *
 * Shuffling works by rerouting the loose end (`step`): pick a random
 * neighbor of the last tile that sits at least two positions back, connect
 * the two, and reverse the tail so the path stays simple. `chop` then drops
 * the loose end (it becomes a rock). A guard number of extra shuffles runs
 * between chops so the rocks scatter instead of clustering.
 */
export function basePath(dim: Dim, mTarget: number, mixSteps: number, rng: Prng): RC[] {
  let P = snakePath(dim);
  // pos[r][c]: 0-based index of the cell in P, or -1 when chopped out.
  const pos: number[][] = Array.from({ length: dim.rows }, () =>
    new Array<number>(dim.cols).fill(-1),
  );
  P.forEach(([r, c], i) => {
    pos[r]![c] = i;
  });
  const inR: boolean[][] = Array.from({ length: dim.rows }, () =>
    new Array<boolean>(dim.cols).fill(true),
  );

  // Reroute the loose end of the path.
  const step = (): void => {
    const L = P.length;
    if (L < 4) return;
    const u = P[L - 1]!;
    // WL: pos[v] <= L - 2 with 1-based positions, i.e. exclude the last two.
    const cand = neighbors(u, dim).filter(
      ([r, c]) => inR[r]![c]! && pos[r]![c]! <= L - 3,
    );
    if (cand.length === 0) return;
    const v = rng.choice(cand);
    const j = pos[v[0]]![v[1]]!;
    const head = P.slice(0, j + 1);
    const tail = P.slice(j + 1).reverse();
    P = head.concat(tail);
    for (let k = j + 1; k < L; k++) {
      const [r, c] = P[k]!;
      pos[r]![c] = k;
    }
  };

  // Drop the loose end: it becomes a rock.
  const chop = (): void => {
    const [r, c] = P[P.length - 1]!;
    inR[r]![c] = false;
    pos[r]![c] = -1;
    P.pop();
  };

  for (let i = 0; i < mixSteps; i++) step();
  const guard = Math.max(6, Math.round(mixSteps / 4));
  while (P.length > mTarget && P.length > 1) {
    for (let i = 0; i < guard; i++) step();
    chop();
  }
  for (let i = 0; i < mixSteps; i++) step();
  return P;
}
