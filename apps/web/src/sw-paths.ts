/* Path predicates for the service worker.
 *
 * Kept out of sw.ts so they can be tested without instantiating a worker: the
 * worker module registers its listeners on import, which a unit test has no
 * business triggering.
 */

/** Where the admin bench is served from, as a top-level path segment. */
const BENCH_PREFIX = '/test';

/**
 * Whether a same-origin path belongs to the admin bench.
 *
 * The worker takes root scope, so it controls the bench URL for anyone who has
 * ever loaded the live site -- and its navigation strategy falls back to the
 * cached live shell. Declining these paths is what stops one network hiccup
 * from serving the live app at the bench URL, which would make a vetting pass
 * report on the wrong build.
 *
 * Matches the path SEGMENT, not the prefix string: `/testing-page` is an
 * ordinary live path and must keep its caching.
 */
export function isBenchPath(pathname: string): boolean {
  return pathname === BENCH_PREFIX || pathname.startsWith(`${BENCH_PREFIX}/`);
}
