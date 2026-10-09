/**
 * The exact search: the port of `mowSolveCore` from the Wolfram prototype
 * (Algorithm/Mowkoban 2.0.nb), as driven by `MowSolveLevel` with
 * `Method -> "Search"`.
 *
 * WHAT IT COMPUTES. Every route's length is `grass + 2 * tallGrass` plus its
 * wasted moves -- a move either cuts a level off a tile or steps on something
 * already cut. The floor is fixed by the board, so finding the shortest route
 * is finding the MINIMUM WASTE on top of it.
 *
 * HOW. Take a route greedily first (always cut the nearest uncut tile), then
 * repeatedly ask the one question that can improve it: "is there a route with
 * less waste than the best so far?" A search that comes back exhausted proves
 * there is not, and the best route in hand is optimal. The certificate is
 * structural rather than a claim -- and because a route exists from the first
 * moment, a board that outlasts the deadline still returns something usable
 * together with an honest bound on how much better it could get.
 *
 * ON LINEAR PROGRAMMING. `MowSolveLevel` tries `mowSolveILP` first with most
 * of its time budget and falls back to this search; `Method -> "Search"`
 * skips the integer program entirely. So exactness never depended on a MIP
 * solver, and this module pulls in nothing. But do not read that as the
 * integer program being redundant: the bounds below are strong on boards with
 * structure -- narrow corridors, separated patches, lopsided parity -- and
 * weak on a large open region, where patches collapse to one and parity is
 * near balanced, so almost nothing prunes. A filled 12x12 silhouette is
 * exactly that weak case, and it is why the notebook reaches for the ILP
 * first. The search is the right tool for proving a generated or
 * corridor-shaped board; an open blob may need the other one.
 *
 * WHY IT IS STILL EXPONENTIAL. Nothing here makes the problem easy -- it is a
 * Rural-Postman-flavoured covering walk. Four admissible lower bounds and a
 * transposition table are what make tractable boards tractable; a deadline is
 * what keeps a pathological one from running forever. When the deadline wins,
 * the result says so rather than passing a best-effort route off as proven.
 */
import { NO_NODE, type SolveGraph } from './graph.js';

export interface SearchOptions {
  /**
   * Wall-clock ceiling in milliseconds. On expiry the search returns the best
   * route it has (the greedy one, or a cheaper one already proven) with
   * `proven: false`. Operator-side work can afford minutes; the notebook's
   * own default is 300 seconds.
   */
  timeLimitMs: number;
  /** Transposition table size as a power of two, clamped to 10..26 as the notebook clamps it. */
  tableBits: number;
  /**
   * Called before each attempt to beat the best route so far. A hard board
   * spends minutes in one attempt, so without this the only observable states
   * are "running" and "finished" -- which is how a slow board and a hung one
   * come to look identical.
   */
  onAttempt?:
    | ((info: { budget: number; bestWaste: number; provenWaste: number; nodes: number }) => void)
    | undefined;
}

export const DEFAULT_SEARCH_OPTIONS: SearchOptions = {
  timeLimitMs: 300_000,
  tableBits: 22,
};

export interface SearchResult {
  /** The route as node indices, start first. Empty only on an unsolvable board. */
  route: number[];
  /** Wasted moves in `route`: moves onto a tile that needed no cut. */
  wasted: number;
  /**
   * Greatest waste proven impossible to beat. Equal to `wasted` when the
   * route is optimal; below it when the deadline stopped the search.
   */
  provenWasteBound: number;
  /** True when `wasted === provenWasteBound`: the route is optimal, proven. */
  proven: boolean;
  /** Search nodes expanded, for reporting what a board cost to prove. */
  nodes: number;
  /** True when some tile needing a cut cannot be reached from the start. */
  unsolvable: boolean;
}

/**
 * Deterministic 32-bit generator for the Zobrist tables, so a board's search
 * is reproducible run to run (the notebook fixes `RandomSeeding -> 1` for the
 * same reason). Not named for the generator's PRNG: this is a local detail and
 * must not read as that module's identifier.
 */
function zobristRandoms(count: number, seed: number): Int32Array {
  const out = new Int32Array(count);
  let state = seed | 0;
  for (let i = 0; i < count; i++) {
    state = (state + 0x9e3779b9) | 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
    out[i] = (z ^ (z >>> 15)) | 0;
  }
  return out;
}

/**
 * Solve a prepared graph exactly, or report honestly that it could not.
 *
 * The caller gets the floor from `graph.totalNeed`; this returns the waste on
 * top of it, so `moves === graph.totalNeed + result.wasted`.
 */
export function searchRoute(graph: SolveGraph, options: SearchOptions): SearchResult {
  const { nodeCount, adjacency, color, start, totalNeed } = graph;
  const need = Int32Array.from(graph.need);

  const empty: SearchResult = {
    route: [start],
    wasted: 0,
    provenWasteBound: 0,
    proven: true,
    nodes: 0,
    unsolvable: false,
  };
  // A board with nothing to cut is finished before the first move, and is
  // trivially optimal at zero. Falling through would still work, but the
  // bounds all read a zero-length need vector, which is noise to debug.
  if (totalNeed === 0) return empty;

  // ---- scratch, reused across the whole search -------------------------
  // `stamp` makes the mark arrays O(1) to "clear": a stale entry is any
  // entry whose stamp is not the current one.
  let stamp = 0;
  const mark = new Int32Array(nodeCount);
  const cmark = new Int32Array(nodeCount);
  const patchMark = new Int32Array(nodeCount);
  const dist = new Int32Array(nodeCount);
  const queue = new Int32Array(nodeCount);
  const label = new Int32Array(nodeCount);
  const spread = new Int32Array(nodeCount);
  const gap = new Int32Array(nodeCount + 1);

  const maxDepth = totalNeed + 2;
  // Candidate lists are per-depth: a frame must still hold its own untried
  // candidates after a deeper frame has run its own BFS over the same arrays.
  const candidate = new Int32Array(maxDepth * nodeCount);
  const candidateCost = new Int32Array(maxDepth * nodeCount);
  const candidateDegree = new Int32Array(maxDepth * nodeCount);
  const candidateFrom = new Int32Array(maxDepth * nodeCount);
  // BFS predecessors are per-depth for the same reason the candidate lists
  // are. A frame reconstructs the walk to its SECOND candidate only after a
  // deeper frame has run its own BFS, so a single shared `prev` is read back
  // already overwritten -- which silently yields a wrong path, or loops
  // forever following a stale chain that never reaches the frame's position.
  const prev = new Int32Array(maxDepth * nodeCount);
  // The walk each frame took, in a preallocated buffer rather than a fresh
  // array per candidate. The search tries candidates tens of millions of
  // times, and an allocation on that path costs more in collection than the
  // whole bound cascade costs to compute.
  const walkBuf = new Int32Array(maxDepth * nodeCount);
  const walkLen = new Int32Array(maxDepth);

  // ---- Zobrist hashing, 64-bit as two 32-bit halves --------------------
  // A 32-bit key is not enough: a collision prunes a live branch and silently
  // returns a non-optimal route as proven. Two independent words make that
  // negligible, and both are compared before a prune is believed.
  const tileHi = zobristRandoms(nodeCount * 3, 0x1a2b3c4d);
  const tileLo = zobristRandoms(nodeCount * 3, 0x5e6f7a8b);
  const posHi = zobristRandoms(nodeCount, 0x2c3d4e5f);
  const posLo = zobristRandoms(nodeCount, 0x6a7b8c9d);

  const tableBits = Math.min(26, Math.max(10, options.tableBits));
  const tableSize = 1 << tableBits;
  const tableMask = tableSize - 1;
  const tableHi = new Int32Array(tableSize);
  const tableLo = new Int32Array(tableSize);
  const tableUsed = new Uint8Array(tableSize);
  // Largest remaining budget at which this state was proven to fail. Arriving
  // with no more budget than that fails too, so the entry stays valid across
  // deepening iterations -- it is indexed by budget, not by iteration.
  const tableValue = new Int32Array(tableSize);

  let hashHi = 0;
  let hashLo = 0;
  for (let i = 0; i < nodeCount; i++) {
    hashHi ^= tileHi[i * 3 + need[i]!]!;
    hashLo ^= tileLo[i * 3 + need[i]!]!;
  }

  // ---- mutable search state --------------------------------------------
  let rem = totalNeed;
  let colorNeed0 = 0;
  let colorNeed1 = 0;
  for (let i = 0; i < nodeCount; i++) {
    if (color[i] === 0) colorNeed0 += need[i]!;
    else colorNeed1 += need[i]!;
  }

  let nodes = 0;
  const deadline = Date.now() + options.timeLimitMs;
  /** When the attempt in progress must give up -- a time slice, or the deadline. */
  let abortAt = deadline;
  /** The attempt was cut short by the clock, so its "no" proves nothing. */
  let aborted = false;
  let deadlineHit = false;

  /** Cut one level off `node`, keeping the hash and the colour tallies in step. */
  function cut(node: number): void {
    const before = need[node]!;
    hashHi ^= tileHi[node * 3 + before]!;
    hashLo ^= tileLo[node * 3 + before]!;
    need[node] = before - 1;
    hashHi ^= tileHi[node * 3 + before - 1]!;
    hashLo ^= tileLo[node * 3 + before - 1]!;
    rem--;
    if (color[node] === 0) colorNeed0--;
    else colorNeed1--;
  }

  /** Exact inverse of `cut`. */
  function uncut(node: number): void {
    const before = need[node]!;
    hashHi ^= tileHi[node * 3 + before]!;
    hashLo ^= tileLo[node * 3 + before]!;
    need[node] = before + 1;
    hashHi ^= tileHi[node * 3 + before + 1]!;
    hashLo ^= tileLo[node * 3 + before + 1]!;
    rem++;
    if (color[node] === 0) colorNeed0++;
    else colorNeed1++;
  }

  /**
   * A lower bound on the waste still required from `position`, or a value
   * above `budget` as soon as one bound exceeds it. Each bound is admissible
   * on its own; the strongest is returned.
   *
   * Ordered cheapest first and short-circuited, which is why this reads as a
   * cascade rather than four independent computations: the later bounds cost
   * real time and are pointless once the budget is already blown.
   */
  function wasteLowerBound(position: number, budget: number): number {
    // (1) Checkerboard parity. Every move flips colour, so the two colours'
    // remaining cuts must interleave; a surplus on either side has to be
    // padded with waste.
    const own = color[position] === 0 ? colorNeed0 : colorNeed1;
    const other = color[position] === 0 ? colorNeed1 : colorNeed0;
    let bound = Math.max(0, own - other, other - own - 1);
    if (bound > budget) return bound;

    // (2) Patches. Uncut tiles form connected patches; the mower must cross
    // already-cut ground to get from one to the next, and each crossing is
    // waste. Labels computed here are reused by bound (4).
    stamp++;
    let patches = 0;
    for (let i = 0; i < nodeCount; i++) {
      if (need[i]! === 0 || patchMark[i] === stamp) continue;
      patches++;
      patchMark[i] = stamp;
      label[i] = patches;
      queue[0] = i;
      let top = 1;
      while (top > 0) {
        const x = queue[--top]!;
        for (let k = 0; k < 4; k++) {
          const y = adjacency[x * 4 + k]!;
          if (y === NO_NODE || need[y]! === 0 || patchMark[y] === stamp) continue;
          patchMark[y] = stamp;
          label[y] = patches;
          queue[top++] = y;
        }
      }
    }
    let touching = need[position]! > 0;
    for (let k = 0; k < 4 && !touching; k++) {
      const y = adjacency[position * 4 + k]!;
      if (y !== NO_NODE && need[y]! > 0) touching = true;
    }
    bound = Math.max(bound, touching ? patches - 1 : patches);
    if (bound > budget) return bound;

    // (3) Cornered tiles. Each pass over a tile needs a way in and a way out.
    // Uncut neighbours supply those for free; a tile with too few of them
    // forces waste beside it, and one wasted move can serve at most two such
    // shortfalls.
    let deficit = 0;
    let positionAdjacent = 0;
    for (let i = 0; i < nodeCount; i++) {
      const cuts = need[i]!;
      if (cuts === 0) continue;
      let supply = 0;
      for (let k = 0; k < 4; k++) {
        const y = adjacency[i * 4 + k]!;
        if (y !== NO_NODE && need[y]! > 0) supply += need[y]!;
      }
      const available = supply + Math.min(cuts - 1, supply);
      const short = 2 * cuts - available;
      if (short > 0) {
        deficit += short;
        for (let k = 0; k < 4; k++) {
          if (adjacency[position * 4 + k] === i) positionAdjacent = 1;
        }
      }
    }
    deficit = deficit - 1 - positionAdjacent;
    if (deficit > 0) bound = Math.max(bound, (deficit + 1) >> 1);
    if (bound > budget) return bound;

    // (4) Patch distance, sharpening (2). Rather than charging one crossing
    // per patch, charge each patch the real distance to its nearest other
    // region. Grow every patch and the mower outwards at once; where two
    // labels meet gives the gap between them.
    if (budget <= 0 || patches === 0 || (patches === 1 && touching)) return bound;
    stamp++;
    let tail = 0;
    for (let i = 0; i < nodeCount; i++) {
      if (need[i]! > 0) {
        mark[i] = stamp;
        spread[i] = 0;
        queue[tail++] = i;
      }
    }
    if (need[position]! === 0) {
      mark[position] = stamp;
      spread[position] = 0;
      label[position] = 0; // the mower's own region, distinct from patches 1..n
      queue[tail++] = position;
    }
    for (let head = 0; head < tail; head++) {
      const x = queue[head]!;
      for (let k = 0; k < 4; k++) {
        const y = adjacency[x * 4 + k]!;
        if (y === NO_NODE || mark[y] === stamp) continue;
        mark[y] = stamp;
        spread[y] = spread[x]! + 1;
        label[y] = label[x]!;
        queue[tail++] = y;
      }
    }
    for (let i = 1; i <= patches; i++) gap[i] = Number.MAX_SAFE_INTEGER;
    for (let head = 0; head < tail; head++) {
      const x = queue[head]!;
      const lx = label[x]!;
      if (lx === 0) continue;
      for (let k = 0; k < 4; k++) {
        const y = adjacency[x * 4 + k]!;
        if (y === NO_NODE) continue;
        const ly = label[y]!;
        if (ly === lx) continue;
        const reach = spread[x]! + spread[y]!;
        if (reach < gap[lx]!) gap[lx] = reach;
      }
    }
    // The patch the mower is standing on costs nothing to reach.
    if (need[position]! > 0) gap[label[position]!] = 0;
    let total = 0;
    for (let i = 1; i <= patches; i++) {
      const g = gap[i]!;
      if (g === Number.MAX_SAFE_INTEGER) return budget + 1; // patch unreachable
      total += g;
    }
    return Math.max(bound, total);
  }

  /**
   * Fill depth `depth`'s candidate list: every tile still needing a cut that
   * is reachable within `budget` steps over already-cut ground, with the cost
   * of getting beside it and the cut tile it is reached from.
   *
   * Ordered cheapest first, ties broken by fewest uncut neighbours -- the
   * most-constrained tile first, which is what makes the budget fail fast on
   * a board that cannot meet it.
   */
  function collectCandidates(position: number, budget: number, depth: number): number {
    stamp++;
    const base = depth * nodeCount;
    let count = 0;
    mark[position] = stamp;
    dist[position] = 0;
    prev[base + position] = NO_NODE;
    queue[0] = position;
    let tail = 1;
    for (let head = 0; head < tail; head++) {
      const x = queue[head]!;
      for (let k = 0; k < 4; k++) {
        const y = adjacency[x * 4 + k]!;
        if (y === NO_NODE) continue;
        if (need[y]! > 0) {
          if (cmark[y] === stamp) continue;
          cmark[y] = stamp;
          candidate[base + count] = y;
          candidateCost[base + count] = dist[x]!;
          candidateFrom[base + count] = x;
          count++;
        } else if (mark[y] !== stamp && dist[x]! < budget) {
          mark[y] = stamp;
          dist[y] = dist[x]! + 1;
          prev[base + y] = x;
          queue[tail++] = y;
        }
      }
    }
    for (let i = 0; i < count; i++) {
      const y = candidate[base + i]!;
      let uncutNeighbours = 0;
      for (let k = 0; k < 4; k++) {
        const x = adjacency[y * 4 + k]!;
        if (x !== NO_NODE && need[x]! > 0) uncutNeighbours++;
      }
      candidateDegree[base + i] = uncutNeighbours;
    }
    // Insertion sort: the lists are short and already near-sorted by BFS order.
    for (let i = 1; i < count; i++) {
      const vq = candidate[base + i]!;
      const vc = candidateCost[base + i]!;
      const vd = candidateDegree[base + i]!;
      const vf = candidateFrom[base + i]!;
      let j = i - 1;
      while (
        j >= 0 &&
        (candidateCost[base + j]! > vc ||
          (candidateCost[base + j]! === vc && candidateDegree[base + j]! > vd))
      ) {
        candidate[base + j + 1] = candidate[base + j]!;
        candidateCost[base + j + 1] = candidateCost[base + j]!;
        candidateDegree[base + j + 1] = candidateDegree[base + j]!;
        candidateFrom[base + j + 1] = candidateFrom[base + j]!;
        j--;
      }
      candidate[base + j + 1] = vq;
      candidateCost[base + j + 1] = vc;
      candidateDegree[base + j + 1] = vd;
      candidateFrom[base + j + 1] = vf;
    }
    return count;
  }

  /**
   * The walk from `position` to `target`, excluding `position` and including
   * `target`. Built from the BFS predecessors at the moment of descending,
   * because a deeper frame's BFS overwrites them.
   */
  function recordWalk(position: number, target: number, from: number, depth: number): void {
    const base = depth * nodeCount;
    // Walk back to `position`, writing forwards from the end of the frame's
    // slice, then shift to the front. The chain is at most one hop per node;
    // anything longer means the predecessors are not this frame's, which is a
    // bug rather than a board we cannot solve, so fail loudly.
    let count = 0;
    let x = from;
    while (x !== position) {
      if (count > nodeCount) {
        throw new Error("walk reconstruction exceeded the board: predecessors are not this frame's");
      }
      walkBuf[base + count] = x;
      count++;
      x = prev[base + x]!;
    }
    // Reverse in place: the chain was collected target-ward-to-position.
    for (let i = 0, j = count - 1; i < j; i++, j--) {
      const t = walkBuf[base + i]!;
      walkBuf[base + i] = walkBuf[base + j]!;
      walkBuf[base + j] = t;
    }
    walkBuf[base + count] = target;
    walkLen[depth] = count + 1;
  }

  /** True when every tile needing a cut is reachable from the start at all. */
  function allNeedsReachable(): boolean {
    stamp++;
    mark[start] = stamp;
    queue[0] = start;
    let tail = 1;
    for (let head = 0; head < tail; head++) {
      const x = queue[head]!;
      for (let k = 0; k < 4; k++) {
        const y = adjacency[x * 4 + k]!;
        if (y === NO_NODE || mark[y] === stamp) continue;
        mark[y] = stamp;
        queue[tail++] = y;
      }
    }
    for (let i = 0; i < nodeCount; i++) {
      if (need[i]! > 0 && mark[i] !== stamp) return false;
    }
    return true;
  }

  if (!allNeedsReachable()) {
    return { ...empty, route: [], proven: false, unsolvable: true };
  }

  /**
   * Depth-first search for a route finishing the board within `budget` wasted
   * moves. Returns true with `framePaths[0..depth]` holding the walk.
   */
  function descend(position: number, budget: number, depth: number): boolean {
    if (rem === 0) return true;
    nodes++;
    if ((nodes & 1023) === 0 && Date.now() > abortAt) {
      aborted = true;
      return false;
    }
    if (aborted) return false;

    if (wasteLowerBound(position, budget) > budget) return false;

    const keyHi = hashHi ^ posHi[position]!;
    const keyLo = hashLo ^ posLo[position]!;
    const slot = keyLo & tableMask;
    if (
      tableUsed[slot] === 1 &&
      tableHi[slot] === keyHi &&
      tableLo[slot] === keyLo &&
      tableValue[slot]! >= budget
    ) {
      return false;
    }

    const base = depth * nodeCount;
    const count = collectCandidates(position, budget, depth);
    for (let i = 0; i < count; i++) {
      const target = candidate[base + i]!;
      const cost = candidateCost[base + i]!;
      if (cost > budget) break; // sorted by cost: nothing later is cheaper
      recordWalk(position, target, candidateFrom[base + i]!, depth);
      cut(target);
      const ok = descend(target, budget - cost, depth + 1);
      uncut(target);
      if (ok) return true;
      if (aborted) return false;
    }

    // Record the failure against the budget it failed at, so a later arrival
    // with no more to spend is pruned immediately.
    //
    // ONLY when the candidate loop actually ran out of candidates. An attempt
    // cut short by the clock also arrives here, and its "no" is not a proof --
    // storing it would prune a live branch in every later attempt and return
    // a non-optimal route wearing a proof. This is the one place where the
    // time slicing could corrupt the answer rather than merely delay it.
    if (aborted) return false;
    if (tableUsed[slot] === 0 || tableHi[slot] !== keyHi || tableLo[slot] !== keyLo) {
      tableUsed[slot] = 1;
      tableHi[slot] = keyHi;
      tableLo[slot] = keyLo;
      tableValue[slot] = budget;
    } else if (tableValue[slot]! < budget) {
      tableValue[slot] = budget;
    }
    return false;
  }

  /** Reassemble a found route from the per-depth walks. */
  function assemble(depth: number): number[] {
    const route = [start];
    for (let d = 0; d < depth; d++) {
      const base = d * nodeCount;
      const length = walkLen[d]!;
      for (let i = 0; i < length; i++) route.push(walkBuf[base + i]!);
    }
    return route;
  }

  // The board as handed in, so each search attempt starts from it.
  const initialNeed = Int32Array.from(need);
  const initialRem = rem;
  const initialColorNeed0 = colorNeed0;
  const initialColorNeed1 = colorNeed1;
  const initialHashHi = hashHi;
  const initialHashLo = hashLo;

  function resetBoard(): void {
    need.set(initialNeed);
    rem = initialRem;
    colorNeed0 = initialColorNeed0;
    colorNeed1 = initialColorNeed1;
    hashHi = initialHashHi;
    hashLo = initialHashLo;
  }

  /**
   * Always cut the nearest tile that still needs it, ties going to the most
   * constrained. Never backtracks and never fails on a board whose grass is
   * reachable, because an unbounded budget always leaves a candidate while
   * anything remains.
   *
   * This exists so the solver ALWAYS has a route to return. Searching upward
   * from a zero budget yields nothing at all until it reaches the answer, so
   * a board that outlasts the deadline comes back empty -- which is the one
   * thing an operator cannot use. The notebook runs this first for the same
   * reason, and then only ever looks for something cheaper.
   */
  function greedyRoute(): { route: number[]; wasted: number } | null {
    const route = [start];
    let position = start;
    const unbounded = totalNeed + nodeCount;
    while (rem > 0) {
      const count = collectCandidates(position, unbounded, 0);
      if (count === 0) return null;
      const target = candidate[0]!;
      recordWalk(position, target, candidateFrom[0]!, 0);
      const length = walkLen[0]!;
      for (let i = 0; i < length; i++) route.push(walkBuf[i]!);
      cut(target);
      position = target;
    }
    return { route, wasted: route.length - 1 - totalNeed };
  }

  const greedy = greedyRoute();
  if (greedy === null) {
    return { ...empty, route: [], proven: false, unsolvable: true };
  }
  resetBoard();

  let bestRoute = greedy.route;
  let bestWaste = greedy.wasted;
  // What the bounds alone prove before any search runs. On a board the search
  // cannot finish this is the whole of the honest answer.
  let provenWaste = Math.max(0, wasteLowerBound(start, totalNeed));

  // ---- close the gap from both ends, in turns --------------------------
  // Two different questions settle this, and which one is cheap depends
  // entirely on the board:
  //
  //   FROM BELOW  "is the cheapest budget not yet ruled out achievable?"
  //               A yes is immediately optimal, because that budget is a
  //               proven floor. Generated boards answer yes on the first
  //               turn at a budget of zero.
  //   FROM ABOVE  "is anything cheaper than the best route so far?"
  //               An exhausted no is immediately optimal. A board whose
  //               greedy route is already best answers no.
  //
  // Running only one of them has a pathology: from below never terminates
  // early on a board that needs real waste, and from above makes a perfect
  // board pay for a descent through every budget between the greedy route
  // and zero. So take turns, each turn twice as long as the last, and let
  // whichever question is cheap on this board win. Neither can give a wrong
  // answer -- the slicing only decides which proof arrives first.
  let slice = Math.max(1, Math.min(500, options.timeLimitMs * 0.05));
  let fromBelow = true;
  while (provenWaste < bestWaste && !deadlineHit) {
    const budget = fromBelow ? provenWaste : bestWaste - 1;
    options.onAttempt?.({ budget, bestWaste, provenWaste, nodes });

    resetBoard();
    walkLen.fill(0);
    aborted = false;
    abortAt = Math.min(deadline, Date.now() + slice);

    const found = descend(start, budget, 0);
    if (found) {
      const route = assemble(totalNeed);
      const waste = route.length - 1 - totalNeed;
      // A search bounded by `budget` cannot return more waste than that. If
      // it ever did, the budget accounting is wrong rather than the board
      // hard, and accepting it would report a worse route as an improvement.
      if (waste > budget) {
        throw new Error(`search returned waste ${waste} above its budget ${budget}`);
      }
      bestRoute = route;
      bestWaste = waste;
      // From below, a hit at a proven floor settles it: `waste >= provenWaste`
      // because the floor is proven, and `waste <= budget === provenWaste`
      // because the search was bounded. The loop condition sees the equality.
    } else if (!aborted) {
      // Exhausted, so no route finishes within `budget` waste at all.
      provenWaste = budget + 1;
    } else {
      if (Date.now() > deadline) deadlineHit = true;
      // The turn, not the question, ran out. Swap ends and grow the slice so
      // a hard board still spends most of its budget searching rather than
      // restarting.
      fromBelow = !fromBelow;
      slice = Math.min(slice * 2, Math.max(1, deadline - Date.now()));
    }
  }

  return {
    route: bestRoute,
    wasted: bestWaste,
    provenWasteBound: Math.min(provenWaste, bestWaste),
    proven: provenWaste >= bestWaste,
    nodes,
    unsolvable: false,
  };
}
