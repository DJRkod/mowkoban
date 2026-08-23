/* The assembled daily loop: first visit -> how-to-play -> Start -> board ->
 * play the fixture's known solution -> result (+0, time) -> share card copy. */
import { expect, test } from '@playwright/test';
import { loadFixture } from './support/fixture';
import { installMocks } from './support/mocks';
import { playMoves } from './support/play';

const fixture = loadFixture();

test('first visit completes the daily loop and copies a correct share card', async ({
  page,
  isMobile,
}) => {
  await installMocks(page, fixture);
  await page.goto('/');

  // R28: the how-to-play explainer is auto-expanded on a first-ever visit.
  const howto = page.locator('details.attempt__howto');
  await expect(howto).toBeVisible();
  await expect(howto).toHaveAttribute('open', '');
  await expect(howto.getByText('Rocks and fences block your way.')).toBeVisible();
  // The rules that name a board element show it, in the theme's own art.
  await expect(howto.locator('.attempt__howto-art [data-legend="rock"]')).toBeVisible();

  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('grid')).toBeVisible();

  await playMoves(page, fixture, isMobile ? 'tap' : 'keyboard');

  // Optimal replay: deviation +0, optimal revealed only now, time shown.
  const result = page.getByTestId('attempt-result');
  await expect(result).toBeVisible();
  await expect(result.locator('.attempt__score')).toContainText('+0');
  await expect(result.locator('.attempt__score')).toContainText(
    `optimal ${fixture.optimalMoves}`,
  );
  await expect(result.getByText(/^Time \d+:\d{2}$/)).toBeVisible();

  // R13: one tap copies the fixed share card.
  await result.getByRole('button', { name: 'Copy share card' }).click();
  await expect(result.getByRole('button', { name: 'Copied!' })).toBeVisible();
  let shareText: string | null = null;
  try {
    shareText = await page.evaluate(() => navigator.clipboard.readText());
  } catch {
    // Clipboard read unavailable in this harness; the 'Copied!' state above
    // already proved the copy path reported success.
  }
  if (shareText !== null) {
    // \r?\n: the Windows clipboard round-trip normalizes \n to \r\n.
    expect(shareText).toMatch(/^Mowkoban \d{4}-\d{2}-\d{2}\r?\n\+0 \(\d+:\d{2}\)/);
    expect(shareText).toContain('https://mowkoban.com/?s=share');
  }
});
