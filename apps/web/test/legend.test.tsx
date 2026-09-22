/* Lawn legend + swatch tests.
 *
 * Two kinds of claim, and they are worth keeping apart:
 *
 *   1. COVERAGE — the legend depicts every tile the engine can produce, and
 *      names only sprite slots the theme registry actually has. Adding a tile
 *      state or renaming a slot should fail here, not ship a rule with a hole
 *      in it. This is a claim about the DATA and holds for every row, including
 *      the two no screen currently pictures.
 *   2. THEME PASS-THROUGH — a swatch paints with the board's own classes and
 *      owns no art of its own, so a future theme restyles it for free.
 *
 * These moved out of tutorial.test.tsx when the tutorial's legend section was
 * removed; the Ready screen's How-to-play rules are the render surface now
 * (see attempt.test.tsx for the assertion that they appear there).
 */
import { describe, expect, it, afterEach } from 'vitest';
import { render, cleanup } from '@solidjs/testing-library';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TILE_STATES } from '@mowkoban/game-core/engine';
import { SPRITE_SLOTS } from '../src/styles/themes';
import { LEGEND_ROWS, legendRow } from '../src/board/legend';
import { Swatch } from '../src/board/Swatch';

// vitest runs with the package root (apps/web) as cwd.
// Comments stripped: they discuss sprite art, and the guard below is about
// what the stylesheet DECLARES, not what it talks about.
const swatchCss = readFileSync(
  resolve(process.cwd(), 'src/board/swatch.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

afterEach(cleanup);

describe('lawn legend', () => {
  it('depicts every tile state the engine can produce', () => {
    const explained = LEGEND_ROWS.flatMap((row) => (row.tile ? [row.tile] : []));
    expect([...explained].sort()).toEqual([...TILE_STATES].sort());
  });

  it('also covers the two things that are not tiles', () => {
    const ids = LEGEND_ROWS.map((row) => row.id);
    expect(ids).toContain('fence');
    expect(ids).toContain('mowrio');
  });

  it('names only sprite slots the DEFAULT theme actually has', () => {
    // Since U1, SPRITE_SLOTS is the default theme's own slot list rather than a
    // set every theme must match, so this checks the rows against PH, not
    // against "the registry". That is still the right check: every row names
    // either a position-semantic slot (mandatory for all themes) or a variant-1
    // slot (guaranteed, since a count below one is rejected), so a row valid for
    // PH is valid under every registrable theme.
    for (const row of LEGEND_ROWS) {
      expect(SPRITE_SLOTS).toContain(row.slot);
    }
  });

  it('gives every row a name', () => {
    for (const row of LEGEND_ROWS) {
      expect(row.name.length).toBeGreaterThan(0);
    }
  });

  it('fails loudly on an id that no longer exists', () => {
    expect(() => legendRow('grass')).not.toThrow();
    expect(() => legendRow('hedge')).toThrow(/hedge/);
  });
});

describe('swatch', () => {
  /* A theme restyles a swatch only if the swatch uses the board's classes.
   * Every row is covered here, not just the ones the Ready screen shows: the
   * pass-through has to hold before a rule is allowed to picture a row. */
  const CASES: ReadonlyArray<[string, string]> = [
    ['grass', '.tile--grass'],
    ['tallgrass', '.tile--tallgrass'],
    ['mowed', '.tile--mowed'],
    ['rock', '.tile--rock'],
    ['mowrio', '.board__player--d'],
  ];

  for (const [id, selector] of CASES) {
    it(`paints ${id} with the board class the active theme already styles`, () => {
      const { container } = render(() => <Swatch row={legendRow(id)} />);
      expect(container.querySelector(`[data-legend="${id}"] ${selector}`)).toBeTruthy();
    });
  }

  it('draws a fence as the same half-sprite pair Board.tsx uses', () => {
    // A fence lives BETWEEN tiles, so one cell cannot show it.
    const { container } = render(() => <Swatch row={legendRow('fence')} />);
    expect(container.querySelector('[data-legend="fence"] .board__fence--right')).toBeTruthy();
    expect(container.querySelector('[data-legend="fence"] .board__fence--left')).toBeTruthy();
  });

  it('owns no art of its own, so a new theme needs no swatch-side change', () => {
    expect(swatchCss).not.toContain('background-image');
  });

  it('hides itself from assistive tech, since the rule beside it says the same thing', () => {
    const { container } = render(() => <Swatch row={legendRow('rock')} />);
    expect(container.querySelector('[data-legend="rock"]')!.getAttribute('aria-hidden')).toBe(
      'true',
    );
  });
});
