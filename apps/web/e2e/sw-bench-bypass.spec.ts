/* The live service worker must decline every request under /test.
 *
 * sw-paths.test.ts proves the PREDICATE is right. This proves the fetch
 * handler actually reaches it, which is the part that matters: the worker
 * takes root scope, so it controls the bench URL for anyone who has ever
 * loaded the live site, and its navigation strategy falls back to the cached
 * live shell. A bench that can be served the live app looks like it is showing
 * an unreleased build and is showing the old one.
 *
 * Runs on the LIVE harness (vite preview over dist/) because that is where the
 * worker exists. Service workers are blocked by default in the shared config
 * so page.route stays authoritative; this spec opts back in, and uses no route
 * mocks — worker-originated requests bypass Playwright routing anyway.
 */
import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'allow' });

test('the worker declines /test and never caches it', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Mowkoban' })).toBeVisible();

  await page.waitForFunction(
    async () => {
      await navigator.serviceWorker.ready;
      return navigator.serviceWorker.controller !== null;
    },
    undefined,
    { timeout: 15_000 },
  );

  const cachedBefore = await page.evaluate(() => caches.keys());

  /* vite preview has SPA fallback, so these return 200 here. That is what
   * makes the assertion below sharp rather than vacuous: both of the worker's
   * strategies call cache.put on a successful response, so a /test request the
   * worker HANDLED would land in the cache. A 404 would prove nothing, because
   * a failed response is never cached either way. */
  const statuses = await page.evaluate(async () => {
    const paths = ['/test/', '/test/app.html', '/test/assets/bench.js'];
    const out: Record<string, number> = {};
    for (const p of paths) out[p] = (await fetch(p)).status;
    return out;
  });
  expect(
    statuses['/test/'],
    'the cache assertion below is only meaningful for a cacheable response',
  ).toBe(200);

  // Not one of these may have been answered from, or written to, the cache.
  const testEntries = await page.evaluate(async () => {
    const names = await caches.keys();
    const found: string[] = [];
    for (const name of names) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const { pathname } = new URL(request.url);
        if (pathname === '/test' || pathname.startsWith('/test/')) found.push(pathname);
      }
    }
    return found;
  });

  expect(
    testEntries,
    `the worker cached bench URLs it should have declined: ${testEntries.join(', ')}`,
  ).toEqual([]);

  /* Sanity: the worker really is running and caching the live site, so the
   * assertion above is about /test being excluded rather than about caching
   * being off entirely. */
  expect(cachedBefore.length).toBeGreaterThan(0);
  const liveEntries = await page.evaluate(async () => {
    const cache = await caches.open((await caches.keys())[0]!);
    return (await cache.keys()).length;
  });
  expect(liveEntries).toBeGreaterThan(0);
});
