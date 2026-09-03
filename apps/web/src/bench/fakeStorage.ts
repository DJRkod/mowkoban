/* U4b: the bench's browser storage, running in memory.
 *
 * The bench is same-origin with the live site, so it shares one localStorage —
 * and it renders the REAL app, which persists there. `AttemptFlow` calls
 * `clearAttempt(date)` the moment a result exists and `saveAttempt` on every
 * move, so without this, opening the bench on a finished-day scenario deletes
 * the Owner's real saved run for today, and playing overwrites it move by
 * move. The product gives one scored attempt per day with no restart, so that
 * is data loss, not inconvenience.
 *
 * This is the same shape as the fetch interceptor, for the same reason: the
 * app is not modified to run on the bench, so isolation has to happen at the
 * boundary the app already uses. Guarding fetch alone was the mistake —
 * "nothing the bench does reaches the live game" was asserted about one
 * channel and quietly untrue of another.
 *
 * Consequence worth knowing: the bench cannot read the Owner's real theme or
 * annotation preferences, so it always opens on the default theme. That is the
 * accepted cost of total isolation.
 */

/** A Storage implementation backed by a Map, with no persistence. */
function memoryStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length(): number {
      return entries.size;
    },
    clear(): void {
      entries.clear();
    },
    getItem(key: string): string | null {
      return entries.has(key) ? entries.get(key)! : null;
    },
    key(index: number): string | null {
      return [...entries.keys()][index] ?? null;
    },
    removeItem(key: string): void {
      entries.delete(key);
    },
    setItem(key: string, value: string): void {
      entries.set(String(key), String(value));
    },
  } as Storage;
}

/**
 * Replaces this document's `localStorage` and `sessionStorage` with in-memory
 * ones, and returns a function that puts the originals back.
 *
 * Call before the app renders. `defineProperty` shadows the accessor inherited
 * from `Window.prototype`, so every later `localStorage.setItem` in the app
 * resolves to the shim without any app code knowing.
 */
export function installFakeStorage(target: Window = window): () => void {
  const real = {
    localStorage: Object.getOwnPropertyDescriptor(target, 'localStorage'),
    sessionStorage: Object.getOwnPropertyDescriptor(target, 'sessionStorage'),
  };

  for (const name of ['localStorage', 'sessionStorage'] as const) {
    Object.defineProperty(target, name, {
      value: memoryStorage(),
      configurable: true,
      writable: false,
    });
  }

  return () => {
    for (const name of ['localStorage', 'sessionStorage'] as const) {
      const descriptor = real[name];
      if (descriptor) Object.defineProperty(target, name, descriptor);
      else delete (target as unknown as Record<string, unknown>)[name];
    }
  };
}
