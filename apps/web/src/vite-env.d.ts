/// <reference types="vite/client" />

/**
 * True only in the admin bench build (`vite build --mode bench`).
 *
 * Injected by `define` in vite.config.ts. Bench-only code branches on this and
 * never on `import.meta.env.DEV` -- the bench is a production-mode build, so a
 * DEV branch would be eliminated from the one artifact that needs it. See
 * build-modes.ts for the full reasoning.
 */
declare const __BENCH__: boolean;

/**
 * Branch and commit of the bench build, as `<branch>@<short-sha>`.
 *
 * Set by the publish step from `BENCH_BUILD_ID`. A build that did not set it
 * reads "unidentified build" -- deliberately conspicuous, because a vetting
 * pass that cannot name what it looked at proves nothing.
 */
declare const __BENCH_BUILD_ID__: string;
