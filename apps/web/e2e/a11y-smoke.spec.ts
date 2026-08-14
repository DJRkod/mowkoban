/* Accessibility smoke: landmark structure, the board's grid semantics, and
 * the R23 guarantee that no ad region renders at launch. */
import { expect, test } from '@playwright/test';
import { loadFixture } from './support/fixture';
import { installMocks } from './support/mocks';

const fixture = loadFixture();

test('landmarks present, board is a labelled grid, ad region absent', async ({ page }) => {
  await installMocks(page, fixture);
  await page.goto('/');

  // Landmarks: banner (top bar), main nav, main content, contentinfo (footer).
  await expect(page.getByRole('banner')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await expect(page.getByRole('main')).toBeVisible();
  await expect(page.getByRole('contentinfo')).toBeVisible();

  // The board renders as a labelled grid of gridcells with per-tile labels.
  await page.getByRole('button', { name: 'Start' }).click();
  const grid = page.getByRole('grid');
  await expect(grid).toBeVisible();
  await expect(grid).toHaveAttribute('aria-label', /^Lawn, \d+ by \d+$/);
  const { rows, cols } = fixture.level.size;
  await expect(page.getByRole('gridcell')).toHaveCount(rows * cols);
  await expect(page.getByRole('gridcell').first()).toHaveAttribute(
    'aria-label',
    /^Row 1, column 1:/,
  );

  // R23: nothing renders in the ad surface at launch.
  await expect(page.locator('[data-region="ad-slot"]')).toHaveCount(0);
});
