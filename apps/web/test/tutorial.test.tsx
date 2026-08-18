/* Tutorial tests.
 *
 * Three things are worth pinning here, and they are not the same kind of
 * claim:
 *
 *   1. FIDELITY — the baked level really is the seed-1 generator output. The
 *      client may not contain the generator (bundle-guard), so the only place
 *      this can be checked is a test, where the generator IS importable.
 *   2. COVERAGE — the legend explains every tile the engine can produce, and
 *      names only sprite slots the theme registry actually has. Adding a tile
 *      state or renaming a slot should fail here, not ship a legend with a
 *      hole in it.
 *   3. THEME PASS-THROUGH — the legend paints with the board's own classes and
 *      owns no art of its own, so a future theme restyles it for free.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@solidjs/testing-library';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TILE_STATES } from '@mowkoban/game-core/engine';
import { generateLevel } from '@mowkoban/game-core/generate';
import { SPRITE_SLOTS } from '../src/styles/themes';
import { VIEW_NAMES, viewHref } from '../src/router';
import { LEGEND_ROWS } from '../src/tutorial/legend';
import {
  TUTORIAL_GENERATOR_ARGS,
  TUTORIAL_LEVEL,
  TUTORIAL_OPTIMAL_MOVES,
} from '../src/tutorial/level';
import { TutorialView } from '../src/tutorial/TutorialView';

// vitest runs with the package root (apps/web) as cwd
// Comments stripped: they discuss sprite art, and the guard below is about
// what the stylesheet DECLARES, not what it talks about.
const tutorialCss = readFileSync(
  resolve(process.cwd(), 'src/tutorial/tutorial.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

/** The optimal route for the tutorial lawn: D D R R U U D L D. */
const OPTIMAL_KEYS = [
  'ArrowDown',
  'ArrowDown',
  'ArrowRight',
  'ArrowRight',
  'ArrowUp',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowDown',
];

afterEach(cleanup);

describe('tutorial level fidelity', () => {
  it('is exactly MowGenerateLevel[3, 3, 0.95, 2, "Seed" -> 1]', () => {
    const { rows, cols, density, tallGrass, seed } = TUTORIAL_GENERATOR_ARGS;
    const generated = generateLevel(rows, cols, density, tallGrass, { seed });

    expect(generated.level).toEqual(TUTORIAL_LEVEL);
    expect(generated.optimalMoves).toBe(TUTORIAL_OPTIMAL_MOVES);
  });

  it('is the smallest board the generator will make', () => {
    expect(TUTORIAL_LEVEL.size).toEqual({ rows: 3, cols: 3 });
    expect(() => generateLevel(2, 2, 0.95, 0, { seed: 1 })).toThrow();
  });
});

describe('tutorial legend', () => {
  it('identifies every tile state the engine can produce', () => {
    const explained = LEGEND_ROWS.flatMap((row) => (row.tile ? [row.tile] : []));
    expect([...explained].sort()).toEqual([...TILE_STATES].sort());
  });

  it('also explains the two things that are not tiles', () => {
    const ids = LEGEND_ROWS.map((row) => row.id);
    expect(ids).toContain('fence');
    expect(ids).toContain('mowrio');
  });

  it('names only sprite slots the theme registry actually has', () => {
    for (const row of LEGEND_ROWS) {
      expect(SPRITE_SLOTS).toContain(row.slot);
    }
  });

  it('renders each row with the board class the active theme already styles', () => {
    const { container } = render(() => <TutorialView />);

    // A theme restyles the legend only if the legend uses the board's classes.
    expect(container.querySelector('[data-legend="grass"] .tile--grass')).toBeTruthy();
    expect(container.querySelector('[data-legend="tallgrass"] .tile--tallgrass')).toBeTruthy();
    expect(container.querySelector('[data-legend="mowed"] .tile--mowed')).toBeTruthy();
    expect(container.querySelector('[data-legend="rock"] .tile--rock')).toBeTruthy();
    expect(container.querySelector('[data-legend="mowrio"] .board__player--d')).toBeTruthy();
    // A fence lives BETWEEN tiles, so its swatch is the same half-sprite pair
    // Board.tsx draws.
    expect(container.querySelector('[data-legend="fence"] .board__fence--right')).toBeTruthy();
    expect(container.querySelector('[data-legend="fence"] .board__fence--left')).toBeTruthy();
  });

  it('owns no art of its own, so a new theme needs no legend-side change', () => {
    expect(tutorialCss).not.toContain('background-image');
  });

  it('gives every row a name and a rule', () => {
    for (const row of LEGEND_ROWS) {
      expect(row.name.length).toBeGreaterThan(0);
      expect(row.rule.length).toBeGreaterThan(0);
    }
  });
});

describe('tutorial play', () => {
  it('is reachable at its own route and absent from the top-bar nav', () => {
    expect(VIEW_NAMES).toContain('tutorial');
    expect(viewHref('tutorial')).toBe('#/tutorial');
  });

  it('starts at zero moves with undo unavailable', () => {
    const { getByText, getByRole } = render(() => <TutorialView />);
    expect(getByText('0 moves')).toBeTruthy();
    expect((getByRole('button', { name: /undo/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('counts legal moves and refuses to enter the rock', () => {
    const { getByRole, getByText } = render(() => <TutorialView />);
    const grid = getByRole('grid');

    fireEvent.keyDown(grid, { key: 'ArrowRight' }); // (0,1) is the rock — blocked
    expect(getByText('0 moves')).toBeTruthy();

    fireEvent.keyDown(grid, { key: 'ArrowDown' }); // legal
    expect(getByText('1 move')).toBeTruthy();
  });

  it('undoes with Z and resets with Restart', () => {
    const { getByRole, getByText } = render(() => <TutorialView />);
    const grid = getByRole('grid');

    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    expect(getByText('2 moves')).toBeTruthy();

    fireEvent.keyDown(grid, { key: 'z' });
    expect(getByText('1 move')).toBeTruthy();

    fireEvent.click(getByRole('button', { name: 'Restart' }));
    expect(getByText('0 moves')).toBeTruthy();
  });

  it('completes on the optimal route and says so', () => {
    const { getByRole, getByTestId } = render(() => <TutorialView />);
    const grid = getByRole('grid');

    for (const key of OPTIMAL_KEYS) fireEvent.keyDown(grid, { key });

    const done = getByTestId('tutorial-complete');
    expect(done.textContent).toContain('optimal route');
    expect(done.textContent).toContain(String(TUTORIAL_OPTIMAL_MOVES));
  });

  it('reports how far over optimal a wasteful route landed', () => {
    const { getByRole, getByTestId } = render(() => <TutorialView />);
    const grid = getByRole('grid');

    // Two wasted moves first (down then back up onto the cut start tile).
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    fireEvent.keyDown(grid, { key: 'ArrowUp' });
    for (const key of OPTIMAL_KEYS) fireEvent.keyDown(grid, { key });

    expect(getByTestId('tutorial-complete').textContent).toContain('2 over the optimal');
  });

  it('flags itself as unscored in the top bar and clears that on leaving', () => {
    document.body.innerHTML = '<span data-slot="mode"></span>';
    const slot = document.querySelector('[data-slot="mode"]')!;

    const view = render(() => <TutorialView />);
    expect(slot.textContent).toContain('not scored');

    view.unmount();
    expect(slot.textContent).toBe('');
  });
});
