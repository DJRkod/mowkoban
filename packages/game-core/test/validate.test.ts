import { describe, expect, it } from 'vitest';

import { optimalLowerBound, replay, type Cell, type Direction } from '../src/engine/index.js';
import { validateLevel } from '../src/generate/index.js';
import type { Level } from '../src/level.js';

/**
 * Coverage for `validateLevel`'s perfection setting (U1).
 *
 * The two fixtures below are the whole point of this suite: one board that
 * admits a route with no wasted step, and one that provably does not. Before
 * the setting existed only the first shape could reach the validator, so every
 * assertion about the second is new ground.
 */

/**
 * 3x3 reference level, shared with engine.test.ts:
 *
 *   Mowed     Grass  Grass
 *   TallGrass Grass  Grass
 *   Grass     Grass  Grass
 *
 * One fence between (0,1) and (1,1). Floor: 7 grass + 2 * 1 tall = 9, and the
 * route below reaches it, so this board HAS a perfect route.
 */
function perfectLevel(): Level {
  return {
    size: { rows: 3, cols: 3 },
    grid: [
      ['Mowed', 'Grass', 'Grass'],
      ['TallGrass', 'Grass', 'Grass'],
      ['Grass', 'Grass', 'Grass'],
    ],
    start: { row: 0, col: 0 },
    fences: [
      [
        { row: 0, col: 1 },
        { row: 1, col: 1 },
      ],
    ],
  };
}

const PERFECT_ROUTE: Direction[] = ['D', 'D', 'U', 'R', 'D', 'R', 'U', 'U', 'L'];

/**
 * The smallest board with no perfect route:
 *
 *   Grass  Mowed  Grass
 *
 * Started in the middle. Both ends must be reached, and the only way between
 * them is back through the centre, so any completing route steps on an
 * already-mowed tile exactly once. Floor is 2 (two grass tiles); the optimum
 * is 3, provable by inspection: one move to an end, one back through the
 * centre, one to the other end.
 *
 * This is the shape the jack-o'-lantern is a 12x12 instance of.
 */
function imperfectLevel(): Level {
  return {
    size: { rows: 1, cols: 3 },
    grid: [['Grass', 'Mowed', 'Grass']],
    start: { row: 0, col: 1 },
    fences: [],
  };
}

const IMPERFECT_ROUTE: Direction[] = ['L', 'R', 'R'];

/** The imperfect board as the authored pipeline will present it. */
function imperfectValidatable(overrides: Record<string, unknown> = {}) {
  return {
    level: imperfectLevel(),
    solution: { directions: IMPERFECT_ROUTE },
    moves: 3,
    optimalMoves: 3,
    ...overrides,
  };
}

describe('the fixtures are what this suite claims they are', () => {
  it('the perfect board reaches its floor with no wasted step', () => {
    const level = perfectLevel();
    const result = replay(level, PERFECT_ROUTE);
    expect(optimalLowerBound(level)).toBe(9);
    expect(result).toEqual({ legal: true, moves: 9, wasted: 0, complete: true });
  });

  it('the imperfect board cannot reach its floor: 3 moves against a floor of 2', () => {
    const level = imperfectLevel();
    const result = replay(level, IMPERFECT_ROUTE);
    expect(optimalLowerBound(level)).toBe(2);
    expect(result).toEqual({ legal: true, moves: 3, wasted: 1, complete: true });
  });
});

describe('perfection off: a hand-authored board (AE1, R1)', () => {
  it('accepts a board whose best route wastes a step', () => {
    const result = validateLevel(imperfectValidatable(), { perfect: false });
    expect(result.issues).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('still accepts a board that does admit a perfect route', () => {
    // The relaxation drops two complaints; it is not a licence for anything
    // else. A generated-shape board must not start failing under it.
    const result = validateLevel(
      {
        level: perfectLevel(),
        solution: { directions: PERFECT_ROUTE },
        moves: 9,
        optimalMoves: 9,
      },
      { perfect: false },
    );
    expect(result.issues).toEqual([]);
    expect(result.valid).toBe(true);
  });
});

describe('perfection on: a level built from its own route (AE2, R2)', () => {
  it('refuses the same board and route when the setting is omitted', () => {
    // The assertion that fails if the argument is ignored in the permissive
    // direction: omitting it must give the strict rule, not the relaxed one.
    const result = validateLevel(imperfectValidatable());
    expect(result.valid).toBe(false);
    expect(result.issues).toEqual([
      '1 wasted step(s): not a perfect run',
      'move count is above the theoretical minimum',
    ]);
  });

  it('refuses it just the same when the setting is passed explicitly', () => {
    const result = validateLevel(imperfectValidatable(), { perfect: true });
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('1 wasted step(s): not a perfect run');
  });

  it('still accepts a perfect route', () => {
    const result = validateLevel({
      level: perfectLevel(),
      solution: { directions: PERFECT_ROUTE },
      moves: 9,
      optimalMoves: 9,
    });
    expect(result.issues).toEqual([]);
    expect(result.valid).toBe(true);
  });
});

describe('the stored optimum must be the route length (AE6, R3)', () => {
  it('refuses an optimum below the route length, with the setting off', () => {
    // The case the old check ACCEPTED and this one must refuse: an optimum
    // equal to the floor on a board whose route is longer. That is the
    // notebook's timed-out-solver shape -- a number that was never proven.
    const level = imperfectLevel();
    expect(optimalLowerBound(level)).toBe(2);
    const result = validateLevel(imperfectValidatable({ optimalMoves: 2 }), { perfect: false });
    expect(result.valid).toBe(false);
    expect(result.issues).toEqual([
      'stored optimal move count is not the length of the stored route',
    ]);
  });

  it('refuses an optimum above the route length, with the setting off', () => {
    const result = validateLevel(imperfectValidatable({ optimalMoves: 4 }), { perfect: false });
    expect(result.valid).toBe(false);
    expect(result.issues).toContain(
      'stored optimal move count is not the length of the stored route',
    );
  });

  it('refuses a mismatched optimum with the setting on too: the check is not gated', () => {
    const result = validateLevel({
      level: perfectLevel(),
      solution: { directions: PERFECT_ROUTE },
      moves: 9,
      optimalMoves: 8,
    });
    expect(result.valid).toBe(false);
    expect(result.issues).toContain(
      'stored optimal move count is not the length of the stored route',
    );
  });

  it('skips the check when no optimum is stored: absent is not a wrong claim', () => {
    const result = validateLevel(
      { level: imperfectLevel(), solution: { directions: IMPERFECT_ROUTE }, moves: 3 },
      { perfect: false },
    );
    expect(result.issues).toEqual([]);
    expect(result.valid).toBe(true);
  });
});

describe('perfection off does not disable the other checks (AE3, R4)', () => {
  it('refuses a route that walks off the board', () => {
    const result = validateLevel(
      imperfectValidatable({ solution: { directions: ['L', 'L'] }, moves: 2, optimalMoves: 2 }),
      { perfect: false },
    );
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toMatch(/illegal move/);
  });

  it('refuses a route that leaves the board unmowed', () => {
    // One direction changed. With perfection off, wasted steps are not a
    // complaint, so incompleteness is the ONLY issue -- which is precisely
    // what proves the replay still ran.
    const result = validateLevel(
      imperfectValidatable({
        solution: { directions: ['L', 'R', 'L'] },
        moves: 3,
        optimalMoves: 3,
      }),
      { perfect: false },
    );
    expect(result.valid).toBe(false);
    expect(result.issues).toEqual(['board is not fully mowed at the end']);
  });

  it('refuses a cell path that does not begin on the start cell', () => {
    const cells: Cell[] = [
      { row: 0, col: 0 },
      { row: 0, col: 1 },
      { row: 0, col: 2 },
    ];
    const result = validateLevel(
      imperfectValidatable({ solution: { cells }, moves: 2, optimalMoves: 2 }),
      { perfect: false },
    );
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('route does not start on the start cell');
  });

  it('refuses a stored move count that disagrees with the route', () => {
    const result = validateLevel(imperfectValidatable({ moves: 4 }), { perfect: false });
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('stored move count disagrees with the route');
  });

  it('refuses a board whose start tile is not mowed', () => {
    const level = imperfectLevel();
    level.grid[0]![1] = 'Grass';
    const result = validateLevel(
      { level, solution: { directions: IMPERFECT_ROUTE }, moves: 3, optimalMoves: 3 },
      { perfect: false },
    );
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('starting tile is not mowed');
  });

  it('still refuses a solution it cannot replay at all', () => {
    const result = validateLevel(
      { level: imperfectLevel(), solution: {}, moves: 3, optimalMoves: 3 },
      { perfect: false },
    );
    expect(result.valid).toBe(false);
    expect(result.issues).toEqual(['no usable solution to replay']);
  });
});

describe('the floor is reported, not re-checked (R5)', () => {
  it('reports the floor with the setting off, on a board that exceeds it', () => {
    const result = validateLevel(imperfectValidatable(), { perfect: false });
    expect(result.lowerBound).toBe(2);
    expect(result.moves).toBe(3);
  });

  it('reports the floor with the setting on', () => {
    const result = validateLevel({
      level: perfectLevel(),
      solution: { directions: PERFECT_ROUTE },
      moves: 9,
      optimalMoves: 9,
    });
    expect(result.lowerBound).toBe(9);
  });

  it('reports the floor even when the verdict is invalid', () => {
    const result = validateLevel(imperfectValidatable());
    expect(result.valid).toBe(false);
    expect(result.lowerBound).toBe(2);
  });
});
