/* U5 theme-system e2e (DEV server only — see playwright.dev.config.ts).
 *
 * Runs against `vite` (not the production preview) because the inverted test
 * theme and the force-visible switcher exist only in dev builds (R11/R12).
 * Covers AE2 (switcher surface), F1/AE3 (mid-attempt switch leaves the game
 * untouched and fetches nothing), and F2/AE4 (persistence + stale-id
 * fallback). The vite dev server carries its own mock API middleware, but
 * installMocks' page.route intercepts first, so these specs run against the
 * same deterministic fixture as the production-config suite. */
import { expect, test, type Request } from '@playwright/test';
import { loadFixture } from './support/fixture';
import { installMocks } from './support/mocks';
import { playMoves } from './support/play';

const fixture = loadFixture();

const THEME_KEY = 'mowkoban:theme';

/** All 16 sprite files every theme's preload union must warm (tiles.ts). */
const SPRITE_PATHS = [
  'mowed1.png',
  'mowed2.png',
  'mowed3.png',
  'mowed4.png',
  'grass1.png',
  'tallgrass1.png',
  'rock1.png',
  'rock2.png',
  'mowrio-u.png',
  'mowrio-d.png',
  'mowrio-l.png',
  'mowrio-r.png',
  'fence-left.png',
  'fence-right.png',
  'fence-top.png',
  'fence-bottom.png',
].map((name) => `/tiles/${name}`);

test('dev switcher is visible with the PH and Inverted (test) themes', async ({ page }) => {
  await installMocks(page, fixture);
  await page.goto('/');

  // AE2: force-visible in dev, one thumbnail button per registered theme.
  const switcher = page.locator('.topbar__themes');
  await expect(switcher).toBeVisible();
  const buttons = switcher.getByRole('button');
  await expect(buttons).toHaveCount(2);
  await expect(switcher.getByRole('button', { name: 'PH' })).toBeVisible();
  await expect(switcher.getByRole('button', { name: 'Inverted (test)' })).toBeVisible();
  // PH starts active; no data-theme attribute means default CSS applies.
  await expect(switcher.getByRole('button', { name: 'PH' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('html')).not.toHaveAttribute('data-theme');
});

test('switching mid-attempt re-themes instantly without touching game state or the network', async ({
  page,
  isMobile,
}) => {
  await installMocks(page, fixture);
  // Capture every request from first load: the Ready-screen preload proof
  // below needs the full history, not just post-switch traffic.
  const allRequests: string[] = [];
  page.on('request', (request: Request) => allRequests.push(request.url()));
  await page.goto('/');

  // Preload falsifiability (R9): the inverted theme reuses PH's sprite URLs,
  // so "zero /tiles/ fetches after the switch" would pass even if
  // preloadAllThemeArt were deleted. Prove the preload actually ran: on the
  // Ready screen, BEFORE Start, all 16 sprites must have been requested. The
  // preload is fire-and-forget on Ready mount, so poll rather than assert once.
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
  await expect
    .poll(
      () => SPRITE_PATHS.filter((path) => allRequests.some((url) => url.includes(path))).length,
      { timeout: 10_000, message: 'Ready-screen preload must fetch all 16 sprites before Start' },
    )
    .toBe(SPRITE_PATHS.length);

  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('grid')).toBeVisible();

  // Two solution moves in: a real mid-attempt board with mowed cells.
  await playMoves(page, fixture, isMobile ? 'tap' : 'keyboard', 2);
  const moves = page.getByTestId('attempt-moves');
  await expect(moves).toHaveText('2 moves');
  const mowedBefore = await page.locator('.tile--mowed').count();
  expect(mowedBefore).toBeGreaterThan(0);

  // F1/AE3: record every network request from here on; the switch must not
  // trigger a single sprite fetch (union preload already warmed both themes).
  const requestsAfterSwitch: string[] = [];
  page.on('request', (request: Request) => requestsAfterSwitch.push(request.url()));
  const clockBefore = (await page.getByTestId('attempt-clock').textContent()) ?? '';

  await page.getByRole('button', { name: 'Inverted (test)' }).click();

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'inverted');
  await expect(
    page.locator('.topbar__themes').getByRole('button', { name: 'Inverted (test)' }),
  ).toHaveAttribute('aria-pressed', 'true');

  // Game state untouched: move count and mowed cells identical...
  await expect(moves).toHaveText('2 moves');
  expect(await page.locator('.tile--mowed').count()).toBe(mowedBefore);
  // ...and the attempt clock keeps ticking (advances past its pre-switch
  // reading within a couple of seconds).
  await expect
    .poll(async () => page.getByTestId('attempt-clock').textContent(), { timeout: 5000 })
    .not.toBe(clockBefore);

  // Zero /tiles/ requests since the moment before the click (R9).
  const tileRequests = requestsAfterSwitch.filter((url) => url.includes('/tiles/'));
  expect(tileRequests).toEqual([]);
});

test('theme choice persists across reload and a stale stored id falls back silently', async ({
  page,
}) => {
  const pageErrors: Error[] = [];
  page.on('pageerror', (error) => pageErrors.push(error));

  await installMocks(page, fixture);
  await page.goto('/');
  await page.locator('.topbar__themes').getByRole('button', { name: 'Inverted (test)' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'inverted');

  // F2: the stored choice applies on reload before the board could render.
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'inverted');
  // Since U5 the stored value carries the puzzle day the choice was made on, so
  // it is a JSON object rather than a bare id. Parsed rather than string-matched,
  // so the day can change without this test caring, while the id still cannot.
  const storedChoice = await page.evaluate((key) => localStorage.getItem(key), THEME_KEY);
  expect(JSON.parse(storedChoice ?? 'null')).toMatchObject({ id: 'inverted' });

  // AE4: a stored id that names no registered theme falls back to PH with no
  // error surfaced — app loads, topbar renders, no data-theme attribute.
  await page.evaluate((key) => localStorage.setItem(key, 'gone'), THEME_KEY);
  await page.reload();
  await expect(page.locator('.topbar')).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme');
  expect(pageErrors).toEqual([]);
});
