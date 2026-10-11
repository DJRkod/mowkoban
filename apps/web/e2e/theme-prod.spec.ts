/* U8: seasonal activation, proved in the PRODUCTION build across the boundary.
 *
 * This spec used to assert two things flatly — the topbar ships no theme
 * switcher, and the root element carries no `data-theme`. Both were true while
 * PH was the only production theme, and both became FALSE on an activation date
 * the moment Halloween shipped. So they are not deleted: they are split across
 * the boundary, with the clock pinned on each side, which is what makes them say
 * something that is still true.
 *
 * The production build is the right harness for this. `theme.spec.ts` runs on the
 * dev server and switches between the default theme and the inverted one, which
 * reuses the default's sprite record verbatim — so "no new sprite requests after
 * switching" proves nothing there, and it cannot reach Halloween, which is
 * unlisted before its date. Here Halloween is real, listed on the date, and
 * brings fourteen sprite URLs of its own.
 *
 * The browser timezone is pinned in playwright.shared.ts (KTD10), west of
 * Central, so these dates mean the same thing on every machine.
 */
import { expect, test, type Request } from '@playwright/test';
import { loadFixture } from './support/fixture';
import { installMocks } from './support/mocks';

const fixture = loadFixture();

const THEME_KEY = 'mowkoban:theme';

/* Instants, not durations. A puzzle day is 23 or 25 hours twice a year, so the
 * only safe way to name a moment inside a puzzle date is to pick one well away
 * from either edge. Both of these sit mid-afternoon UTC, comfortably inside. */
const BEFORE_THE_DATE = Date.UTC(2026, 9, 20, 18, 0, 0); // puzzle date 2026-10-20
const ON_THE_DATE = Date.UTC(2026, 9, 31, 18, 0, 0); // puzzle date 2026-10-31

/** Freeze the page clock BEFORE any app code runs.
 *
 * It has to be an init script: boot resolution happens before first render, so a
 * clock moved after load would be read too late and the first paint would already
 * be wrong. */
async function pinClock(page: import('@playwright/test').Page, fixedNow: number): Promise<void> {
  await page.addInitScript((now: number) => {
    const RealDate = Date;
    class FakeDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) super(now);
        else super(...(args as []));
      }
      static override now(): number {
        return now;
      }
    }
    globalThis.Date = FakeDate as unknown as DateConstructor;
  }, fixedNow);
}

test('before its date, the production build offers no theme control at all', async ({ page }) => {
  // The original assertion of this spec, now scoped to the side of the boundary
  // where it is still true. Halloween is REGISTERED here — its art is precached
  // (U7) — so this also proves registration and listing are genuinely separate:
  // a registered theme nobody may pick yet leaves no trace in the topbar.
  await pinClock(page, BEFORE_THE_DATE);
  await installMocks(page, fixture);
  await page.goto('/');

  await expect(page.locator('.topbar')).toBeVisible();
  await expect(page.locator('.topbar__themes')).toHaveCount(0);
  await expect(page.locator('html')).not.toHaveAttribute('data-theme');
});

test('on its date, the seasonal theme is applied with no interaction', async ({ page }) => {
  await pinClock(page, ON_THE_DATE);
  await installMocks(page, fixture);
  await page.goto('/');

  // Nobody clicked anything: the calendar did this.
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'halloween');
  // And the picker is now present, offering both, so the escape hatch is
  // reachable by a player who has not finished the puzzle (R25).
  const buttons = page.locator('.topbar__themes').getByRole('button');
  await expect(buttons).toHaveCount(2);
  await expect(
    page.locator('.topbar__themes').getByRole('button', { name: 'Halloween' }),
  ).toHaveAttribute('aria-pressed', 'true');
});

test('on its date, the seasonal theme actually PAINTS, not just sets an attribute', async ({
  page,
}) => {
  /* The assertion whose absence let a dead theme ship.
   *
   * Every other test here checks the attribute, the picker, the stored choice,
   * or that sprites were REQUESTED -- and all of those stay true while the
   * theme's CSS is never applied at all. The preload fetches every theme's art
   * on the Ready screen regardless of what is on screen, so even the network
   * assertion proves nothing about rendering.
   *
   * This checks the two things a player would actually see: the board wearing
   * the theme's art, and the chrome wearing its accent. Both arrive by
   * stylesheet, so this is the test that fails when the delivery path is
   * blocked -- which `style-src 'self'` does to an injected <style> element.
   */
  await pinClock(page, ON_THE_DATE);
  await installMocks(page, fixture);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'halloween');
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();

  // The board is wearing Halloween's grass, not the default's.
  await expect
    .poll(
      () =>
        page
          .locator('.tile--grass')
          .first()
          .evaluate((el) => getComputedStyle(el).backgroundImage),
      { timeout: 10_000, message: 'the board must render the theme its attribute claims' },
    )
    .toContain('/tiles/halloween/');

  // And the chrome is wearing Halloween's accent rather than the default green.
  const accent = await page
    .locator('html')
    .evaluate((el) => getComputedStyle(el).getPropertyValue('--color-accent').trim());
  expect(accent.length, 'the accent token must be set at all').toBeGreaterThan(0);
  expect(accent.toLowerCase(), 'the accent must come from the theme').not.toBe('#4a8f3c');
});

test('a choice made on the activation day survives a reload', async ({ page }) => {
  await pinClock(page, ON_THE_DATE);
  await installMocks(page, fixture);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'halloween');

  // Switch away from the seasonal theme.
  await page.locator('.topbar__themes').getByRole('button', { name: 'PH' }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme');

  // The stored choice carries the day it was made, so it outranks the override
  // for the rest of that day rather than being overwritten on the next resolve.
  const stored = await page.evaluate((key) => localStorage.getItem(key), THEME_KEY);
  expect(JSON.parse(stored ?? 'null')).toMatchObject({ id: 'ph', day: '2026-10-31' });

  await page.reload();
  await expect(page.locator('.topbar')).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme');
});

test('switching between themes with different art fetches nothing new', async ({ page }) => {
  /* The half of the preload guard that was blind.
   *
   * On the dev harness this assertion is satisfied by two themes sharing one
   * sprite record, so it holds whether or not the preloader exists. Here the two
   * themes have entirely different files, and the union preload is the only
   * reason switching costs no network. Narrow `allThemeSpriteUrls` to the active
   * theme and this reddens; that is the mutation this test exists for.
   */
  await pinClock(page, ON_THE_DATE);
  await installMocks(page, fixture);

  const allRequests: string[] = [];
  page.on('request', (request: Request) => allRequests.push(request.url()));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'halloween');

  // Non-vacuity: prove the preload actually ran and warmed BOTH themes before
  // any switch. Without this the zero-fetch assertion below could pass because
  // nothing ever renders sprites at all. Fire-and-forget on mount, so poll.
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
  await expect
    .poll(() => allRequests.filter((url) => url.includes('/tiles/halloween/')).length, {
      timeout: 10_000,
      message: 'the preload must warm the seasonal theme',
    })
    .toBeGreaterThan(0);
  await expect
    .poll(
      () =>
        allRequests.filter((url) => url.includes('/tiles/') && !url.includes('/halloween/')).length,
      { timeout: 10_000, message: 'the preload must warm the default theme too' },
    )
    .toBeGreaterThan(0);

  // From here, every switch must be free.
  const afterSwitch: string[] = [];
  page.on('request', (request: Request) => afterSwitch.push(request.url()));

  await page.locator('.topbar__themes').getByRole('button', { name: 'PH' }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme');
  await page.locator('.topbar__themes').getByRole('button', { name: 'Halloween' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'halloween');

  expect(afterSwitch.filter((url) => url.includes('/tiles/'))).toEqual([]);
});
