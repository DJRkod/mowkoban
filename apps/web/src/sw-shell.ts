/* The service worker's precache list (U7), deliberately a plain literal.
 *
 * NO IMPORTS, ever. `sw.ts` is a separate Rollup entry registered as a CLASSIC
 * worker, so if anything in its graph imports a shared module, Rollup factors
 * that module into a chunk, the emitted `sw.js` gains a static `import`, and
 * registration fails with a SyntaxError — which `main.tsx` only `console.warn`s.
 * Offline support would die silently, which is the exact failure R16 exists to
 * prevent. Same shape and same reason as `sw-paths.ts`.
 *
 * So this list is hand-maintained and a TEST enforces it against the theme
 * registry (KTD9): `sw-shell.test.ts` runs in the app's graph, where the registry
 * is populated, and fails when a registered theme's sprite is missing here.
 * Deriving the list inside the worker would join the two module graphs and break
 * registration; asserting across them from the app's side does not.
 *
 * Installation is ATOMIC — `cache.addAll` rejects as a whole — so one bad path
 * discards the entire update and leaves every client on the old worker and the
 * old cache, with nothing logged anywhere. Every entry here must resolve.
 */

/** Bump on ANY change to caching behaviour or to the list below.
 *
 * Load-bearing for R16: an installed client keeps serving from its existing
 * cache until the cache NAME changes, so adding art without bumping this means
 * returning players never fetch it and are offline on 31 October with sprites
 * that were never precached. */
export const CACHE_VERSION = 'v5';

/** The app shell and every sprite of every production theme. */
export const SHELL_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  // Board sprites: precached so a return visit renders the lawn with zero
  // fetches — the timer must never run while art is still loading.
  '/tiles/mowed1.png',
  '/tiles/mowed2.png',
  '/tiles/mowed3.png',
  '/tiles/mowed4.png',
  '/tiles/grass1.png',
  '/tiles/tallgrass1.png',
  '/tiles/rock1.png',
  '/tiles/rock2.png',
  '/tiles/mowrio-u.png',
  '/tiles/mowrio-d.png',
  '/tiles/mowrio-l.png',
  '/tiles/mowrio-r.png',
  '/tiles/fence-left.png',
  '/tiles/fence-right.png',
  '/tiles/fence-top.png',
  '/tiles/fence-bottom.png',
  // Halloween (U6). Precached from the day it ships, weeks before it is offered
  // in the picker or applied to a board — that independence is R17, and it is
  // what lets a player who has been offline since October see the theme on the
  // night (AE6).
  '/tiles/halloween/mowed1.png',
  '/tiles/halloween/mowed2.png',
  '/tiles/halloween/mowed3.png',
  '/tiles/halloween/grass1.png',
  '/tiles/halloween/tallgrass1.png',
  '/tiles/halloween/rock1.png',
  '/tiles/halloween/mowrio-u.png',
  '/tiles/halloween/mowrio-d.png',
  '/tiles/halloween/mowrio-l.png',
  '/tiles/halloween/mowrio-r.png',
  '/tiles/halloween/fence-left.png',
  '/tiles/halloween/fence-right.png',
  '/tiles/halloween/fence-top.png',
  '/tiles/halloween/fence-bottom.png',
];
