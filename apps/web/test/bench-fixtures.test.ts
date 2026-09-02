/* U3: the bench's board fixtures, baked at build time.
 *
 * These assert the committed artifact rather than the generator that produced
 * it. That split is deliberate: the generator must never reach a shipped
 * bundle (bundle-guard.mjs enforces it, because generator code would weaken
 * the hidden-optimal rule), so what the bench actually depends on is this JSON
 * file — and that is what is worth testing.
 */
import { describe, expect, it } from 'vitest';
import { TILE_STATES, type Cell } from '@mowkoban/game-core/engine';
import fixtures from '../src/bench/fixtures.generated.json';

/** Every size sizeForDate can produce: weekdays 6..11, Sundays 12..16. */
const SIZES = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];

interface Board {
  seed: number;
  level: {
    size: { rows: number; cols: number };
    grid: string[][];
    start: Cell;
    fences: [Cell, Cell][];
  };
  optimalMoves: number;
  directions: string[];
}

const boards = fixtures.boards as unknown as Record<string, Board>;
const inBounds = (cell: Cell, rows: number, cols: number): boolean =>
  cell.row >= 0 && cell.row < rows && cell.col >= 0 && cell.col < cols;

describe('bench board fixtures', () => {
  it('covers every size the calendar can serve', () => {
    expect(Object.keys(boards).map(Number).sort((a, b) => a - b)).toEqual(SIZES);
  });

  it('serves a 16x16 — the largest board a fifth Sunday can produce', () => {
    // R11/AE4: the whole reason the bench bakes its own boards. Production
    // will not serve one of these until a fifth Sunday comes round.
    const largest = boards['16']!;
    expect(largest.level.size).toEqual({ rows: 16, cols: 16 });
    expect(largest.level.grid).toHaveLength(16);
    expect(largest.level.grid.every((row) => row.length === 16)).toBe(true);
  });

  for (const size of SIZES) {
    describe(`${size}x${size}`, () => {
      const board = boards[String(size)]!;

      it('has a grid matching its declared size', () => {
        expect(board.level.size).toEqual({ rows: size, cols: size });
        expect(board.level.grid).toHaveLength(size);
        for (const row of board.level.grid) expect(row).toHaveLength(size);
      });

      it('uses only known tile states', () => {
        const seen = new Set(board.level.grid.flat());
        for (const state of seen) expect(TILE_STATES).toContain(state);
      });

      it('starts the player on the board', () => {
        expect(inBounds(board.level.start, size, size)).toBe(true);
      });

      it('places every fence between two cells on the board', () => {
        for (const [a, b] of board.level.fences) {
          expect(inBounds(a, size, size)).toBe(true);
          expect(inBounds(b, size, size)).toBe(true);
          // A fence sits on the edge between orthogonal neighbours.
          expect(Math.abs(a.row - b.row) + Math.abs(a.col - b.col)).toBe(1);
        }
      });

      it('records an optimal route matching its move count', () => {
        expect(board.optimalMoves).toBeGreaterThan(0);
        expect(board.directions).toHaveLength(board.optimalMoves);
      });
    });
  }

  it('gives each board its own recorded seed, so a regeneration is reviewable', () => {
    const seeds = SIZES.map((size) => boards[String(size)]!.seed);
    expect(new Set(seeds).size).toBe(seeds.length);
    expect(seeds.every((seed) => Number.isInteger(seed))).toBe(true);
  });

  it('gets harder as the board grows', () => {
    // Not a generator assertion — a sanity check that the sizes were not
    // accidentally generated from one shape. A 16x16 that needed as few moves
    // as a 6x6 would mean the fixture set is not exercising what it claims.
    const optima = SIZES.map((size) => boards[String(size)]!.optimalMoves);
    for (let i = 1; i < optima.length; i++) {
      expect(optima[i]!).toBeGreaterThan(optima[i - 1]!);
    }
  });
});
