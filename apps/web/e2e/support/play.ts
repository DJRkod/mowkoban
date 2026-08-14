/* Move-playing helpers: desktop plays via keyboard, mobile via taps on the
 * adjacent target tile (the Board's tap affordance). Both track the player's
 * cell locally from the fixture's start so each tap lands on the right cell. */
import type { Page } from '@playwright/test';
import type { Fixture } from './fixture';

type Direction = 'U' | 'D' | 'L' | 'R';

const KEY: Record<Direction, string> = {
  U: 'ArrowUp',
  D: 'ArrowDown',
  L: 'ArrowLeft',
  R: 'ArrowRight',
};

const DELTA: Record<Direction, { dr: number; dc: number }> = {
  U: { dr: -1, dc: 0 },
  D: { dr: 1, dc: 0 },
  L: { dr: 0, dc: -1 },
  R: { dr: 0, dc: 1 },
};

/** Play the first `count` moves of the fixture solution (default: all). */
export async function playMoves(
  page: Page,
  fixture: Fixture,
  input: 'keyboard' | 'tap',
  count = fixture.directions.length,
): Promise<void> {
  let { row, col } = fixture.level.start;
  for (const direction of fixture.directions.slice(0, count)) {
    row += DELTA[direction].dr;
    col += DELTA[direction].dc;
    if (input === 'keyboard') {
      await page.keyboard.press(KEY[direction]);
    } else {
      await page.locator(`[data-row="${row}"][data-col="${col}"]`).tap();
    }
  }
}
