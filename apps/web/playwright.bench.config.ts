/* Third e2e harness: the admin bench, served from a real bench build.
 *
 * It needs its own config for the same reason the dev-server harness does. A
 * config whose webServer builds one artifact cannot exercise behaviour that
 * only exists in another — see
 * docs/solutions/developer-experience/playwright-e2e-prod-build-cannot-exercise-dev-only-features.md.
 * The bench lives in dist-bench under the /test base, so nothing in the
 * prod-preview harness can reach it.
 *
 * No API runs here, so each spec routes the gate's probe of /owner/stats to
 * whatever status it is testing. That is not a workaround: the gate's only
 * input IS that response, so controlling it is how the gate gets tested at
 * all.
 */
import { defineConfig } from '@playwright/test';
import { sharedE2eConfig, sharedWebServer } from './playwright.shared';

const PORT = 4175;
const shared = sharedE2eConfig(PORT);

export default defineConfig({
  ...shared,
  testMatch: '**/bench.spec.ts',
  use: {
    ...shared.use,
    /* The bench build sets base: '/test/', so its documents and assets only
     * resolve under that prefix -- exactly as they will behind CloudFront. */
    baseURL: `http://localhost:${PORT}/test/`,
  },
  webServer: {
    ...sharedWebServer(
      PORT,
      'pnpm run build:bench && pnpm exec vite preview --mode bench --outDir dist-bench --port 4175 --strictPort',
    ),
    /* Probe the shell document, not the server root or the bench root.
     * base '/test/' means nothing answers at '/', and '/test/' itself is
     * served by a CloudFront function that vite preview has no equivalent for
     * -- the bench build emits bench.html and app.html and no index.html, so
     * preview's directory index finds nothing. That prefix rewrite is covered
     * by infra/test/test-prefix.test.ts instead. */
    url: `http://localhost:${PORT}/test/bench.html`,
  },
});
