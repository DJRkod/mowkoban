/* U5 dev-server e2e configuration.
 *
 * The main playwright.config.ts serves a PRODUCTION build, where the dev-only
 * inverted theme is dead-code-eliminated and the switcher hides with a single
 * registered theme (R12/AE1). Theme switching can therefore only be exercised
 * against the Vite DEV server, where main.tsx registers the inverted test
 * theme and the switcher is force-visible. This config runs ONLY
 * e2e/theme.spec.ts over `vite` on its own port; the main config ignores that
 * spec. `pnpm e2e` runs both configs. Shared fields live in
 * playwright.shared.ts.
 */
import { defineConfig } from '@playwright/test';
import { sharedE2eConfig, sharedWebServer } from './playwright.shared';

export default defineConfig({
  ...sharedE2eConfig(4174),
  testMatch: '**/theme.spec.ts',
  webServer: sharedWebServer(4174, 'pnpm exec vite --port 4174 --strictPort'),
});
