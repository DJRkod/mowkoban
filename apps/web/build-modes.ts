/* Build-target selection, shared by `vite.config.ts` and its tests.
 *
 * Two targets ship from this package:
 *   - the live app        `vite build`              -> dist/       base /
 *   - the admin bench     `vite build --mode bench` -> dist-bench/ base /test/
 *
 * The bench is the gated copy at mowkoban.com/test (plan
 * docs/plans/2026-09-01-001-feat-admin-test-page-plan.md). Separate outDirs
 * mean neither build can overwrite the other's artifacts, and a separate base
 * means the bench's asset URLs resolve under the /test prefix the CloudFront
 * behavior serves.
 *
 * What actually keeps bench code out of the live bundle is the entry graph:
 * the two builds have disjoint roots, and bench modules are reachable only
 * from the bench entries. That is asserted in
 * apps/web/test/bench-side-effects.test.ts and, from the artifact side, by
 * scripts/bundle-guard.mjs.
 *
 * The `__BENCH__` define below is for the case that graph cannot cover:
 * bench-only behaviour inside a module BOTH builds import, where it lets the
 * live build eliminate it. Nothing needs that today, so it is currently
 * unused. When something does, gate it on `__BENCH__` and NEVER on
 * `import.meta.env.DEV` -- the bench is a PRODUCTION-mode build, so a DEV gate
 * would be eliminated from the one artifact that needs it, the trap recorded in
 * docs/solutions/developer-experience/playwright-e2e-prod-build-cannot-exercise-dev-only-features.md.
 */

export const BENCH_MODE = 'bench';

/** Whether this build is the admin bench rather than the live app. */
export function isBenchMode(mode: string): boolean {
  return mode === BENCH_MODE;
}

export interface BuildTarget {
  /** Public base path the emitted asset URLs are prefixed with. */
  base: string;
  /** Output directory, relative to the package root. */
  outDir: string;
  /** Rollup entry map for this target. */
  input: Record<string, string>;
}

/** The build target for a Vite mode. Anything that is not the bench is live. */
export function buildTargetFor(mode: string): BuildTarget {
  if (isBenchMode(mode)) {
    return {
      base: '/test/',
      outDir: 'dist-bench',
      /* No service-worker entry: the bench must never register one (U6), and
       * the live worker declines /test paths from its side (U7). */
      input: { bench: 'bench.html', app: 'app.html' },
    };
  }
  return {
    base: '/',
    outDir: 'dist',
    input: {
      main: 'index.html',
      // The service worker builds as its own entry, emitted unhashed at the
      // site root so its registration URL and scope stay stable.
      sw: 'src/sw.ts',
    },
  };
}
