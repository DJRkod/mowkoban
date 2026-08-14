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
