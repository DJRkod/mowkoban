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

test.describe('the size it reports is the size the app got', () => {
  test('native fills the window and reports what the frame actually is', async ({ page }) => {
    await gate(page, 200);
    await page.goto('bench.html');
    await expect(page.getByTestId('bench-frame')).toBeVisible();

    // The readout is measured from layout, so it must equal both the frame's
    // real box AND the viewport the framed app reports. A nominal label cannot
    // do that -- which is why native shows a measurement rather than a name.
    await expect.poll(async () => (await page.getByTestId('bench-measured').textContent())?.trim())
      .toMatch(/^\d+x\d+$/);

    const shown = ((await page.getByTestId('bench-measured').textContent()) ?? '').trim();
    const [w, h] = shown.split('x').map(Number);

    const inner = await framed(page).locator('body').evaluate(() => ({
      w: window.innerWidth,
      h: window.innerHeight,
    }));
    expect(Math.abs(inner.w - w!), `reported ${shown}, app saw ${inner.w}x${inner.h}`).toBeLessThanOrEqual(2);
    expect(Math.abs(inner.h - h!), `reported ${shown}, app saw ${inner.w}x${inner.h}`).toBeLessThanOrEqual(2);
  });

  test('a fixed preset reports the size on its label', async ({ page }) => {
    await gate(page, 200);
    await page.goto('bench.html');
    await page.getByTestId('preset-mobile-large').click();
    await expect.poll(async () => (await page.getByTestId('bench-measured').textContent())?.trim())
      .toBe('448x921');
    // And the app inside really got it.
    await expect
      .poll(() => framed(page).locator('body').evaluate(() => window.innerWidth))
      .toBe(448);
  });

  test('offers the full desktop resolutions without shrinking them', async ({ page }) => {
    await gate(page, 200);
    await page.goto('bench.html');
    await page.getByTestId('preset-desktop-1440').click();
    // Larger than the window: the stage must scroll, not scale. A scaled frame
    // would report a viewport the app never had.
    await expect
      .poll(() => framed(page).locator('body').evaluate(() => window.innerWidth))
      .toBe(2560);
  });
});

test.describe('the bench renders as something you can read', () => {
  /* Every other assertion in this file checks text CONTENT. None of them look
   * at what the page renders AS -- which is how the denied surface shipped
   * with near-white text and no background, on the browser's default white
   * canvas, effectively blank. These look at computed style. */

  const rgb = (value: string): number[] =>
    (value.match(/\d+(\.\d+)?/g) ?? []).map(Number);

  test('the denied surface paints its own background and is legible on it', async ({ page }) => {
    await gate(page, 403);
    await page.goto('bench.html');
    const el = page.getByTestId('bench-denied');
    await expect(el).toBeVisible();

    const style = await el.evaluate((node) => {
      const s = getComputedStyle(node);
      return { bg: s.backgroundColor, fg: s.color };
    });

    // A transparent background means it inherits the document canvas, which is
    // what made this unreadable.
    expect(style.bg, 'the denied surface must not rely on the document canvas').not.toBe(
      'rgba(0, 0, 0, 0)',
    );

    // And the text must actually contrast with the surface it sits on.
    const [br, bg, bb] = rgb(style.bg);
    const [fr, fg2, fb] = rgb(style.fg);
    const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const delta = Math.abs(lum(br!, bg!, bb!) - lum(fr!, fg2!, fb!));
    expect(delta, `text ${style.fg} on ${style.bg} is not readable`).toBeGreaterThan(80);
  });

  test('the shell fills the viewport with no default body gutter', async ({ page }) => {
    await gate(page, 200);
    await page.goto('bench.html');
    const margin = await page.evaluate(() => {
      const s = getComputedStyle(document.body);
      return [s.marginTop, s.marginRight, s.marginBottom, s.marginLeft];
    });
    // The browser default is 8px, which shows as a pale border around the
    // dark panel because the shell document loads no other stylesheet.
    expect(margin, 'the body margin must be reset').toEqual(['0px', '0px', '0px', '0px']);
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

test.describe('the bench leaves real browser storage alone', () => {
  test('a real in-progress attempt survives a bench session', async ({ page }) => {
    /* Same origin means one localStorage, and the bench renders the REAL app,
     * which clears the day's attempt when a result exists and re-saves on every
     * move. This drives the frame through exactly that path and then reads the
     * OUTER document's storage, which is the genuine one. */
    await gate(page, 200);
    await page.goto('bench.html');

    /* Seed the date the app ACTUALLY operates on, read from the frame, not a
     * hardcoded one. clearAttempt() clears the current puzzle date; seeding a
     * different date produces a test that passes without exercising anything —
     * which is exactly what the first version of this did. */
    const date = await framed(page).locator('.attempt__date').first().textContent();
    expect(date, 'could not read the date the framed app is on').toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const key = `mowkoban:attempt:${date}`;
    await page.evaluate((k) => localStorage.setItem(k, '{"moves":["U","R"]}'), key);

    await page.getByTestId('scenario-played').click();
    await expect(framed(page).locator('.board__row').first()).toBeVisible();

    const survived = await page.evaluate((k) => localStorage.getItem(k), key);
    expect(survived, 'the bench cleared the real attempt state').toBe('{"moves":["U","R"]}');

    const strayKeys = await page.evaluate(
      (k) => Object.keys(localStorage).filter((other) => other.startsWith('mowkoban:') && other !== k),
      key,
    );
    expect(strayKeys, `the bench wrote real storage keys: ${strayKeys.join(', ')}`).toEqual([]);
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

test.describe('the bench shows a theme before it is live', () => {
  /* This and `theme-prod.spec.ts` are a matched pair, and neither means much
   * alone. There, against `dist/`, the assertion is that before its date the
   * production topbar offers NO theme control. Here, against `dist-bench/`, it
   * is that the same build-shared module offers both. Together they say the
   * override is real and confined to the bench.
   *
   * This is also the only harness that can say it. `__BENCH__` is a build-time
   * define, so a unit test cannot reach the true branch and the live e2e suite
   * compiles it away — the trap recorded in
   * docs/solutions/developer-experience/playwright-e2e-prod-build-cannot-exercise-dev-only-features.md.
   *
   * No clock is pinned, deliberately. The whole point of the override is that
   * it does not depend on the date, so freezing the clock would prove the
   * weaker claim and would also rot every year.
   */
  test.beforeEach(async ({ page }) => {
    await gate(page, 200);
  });

  test('offers both themes in the picker whatever the date is', async ({ page }) => {
    await page.goto('app.html');
    await expect(page.locator('.topbar')).toBeVisible();
    const picker = page.locator('.topbar__themes');
    await expect(picker.getByRole('button')).toHaveCount(2);
    await expect(picker.getByRole('button', { name: 'PH' })).toBeVisible();
    await expect(picker.getByRole('button', { name: 'Halloween' })).toBeVisible();
  });

  test('paints the seasonal theme when it is picked, and lets it go again', async ({ page }) => {
    // Listing it is not the deliverable; WEARING it is. An owner opens the
    // bench to look at the art, so the click has to reach the document — and
    // has to be reversible, or the bench is a one-way door rather than a
    // surface for comparing two art sets.
    await page.goto('app.html');
    const picker = page.locator('.topbar__themes');

    await picker.getByRole('button', { name: 'Halloween' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'halloween');

    await picker.getByRole('button', { name: 'PH' }).click();
    await expect(page.locator('html')).not.toHaveAttribute('data-theme');
  });

  test('actually renders the Halloween art, not just requests it', async ({ page }) => {
    /* The assertion this test should have made the first time.
     *
     * It originally checked only that Halloween's sprites were REQUESTED, and
     * called that non-vacuity. It was not: the Ready-screen preload warms every
     * registered theme's art regardless of what is on screen, so the request
     * happens whether or not the theme applies. It passed while the board
     * rendered the default art under a `data-theme='halloween'` attribute --
     * which is the production defect that went unnoticed for three weeks,
     * reproduced here and missed again.
     *
     * So this reads the computed style off a real tile. The request check is
     * kept after it, because it still proves the bench serves its own copy of
     * the art under its own base rather than reaching the live origin.
     */
    const tiles: string[] = [];
    page.on('response', (response) => {
      if (response.url().includes('/tiles/halloween/') && response.ok()) tiles.push(response.url());
    });
    await page.goto('app.html');
    await page.locator('.topbar__themes').getByRole('button', { name: 'Halloween' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'halloween');

    // The board is WEARING it, not merely aware of it.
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

    // And it came from the bench's own copy, under the bench's own base.
    await expect.poll(() => tiles.length, { timeout: 10_000 }).toBeGreaterThan(0);
  });
});

test.describe('the lawn snaps to whole pixels', () => {
  /* Fractional tiles were reported twice as two different bugs.
   *
   * The lawn's width is a min() of three terms and used to land on fractions
   * -- 223.531px -- which `repeat(var(--cols), 1fr)` split into cells of
   * 24.828px and 24.844px in the SAME row. That produced hairlines between
   * tiles, where two sub-pixel backgrounds antialias instead of butting flush,
   * and fences that looked uneven, because a 16px sprite scaled into a
   * fractional box puts its 1px posts on fractional boundaries.
   *
   * One cause, so one assertion: every cell in a row is the same whole number
   * of pixels. The bench is the only harness that can make it across board
   * sizes, since the live app serves one board a day -- and the CSS is shared,
   * so proving it here proves it for the live site too, which is the whole
   * reason the bench exists.
   */
  test.beforeEach(async ({ page }) => {
    await gate(page, 200);
  });

  for (const size of [6, 7, 9, 11, 13, 16]) {
    test(`a ${size}x${size} lawn has uniform, whole-pixel tiles`, async ({ page }) => {
      await page.goto('bench.html');
      await page.getByTestId('scenario-played').click();
      await page.getByTestId('scenario-size').selectOption(String(size));
      const f = framed(page);
      await expect(f.locator('.board__row')).toHaveCount(size);

      const m = await f.locator('.board').first().evaluate((board) => {
        const row = board.querySelector('.board__row');
        const cells = row ? [...row.querySelectorAll('.board__cell')] : [];
        const rows = [...board.querySelectorAll('.board__row')];
        return {
          widths: [...new Set(cells.map((c) => c.getBoundingClientRect().width))],
          heights: [...new Set(rows.map((r) => r.getBoundingClientRect().height))],
          cellCount: cells.length,
        };
      });

      // Non-vacuity: an empty row would satisfy "every width is equal".
      expect(m.cellCount, 'the row rendered no cells to measure').toBe(size);
      expect(m.widths, 'tiles in one row must all be the same width').toHaveLength(1);
      expect(m.heights, 'every row must be the same height').toHaveLength(1);
      expect(Number.isInteger(m.widths[0]), `tile width ${m.widths[0]} is fractional`).toBe(true);
      // Square tiles: the sprite is square, so a mismatch would stretch the art.
      expect(m.heights[0]).toBe(m.widths[0]);
    });
  }
});
