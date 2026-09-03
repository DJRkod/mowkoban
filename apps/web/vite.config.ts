import { defineConfig } from 'vitest/config';
import solid from 'vite-plugin-solid';
import { mockApi } from './dev/mock-api';
import { buildTargetFor, isBenchMode } from './build-modes';
/* The same policy CloudFront serves for /test/*, imported rather than copied.
 * The bench e2e harness previously ran against a preview server with no CSP at
 * all, so a policy that blocked the bench's own iframe passed every gate. */
import { BENCH_CONTENT_SECURITY_POLICY } from '../../infra/lib/csp';

export default defineConfig(({ mode }) => {
  const target = buildTargetFor(mode);
  return {
    // mockApi is dev-server-only (apply: 'serve'); production builds are untouched.
    plugins: [solid(), mockApi()],
    base: target.base,
    /* Preview only. `vite preview` is what the bench e2e harness serves from,
     * so giving it the production policy is what lets that harness fail on a
     * CSP mistake instead of passing blind. The live harness is unaffected:
     * CloudFront supplies the real header in production either way. */
    ...(isBenchMode(mode)
      ? { preview: { headers: { 'content-security-policy': BENCH_CONTENT_SECURITY_POLICY } } }
      : {}),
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
