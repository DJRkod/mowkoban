/* The gate on hand-authored boards (U1).
 *
 * This suite is the whole of R4: it runs under `pnpm test`, which CI runs on
 * every push and pull request, so an authored board that does not replay
 * perfectly cannot reach production. There is no separate workflow step and
 * there should not be -- a check reachable only through `build` or e2e would
 * be a weaker gate wearing the same name.
 *
 * The negative fixtures are built HERE, as mutations of a valid board, rather
 * than checked into the corpus. Broken data in the corpus would have to be
 * excluded from every other assertion, and an exclusion list is the kind of
 * thing that quietly grows. Mutating a good board also proves the thing that
 * matters: that the validator reacts to the specific defect, not merely to
 * malformed input.
 */
import { describe, expect, it } from 'vitest';
import { optimalLowerBound } from '@mowkoban/game-core/engine';
import type { Level, TileState } from '@mowkoban/game-core/engine';
import { validateLevel } from '@mowkoban/game-core/generate';
import {
  AUTHORED_BOARDS,
  CORRIDOR,
  HOLLOW,
  MAX_AUTHORED_DIMENSION,
  MIN_AUTHORED_OPTIMAL,
  type AuthoredBoard,
} from '../src/authored/index.js';

/* The referee rejects a submitted route longer than this
 * (services/api/src/score/routes.ts). It is module-private there, so this is
 * a deliberate second copy rather than an import; it is a ceiling nothing
 * here approaches, and the assertion exists so a future authored board that
 * DID approach it fails at commit rather than at submission. */
const REFEREE_MAX_DIRECTIONS = 10_000;

function validatable(board: AuthoredBoard) {
  return {
    level: board.level,
    solution: { directions: [...board.directions] },
    moves: board.moves,
    optimalMoves: board.moves,
  };
}

/** A deep copy, so a mutation cannot leak into the shared corpus object. */
function clone(level: Level): Level {
  return {
    size: { ...level.size },
    grid: level.grid.map((row) => [...row]),
    start: { ...level.start },
    fences: level.fences.map(([a, b]) => [{ ...a }, { ...b }] as const) as Level['fences'],
  };
}

function withTile(board: AuthoredBoard, row: number, col: number, tile: TileState): Level {
  const level = clone(board.level);
  level.grid[row]![col] = tile;
  return level;
}

describe('the authored corpus', () => {
  it('is non-empty and matches its exported entries', () => {
    // A corpus that matched nothing would let every assertion below pass
    // vacuously -- the classic empty-glob green.
    expect(AUTHORED_BOARDS.length).toBeGreaterThan(0);
    expect(AUTHORED_BOARDS).toEqual(expect.arrayContaining([CORRIDOR, HOLLOW]));
    expect(AUTHORED_BOARDS).toHaveLength(2);
  });

  it('claims each date at most once', () => {
    const dates = AUTHORED_BOARDS.map((b) => b.date);
    expect(new Set(dates).size).toBe(dates.length);
  });

  it('names each board distinctly, and never by its date', () => {
    const names = AUTHORED_BOARDS.map((b) => b.name);
    expect(new Set(names).size).toBe(names.length);
    for (const board of AUTHORED_BOARDS) {
      expect(board.name).not.toContain(board.date);
      expect(board.name).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    }
  });

  it.each(AUTHORED_BOARDS.map((b) => [b.name, b] as const))(
    '%s replays perfectly at the theoretical minimum',
    (_name, board) => {
      const result = validateLevel(validatable(board));
      expect(result.issues).toEqual([]);
      expect(result.valid).toBe(true);
      expect(result.moves).toBe(board.moves);
      expect(result.lowerBound).toBe(board.moves);
    },
  );

  it.each(AUTHORED_BOARDS.map((b) => [b.name, b] as const))(
    '%s stores a move count equal to grass + 2 * tall grass',
    (_name, board) => {
      expect(board.moves).toBe(optimalLowerBound(board.level));
      expect(board.directions).toHaveLength(board.moves);
    },
  );

  it.each(AUTHORED_BOARDS.map((b) => [b.name, b] as const))(
    '%s sits within the supported maximum on both axes',
    (_name, board) => {
      expect(board.level.size.rows).toBeLessThanOrEqual(MAX_AUTHORED_DIMENSION);
      expect(board.level.size.cols).toBeLessThanOrEqual(MAX_AUTHORED_DIMENSION);
      expect(board.level.grid).toHaveLength(board.level.size.rows);
      for (const row of board.level.grid) {
        expect(row).toHaveLength(board.level.size.cols);
      }
    },
  );

  it.each(AUTHORED_BOARDS.map((b) => [b.name, b] as const))(
    '%s is playable and submittable: at least one move, below the referee cap',
    (_name, board) => {
      expect(board.moves).toBeGreaterThanOrEqual(MIN_AUTHORED_OPTIMAL);
      expect(board.moves).toBeLessThan(REFEREE_MAX_DIRECTIONS);
    },
  );

  /* R30. The premise this whole feature rests on is that a deliberate
   * silhouette can be routed perfectly by hand. A corpus of plain rectangles
   * would satisfy every assertion above while proving none of it, so at
   * least one board must carry rock tiles that are not merely a border. */
  it('contains at least one board whose rocks form an interior silhouette', () => {
    const hasInteriorRock = (level: Level): boolean => {
      const { rows, cols } = level.size;
      for (let row = 1; row < rows - 1; row++) {
        for (let col = 1; col < cols - 1; col++) {
          if (level.grid[row]![col] === 'Rock') return true;
        }
      }
      return false;
    };
    expect(AUTHORED_BOARDS.some((b) => hasInteriorRock(b.level))).toBe(true);
  });
});

describe('the gate rejects a board that does not replay perfectly', () => {
  it('fails a route that leaves a grass tile unmowed', () => {
    // Drop the last move: every other tile is mowed, one is not.
    const result = validateLevel({
      level: HOLLOW.level,
      solution: { directions: HOLLOW.directions.slice(0, -1) },
      moves: HOLLOW.moves - 1,
      optimalMoves: HOLLOW.moves - 1,
    });
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('board is not fully mowed at the end');
  });

  it('fails a route that retraces a step, even though the board ends mowed', () => {
    // Walk one tile out and back before the real route. Every tile still
    // gets mowed; the run is simply no longer perfect.
    const result = validateLevel({
      level: HOLLOW.level,
      solution: { directions: ['R', 'L', ...HOLLOW.directions] },
      moves: HOLLOW.moves + 2,
      optimalMoves: HOLLOW.moves,
    });
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toMatch(/wasted step/);
  });

  /* The failure that distinguishes "this drawing cannot be shipped" from
   * "this route is wrong": a board whose route is legal and complete but
   * longer than the floor. Without a solver the author sees this and cannot
   * tell whether a shorter route exists -- which is why the message it
   * produces has to be different from the incomplete case above. */
  it('fails a complete route that is longer than the theoretical minimum, and says so distinctly', () => {
    const result = validateLevel({
      level: HOLLOW.level,
      solution: { directions: ['R', 'L', ...HOLLOW.directions] },
      moves: HOLLOW.moves + 2,
      optimalMoves: HOLLOW.moves + 2,
    });
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('move count is above the theoretical minimum');
    expect(result.issues).not.toContain('board is not fully mowed at the end');
  });

  it('fails a stored move count that disagrees with the route', () => {
    const result = validateLevel({
      level: HOLLOW.level,
      solution: { directions: [...HOLLOW.directions] },
      moves: HOLLOW.moves + 1,
      optimalMoves: HOLLOW.moves,
    });
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('stored move count disagrees with the route');
  });

  it('fails a fence placed against a rock', () => {
    const result = validateLevel({
      level: {
        ...clone(HOLLOW.level),
        // (2,1) is grass, (2,2) is rock: a fence between them does nothing.
        fences: [[{ row: 2, col: 1 }, { row: 2, col: 2 }]],
      },
      solution: { directions: [...HOLLOW.directions] },
      moves: HOLLOW.moves,
      optimalMoves: HOLLOW.moves,
    });
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('a fence is placed against a rock');
  });

  it('fails a start tile that is not already mowed', () => {
    const result = validateLevel({
      level: withTile(HOLLOW, 0, 0, 'Grass'),
      solution: { directions: [...HOLLOW.directions] },
      moves: HOLLOW.moves,
      optimalMoves: HOLLOW.moves,
    });
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('starting tile is not mowed');
  });

  /* The mutation the plan names for this unit: change one tile of a good
   * board and the suite must notice. Turning an interior rock into grass
   * adds a tile the route never visits. */
  it('fails when a single tile of a valid board is changed', () => {
    const mutated = withTile(HOLLOW, 2, 2, 'Grass');
    const result = validateLevel({
      level: mutated,
      solution: { directions: [...HOLLOW.directions] },
      moves: HOLLOW.moves,
      optimalMoves: HOLLOW.moves,
    });
    expect(result.valid).toBe(false);
    expect(optimalLowerBound(mutated)).toBe(HOLLOW.moves + 1);
  });
});
