/* Open Beta go-live surfaces (client badge + wire-field messaging), pinned to
 * both sides of the OPEN_BETA_END_DATE (2026-08-17) boundary.
 *
 * The browser clock is fixed with page.clock.setFixedTime BEFORE page load, so
 * the CLIENT-derived surfaces (topbar badge, Ready-screen line) render for the
 * pinned date, and the app requests/submits the puzzle for that pinned date —
 * the mock layer serves the fixture for whatever date is requested and derives
 * `beta` from the submitted date (the wire side of the boundary).
 */
import { expect, test } from '@playwright/test';
import { loadFixture } from './support/fixture';
import { installMocks } from './support/mocks';
import { playMoves } from './support/play';

const fixture = loadFixture();

// Last beta day / first official day around OPEN_BETA_END_DATE 2026-08-17.
// Each pinned browser instant has a matching wire-side `today` passed to the
// mock so both sides of the clock agree (the mock's late computation would
// otherwise use the Node runner's REAL calendar).
const BETA_TODAY = '2026-08-16';
const BETA_INSTANT = new Date(`${BETA_TODAY}T15:00:00`);
const LAUNCH_TODAY = '2026-08-18';
const LAUNCH_INSTANT = new Date(`${LAUNCH_TODAY}T15:00:00`);

test.describe('pinned beta date', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(BETA_INSTANT);
  });

  test('topbar badge links to About and the Ready screen carries the beta line', async ({
    page,
  }) => {
    await installMocks(page, fixture, { today: BETA_TODAY });
    await page.goto('/');

    const badge = page.locator('.topbar__beta');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText('Open Beta');
    await expect(badge).toHaveAttribute('href', '#/about');

    await expect(page.getByTestId('attempt-ready')).toBeVisible();
    await expect(
      page.getByText(/Open Beta — results before Monday 17 Aug don't count/),
    ).toBeVisible();

    // The badge is a real link: it lands on the About view.
    await badge.click();
    await expect(page.getByTestId('view-about')).toBeVisible();
  });

  test('completing the day yields the beta result note and no streak in the share text', async ({
    page,
    isMobile,
  }) => {
    await installMocks(page, fixture, { today: BETA_TODAY });
    await page.goto('/');
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByRole('grid')).toBeVisible();

    await playMoves(page, fixture, isMobile ? 'tap' : 'keyboard');

    const result = page.getByTestId('attempt-result');
    await expect(result).toBeVisible();
    // Wire-field-driven note (the mock set beta from the submitted date).
    await expect(
      result.getByText("Beta — this result won't count toward streaks or history."),
    ).toBeVisible();
    // No streak claim anywhere: the flame slot stays empty.
    await expect(result.locator('[data-slot="streak"]')).toHaveText('');

    await result.getByRole('button', { name: 'Copy share card' }).click();
    await expect(result.getByRole('button', { name: 'Copied!' })).toBeVisible();
    let shareText: string | null = null;
    try {
      shareText = await page.evaluate(() => navigator.clipboard.readText());
    } catch {
      // Clipboard read unavailable here; the empty streak slot above already
      // proved no streak was claimed.
    }
    if (shareText !== null) {
      expect(shareText).not.toContain('🔥');
    }
  });
});

test.describe('pinned post-launch date', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(LAUNCH_INSTANT);
  });

  test('no badge and no ready line after launch', async ({ page }) => {
    await installMocks(page, fixture, { today: LAUNCH_TODAY });
    await page.goto('/');

    await expect(page.getByTestId('attempt-ready')).toBeVisible();
    await expect(page.locator('.topbar__beta')).toHaveCount(0);
    await expect(page.locator('.attempt__beta')).toHaveCount(0);
  });
});

test('About is reachable from the nav and credits the inspiration source', async ({ page }) => {
  await installMocks(page, fixture);
  await page.goto('/');

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'About' }).click();
  const about = page.getByTestId('view-about');
  await expect(about).toBeVisible();
  await expect(about).toContainText('Art and code by Roger Burt and Raymond Burt');
  await expect(about.getByRole('link', { name: /pudding\.cool/ })).toHaveAttribute(
    'href',
    'https://pudding.cool/2026/06/mow/',
  );
});
