import { defineConfig } from 'vitest/config';
import solid from 'vite-plugin-solid';
import { mockApi } from './dev/mock-api';

export default defineConfig({
  // mockApi is dev-server-only (apply: 'serve'); production builds are untouched.
  plugins: [solid(), mockApi()],
  build: {
    target: 'es2022',
    sourcemap: true,
    rollupOptions: {
      input: {
        main: 'index.html',
        // The service worker builds as its own entry, emitted unhashed at the
        // site root so its registration URL and scope stay stable.
        sw: 'src/sw.ts',
      },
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
});
