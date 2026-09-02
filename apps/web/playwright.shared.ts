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
      /* The top of the current phone range -- Pixel 9 Pro XL and Pixel 10 Pro
       * XL share these metrics. Added because every other phone project here
       * and on the arrow-pad branch is 412px or narrower: the whole viewport
       * strategy was "does it survive small", and nothing looked at a large
       * modern phone at all. */
      {
        name: 'mobile-large',
        use: {
          ...devices['Pixel 9 Pro XL'],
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
