/* U5 dev-server e2e configuration.
 *
 * The main playwright.config.ts serves a PRODUCTION build, where the dev-only
 * inverted theme is dead-code-eliminated and the switcher hides with a single
 * registered theme (R12/AE1). Theme switching can therefore only be exercised
 * against the Vite DEV server, where main.tsx registers the inverted test
 * theme and the switcher is force-visible. This config runs ONLY
 * e2e/theme.spec.ts over `vite` on its own port; the main config ignores that
 * spec. `pnpm e2e` runs both configs.
 */
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/theme.spec.ts',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: true,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4174',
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
    command: 'pnpm exec vite --port 4174 --strictPort',
    url: 'http://localhost:4174',
    reuseExistingServer: !process.env['CI'],
    timeout: 180_000,
  },
});
