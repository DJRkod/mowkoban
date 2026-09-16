/* The ownership predicate's own tests (U4).
 *
 * This file exists because the predicate must not have borrowed coverage.
 * Every maintenance command's suite exercises it incidentally, and a shared
 * rule whose only tests live in its callers is the shape
 * `docs/solutions/best-practices/deleting-a-code-path-orphans-shared-helper-coverage.md`
 * records — delete a caller and the rule silently loses its proof.
 */
import { describe, expect, it } from 'vitest';
import { ownedByPool, isAuthoredDay } from '../src/ownership.js';
import type { AuthoredDayItem, DayItem, GeneratedDayItem } from '../src/layout.js';

const BOARD = {
  level: { size: { rows: 1, cols: 2 }, grid: [['Mowed', 'Grass']], start: { row: 0, col: 0 }, fences: [] },
  solution: { cells: [{ row: 0, col: 0 }, { row: 0, col: 1 }], directions: ['R'] },
  moves: 1,
  optimalMoves: 1,
} as unknown as GeneratedDayItem;

function generated(overrides: Partial<GeneratedDayItem> = {}): GeneratedDayItem {
  return {
    ...BOARD,
    date: '2026-12-01',
    kind: 'day',
    assignedAt: '2026-09-01T00:00:00.000Z',
    signature: 'a'.repeat(64),
    bucket: 5,
    seed: 1,
    metrics: {} as GeneratedDayItem['metrics'],
    score: 0.5,
    weightsVersion: 'v1',
    ...overrides,
  };
}

function authored(overrides: Partial<AuthoredDayItem> = {}): AuthoredDayItem {
  return {
    level: BOARD.level,
    solution: BOARD.solution,
    moves: BOARD.moves,
    optimalMoves: BOARD.optimalMoves,
    date: '2026-10-31',
    kind: 'day',
    assignedAt: '2026-09-01T00:00:00.000Z',
    provenance: 'authored',
    authoredName: 'hollow',
    ...overrides,
  };
}

describe('ownedByPool', () => {
  it('owns a generated day', () => {
    expect(ownedByPool(generated())).toBe(true);
  });

  it('does not own a hand-placed day', () => {
    expect(ownedByPool(authored())).toBe(false);
    expect(isAuthoredDay(authored())).toBe(true);
  });

  /* Asserted directly rather than inferred from "generated is owned".
   * Every day item in the bank predates this field, so this case is not an
   * exotic edge — it is 100% of production on the day this ships, and the
   * opposite answer would turn all three maintenance commands into no-ops
   * across the whole calendar. */
  it('owns a day with no provenance marker at all, which is every day in the bank today', () => {
    const unmarked = generated();
    delete (unmarked as { provenance?: unknown }).provenance;
    expect('provenance' in unmarked).toBe(false);
    expect(ownedByPool(unmarked)).toBe(true);
  });

  /* The runtime half of R16. The compile-time half is a typecheck mutation
   * (add a member to DayProvenance and watch `pnpm typecheck` fail at the
   * `never` arm) and cannot be observed from here: vitest runs compiled
   * output, so a compile error is not a test failure it can catch.
   *
   * This case is not unreachable in practice. `bankIo.getItem` returns
   * `out.Item as T` with no validation, so the union is a claim about
   * untyped bytes; a rollback to a build that predates a marker produces
   * exactly this input. */
  it('throws on a marker it does not recognise rather than guessing', () => {
    const rogue = { ...authored(), provenance: 'curated' } as unknown as DayItem;
    expect(() => ownedByPool(rogue)).toThrow(/Unrecognised day provenance/);
    // The message has to name the date, or an operator cannot find the row.
    expect(() => ownedByPool(rogue)).toThrow(/2026-10-31/);
  });

  it('narrows a day it owns to the generated variant', () => {
    const day: DayItem = generated();
    if (!ownedByPool(day)) throw new Error('fixture should be owned');
    // Reachable only because the guard narrowed; this line is the assertion.
    expect(day.bucket).toBe(5);
    expect(day.signature).toHaveLength(64);
  });

  it('refuses a pool field on a day it has not narrowed', () => {
    const day: DayItem = authored();
    // @ts-expect-error - an un-narrowed day item has no bucket. This line is
    // the guard: if DayItem ever collapses back to a single shape, the
    // expected error stops occurring and `pnpm typecheck` fails here.
    expect(day.bucket).toBeUndefined();
  });
});
