/* U5/AE1: production builds ship NO theme switcher (R7/R12).
 *
 * This spec runs under the main playwright.config.ts (vite preview over the
 * production build), where the dev-only inverted theme is dead-code-eliminated
 * and PH is the only registered theme — so the switcher group must be entirely
 * absent from the topbar, not merely hidden. */
import { expect, test } from '@playwright/test';
import { loadFixture } from './support/fixture';
import { installMocks } from './support/mocks';

const fixture = loadFixture();

test('production topbar renders no theme switcher with only PH registered', async ({ page }) => {
  await installMocks(page, fixture);
  await page.goto('/');

  await expect(page.locator('.topbar')).toBeVisible();
  await expect(page.locator('.topbar__themes')).toHaveCount(0);
  await expect(page.locator('html')).not.toHaveAttribute('data-theme');
});
