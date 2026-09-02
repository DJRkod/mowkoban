/* The admin bench, against a real bench build.
 *
 * These are the assertions that need a browser: whether the gate actually
 * withholds the page, and whether the frame actually gives the app the
 * viewport the preset names. Unit tests can prove the frame is ASKED for a
 * size; only a browser can prove the app then resolves its layout against it.
 */
import { expect, test, type Page } from '@playwright/test';

/** Answer the gate's probe with a status, and count how often it was asked. */
async function gate(page: Page, status: number): Promise<{ calls: () => number }> {
  let calls = 0;
  await page.route('**/api/v1/owner/stats', (route) => {
    calls += 1;
    return route.fulfill({
      status,
      contentType: 'application/json',
      body: status === 200 ? '{"days":[],"flaggedResults":0}' : '{"code":"FORBIDDEN"}',
    });
  });
  return { calls: () => calls };
}

/** The document inside the bench frame. */
function framed(page: Page) {
  return page.frameLocator('[data-testid="bench-frame"]');
}

test.describe('the gate withholds the bench', () => {
  test('a signed-out visitor gets Access denied and no frame', async ({ page }) => {
    await gate(page, 401);
    await page.goto('bench.html');
    await expect(page.getByTestId('bench-denied')).toBeVisible();
    await expect(page.getByTestId('bench')).toHaveCount(0);
    await expect(page.locator('iframe')).toHaveCount(0);
  });

  test('a signed-in visitor who is not an Owner gets Access denied', async ({ page }) => {
    await gate(page, 403);
    await page.goto('bench.html');
    await expect(page.getByTestId('bench-denied')).toBeVisible();
    await expect(page.getByTestId('bench')).toHaveCount(0);
  });

  test('the denied page names nothing about what it is hiding', async ({ page }) => {
    await gate(page, 403);
    await page.goto('bench.html');
    const text = ((await page.getByTestId('bench-denied').textContent()) ?? '').toLowerCase();
    for (const leak of ['bench', 'preview', 'staging', 'unreleased']) {
      expect(text).not.toContain(leak);
    }
  });

  test('the framed document is closed too, not just the shell', async ({ page }) => {
    // The two are separate URLs, so a visitor can navigate straight here.
    // Gating only the shell would leave this door open.
    await gate(page, 403);
    await page.goto('app.html');
    await expect(page.getByTestId('bench-denied')).toBeVisible();
    await expect(page.locator('.board')).toHaveCount(0);
  });

  test('an unreachable API denies rather than admits', async ({ page }) => {
    await page.route('**/api/v1/owner/stats', (route) => route.abort('failed'));
    await page.goto('bench.html');
    await expect(page.getByTestId('bench-denied')).toBeVisible();
  });

  test('an Owner is let in', async ({ page }) => {
    const probe = await gate(page, 200);
    await page.goto('bench.html');
    await expect(page.getByTestId('bench')).toBeVisible();
    await expect(page.getByTestId('bench-frame')).toBeVisible();
    expect(probe.calls()).toBeGreaterThan(0);
  });
});

test.describe('what the Owner can see', () => {
  test.beforeEach(async ({ page }) => {
    await gate(page, 200);
  });

  test('names the build it is showing', async ({ page }) => {
    await page.goto('bench.html');
    const text = await page.getByTestId('bench-build-id').textContent();
    expect((text ?? '').trim().length).toBeGreaterThan('Showing '.length);
  });

  test('the frame gives the app a genuine phone viewport', async ({ page }) => {
    await page.goto('bench.html');
    await page.getByTestId('preset-mobile-short').click();
    // The assertion that matters: the app INSIDE the frame believes it is on a
    // 375x667 screen, so its media queries and viewport units resolve there.
    // A CSS-scaled preview would report the outer window instead.
    await expect
      .poll(() => framed(page).locator('body').evaluate(() => window.innerWidth))
      .toBe(375);
    await expect
      .poll(() => framed(page).locator('body').evaluate(() => window.innerHeight))
      .toBe(667);
  });

  test('landscape really is landscape inside the frame', async ({ page }) => {
    await page.goto('bench.html');
    await page.getByTestId('preset-mobile-landscape').click();
    const orientation = await framed(page)
      .locator('body')
      .evaluate(() => window.matchMedia('(orientation: landscape)').matches);
    expect(orientation).toBe(true);
  });

  test('portrait really is portrait inside the frame', async ({ page }) => {
    await page.goto('bench.html');
    await page.getByTestId('preset-mobile-tiny').click();
    const orientation = await framed(page)
      .locator('body')
      .evaluate(() => window.matchMedia('(orientation: portrait)').matches);
    expect(orientation).toBe(true);
  });

  test('summons the largest board the calendar can ever serve', async ({ page }) => {
    // AE4. Production will not serve a 16x16 until a fifth Sunday; this is the
    // whole reason the bench bakes its own boards.
    await page.goto('bench.html');
    await page.getByTestId('scenario-played').click();
    await page.getByTestId('scenario-size').selectOption('16');
    const rows = framed(page).locator('.board__row');
    await expect(rows).toHaveCount(16);
    await expect(rows.first().locator('.board__cell')).toHaveCount(16);
  });

  test('still serves the smallest board', async ({ page }) => {
    await page.goto('bench.html');
    await page.getByTestId('scenario-played').click();
    await page.getByTestId('scenario-size').selectOption('6');
    await expect(framed(page).locator('.board__row')).toHaveCount(6);
  });
});

test.describe('the served policy permits the bench to work', () => {
  test('the CSP allows the shell to load a same-origin frame', async ({ page }) => {
    /* frame-src is present in the policy, so it does not fall back to
     * default-src 'self' -- without an explicit 'self' the browser refuses the
     * iframe and the bench shows an empty frame with no error the page can
     * see. The harness serves the production policy (vite.config.ts preview
     * headers) precisely so this is reachable here. */
    await gate(page, 200);
    const response = await page.goto('bench.html');
    const csp = response?.headers()['content-security-policy'] ?? '';
    expect(csp, 'the preview harness must serve the production policy').toContain('frame-ancestors');
    const frameSrc = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('frame-src'));
    expect(frameSrc).toContain("'self'");
    // And the consequence the directive exists for: the frame actually loads.
    await expect(framed(page).locator('body')).toBeAttached();
  });
});

test.describe('the bench serves its own assets', () => {
  test('requests nothing same-origin outside /test/ and the API', async ({ page }) => {
    /* Vite rewrites url() inside CSS to the build's base but leaves JS string
     * literals alone, so a hardcoded '/tiles/x.png' would address the LIVE
     * origin while the stylesheet fetched the bench's copy -- the preload
     * would look like it worked and warm the wrong cache. No text pattern over
     * minified output can catch that (the emitted form is a template literal
     * either way), so this observes the requests themselves. */
    await gate(page, 200);
    const strays: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.origin !== new URL(page.url()).origin) return;
      if (url.pathname.startsWith('/test/') || url.pathname.startsWith('/api/v1/')) return;
      strays.push(url.pathname);
    });

    await page.goto('bench.html');
    await expect(page.getByTestId('bench-frame')).toBeVisible();
    await expect(framed(page).locator('.board, [data-testid="attempt-ready"]')).toBeVisible();

    expect(strays, `these resolved against the live origin, not the bench: ${strays.join(', ')}`).toEqual([]);
  });
});

test.describe('the bench leaves the live site alone', () => {
  /* Service workers are blocked by default in the shared config so page.route
   * works; this suite opts back in, or the assertion below would pass because
   * Playwright blocked registration rather than because the bench declines to
   * register. */
  test.use({ serviceWorkers: 'allow' });

  test('registers no service worker', async ({ page }) => {
    await gate(page, 200);
    await page.goto('bench.html');
    await expect(page.getByTestId('bench')).toBeVisible();
    const controlled = await page.evaluate(async () => {
      const registrations = await navigator.serviceWorker.getRegistrations();
      return { count: registrations.length, controller: navigator.serviceWorker.controller !== null };
    });
    expect(controlled.count).toBe(0);
    expect(controlled.controller).toBe(false);
  });
});
