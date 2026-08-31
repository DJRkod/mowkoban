/* On-screen arrow pad (mockups/arrow-pad variant 07).
 *
 * These assertions are all about LAYOUT, so they only exist here: jsdom has no
 * layout engine, reports every box as 0x0, and would pass every one of them
 * vacuously. The unit suite (test/arrowpad.test.tsx) covers the behavioural
 * half — that a press routes through the same legality check as a key or swipe.
 *
 * The specific defect this guards was found by driving the real UI: the pad
 * overflowed a flex container that had been allowed to shrink below its own
 * content, so the action row painted on top of it and `Restart` swallowed the
 * down-arrow press. Nothing short of hit testing a rendered page catches that.
 */
import { expect, test, type Page } from '@playwright/test';
import { loadFixture } from './support/fixture';
import { installMocks } from './support/mocks';

const fixture = loadFixture();

const KEYS = ['Move up', 'Move down', 'Move left', 'Move right'] as const;

/** The app's minimum hit area, held everywhere else in the UI (shell.css). */
const MIN_TARGET_PX = 44;

/**
 * Asserts that a real tap anywhere on each key's face would reach that key.
 *
 * `toBeVisible()` is not enough and neither is a bounding-box comparison
 * against one known neighbour: both stay green while some other element is
 * painted over the pad. Hit testing asks the question the player asks.
 *
 * Five points, not one. A centre-only probe passes while an overlay covers
 * part of a key — the degraded form of the very defect this file exists for,
 * where `Restart` painted over the down arrow. Playwright's own `.click()`
 * also targets the centre, so it would not catch it either. The corners are
 * inset 8% so they test the key's face rather than its exact border pixel.
 */
async function expectEveryKeyReachable(page: Page) {
  const blocked = await page.evaluate(() => {
    const PROBES: [number, number][] = [
      [0.5, 0.5],
      [0.08, 0.08],
      [0.92, 0.08],
      [0.08, 0.92],
      [0.92, 0.92],
    ];
    return [...document.querySelectorAll<HTMLElement>('.arrowpad button')]
      .map((btn) => {
        const r = btn.getBoundingClientRect();
        for (const [fx, fy] of PROBES) {
          const top = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
          if (top === btn || btn.contains(top)) continue;
          return {
            key: btn.getAttribute('aria-label'),
            ok: false,
            at: `${Math.round(fx * 100)}%,${Math.round(fy * 100)}%`,
            blockedBy: top ? `${top.tagName}.${top.className}` : 'nothing (off-screen)',
          };
        }
        return { key: btn.getAttribute('aria-label'), ok: true, at: '', blockedBy: '' };
      })
      .filter((k) => !k.ok);
  });
  expect(blocked, 'every arrow key must receive its own tap, at every corner').toEqual([]);
}

/**
 * Asserts the play column has nothing to scroll.
 *
 * This one assertion covers the whole regression class the flex chain guards:
 * if the column overflows, the pad is below the fold, and the lawn's
 * `touch-action: none` turns the drag that would reach it into a scored move.
 * It only means something on a viewport short enough to overflow — hence the
 * `mobile-short` and `mobile-landscape` projects.
 */
async function expectNoColumnOverflow(page: Page) {
  const overflow = await page.evaluate(() => {
    const c = document.querySelector('.content')!;
    return c.scrollHeight - c.clientHeight;
  });
  expect(overflow, 'the play column must have nothing to scroll').toBeLessThanOrEqual(1);
}

async function expectGenerousTargets(page: Page) {
  const targets = await page.evaluate(() =>
    [...document.querySelectorAll('.arrowpad button')].map((btn) => {
      const r = btn.getBoundingClientRect();
      return Math.min(Math.round(r.width), Math.round(r.height));
    }),
  );
  expect(targets).toHaveLength(4);
  for (const t of targets) expect(t).toBeGreaterThanOrEqual(MIN_TARGET_PX);
}

test.describe('arrow pad', () => {
  test('is usable on the daily puzzle: reachable, generous, and it moves the mower', async ({
    page,
  }) => {
    await installMocks(page, fixture);
    await page.goto('/');
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByRole('grid')).toBeVisible();

    const pad = page.getByRole('group', { name: 'Direction controls' });
    await expect(pad).toBeVisible();
    for (const key of KEYS) await expect(page.getByRole('button', { name: key })).toBeVisible();

    await expectEveryKeyReachable(page);
    await expectGenerousTargets(page);
    await expectNoColumnOverflow(page);

    // The whole pad sits within the viewport: a control the player has to
    // scroll to find is not a control they will use mid-puzzle.
    const inViewport = await page.evaluate(() => {
      const r = document.querySelector('.arrowpad')!.getBoundingClientRect();
      return r.bottom <= window.innerHeight && r.top >= 0;
    });
    expect(inViewport, 'the pad must be fully on screen').toBe(true);

    // And it actually plays: the move counter is the app's own record of a
    // legal move, so this cannot pass on a press that was merely received.
    await expect(page.getByTestId('attempt-moves')).toHaveText('0 moves');
    const before = await page.locator('.board__player').getAttribute('style');
    for (const key of KEYS) {
      await page.getByRole('button', { name: key }).click();
    }
    await expect(page.getByTestId('attempt-moves')).not.toHaveText('0 moves');
    expect(await page.locator('.board__player').getAttribute('style')).not.toBe(before);
  });

  test('the lawn stays square and visible once the pad has taken its space', async ({ page }) => {
    // Making room for the controls must not collapse or distort the board —
    // an earlier revision of this layout shrank it to 0x0 while every other
    // check still passed.
    await installMocks(page, fixture);
    await page.goto('/');
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByRole('grid')).toBeVisible();

    const board = await page.evaluate(() => {
      const r = document.querySelector('.board')!.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height) };
    });
    expect(board.w).toBeGreaterThanOrEqual(200);
    expect(Math.abs(board.w - board.h)).toBeLessThanOrEqual(2); // fixture is square
  });

  test('the tutorial pad is reachable, with the action row clear of it', async ({ page }) => {
    // The regression that motivated this file: on the tutorial the pad spilled
    // out of its container and `Restart` intercepted the down arrow.
    await page.goto('/#/tutorial');
    await expect(page.getByRole('grid')).toBeVisible();
    await expectEveryKeyReachable(page);
    await expectGenerousTargets(page);

    await page.getByRole('button', { name: 'Move down' }).click();
    await expect(page.locator('.tutorial__hud')).toContainText('1 move');
  });

  test('the finished board is a display surface and has no pad', async ({ page }) => {
    await installMocks(page, fixture);
    await page.goto('/');
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByRole('grid')).toBeVisible();

    for (const d of fixture.directions) {
      await page.getByRole('button', { name: DIRECTION_LABEL[d] }).click();
    }

    await expect(page.getByTestId('attempt-result')).toBeVisible();
    // Exactly zero: the recap board is not playable, so offering controls on it
    // would be a lie about what a press can do.
    await expect(page.locator('.arrowpad')).toHaveCount(0);
  });
});

const DIRECTION_LABEL: Record<'U' | 'D' | 'L' | 'R', string> = {
  U: 'Move up',
  D: 'Move down',
  L: 'Move left',
  R: 'Move right',
};
