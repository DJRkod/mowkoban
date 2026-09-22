/* KTD12 offline shell: after a first load installs the service worker, an
 * offline reload still renders the app shell from the SW cache.
 *
 * This spec opts back into service workers (the rest of the suite blocks them
 * so page.route stays authoritative) and uses NO route mocks: requests made by
 * the worker bypass Playwright routing, so the test exercises the real
 * cache-first/network-first paths against vite preview. The puzzle fetch fails
 * offline — the shell rendering an honest unavailable state is the assertion.
 */
import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'allow' });

test('offline reload still renders the shell from the service-worker cache', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Mowkoban' })).toBeVisible();

  // Wait for the worker to activate and take control (sw.ts calls
  // skipWaiting + clients.claim, so control arrives without a reload).
  await page.waitForFunction(
    async () => {
      await navigator.serviceWorker.ready;
      return navigator.serviceWorker.controller !== null;
    },
    undefined,
    { timeout: 15_000 },
  );

  // One ONLINE reload while controlled: the first load's hashed assets were
  // fetched before the worker took control, so they only enter the cache-first
  // cache when a controlled navigation re-requests them.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Mowkoban' })).toBeVisible();

  await context.setOffline(true);
  await page.reload();

  // The cached shell renders: top bar, nav, and the attempt region's honest
  // unavailable state (no puzzle is reachable offline in this harness).
  await expect(page.getByRole('heading', { name: 'Mowkoban' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await expect(page.getByText(/Couldn't load the puzzle/)).toBeVisible();

  await context.setOffline(false);
});

test('AE6: the Halloween art is in the cache before its date, and the theme applies offline', async ({
  page,
  context,
}) => {
  /* Two claims, and they are separate on purpose.
   *
   * The CACHE claim is R16/R17 together: the art is precached from the day it
   * ships, weeks before the theme is offered or applied, so a player who has been
   * offline since October still has it on the night. Installation is atomic, so
   * this also proves no path in the list 404s — one bad entry would have discarded
   * the whole install and left the cache empty.
   *
   * The APPLIED claim is that resolution works with no network at all. The clock
   * is moved by overriding Date inside the page before any app code runs, which is
   * the only way to reach an activation instant in a real browser here.
   *
   * This harness cannot paint a board — it serves no puzzle offline and asserts
   * the unavailable state by design — so the evidence is the cache and the root
   * attribute, not a rendered lawn.
   */
  const HALLOWEEN_SPRITES = [
    '/tiles/halloween/mowed1.png',
    '/tiles/halloween/grass1.png',
    '/tiles/halloween/tallgrass1.png',
    '/tiles/halloween/rock1.png',
    '/tiles/halloween/fence-top.png',
    '/tiles/halloween/fence-right.png',
    '/tiles/halloween/mowrio-d.png',
  ];

  await page.goto('/');
  await page.waitForFunction(
    async () => {
      await navigator.serviceWorker.ready;
      return navigator.serviceWorker.controller !== null;
    },
    undefined,
    { timeout: 15_000 },
  );
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Mowkoban' })).toBeVisible();

  // R16/R17: precached although the theme is neither offered nor applied yet.
  const cachedBefore = await page.evaluate(async (urls: string[]) => {
    const names = await caches.keys();
    const found: Record<string, boolean> = {};
    for (const url of urls) {
      found[url] = false;
      for (const name of names) {
        const cache = await caches.open(name);
        if (await cache.match(url)) {
          found[url] = true;
          break;
        }
      }
    }
    return found;
  }, HALLOWEEN_SPRITES);
  for (const url of HALLOWEEN_SPRITES) {
    expect(cachedBefore[url], `${url} should be precached before the date`).toBe(true);
  }
  // ...and not applied: the date is not 31 October.
  expect(await page.locator('html').getAttribute('data-theme')).not.toBe('halloween');

  // Now the activation date, offline, with the clock moved before any app code
  // runs so boot resolution sees it.
  await context.setOffline(true);
  const halloweenNoon = Date.UTC(2026, 9, 31, 18, 0, 0); // 31 Oct 2026, comfortably inside the puzzle date
  await page.addInitScript((fixedNow: number) => {
    const RealDate = Date;
    class FakeDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) super(fixedNow);
        else super(...(args as []));
      }
      static override now(): number {
        return fixedNow;
      }
    }
    globalThis.Date = FakeDate as unknown as DateConstructor;
  }, halloweenNoon);

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Mowkoban' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'halloween');

  // Every sprite the theme paints with answers from the cache, offline.
  const servedOffline = await page.evaluate(async (urls: string[]) => {
    const out: Record<string, number> = {};
    for (const url of urls) {
      const res = await fetch(url);
      out[url] = res.status;
    }
    return out;
  }, HALLOWEEN_SPRITES);
  for (const url of HALLOWEEN_SPRITES) {
    expect(servedOffline[url], `${url} offline`).toBe(200);
  }

  await context.setOffline(false);
});
