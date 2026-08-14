/* Service worker (KTD12), dependency-free.
 *
 * Strategy:
 *   - shell + hashed build assets: cache-first (immutable, versioned cache)
 *   - /puzzles/*.json (today's board): network-first with cache fallback
 *   - /api/*: never cached — always straight to the network
 *   - navigations: network-first, falling back to the cached shell
 *
 * Bump CACHE_VERSION on any change to caching behavior; activate deletes
 * older versions.
 */

// Minimal worker-scope typings (the app tsconfig uses the DOM lib; pulling in
// the full WebWorker lib would conflict, so we declare just what we use).
interface ExtendableEventLike extends Event {
  waitUntil(promise: Promise<unknown>): void;
}
interface FetchEventLike extends ExtendableEventLike {
  readonly request: Request;
  respondWith(response: Response | Promise<Response>): void;
}
interface ServiceWorkerScope {
  addEventListener(type: 'install' | 'activate', listener: (event: ExtendableEventLike) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchEventLike) => void): void;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  location: Location;
}

const sw = self as unknown as ServiceWorkerScope;

const CACHE_VERSION = 'v1';
const CACHE_NAME = `mowkoban-${CACHE_VERSION}`;

const SHELL_URLS = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg'];

sw.addEventListener('install', (event: ExtendableEventLike) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_URLS))
      .then(() => sw.skipWaiting()),
  );
});

sw.addEventListener('activate', (event: ExtendableEventLike) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))),
      )
      .then(() => sw.clients.claim()),
  );
});

async function cacheFirst(request: Request): Promise<Response> {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(request, response.clone());
  }
  return response;
}

async function networkFirst(request: Request, fallbackUrl?: string): Promise<Response> {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    const cached = await caches.match(request);
    if (cached) return cached;
    if (fallbackUrl) {
      const fallback = await caches.match(fallbackUrl);
      if (fallback) return fallback;
    }
    throw error;
  }
}

sw.addEventListener('fetch', (event: FetchEventLike) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== sw.location.origin) return;

  // Never cache API calls (scored play is online-only).
  if (url.pathname.startsWith('/api/')) return;

  // Today's board: freshest wins, cache keeps offline free-play alive.
  if (url.pathname.startsWith('/puzzles/') && url.pathname.endsWith('.json')) {
    event.respondWith(networkFirst(request));
    return;
  }

  // Navigations: network-first so deploys land, cached shell offline.
  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, '/index.html'));
    return;
  }

  // Hashed build assets and shell files: cache-first.
  event.respondWith(cacheFirst(request));
});
