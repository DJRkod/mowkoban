import { defineConfig } from 'vitest/config';
import solid from 'vite-plugin-solid';
import { mockApi } from './dev/mock-api';
import { buildTargetFor, isBenchMode } from './build-modes';
/* The same policy CloudFront serves for /test/*, imported rather than copied.
 * The bench e2e harness previously ran against a preview server with no CSP at
 * all, so a policy that blocked the bench's own iframe passed every gate. */
import { BENCH_CONTENT_SECURITY_POLICY, CONTENT_SECURITY_POLICY } from '../../infra/lib/csp';

export default defineConfig(({ mode }) => {
  const target = buildTargetFor(mode);
  return {
    // mockApi is dev-server-only (apply: 'serve'); production builds are untouched.
    plugins: [solid(), mockApi()],
    base: target.base,
    /* Preview only. `vite preview` is what BOTH e2e harnesses serve from, so
     * each gets the policy CloudFront will actually send it. A harness without
     * a CSP cannot fail on a CSP mistake, it can only pass blind.
     *
     * The bench harness had this and the live one did not, and that asymmetry
     * hid a real defect for three weeks: the Halloween theme delivered its
     * generated rules by appending a <style> element, which `style-src 'self'`
     * blocks, so on 31 October the theme would have set its attribute and
     * changed nothing. Every live e2e test passed, because locally there was no
     * policy to block it. The bug surfaced only when the theme was exposed on
     * the bench, where the policy is real.
     *
     * So the live harness now carries the live policy too. The cost is that a
     * CSP-blocked resource fails a test instead of production. */
    preview: {
      headers: {
        'content-security-policy': isBenchMode(mode)
          ? BENCH_CONTENT_SECURITY_POLICY
          : CONTENT_SECURITY_POLICY,
      },
    },
    /* Bench-only code branches on this, never on import.meta.env.DEV -- see the
     * note in build-modes.ts. Declared for TypeScript in src/vite-env.d.ts. */
    define: {
      __BENCH__: JSON.stringify(isBenchMode(mode)),
      /* R8: the bench states which build it is showing. Supplied by the
       * publish step as `<branch>@<short-sha>`; a build that did not set it
       * says so rather than showing something reassuring and wrong. */
      __BENCH_BUILD_ID__: JSON.stringify(process.env['BENCH_BUILD_ID'] ?? 'unidentified build'),
    },
    build: {
      target: 'es2022',
      outDir: target.outDir,
      sourcemap: true,
      rollupOptions: {
        input: target.input,
        output: {
          entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
        },
      },
    },
    test: {
      environment: 'jsdom',
      include: ['test/**/*.test.{ts,tsx}'],
      /* Pin the timezone. Puzzles release at a fixed instant (midnight US
       * Central) while `localCalendarDate` follows the viewer, so several
       * assertions depend on whether those two agree. Unpinned, a suite is green
       * on a Central developer machine and red on a UTC CI runner, which is
       * exactly how a rollover test shipped broken. America/Los_Angeles is
       * deliberately WEST of Central: the two dates diverge every evening there,
       * so a test claiming to observe that divergence actually can. */
      env: { TZ: 'America/Los_Angeles' },
    },
  };
});
