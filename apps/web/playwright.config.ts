/* U18 e2e configuration (prod-preview harness).
 *
 * Two projects share one Chromium install: 'mobile' (Pixel-class viewport,
 * touch) and 'desktop' (1280x800, keyboard). The webServer is `vite preview`
 * over the production build — global-setup.ts generates the fixture level
 * before any test starts. Shared fields live in playwright.shared.ts.
 */
import { defineConfig } from '@playwright/test';
import { sharedE2eConfig, shortViewportProjects, sharedWebServer } from './playwright.shared';

const shared = sharedE2eConfig(4173);

export default defineConfig({
  ...shared,
  /* Short/landscape viewports run only here. The dev harness is theme-only,
   * and the bench harness serves a different artifact entirely. */
  projects: [...shared.projects, ...shortViewportProjects()],
  /* Specs whose behaviour only exists in another build, each with its own
   * harness. Every entry here is the same rule: a config whose webServer
   * builds one artifact cannot exercise behaviour that lives in another.
   *
   *   theme.spec.ts  needs the dev server (dev-only inverted theme + forced
   *                  switcher)          -> playwright.dev.config.ts
   *   bench.spec.ts  needs the bench build, served under the /test base
   *                  from dist-bench    -> playwright.bench.config.ts
   *
   * Leaving bench.spec.ts in reaches this harness's live preview, where
   * /test/bench.html does not exist, and every bench assertion fails for a
   * reason that has nothing to do with the bench. */
  testIgnore: ['**/theme.spec.ts', '**/bench.spec.ts'],
  webServer: sharedWebServer(
    4173,
    // The production build runs here (not in globalSetup) because Playwright
    // launches the webServer before globalSetup executes.
    'pnpm run build && pnpm exec vite preview --port 4173 --strictPort',
  ),
});
