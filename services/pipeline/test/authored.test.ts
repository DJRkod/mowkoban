/* The gate on hand-authored boards (U1).
 *
 * This suite is the whole of R4: it runs under `pnpm test`, which CI runs on
 * every push and pull request, so an authored board whose route does not
 * replay legally and completely cannot reach production. There is no separate
 * workflow step and there should not be -- a check reachable only through
 * `build` or e2e would be a weaker gate wearing the same name.
 *
 * Boards here are validated with `perfect: false`, which is the setting the
 * placement path uses: a drawn silhouette need not admit a route with no
 * wasted step. Two consequences worth stating, because both are easy to lose:
 * a board that IS perfect must still pass the strict rule (otherwise no board
 * here is checked strictly any more), and the stored optimum must equal the
 * route length (otherwise the number the referee scores against was never
 * proven).
 *
 * The negative fixtures are built HERE, as mutations of a valid board, rather
 * than checked into the corpus. Broken data in the corpus would have to be
 * excluded from every other assertion, and an exclusion list is the kind of
 * thing that quietly grows. Mutating a good board also proves the thing that
 * matters: that the validator reacts to the specific defect, not merely to
 * malformed input.
 */
import { describe, expect, it } from 'vitest';
import { optimalLowerBound, replay } from '@mowkoban/game-core/engine';
import type { Level, TileState } from '@mowkoban/game-core/engine';
import { validateLevel } from '@mowkoban/game-core/generate';
/* The extract the 31 October board was transcribed from. Imported rather than
 * read at runtime: this package has no node types by design, and a static
 * import makes the comparison below type-checked against the real file. */
import extract from '../../../mockups/halloween-board/board.json';
import {
  AUTHORED_BOARDS,
  CORRIDOR,
  HOLLOW,
  JACK_O_LANTERN,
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

/** Exactly what `boardIsValid` in authoredCalendar.ts hands the validator. */
function validatable(board: AuthoredBoard) {
  return {
    level: board.level,
    solution: { directions: [...board.directions] },
    moves: board.moves,
    optimalMoves: board.optimalMoves,
  };
}

/** The setting the placement path uses. Named so the two modes read apart. */
const AS_AUTHORED = { perfect: false } as const;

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
    expect(AUTHORED_BOARDS).toEqual(expect.arrayContaining([CORRIDOR, HOLLOW, JACK_O_LANTERN]));
    expect(AUTHORED_BOARDS).toHaveLength(3);
  });

  it('holds exactly one board for 2026-10-31, and it is not a placeholder', () => {
    const halloween = AUTHORED_BOARDS.filter((b) => b.date === '2026-10-31');
    expect(halloween).toEqual([JACK_O_LANTERN]);
    expect(JACK_O_LANTERN.placeholder).toBeUndefined();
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
    '%s validates under the setting the placement path uses',
    (_name, board) => {
      const result = validateLevel(validatable(board), AS_AUTHORED);
      expect(result.issues).toEqual([]);
      expect(result.valid).toBe(true);
      expect(result.moves).toBe(board.moves);
      expect(result.lowerBound).toBe(optimalLowerBound(board.level));
    },
  );

  /* The vacuity guard for the strict check below.
   *
   * That check early-returns for a genuinely imperfect board, which is correct
   * -- but it means the whole body is skipped for every board when no board is
   * perfect. Both boards supplying the case today are placeholders whose own
   * comments say they are "meant to be REPLACED rather than kept", so the
   * corpus really could lose them. Without this assertion the strict check
   * would then execute nothing and still report green, taking with it the only
   * remaining enforcement that a perfect board's move count equals its floor
   * exactly (the sibling assertion below is a `>=`). */
  it('contains at least one board with a perfect route, so the strict check is not vacuous', () => {
    const perfect = AUTHORED_BOARDS.filter(
      (b) => replay(b.level, [...b.directions]).wasted === 0,
    );
    expect(perfect.length).toBeGreaterThan(0);
  });

  /* Without this, relaxing the setting would leave NO board here checked
   * strictly: every board validates permissively by construction, so a
   * wasteful typo in a route that is supposed to be perfect would stop being
   * caught and would silently redefine that board's optimum upward. A board
   * that can meet the strict rule must still meet it. */
  it.each(AUTHORED_BOARDS.map((b) => [b.name, b] as const))(
    '%s is also checked strictly when its route wastes nothing',
    (_name, board) => {
      const { wasted } = replay(board.level, [...board.directions]);
      if (wasted !== 0) return; // genuinely imperfect: the strict rule does not apply
      const result = validateLevel(validatable(board));
      expect(result.issues).toEqual([]);
      expect(result.valid).toBe(true);
      expect(board.moves).toBe(optimalLowerBound(board.level));
    },
  );

  it.each(AUTHORED_BOARDS.map((b) => [b.name, b] as const))(
    '%s stores a route length and a proven optimum that agree',
    (_name, board) => {
      // Not compared against grass + 2 * tall grass: on an imperfect board the
      // optimum sits above that floor. The invariant is that the shipped route
      // IS the proven-best one, which is what makes the stored optimum
      // trustworthy without this repo being able to prove minimality.
      expect(board.directions).toHaveLength(board.moves);
      expect(board.optimalMoves).toBe(board.moves);
      expect(board.moves).toBeGreaterThanOrEqual(optimalLowerBound(board.level));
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

describe("the 31 October jack-o'-lantern", () => {
  /* The assertion the literals below cannot make. Mirroring or rotating the
   * grid AND the route together preserves the move count, the wasted count, the
   * floor, legality and completion -- every derived fact stays right while the
   * grin lands above the eyes. Equality with the source is the only check that
   * notices, which is why the extract is read rather than restated. */
  it('is deep-equal to the extract it was transcribed from', () => {
    expect(JACK_O_LANTERN.level.size).toEqual(extract.level.size);
    expect(JACK_O_LANTERN.level.grid).toEqual(extract.level.grid);
    expect(JACK_O_LANTERN.level.start).toEqual(extract.level.start);
    expect(JACK_O_LANTERN.level.fences).toEqual(extract.level.fences);
    expect(JACK_O_LANTERN.directions.join('')).toBe(extract.route.directions);
    expect(JACK_O_LANTERN.moves).toBe(extract.route.moves);
  });

  /* Literals, not values read back from the board under test. Deriving the
   * expected numbers from the thing being checked would make this pass for any
   * board at all. */
  it('replays to exactly the facts the extract recorded', () => {
    const result = replay(JACK_O_LANTERN.level, [...JACK_O_LANTERN.directions]);
    expect(result.legal).toBe(true);
    expect(result.complete).toBe(true);
    expect(result.moves).toBe(130);
    expect(result.wasted).toBe(8);
    expect(optimalLowerBound(JACK_O_LANTERN.level)).toBe(122);

    // And the extract agrees, so the two sources cannot drift apart silently.
    expect(extract.verifiedAgainstEngine.illegalSteps).toBe(0);
    expect(extract.verifiedAgainstEngine.completesBoard).toBe(true);
    expect(extract.verifiedAgainstEngine.unmowedRemaining).toBe(0);
    expect(extract.verifiedAgainstEngine.wastedMoves).toBe(8);
    expect(extract.verifiedAgainstEngine.optimalLowerBound).toBe(122);
  });

  /* The pin that this board is genuinely the case the feature exists for. If a
   * future edit made it perfect, every other assertion here would still pass
   * and the suite would silently stop covering the imperfect path. */
  it('has no perfect route: its optimum sits above the floor', () => {
    expect(JACK_O_LANTERN.optimalMoves).toBe(130);
    expect(optimalLowerBound(JACK_O_LANTERN.level)).toBe(122);
    expect(JACK_O_LANTERN.optimalMoves).toBeGreaterThan(
      optimalLowerBound(JACK_O_LANTERN.level),
    );
  });

  it('is refused as generator output, and accepted as a drawn board', () => {
    expect(validateLevel(validatable(JACK_O_LANTERN)).valid).toBe(false);
    expect(validateLevel(validatable(JACK_O_LANTERN), AS_AUTHORED).valid).toBe(true);
  });
});

describe('the gate rejects a board whose route does not work', () => {
  it('fails a route that leaves a grass tile unmowed', () => {
    // Drop the last move: every other tile is mowed, one is not.
    const result = validateLevel(
      {
        level: HOLLOW.level,
        solution: { directions: HOLLOW.directions.slice(0, -1) },
        moves: HOLLOW.moves - 1,
        optimalMoves: HOLLOW.moves - 1,
      },
      AS_AUTHORED,
    );
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('board is not fully mowed at the end');
  });

  /* A retraced step is now ORDINARY on this path -- that is the whole feature.
   * The pair below is what keeps the setting honest: the same route is accepted
   * as a drawing and refused as generator output. */
  it('accepts a route that retraces a step, when validated as a drawn board', () => {
    const result = validateLevel(
      {
        level: HOLLOW.level,
        solution: { directions: ['R', 'L', ...HOLLOW.directions] },
        moves: HOLLOW.moves + 2,
        optimalMoves: HOLLOW.moves + 2,
      },
      AS_AUTHORED,
    );
    expect(result.issues).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('refuses that same route as generator output: the relaxation is not global', () => {
    const result = validateLevel({
      level: HOLLOW.level,
      solution: { directions: ['R', 'L', ...HOLLOW.directions] },
      moves: HOLLOW.moves + 2,
      optimalMoves: HOLLOW.moves + 2,
    });
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('move count is above the theoretical minimum');
    expect(result.issues.join(' ')).toMatch(/wasted step/);
    expect(result.issues).not.toContain('board is not fully mowed at the end');
  });

  /* The shape this feature exists to catch, and the one a single `moves` field
   * could not express: the solver ran out of time, so the figure it reports is
   * a lower bound below the route it actually found. Refused on both settings --
   * an unproven optimum is not an imperfect board. */
  it('fails a stored optimum below the route length, as a drawn board', () => {
    const result = validateLevel(
      {
        level: HOLLOW.level,
        solution: { directions: ['R', 'L', ...HOLLOW.directions] },
        moves: HOLLOW.moves + 2,
        optimalMoves: HOLLOW.moves,
      },
      AS_AUTHORED,
    );
    expect(result.valid).toBe(false);
    expect(result.issues).toContain(
      'stored optimal move count is not the length of the stored route',
    );
  });

  it('fails a stored optimum above the route length too', () => {
    const result = validateLevel(
      {
        level: HOLLOW.level,
        solution: { directions: [...HOLLOW.directions] },
        moves: HOLLOW.moves,
        optimalMoves: HOLLOW.moves + 5,
      },
      AS_AUTHORED,
    );
    expect(result.valid).toBe(false);
    expect(result.issues).toContain(
      'stored optimal move count is not the length of the stored route',
    );
  });

  it('fails a stored move count that disagrees with the route', () => {
    const result = validateLevel(
      {
        level: HOLLOW.level,
        solution: { directions: [...HOLLOW.directions] },
        moves: HOLLOW.moves + 1,
        optimalMoves: HOLLOW.moves,
      },
      AS_AUTHORED,
    );
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('stored move count disagrees with the route');
  });

  it('fails a fence placed against a rock', () => {
    const result = validateLevel(
      {
        level: {
          ...clone(HOLLOW.level),
          // (2,1) is grass, (2,2) is rock: a fence between them does nothing.
          fences: [[{ row: 2, col: 1 }, { row: 2, col: 2 }]],
        },
        solution: { directions: [...HOLLOW.directions] },
        moves: HOLLOW.moves,
        optimalMoves: HOLLOW.moves,
      },
      AS_AUTHORED,
    );
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('a fence is placed against a rock');
  });

  it('fails a start tile that is not already mowed', () => {
    const result = validateLevel(
      {
        level: withTile(HOLLOW, 0, 0, 'Grass'),
        solution: { directions: [...HOLLOW.directions] },
        moves: HOLLOW.moves,
        optimalMoves: HOLLOW.moves,
      },
      AS_AUTHORED,
    );
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('starting tile is not mowed');
  });

  /* The mutation the plan names for this unit: change one tile of a good
   * board and the suite must notice. Turning an interior rock into grass adds
   * a tile the route never visits.
   *
   * The reason it fails is asserted, not just the verdict. Before the setting
   * existed this failed because the floor moved above the stored move count --
   * a complaint the authored path no longer makes -- so a bare `valid: false`
   * here would have become a guard passing for the wrong reason. */
  it('fails when a single tile of a valid board is changed', () => {
    const mutated = withTile(HOLLOW, 2, 2, 'Grass');
    const result = validateLevel(
      {
        level: mutated,
        solution: { directions: [...HOLLOW.directions] },
        moves: HOLLOW.moves,
        optimalMoves: HOLLOW.moves,
      },
      AS_AUTHORED,
    );
    expect(result.valid).toBe(false);
    expect(result.issues).toEqual(['board is not fully mowed at the end']);
    expect(optimalLowerBound(mutated)).toBe(HOLLOW.moves + 1);
  });
});
