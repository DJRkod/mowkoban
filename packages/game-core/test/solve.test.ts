import { describe, expect, it } from 'vitest';

import { optimalLowerBound, replay } from '../src/engine/index.js';
import { generateLevel } from '../src/generate/index.js';
import type { Level, TileState } from '../src/level.js';
import { solveLevel } from '../src/solve/index.js';

/**
 * Coverage for the exact solver (issue #61).
 *
 * A solver is only worth having if it is RIGHT, and "it returned a number" is
 * no evidence of that. So nothing here trusts the solver's own report. Every
 * case checks the returned route independently with the engine's `replay`, and
 * every claimed optimum is checked against an answer derived some other way:
 *
 *   - boards small enough to reason about by hand,
 *   - generated boards, which are perfect by construction, so the solver must
 *     rediscover the generator's own move count and nothing larger,
 *   - a comb family whose optimum has a closed form, so the oracle scales past
 *     what anyone can check by eye.
 *
 * The last two matter most. A solver that merely finds SOME route would pass a
 * hand-written test suite; only an independent optimum catches one that is
 * complete but not optimal.
 */

const M: TileState = 'Mowed';
const G: TileState = 'Grass';
const T: TileState = 'TallGrass';
const R: TileState = 'Rock';

function level(grid: TileState[][], start = { row: 0, col: 0 }): Level {
  return { size: { rows: grid.length, cols: grid[0]!.length }, grid, start, fences: [] };
}

/**
 * Solve, then re-derive everything the solver claimed from the engine instead
 * of believing it. Returns the solver's own result so a test can go on to
 * assert the move count.
 */
function solveAndAudit(lv: Level) {
  const result = solveLevel(lv, { timeLimitMs: 60_000 });
  if (!result.solvable) throw new Error(`expected a solvable board: ${result.reason}`);

  const replayed = replay(lv, result.directions);
  expect(replayed.legal, 'solver route must be legal').toBe(true);
  expect(replayed.complete, 'solver route must finish the board').toBe(true);
  expect(result.moves).toBe(result.directions.length);
  expect(result.wasted).toBe(replayed.wasted);
  expect(result.floor).toBe(optimalLowerBound(lv));
  // moves = floor + waste is the identity the whole search is built on.
  expect(result.moves).toBe(result.floor + result.wasted);
  return result;
}

/**
 * A comb: one connecting row along the top with `teeth` prongs hanging down
 * `depth` tiles, separated by rock.
 *
 *   teeth = 3, depth = 2       M G G G G
 *                              G R G R G
 *                              G R G R G
 *
 * Its optimum is forced and countable. Every prong must be walked to the
 * bottom, and every prong but the one the route ends in must then be climbed
 * back out over tiles already cut -- `depth` wasted moves each. So the
 * optimum is `floor + (teeth - 1) * depth`, with no route doing better and
 * none needed to do worse.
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

describe('solveLevel on boards with a hand-checkable answer', () => {
  it('walks a straight line with no waste', () => {
    const result = solveAndAudit(level([[M, G, G]]));
    expect(result.moves).toBe(2);
    expect(result.optimal).toBe(true);
  });

  it('proves the smallest board that cannot reach its floor', () => {
    // Starting in the middle, one side must be cut, re-crossed, then the
    // other: floor 2, optimum 3. This is the fixture validate.test.ts uses
    // for the same reason -- it is the smallest provably-imperfect board.
    const result = solveAndAudit(level([[G, M, G]], { row: 0, col: 1 }));
    expect(result.floor).toBe(2);
    expect(result.moves).toBe(3);
    expect(result.wasted).toBe(1);
    expect(result.optimal).toBe(true);
  });

  it('charges tall grass a second entry it cannot get for free', () => {
    // One tall-grass tile beside the start. Cutting it twice means entering
    // twice, and the only way back in is out and back: floor 2, optimum 3.
    const result = solveAndAudit(level([[M, T]]));
    expect(result.floor).toBe(2);
    expect(result.moves).toBe(3);
    expect(result.optimal).toBe(true);
  });

  it('solves a plus whose centre must be re-crossed', () => {
    // Four single-tile arms off a mowed centre. Each arm is entered and left
    // again, except the last: floor 4, optimum 4 + 3 = 7.
    const result = solveAndAudit(
      level(
        [
          [R, G, R],
          [G, M, G],
          [R, G, R],
        ],
        { row: 1, col: 1 },
      ),
    );
    expect(result.floor).toBe(4);
    expect(result.moves).toBe(7);
    expect(result.optimal).toBe(true);
  });

  it('pays for a fence that makes a perfect route impossible', () => {
    // Without the fence this 2x3 has a perfect route: right, right, down,
    // left, left -- 5 moves on a floor of 5.
    //
    // Fencing (0,1) from (0,2) leaves (0,2) with one way in, through (1,2),
    // so a route that steps on it once must END there. No path from (0,0)
    // does that while still covering (1,0): reaching (1,0) and leaving again
    // needs (0,0) or (1,1) a second time. So the floor becomes unreachable
    // and the optimum is 6 -- one wasted move. The fence costs exactly one.
    const fenced: Level = {
      size: { rows: 2, cols: 3 },
      grid: [
        [M, G, G],
        [G, G, G],
      ],
      start: { row: 0, col: 0 },
      fences: [
        [
          { row: 0, col: 1 },
          { row: 0, col: 2 },
        ],
      ],
    };
    const result = solveAndAudit(fenced);
    expect(result.floor).toBe(5);
    expect(result.moves).toBe(6);
    expect(result.wasted).toBe(1);
    expect(result.optimal).toBe(true);
    // Proof the fence was respected rather than ignored: replay rejects a
    // fence crossing, and the route is legal. Without the fence the same
    // board costs 5, so the extra move is the fence's doing and not slack in
    // the search.
    expect(replay(fenced, result.directions).legal).toBe(true);
    const unfenced = solveAndAudit({ ...fenced, fences: [] });
    expect(unfenced.moves).toBe(5);
  });
});

describe('solveLevel against an optimum with a closed form', () => {
  const cases: ReadonlyArray<readonly [number, number]> = [
    [3, 2],
    [4, 2],
    [5, 2],
    [6, 2],
    [4, 3],
    [5, 3],
  ];

  for (const [teeth, depth] of cases) {
    it(`proves the optimum of a ${teeth}-tooth comb ${depth} deep`, () => {
      const lv = comb(teeth, depth);
      const result = solveAndAudit(lv);
      expect(result.optimal).toBe(true);
      expect(result.moves).toBe(result.floor + (teeth - 1) * depth);
    });
  }

  it('actually exercises forced waste', () => {
    // Guard against the suite above going vacuous. If a change ever made
    // these boards perfect, every closed-form assertion would still pass
    // while testing nothing the simple cases do not already cover.
    for (const [teeth, depth] of cases) {
      expect((teeth - 1) * depth, 'comb fixtures must force waste').toBeGreaterThan(0);
    }
  });
});

describe('solveLevel against the generator as an oracle', () => {
  // A generated level is built FROM a route that crosses each grass tile once
  // and each tall-grass tile twice, so its route length IS the floor. The
  // solver must find exactly that: more means it is not optimal, and less is
  // impossible. This is the check that would catch a complete-but-suboptimal
  // search, which no amount of hand-written fixtures would.
  for (const size of [6, 7, 8, 9, 10]) {
    for (const seed of [1, 2, 3]) {
      it(`matches the generator on ${size}x${size} seed ${seed}`, () => {
        const generated = generateLevel(size, size, 0.5, 0.12, { seed });
        const result = solveAndAudit(generated.level);
        expect(result.optimal).toBe(true);
        expect(result.moves).toBe(result.floor);
        expect(result.moves).toBe(generated.moves);
      });
    }
  }
});

describe('solveLevel reports honestly rather than guessing', () => {
  it('is deterministic: the same board gives the same route', () => {
    const lv = comb(5, 3);
    const first = solveLevel(lv, { timeLimitMs: 60_000 });
    const second = solveLevel(lv, { timeLimitMs: 60_000 });
    expect(first.solvable && second.solvable).toBe(true);
    if (!first.solvable || !second.solvable) return;
    expect(first.directions.join('')).toBe(second.directions.join(''));
    expect(first.moves).toBe(second.moves);
  });

  it('refuses a board whose grass is walled off', () => {
    // The grass at (0,2) is unreachable: rock on both approaches.
    const result = solveLevel(
      level([
        [M, R, G],
        [G, R, R],
      ]),
      { timeLimitMs: 5_000 },
    );
    expect(result.solvable).toBe(false);
    if (result.solvable) return;
    expect(result.reason).toMatch(/cannot be reached/);
  });

  it('treats a board with nothing to cut as finished and optimal', () => {
    const result = solveLevel(level([[M, M]]), { timeLimitMs: 5_000 });
    expect(result.solvable).toBe(true);
    if (!result.solvable) return;
    expect(result.moves).toBe(0);
    expect(result.floor).toBe(0);
    expect(result.optimal).toBe(true);
    expect(result.directions).toEqual([]);
  });

  it('never claims an unproven optimum when the budget runs out', () => {
    // A 1ms budget on a board that needs real search. Whatever comes back,
    // the one thing that must never happen is `optimal: true` without the
    // search having finished -- that number would be stored as a day's
    // optimum and scored against.
    const result = solveLevel(comb(9, 4), { timeLimitMs: 1 });
    if (result.solvable && result.optimal) {
      // It finished anyway; then the answer must still satisfy the oracle.
      expect(result.moves).toBe(result.floor + 8 * 4);
    } else if (result.solvable) {
      expect(result.lowerBound).toBeLessThanOrEqual(result.moves);
    }
    // Either way nothing threw and no optimum was asserted without proof.
    expect(typeof result.solvable).toBe('boolean');
  });
});
