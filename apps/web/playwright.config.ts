/* U18 e2e configuration (prod-preview harness).
 *
 * Two projects share one Chromium install: 'mobile' (Pixel-class viewport,
 * touch) and 'desktop' (1280x800, keyboard). The webServer is `vite preview`
 * over the production build — global-setup.ts generates the fixture level
 * before any test starts. Shared fields live in playwright.shared.ts.
 */
import { defineConfig } from '@playwright/test';
import { sharedE2eConfig, sharedWebServer } from './playwright.shared';

export default defineConfig({
  ...sharedE2eConfig(4173),
  // theme.spec.ts needs the dev server (dev-only inverted theme + forced
  // switcher) and runs under playwright.dev.config.ts instead.
  testIgnore: '**/theme.spec.ts',
  webServer: sharedWebServer(
    4173,
    // The production build runs here (not in globalSetup) because Playwright
    // launches the webServer before globalSetup executes.
    'pnpm run build && pnpm exec vite preview --port 4173 --strictPort',
  ),
});
