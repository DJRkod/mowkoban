/* Shared fields for the two Playwright harnesses — prod-preview
 * (playwright.config.ts) and dev-server (playwright.dev.config.ts) — so the
 * projects, permissions, and setup cannot silently drift between them. Only
 * the port, webServer command, and theme-spec matcher differ per config.
 *
 * Service workers are BLOCKED by default so page.route reliably intercepts
 * every request (puzzles + /api/v1 mocks); offline-shell.spec.ts opts back in
 * with `test.use({ serviceWorkers: 'allow' })` to exercise the real shell
 * cache.
 */
import { devices, type PlaywrightTestConfig } from '@playwright/test';

/** Common config fields; each harness spreads this and adds its own
 * baseURL-port, webServer, and test matcher. `satisfies` keeps the literal
 * types (e.g. 'block') while checking the shape. */
export function sharedE2eConfig(port: number) {
  return {
    testDir: 'e2e',
    globalSetup: './e2e/global-setup.ts',
    fullyParallel: true,
    reporter: [['list']],
    use: {
      baseURL: `http://localhost:${port}`,
      serviceWorkers: 'block',
      permissions: ['clipboard-read', 'clipboard-write'],
    },
    projects: [
      {
        name: 'mobile',
        use: {
          ...devices['Pixel 7'],
          permissions: ['clipboard-read', 'clipboard-write'],
        },
      },
      {
        name: 'desktop',
        use: {
          browserName: 'chromium',
          viewport: { width: 1280, height: 800 },
        },
      },
      /* The two projects above are both tall enough that the play column
       * never overflows, so no assertion about the column's height chain
       * could fail on them — the arrow-pad layout guards were structurally
       * unable to detect the class they were written for. These two are
       * short enough to reach it.
       *
       * Scoped to the arrow-pad spec on purpose. These viewports exist to
       * make ONE guard falsifiable, not to re-qualify the whole suite: run
       * unscoped, they also surface a pre-existing archived-result problem
       * (the route toggles are unactionable on a short viewport) that has
       * nothing to do with the pad, and a red for that reason would bury
       * the signal these projects were added for. Widening them is its own
       * change, with its own fixes. */
      {
        name: 'mobile-short',
        testMatch: '**/arrow-pad.spec.ts',
        use: {
          ...devices['Pixel 7'],
          viewport: { width: 375, height: 667 },
          permissions: ['clipboard-read', 'clipboard-write'],
        },
      },
      {
        name: 'mobile-landscape',
        testMatch: '**/arrow-pad.spec.ts',
        use: {
          ...devices['Pixel 7'],
          viewport: { width: 667, height: 375 },
          permissions: ['clipboard-read', 'clipboard-write'],
        },
      },
    ],
  } satisfies PlaywrightTestConfig;
}

/** Common webServer shape; the command differs per harness. */
export function sharedWebServer(port: number, command: string) {
  return {
    command,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env['CI'],
    timeout: 180_000,
  } satisfies NonNullable<PlaywrightTestConfig['webServer']>;
}
