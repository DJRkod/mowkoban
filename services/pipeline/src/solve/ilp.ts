/**
 * The integer program: the port of `mowSolveILP` and `mowEulerWalk` from the
 * Wolfram prototype (Algorithm/Mowkoban 2.0.nb).
 *
 * WHY THIS AND NOT ONLY THE SEARCH. `MowSolveLevel` runs the integer program
 * FIRST, with three quarters of its time budget, and only falls back to the
 * depth-first search. That ordering is not arbitrary. The search's lower
 * bounds read board structure -- separated patches, narrow corridors, lopsided
 * parity -- and a large open silhouette has none of it, so almost nothing
 * prunes and the search can run for hours without settling a 12x12. The LP
 * relaxation is strong exactly there. The two methods cover each other's weak
 * cases, which is why the notebook carries both and why porting only one left
 * a real board unprovable.
 *
 * THE FORMULATION. Variables are per-EDGE traversal counts rather than a
 * sequence of moves, which is what makes the model small: a few hundred
 * integers instead of a search space of permutations.
 *
 *   x_e  how many times edge e is walked          (0..4)
 *   y_i  slack absorbing surplus visits to tile i (0..8)
 *   z_i  1 if the walk ENDS on tile i             (0..1), exactly one set
 *
 * For each tile, counting the edge-ends that touch it:
 *
 *   sum of x_e over edges at i  -  2 y_i  +  z_i  =  2 need_i + [i is start]
 *
 * A walk is at tile i some number of times, and each visit uses two incident
 * edge-ends except at the walk's two ends, which use one. Rearranged, the
 * equality says `visits_i = y_i + need_i + [i is start]`, so every tile is
 * entered at least as often as it needs cutting -- and the parity that makes
 * an Eulerian walk exist falls out of the same equation. Minimising the total
 * of x is minimising moves, because every move is one edge traversal.
 *
 * CONNECTIVITY IS LAZY. Degree and parity alone permit a solution in several
 * disconnected pieces, which is not a walk. Rather than forbid that up front
 * (exponentially many constraints), solve, look for a piece that holds grass
 * but not the start, and add one cut saying that piece must be entered:
 *
 *   sum of x_e leaving S  +  sum of z_i in S  >=  2
 *
 * Then solve again. Each round's objective is a valid lower bound on the true
 * optimum, because adding cuts can only make the problem harder -- so even a
 * run that never reaches a connected solution leaves a real bound behind.
 *
 * NEVER IN THE CLIENT. This lives in the pipeline, not in game-core, so the
 * WebAssembly solver cannot enter a package `apps/web` imports. game-core's
 * own solver stays dependency-free for the same reason.
 */
import loadHighs from 'highs';

import { buildSolveGraph, NO_NODE, type SolveGraph } from '@mowkoban/game-core/solve';
import type { Level } from '@mowkoban/game-core/engine';

/** Traversal cap per edge, from the notebook. An edge walked five times or
 * more could drop two walks and still be a walk, so the cap loses nothing. */
const MAX_EDGE_WALKS = 4;
/** Surplus-visit cap per tile, from the notebook: eight wasted passes would
 * need more edge-walks than four edges at four walks can supply. */
const MAX_TILE_SLACK = 8;

export interface IlpOptions {
  timeLimitMs: number;
}

export type IlpOutcome =
  | {
      solved: true;
      /** The route as node indices into `graph.cells`, start first. */
      route: number[];
      /** Total moves, equal to the objective. */
      moves: number;
      /** Best lower bound on moves proven along the way. */
      lowerBound: number;
      /** True when the bound meets the route: proven optimal. */
      optimal: boolean;
      rounds: number;
      elapsedMs: number;
    }
  | {
      solved: false;
      /** Why no route came back. */
      reason: string;
      /** Best lower bound proven before giving up; 0 when none was. */
      lowerBound: number;
      rounds: number;
      elapsedMs: number;
    };

interface Edge {
  a: number;
  b: number;
}

/** The undirected edge list: each walkable adjacency once, low index first. */
export function edgeList(graph: SolveGraph): Edge[] {
  const edges: Edge[] = [];
  for (let node = 0; node < graph.nodeCount; node++) {
    for (let k = 0; k < 4; k++) {
      const other = graph.adjacency[node * 4 + k]!;
      if (other !== NO_NODE && other > node) edges.push({ a: node, b: other });
    }
  }
  return edges;
}

/**
 * Walk every chosen edge exactly as many times as the solution says, starting
 * at `start` (Hierholzer's method, as `mowEulerWalk`).
 *
 * Returns the tile sequence, or null when the multiset is not a single walk
 * from `start` -- which the connectivity cuts are there to prevent, so a null
 * here means the model and this routine disagree rather than that the board is
 * hard.
 */
export function eulerWalk(
  edges: readonly Edge[],
  counts: readonly number[],
  nodeCount: number,
  start: number,
): number[] | null {
  // One entry per traversal, so an edge walked twice appears twice.
  const incident: number[][] = Array.from({ length: nodeCount }, () => []);
  const edgeOf: number[] = [];
  for (let e = 0; e < edges.length; e++) {
    for (let n = 0; n < counts[e]!; n++) {
      const id = edgeOf.length;
      edgeOf.push(e);
      incident[edges[e]!.a]!.push(id);
      incident[edges[e]!.b]!.push(id);
    }
  }
  const total = edgeOf.length;
  if (total === 0) return [start];

  const used = new Uint8Array(total);
  const cursor = new Int32Array(nodeCount);
  const stack: number[] = [start];
  const walk: number[] = [];
  while (stack.length > 0) {
    const v = stack[stack.length - 1]!;
    const list = incident[v]!;
    // Skip traversals already spent; the cursor never rewinds, which is what
    // keeps Hierholzer linear rather than quadratic.
    let at = cursor[v]!;
    while (at < list.length && used[list[at]!] === 1) at++;
    cursor[v] = at;
    if (at === list.length) {
      walk.push(v);
      stack.pop();
    } else {
      const id = list[at]!;
      used[id] = 1;
      cursor[v] = at + 1;
      const edge = edges[edgeOf[id]!]!;
      stack.push(edge.a === v ? edge.b : edge.a);
    }
  }
  walk.reverse();
  // Every traversal must appear, or the chosen edges were not one walk.
  if (walk.length !== total + 1) return null;
  return walk;
}

/** Components of the subgraph on edges actually walked. */
function componentsOf(
  edges: readonly Edge[],
  counts: readonly number[],
  nodeCount: number,
): number[] {
  const label = new Int32Array(nodeCount).fill(-1);
  const neighbours: number[][] = Array.from({ length: nodeCount }, () => []);
  for (let e = 0; e < edges.length; e++) {
    if (counts[e]! <= 0) continue;
    neighbours[edges[e]!.a]!.push(edges[e]!.b);
    neighbours[edges[e]!.b]!.push(edges[e]!.a);
  }
  let next = 0;
  for (let i = 0; i < nodeCount; i++) {
    if (label[i] !== -1) continue;
    const id = next++;
    label[i] = id;
    const queue = [i];
    for (let head = 0; head < queue.length; head++) {
      for (const y of neighbours[queue[head]!]!) {
        if (label[y] === -1) {
          label[y] = id;
          queue.push(y);
        }
      }
    }
  }
  return [...label];
}

/** CPLEX LP text for the current cut set. */
function buildModel(
  graph: SolveGraph,
  edges: readonly Edge[],
  cuts: readonly number[][],
): string {
  const { nodeCount, need, start } = graph;
  const lines: string[] = [];
  lines.push('Minimize');
  lines.push(' moves: ' + edges.map((_, e) => `x${e}`).join(' + '));
  lines.push('Subject To');

  // One equality per tile, tying its edge-ends to the cuts it still needs.
  const atTile: number[][] = Array.from({ length: nodeCount }, () => []);
  for (let e = 0; e < edges.length; e++) {
    atTile[edges[e]!.a]!.push(e);
    atTile[edges[e]!.b]!.push(e);
  }
  for (let i = 0; i < nodeCount; i++) {
    const terms = atTile[i]!.map((e) => `x${e}`);
    const rhs = 2 * need[i]! + (i === start ? 1 : 0);
    const expr = terms.length > 0 ? terms.join(' + ') + ' ' : '';
    lines.push(` t${i}: ${expr}- 2 y${i} + z${i} = ${rhs}`);
  }
  // Exactly one tile is the walk's far end.
  lines.push(' zsum: ' + Array.from({ length: nodeCount }, (_, i) => `z${i}`).join(' + ') + ' = 1');

  // Each piece holding grass but not the start must be walked into.
  cuts.forEach((piece, index) => {
    const inPiece = new Uint8Array(nodeCount);
    for (const node of piece) inPiece[node] = 1;
    const boundary: string[] = [];
    for (let e = 0; e < edges.length; e++) {
      if (inPiece[edges[e]!.a]! + inPiece[edges[e]!.b]! === 1) boundary.push(`x${e}`);
    }
    const ends = piece.map((node) => `z${node}`);
    lines.push(` cut${index}: ${[...boundary, ...ends].join(' + ')} >= 2`);
  });

  lines.push('Bounds');
  for (let e = 0; e < edges.length; e++) lines.push(` 0 <= x${e} <= ${MAX_EDGE_WALKS}`);
  for (let i = 0; i < nodeCount; i++) lines.push(` 0 <= y${i} <= ${MAX_TILE_SLACK}`);
  for (let i = 0; i < nodeCount; i++) lines.push(` 0 <= z${i} <= 1`);
  lines.push('Generals');
  lines.push(
    ' ' +
      [
        ...edges.map((_, e) => `x${e}`),
        ...Array.from({ length: nodeCount }, (_, i) => `y${i}`),
        ...Array.from({ length: nodeCount }, (_, i) => `z${i}`),
      ].join(' '),
  );
  lines.push('End');
  return lines.join('\n');
}

/**
 * Solve a level with the integer program, adding connectivity cuts until the
 * chosen edges form one walk.
 */
export async function solveLevelIlp(level: Level, options: IlpOptions): Promise<IlpOutcome> {
  const startedAt = Date.now();
  const deadline = startedAt + options.timeLimitMs;
  const graph = buildSolveGraph(level);
  const edges = edgeList(graph);

  if (graph.totalNeed === 0) {
    return {
      solved: true,
      route: [graph.start],
      moves: 0,
      lowerBound: 0,
      optimal: true,
      rounds: 0,
      elapsedMs: Date.now() - startedAt,
    };
  }

  const highs = await loadHighs();
  const cuts: number[][] = [];
  let lowerBound = 0;
  let rounds = 0;

  while (Date.now() < deadline) {
    rounds++;
    const remainingMs = deadline - Date.now();
    const result = highs.solve(buildModel(graph, edges, cuts), {
      output_flag: false,
      time_limit: Math.max(0.01, remainingMs / 1000),
    });

    if (result.Status === 'Infeasible') {
      return {
        solved: false,
        reason: 'the integer program is infeasible: the board admits no mowing walk',
        lowerBound,
        rounds,
        elapsedMs: Date.now() - startedAt,
      };
    }
    if (result.Status !== 'Optimal') {
      // Anything else (notably a time limit) leaves no proof, so the bound
      // from earlier rounds is all that survives.
      return {
        solved: false,
        reason: `integer program stopped with status "${result.Status}"`,
        lowerBound,
        rounds,
        elapsedMs: Date.now() - startedAt,
      };
    }

    const counts = edges.map((_, e) => Math.round(result.Columns[`x${e}`]?.Primal ?? 0));
    const endpoints = Array.from({ length: graph.nodeCount }, (_, i) =>
      Math.round(result.Columns[`z${i}`]?.Primal ?? 0),
    );
    const objective = counts.reduce((sum, c) => sum + c, 0);
    // Valid because cuts only ever tighten the model: this round's optimum
    // can never exceed the fully-cut optimum.
    lowerBound = Math.max(lowerBound, objective);

    const label = componentsOf(edges, counts, graph.nodeCount);
    const startLabel = label[graph.start]!;
    const stranded = new Map<number, number[]>();
    for (let i = 0; i < graph.nodeCount; i++) {
      if (label[i] === startLabel) continue;
      if (!stranded.has(label[i]!)) stranded.set(label[i]!, []);
      stranded.get(label[i]!)!.push(i);
    }
    const needy = [...stranded.values()].filter((piece) =>
      piece.some((node) => graph.need[node]! > 0),
    );

    if (needy.length === 0) {
      const walk = eulerWalk(edges, counts, graph.nodeCount, graph.start);
      if (walk === null) {
        return {
          solved: false,
          reason: 'the chosen edges did not form a single walk from the start',
          lowerBound,
          rounds,
          elapsedMs: Date.now() - startedAt,
        };
      }
      // The walk's far end must be the tile the model elected, or the parity
      // constraints and the reconstruction disagree.
      const electedEnd = endpoints.findIndex((v) => v === 1);
      const actualEnd = walk[walk.length - 1]!;
      if (electedEnd !== -1 && actualEnd !== electedEnd && walk.length > 1) {
        return {
          solved: false,
          reason: `walk ends on tile ${actualEnd} but the model elected ${electedEnd}`,
          lowerBound,
          rounds,
          elapsedMs: Date.now() - startedAt,
        };
      }
      return {
        solved: true,
        route: walk,
        moves: walk.length - 1,
        lowerBound,
        optimal: lowerBound >= walk.length - 1,
        rounds,
        elapsedMs: Date.now() - startedAt,
      };
    }

    for (const piece of needy) cuts.push(piece);
  }

  return {
    solved: false,
    reason: `no connected solution within ${options.timeLimitMs}ms`,
    lowerBound,
    rounds,
    elapsedMs: Date.now() - startedAt,
  };
}
