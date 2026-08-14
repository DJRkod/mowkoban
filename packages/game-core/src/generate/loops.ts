/**
 * Splicing loops into the route to make tall grass. Port of `mowFreePath`
 * and `mowAttachLoops` from the Wolfram prototype (Algorithm/Mowkoban.nb).
 */
import { neighbors, type Dim, type RC } from './basePath.js';
import type { Prng } from './prng.js';

function sameCell(a: RC, b: RC): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

/**
 * Port of `mowFreePath`: shortest way from `u` to `w` through unused tiles
 * (vis == 0), going around `block`, at most `maxLen` tiles long. BFS with
 * randomized neighbor order so ties break randomly. Returns null when no
 * such path exists ($Failed).
 */
export function freePath(
  u: RC,
  w: RC,
  block: RC,
  vis: readonly (readonly number[])[],
  dim: Dim,
  maxLen: number,
  rng: Prng,
): RC[] | null {
  const prev: (RC | null)[][] = Array.from({ length: dim.rows }, () =>
    new Array<RC | null>(dim.cols).fill(null),
  );
  const dist: number[][] = Array.from({ length: dim.rows }, () =>
    new Array<number>(dim.cols).fill(-1),
  );
  dist[u[0]]![u[1]] = 1;
  const queue: RC[] = [u];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++]!;
    if (sameCell(cur, w)) break;
    if (dist[cur[0]]![cur[1]]! < maxLen) {
      const nb = rng.sample(
        neighbors(cur, dim).filter(
          (b) => !sameCell(b, block) && vis[b[0]]![b[1]] === 0 && dist[b[0]]![b[1]] === -1,
        ),
      );
      for (const b of nb) {
        dist[b[0]]![b[1]] = dist[cur[0]]![cur[1]]! + 1;
        prev[b[0]]![b[1]] = cur;
        queue.push(b);
      }
    }
  }
  if (dist[w[0]]![w[1]] === -1) return null;
  const path: RC[] = [w];
  let cur: RC = w;
  while (!sameCell(cur, u)) {
    cur = prev[cur[0]]![cur[1]]!;
    path.unshift(cur);
  }
  return path;
}

export interface AttachLoopsResult {
  route: RC[];
  /** vis[r][c]: how many times the route crosses the tile (0 = rock). */
  vis: number[][];
}

/**
 * Port of `mowAttachLoops`: splice loops of unused tiles into the route
 * until `tTarget` tiles are crossed twice. The starting tile is never used
 * as an anchor - it starts mowed, so crossing it twice would waste a move.
 *
 * Each attempt picks an anchor tile crossed once so far that still has an
 * unused neighbor (anchors with two or more unused neighbors can host a
 * real loop). With probability `spurProb` - or when no loop fits - a
 * dead-end corridor is walked out and back instead. The segment is spliced
 * as `... x, seg..., x, ...` so the route crosses the anchor twice.
 */
export function attachLoops(
  P0: readonly RC[],
  dim: Dim,
  tTarget: number,
  maxCycle: number,
  maxSpur: number,
  spurProb: number,
  rng: Prng,
): AttachLoopsResult {
  let W: RC[] = [...P0];
  const vis: number[][] = Array.from({ length: dim.rows }, () =>
    new Array<number>(dim.cols).fill(0),
  );
  for (const [r, c] of W) vis[r]![c]! += 1;
  const freeNbrs = (cell: RC): RC[] =>
    neighbors(cell, dim).filter(([r, c]) => vis[r]![c] === 0);

  let tall = 0;
  let attempts = 0;
  const maxAttempts = 25 * (tTarget + 4);
  while (tall < tTarget && attempts < maxAttempts) {
    attempts++;
    // Anchors: route indices of tiles crossed once so far (never the start)
    // that still have an unused neighbor; cands2 has room for a real loop.
    const cands: number[] = [];
    const cands2: number[] = [];
    for (let i = 0; i < W.length; i++) {
      const cell = W[i]!;
      if (vis[cell[0]]![cell[1]] === 1 && !(cell[0] === 0 && cell[1] === 0)) {
        const f = freeNbrs(cell).length;
        if (f >= 1) cands.push(i);
        if (f >= 2) cands2.push(i);
      }
    }
    if (cands.length === 0) break;
    const loop = cands2.length > 0 && rng.real() >= spurProb;
    const i = rng.choice(loop ? cands2 : cands);
    const x = W[i]!;
    const fn = freeNbrs(x);
    let seg: RC[] | null = null;
    // Preferred: a real loop, so the route crosses itself at x.
    if (loop) {
      const [u, w] = rng.sample(fn, 2) as [RC, RC];
      seg = freePath(u, w, x, vis, dim, maxCycle, rng);
    }
    // Fallback, and variety: a dead end walked out and back.
    if (seg === null) {
      const k = rng.int(1, Math.max(1, Math.min(maxSpur, tTarget - tall)));
      const ys: RC[] = [rng.choice(fn)];
      while (ys.length < k) {
        const cur = ys[ys.length - 1]!;
        const nxt = neighbors(cur, dim).filter(
          ([r, c]) => vis[r]![c] === 0 && !ys.some((y) => y[0] === r && y[1] === c),
        );
        if (nxt.length === 0) break;
        ys.push(rng.choice(nxt));
      }
      seg = ys.concat(ys.slice(0, -1).reverse());
    }
    // Splice:  ... x , seg... , x , ...
    W = W.slice(0, i + 1).concat(seg, [x], W.slice(i + 1));
    for (const [r, c] of seg) vis[r]![c]! += 1;
    vis[x[0]]![x[1]]! += 1;
    tall = vis.reduce((acc, row) => acc + row.filter((v) => v === 2).length, 0);
  }
  return { route: W, vis };
}
