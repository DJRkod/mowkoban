/* U18 e2e configuration.
 *
 * Two projects share one Chromium install: 'mobile' (Pixel-class viewport,
 * touch) and 'desktop' (1280x800, keyboard). The webServer is `vite preview`
 * over the production build — global-setup.ts runs the build and generates the
 * fixture level before any test starts.
 *
 * Service workers are BLOCKED by default so page.route reliably intercepts
 * every request (puzzles + /api/v1 mocks); offline-shell.spec.ts opts back in
 * with `test.use({ serviceWorkers: 'allow' })` to exercise the real shell
 * cache.
 */
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  // theme.spec.ts needs the dev server (dev-only inverted theme + forced
  // switcher) and runs under playwright.dev.config.ts instead.
  testIgnore: '**/theme.spec.ts',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: true,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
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
  ],
  webServer: {
    // The production build runs here (not in globalSetup) because Playwright
    // launches the webServer before globalSetup executes.
    command: 'pnpm run build && pnpm exec vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env['CI'],
    timeout: 180_000,
  },
});
