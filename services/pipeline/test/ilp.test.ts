/* The integer program (`mowSolveILP`), tested against answers derived some
 * other way.
 *
 * This solver is load-bearing: it is what settles a filled silhouette, which
 * the depth-first search cannot. So it is not enough that it returns a number
 * and calls it optimal -- a wrong formulation would do exactly that, and the
 * number would become a real puzzle day's optimum. Every case here
 *
 *   - replays the returned route with the ENGINE, so the route is checked by
 *     the same code that judges a player, not by the solver's own accounting,
 *   - compares the move count against an oracle: a board small enough to
 *     reason about, or a comb whose optimum has a closed form.
 *
 * The comb family matters most. Its optimum grows with the board, so it keeps
 * testing the formulation past the size anyone can check by eye -- and it is
 * built to force waste, which is the whole case the floor cannot predict.
 */
import { describe, expect, it } from 'vitest';

import { optimalLowerBound, pathToDirections, replay } from '@mowkoban/game-core/engine';
import { buildSolveGraph } from '@mowkoban/game-core/solve';
import type { Level, TileState } from '@mowkoban/game-core/engine';

import { edgeList, eulerWalk, solveLevelIlp } from '../src/solve/ilp.js';

const M: TileState = 'Mowed';
const G: TileState = 'Grass';
const T: TileState = 'TallGrass';
const R: TileState = 'Rock';

function level(grid: TileState[][], start = { row: 0, col: 0 }): Level {
  return { size: { rows: grid.length, cols: grid[0]!.length }, grid, start, fences: [] };
}

/**
 * A comb: a connecting top row with `teeth` prongs hanging down `depth`,
 * separated by rock. Every prong must be walked to the bottom and climbed back
 * out except the one the route ends in, so the optimum is
 * `floor + (teeth - 1) * depth`.
 */
function comb(teeth: number, depth: number): Level {
  const cols = teeth * 2 - 1;
  const grid: TileState[][] = [Array.from({ length: cols }, () => G)];
  for (let row = 1; row <= depth; row++) {
    grid.push(Array.from({ length: cols }, (_, col) => (col % 2 === 0 ? G : R)));
  }
  grid[0]![0] = M;
  return level(grid);
}

/** Solve, then re-derive the claim from the engine instead of believing it. */
async function solveAndAudit(lv: Level) {
  const result = await solveLevelIlp(lv, { timeLimitMs: 120_000 });
  if (!result.solved) throw new Error(`expected a solved board: ${result.reason}`);

  const graph = buildSolveGraph(lv);
  const directions = pathToDirections(result.route.map((node) => graph.cells[node]!));
  const replayed = replay(lv, directions);
  expect(replayed.legal, 'route must be legal').toBe(true);
  expect(replayed.complete, 'route must finish the board').toBe(true);
  expect(directions.length, 'reported moves must match the route').toBe(result.moves);
  return { ...result, directions, wasted: replayed.wasted, floor: optimalLowerBound(lv) };
}

describe('the integer program on boards with a hand-checkable answer', () => {
  it('walks a straight line with no waste', async () => {
    const result = await solveAndAudit(level([[M, G, G]]));
    expect(result.moves).toBe(2);
    expect(result.optimal).toBe(true);
  });

  it('proves the smallest board that cannot reach its floor', async () => {
    const result = await solveAndAudit(level([[G, M, G]], { row: 0, col: 1 }));
    expect(result.floor).toBe(2);
    expect(result.moves).toBe(3);
    expect(result.optimal).toBe(true);
  });

  it('charges tall grass a second entry it cannot get for free', async () => {
    const result = await solveAndAudit(level([[M, T]]));
    expect(result.floor).toBe(2);
    expect(result.moves).toBe(3);
    expect(result.optimal).toBe(true);
  });

  it('solves a plus whose centre must be re-crossed', async () => {
    const result = await solveAndAudit(
      level([[R, G, R], [G, M, G], [R, G, R]], { row: 1, col: 1 }),
    );
    expect(result.floor).toBe(4);
    expect(result.moves).toBe(7);
    expect(result.optimal).toBe(true);
  });

  it('respects a fence, which here costs exactly one move', async () => {
    const grid: TileState[][] = [
      [M, G, G],
      [G, G, G],
    ];
    const open = await solveAndAudit(level(grid.map((r) => [...r])));
    expect(open.moves).toBe(5);
    const fenced = await solveAndAudit({
      ...level(grid.map((r) => [...r])),
      fences: [[{ row: 0, col: 1 }, { row: 0, col: 2 }]],
    });
    expect(fenced.moves).toBe(6);
    expect(fenced.optimal).toBe(true);
  });
});

describe('the integer program against an optimum with a closed form', () => {
  const cases: ReadonlyArray<readonly [number, number]> = [
    [3, 2],
    [5, 2],
    [6, 3],
    [8, 3],
    [9, 4],
  ];

  for (const [teeth, depth] of cases) {
    it(`proves the optimum of a ${teeth}-tooth comb ${depth} deep`, async () => {
      const lv = comb(teeth, depth);
      const result = await solveAndAudit(lv);
      expect(result.optimal).toBe(true);
      expect(result.moves).toBe(result.floor + (teeth - 1) * depth);
      // These boards must actually force waste, or they test nothing the
      // straight-line case does not.
      expect(result.wasted).toBeGreaterThan(0);
    });
  }
});

describe('the pieces of the formulation', () => {
  it('lists each walkable adjacency exactly once', () => {
    // A 2x2 of open ground has four edges, not eight: the edge list is
    // undirected, and counting both directions would double every traversal
    // in the objective and halve the reported optimum.
    const graph = buildSolveGraph(level([[M, G], [G, G]]));
    const edges = edgeList(graph);
    expect(edges).toHaveLength(4);
    for (const edge of edges) expect(edge.a).toBeLessThan(edge.b);
  });

  it('omits an edge a fence blocks', () => {
    const graph = buildSolveGraph({
      ...level([[M, G], [G, G]]),
      fences: [[{ row: 0, col: 0 }, { row: 0, col: 1 }]],
    });
    expect(edgeList(graph)).toHaveLength(3);
  });

  it('walks every traversal once, revisiting an edge the count repeats', () => {
    // Two tiles, the edge between them walked twice: out and back.
    const walk = eulerWalk([{ a: 0, b: 1 }], [2], 2, 0);
    expect(walk).toEqual([0, 1, 0]);
  });

  it('refuses a chosen edge set that is not one walk from the start', () => {
    // Tile 0 alone, with a disconnected edge between 1 and 2. Hierholzer can
    // only reach what is connected to the start, so this must come back null
    // rather than a partial walk presented as a solution.
    expect(eulerWalk([{ a: 1, b: 2 }], [1], 3, 0)).toBeNull();
  });
});
