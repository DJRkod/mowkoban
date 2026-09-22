/* U1 per-theme variant count tests: written before implementation (red-first).
 *
 * The claim under test is a COVERAGE claim, not a registration one: the board
 * must never ask for a drawing the active theme does not provide. Registration
 * guards (a count below one, a declared count with missing art) live in
 * themes.test.tsx; they trip at register time and prove nothing about what
 * Board.tsx reads at lookup time. A suite holding only those would leave
 * Board.tsx free to keep multiplying by the old module-level constant while
 * every gate stayed green, which is the exact hole this file exists to close.
 *
 * Every test here pins Math.random. The per-cell rolls are stored as raw
 * fractions and multiplied by the count at lookup time, so the interesting
 * behaviour lives at the TOP of the roll range — a roll of 0.95 resolves to
 * mowed variant 4 under a four-drawing theme and variant 3 under a three-
 * drawing one. Sampling that boundary by chance across a random board is the
 * difference between a test that observes the property and one that usually
 * does.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@solidjs/testing-library';
import { createBoardState, type Level, type TileState } from '@mowkoban/game-core/engine';
import { Board } from '../src/board/Board';
import {
  registerTheme,
  resetThemesForTest,
  setTheme,
  type Theme,
  type ThemeSprites,
} from '../src/styles/themes';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetThemesForTest();
  // setTheme persists the id, so without this a leaked choice could preselect a
  // theme for a later test. Vitest isolates per file today; this does not rely
  // on that staying true.
  localStorage.clear();
});

/* A deterministic roll sequence spanning [0, 1), cycled per cell. It reaches
 * the top of the range (0.97) and the bottom (0.02), so under any count from
 * one to four every variant index is exercised at least once on a board this
 * size. Not random: a fixed sweep is what makes "no tile ever resolves to a
 * fourth drawing" an observation rather than a probability. */
const ROLLS = [0.02, 0.28, 0.52, 0.76, 0.9, 0.97];

function pinRolls(): void {
  let i = 0;
  vi.spyOn(Math, 'random').mockImplementation(() => {
    const roll = ROLLS[i % ROLLS.length]!;
    i += 1;
    return roll;
  });
}

/** An 8x8 lawn of mostly Mowed with a scattering of Rock — 64 cells, so the
 * six-roll sweep repeats often enough that every variant index appears. */
function lawn(): Level {
  const grid: TileState[][] = Array.from({ length: 8 }, (_, row) =>
    Array.from({ length: 8 }, (_, col): TileState =>
      (row * 8 + col) % 7 === 3 ? 'Rock' : 'Mowed',
    ),
  );
  grid[0]![0] = 'Mowed';
  return { size: { rows: 8, cols: 8 }, grid, start: { row: 0, col: 0 }, fences: [] };
}

function renderLawn() {
  const level = lawn();
  return render(() => (
    <Board level={level} state={createBoardState(level)} onMove={() => {}} />
  ));
}

/** Variant numbers actually painted for a state, read off the rendered DOM.
 * The bare state class carries variant 1, so a tile with no `tile--<state>-<n>`
 * modifier counts as 1 (tiles.ts `tileClass`). */
function paintedVariants(container: HTMLElement, state: string): Set<number> {
  const seen = new Set<number>();
  for (const tile of container.querySelectorAll(`.tile--${state}`)) {
    const modifier = [...tile.classList].find((c) => c.startsWith(`tile--${state}-`));
    seen.add(modifier ? Number(modifier.slice(`tile--${state}-`.length)) : 1);
  }
  return seen;
}

/** A theme with caller-chosen variant counts and one distinct URL per slot. */
function themeWith(id: string, variants: Record<string, number>): Theme {
  const sprites: Record<string, string> = {
    mowrioU: `/tiles/${id}/mowrio-u.png`,
    mowrioD: `/tiles/${id}/mowrio-d.png`,
    mowrioL: `/tiles/${id}/mowrio-l.png`,
    mowrioR: `/tiles/${id}/mowrio-r.png`,
    fenceLeft: `/tiles/${id}/fence-left.png`,
    fenceRight: `/tiles/${id}/fence-right.png`,
    fenceTop: `/tiles/${id}/fence-top.png`,
    fenceBottom: `/tiles/${id}/fence-bottom.png`,
  };
  for (const [state, count] of Object.entries(variants)) {
    for (let n = 1; n <= count; n += 1) sprites[`${state}${n}`] = `/tiles/${id}/${state}${n}.png`;
  }
  return {
    id,
    name: id.toUpperCase(),
    thumbnail: sprites.mowrioD!,
    variants: variants as Theme['variants'],
    sprites: sprites as ThemeSprites,
  };
}

const THREE_MOWED = { rock: 1, mowed: 3, grass: 1, tallgrass: 1 };

describe('the board only asks for drawings the active theme provides (AE5, R11)', () => {
  it('a theme declaring three mowed drawings and one rock registers', () => {
    expect(() => registerTheme(themeWith('spooky', THREE_MOWED))).not.toThrow();
  });

  it('never resolves a fourth mowed drawing or a second rock under a three-mowed theme', () => {
    registerTheme(themeWith('spooky', THREE_MOWED));
    setTheme('spooky');
    pinRolls();
    const { container } = renderLawn();

    const mowed = paintedVariants(container, 'mowed');
    const rock = paintedVariants(container, 'rock');

    // Non-vacuity: the fixture really did paint both states, and the roll sweep
    // really did reach the top of the declared range. Without these two, a
    // board of all-variant-1 tiles would satisfy every assertion below.
    expect(container.querySelectorAll('.tile--mowed').length).toBeGreaterThan(20);
    expect(container.querySelectorAll('.tile--rock').length).toBeGreaterThan(5);
    expect(mowed).toContain(3);

    expect([...mowed].sort()).toEqual([1, 2, 3]);
    expect([...rock]).toEqual([1]);
    expect(container.querySelector('.tile--mowed-4')).toBeNull();
    expect(container.querySelector('.tile--rock-2')).toBeNull();
  });

  it('the default theme is unchanged: four mowed drawings and two rocks still paint', () => {
    pinRolls();
    const { container } = renderLawn();

    // The complement of the assertion above, against the same rolls. If the
    // lookup stopped reading the active theme and hardcoded a smaller count,
    // this reddens too — so the pair cannot both pass on a broken lookup.
    expect([...paintedVariants(container, 'mowed')].sort()).toEqual([1, 2, 3, 4]);
    expect([...paintedVariants(container, 'rock')].sort()).toEqual([1, 2]);
    expect(container.querySelector('.tile--mowed-4')).not.toBeNull();
    expect(container.querySelector('.tile--rock-2')).not.toBeNull();
  });

  it('a count change repaints already-rolled cells (KTD4, deliberate)', () => {
    // The decision this pins: rolls are stored as fractions and multiplied at
    // lookup time, so switching to a theme with a different count re-resolves
    // every cell and the lawn visibly reshuffles. That is WHY KTD4 holds the
    // calendar-driven switch until a scored run ends — not a defect to fix
    // here. Freezing the rolls instead would make the hold pointless.
    registerTheme(themeWith('spooky', THREE_MOWED));
    pinRolls();
    const { container } = renderLawn();

    const topRollCell = () =>
      container.querySelector('[data-row="0"][data-col="5"] .tile')?.className ?? '';
    const before = topRollCell();
    expect(before).toContain('tile--mowed-4');

    setTheme('spooky');
    expect(topRollCell()).toContain('tile--mowed-3');
    expect(topRollCell()).not.toContain('tile--mowed-4');
  });
});
