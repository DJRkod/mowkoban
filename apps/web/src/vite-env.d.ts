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
