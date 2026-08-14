/* R26 resume: an in-progress attempt survives a reload — the board restores
 * from the persisted moves and the wall clock includes the closed interval. */
import { expect, test } from '@playwright/test';
import { loadFixture } from './support/fixture';
import { installMocks } from './support/mocks';
import { playMoves } from './support/play';

const fixture = loadFixture();

test('reload mid-attempt restores the board and the gap counts on the clock', async ({
  page,
  isMobile,
}) => {
  await installMocks(page, fixture);
  await page.goto('/');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('grid')).toBeVisible();

  await playMoves(page, fixture, isMobile ? 'tap' : 'keyboard', 2);
  await expect(page.getByTestId('attempt-moves')).toHaveText('2 moves');

  // Simulate a five-minute absence by aging the persisted start timestamp —
  // the wall-clock rule (R26) must count the closed interval.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('mowkoban:attempt:'));
    if (!key) throw new Error('no persisted attempt found');
    const stored = JSON.parse(localStorage.getItem(key)!);
    stored.startedAtEpochMs -= 5 * 60_000;
    localStorage.setItem(key, JSON.stringify(stored));
  });

  await page.reload();

  // Board restored at 2 moves, still active (no Start screen).
  await expect(page.getByTestId('attempt-active')).toBeVisible();
  await expect(page.getByTestId('attempt-moves')).toHaveText('2 moves');
  await expect(page.getByRole('grid')).toBeVisible();

  // Clock includes the 5-minute gap: at least 05:00.
  await expect(page.getByTestId('attempt-clock')).toHaveText(/^(0[5-9]|[1-9]\d):\d{2}$/);
});
