/* Shared fields for the two Playwright harnesses — prod-preview
 * (playwright.config.ts) and dev-server (playwright.dev.config.ts) — so the
 * projects, permissions, and setup cannot silently drift between them. Only
 * the port, webServer command, and theme-spec matcher differ per config.
 *
 * Service workers are BLOCKED by default so page.route reliably intercepts
 * every request (puzzles + /api/v1 mocks); offline-shell.spec.ts opts back in
 * with `test.use({ serviceWorkers: 'allow' })` to exercise the real shell
 * cache.
 */
import { devices, type PlaywrightTestConfig } from '@playwright/test';

/** Common config fields; each harness spreads this and adds its own
 * baseURL-port, webServer, and test matcher. `satisfies` keeps the literal
 * types (e.g. 'block') while checking the shape. */
export function sharedE2eConfig(port: number) {
  return {
    testDir: 'e2e',
    globalSetup: './e2e/global-setup.ts',
    fullyParallel: true,
    /* A committed `test.only` used to be harmless because e2e never ran in CI.
     * Now that it gates, one stray `.only` would exit 0 with the layout guards
     * skipped -- the exact silent-pass shape this branch exists to remove. */
    forbidOnly: !!process.env['CI'],
    reporter: [['list']],
    use: {
      baseURL: `http://localhost:${port}`,
      serviceWorkers: 'block',
      permissions: ['clipboard-read', 'clipboard-write'],
      /* Pin the browser timezone (KTD10). Puzzles release at one global instant
       * (midnight US Central) while several surfaces read the viewer's own date,
       * so an unpinned suite is green on one machine and red on another, at
       * random. The unit suite has pinned TZ since the fixed-release change; the
       * browser suite never did, and a rollover defect shipped through that gap.
       *
       * Deliberately WEST of Central, so the puzzle date and the viewer's own
       * calendar date genuinely diverge every evening here. A test claiming to
       * observe that divergence can then actually observe it.
       *
       * It lives in the SHARED config, not in playwright.config.ts, because that
       * config carries `testIgnore: ['**\/theme.spec.ts', ...]` — putting the pin
       * there would leave the very specs it exists for running unpinned. */
      timezoneId: 'America/Los_Angeles',
    },
    projects: [
      {
        name: 'mobile',
        use: {
          ...devices['Pixel 7'],
          permissions: ['clipboard-read', 'clipboard-write'],
        },
      },
      /* The top of the current phone range -- Pixel 9 Pro XL and Pixel 10 Pro
       * XL share these metrics. Added because every other phone project here
       * and on the arrow-pad branch is 412px or narrower: the whole viewport
       * strategy was "does it survive small", and nothing looked at a large
       * modern phone at all. */
      {
        name: 'mobile-large',
        use: {
          ...devices['Pixel 9 Pro XL'],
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
  } satisfies PlaywrightTestConfig;
}

/* Matched by every short-viewport project. Globs rather than exact filenames:
 * Playwright only errors when a whole RUN finds no tests, not when one project
 * finds none, so pinning `arrow-pad.spec.ts` meant renaming or splitting that
 * file would drop all four projects to zero tests and still exit 0. The layout
 * guards would vanish with nothing to say so. Every entry added here inherits
 * that rule, which is why the second one is `archive-leaderboard*` and not the
 * filename it happens to have today. */
export const SHORT_VIEWPORT_SPECS = [
  '**/arrow-pad*.spec.ts',
  '**/archive-leaderboard*.spec.ts',
  /* The month pager (U4). Its own file rather than an addition to
     archive.spec.ts, which is excluded below over issue #43: a 44px assertion
     placed there would run only on the two tall projects and pass vacuously. */
  '**/archive-pager*.spec.ts',
];

/** Viewports short enough that the play column can overflow.
 *
 * Kept OUT of sharedE2eConfig on purpose. A project-level `testMatch` overrides
 * the config-level one, so putting these in the shared list leaked them into
 * the dev harness -- which exists only for theme.spec.ts -- and ran the
 * arrow-pad suite against the dev server. Only the prod config spreads these.
 *
 * The two default projects are both tall enough that the play column never
 * overflows, so no assertion about its height chain could fail on them: the
 * arrow-pad layout guards were structurally unable to detect the class they
 * were written for. These reach it.
 *
 * Scoped to the specs whose guards are ABOUT this shortness — the arrow pad,
 * and the Archive standings panel, an element that expands inside a column
 * that is already tight here — not to re-qualify the whole suite. Run unscoped
 * they also surface a pre-existing archived-result problem (issue #43) whose
 * red would bury the signal these were added for; that is why
 * `archive.spec.ts` is deliberately NOT in the list above even though the
 * standings spec beside it is. */
export function shortViewportProjects() {
  return [
    {
      name: 'mobile-short',
      testMatch: SHORT_VIEWPORT_SPECS,
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 375, height: 667 },
        permissions: ['clipboard-read', 'clipboard-write'],
      },
    },
    {
      name: 'mobile-landscape',
      testMatch: SHORT_VIEWPORT_SPECS,
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 667, height: 375 },
        permissions: ['clipboard-read', 'clipboard-write'],
      },
    },
    /* The smallest screens still in use, and the ones every earlier
     * measurement stopped short of. 320x568 is the first-generation SE;
     * 568x320 is that phone in landscape, the shortest landscape viewport a
     * real player can have. Both were found broken by a hand sweep AFTER the
     * suite was green, which is the argument for them being projects rather
     * than another scratch script. */
    {
      name: 'mobile-tiny',
      testMatch: SHORT_VIEWPORT_SPECS,
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 320, height: 568 },
        permissions: ['clipboard-read', 'clipboard-write'],
      },
    },
    {
      name: 'mobile-tiny-landscape',
      testMatch: SHORT_VIEWPORT_SPECS,
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 568, height: 320 },
        permissions: ['clipboard-read', 'clipboard-write'],
      },
    },
  ] satisfies NonNullable<PlaywrightTestConfig['projects']>;
}

/** Common webServer shape; the command differs per harness. */
export function sharedWebServer(port: number, command: string) {
  return {
    command,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env['CI'],
    timeout: 180_000,
  } satisfies NonNullable<PlaywrightTestConfig['webServer']>;
}
