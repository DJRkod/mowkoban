/* In-memory token bucket for anonymous-ID minting, keyed by client IP.
 *
 * PER-INSTANCE by design: the state lives in the Lambda instance's memory, so
 * the effective global limit scales with concurrent instances and resets on
 * cold start. That is acceptable here — the limiter only has to blunt abusive
 * minting bursts (each mint creates a throwaway identity row), not provide an
 * exact global quota. WAF/API Gateway throttles remain the hard backstop.
 */

export interface MintLimiter {
  /** Take one token for `key` at `nowMs`; false when the bucket is empty. */
  tryTake(key: string, nowMs: number): boolean;
}

export interface MintLimiterOptions {
  /** Burst size per key (default 10). */
  capacity?: number;
  /** One token refills per key every this many ms (default 60s). */
  refillIntervalMs?: number;
  /** Bound on tracked keys; oldest-touched entries are evicted (default 10k). */
  maxKeys?: number;
}

export function createMintLimiter(options: MintLimiterOptions = {}): MintLimiter {
  const capacity = options.capacity ?? 10;
  const refillIntervalMs = options.refillIntervalMs ?? 60_000;
  const maxKeys = options.maxKeys ?? 10_000;
  // Map preserves insertion order; re-inserting on touch makes eviction LRU-ish.
  const buckets = new Map<string, { tokens: number; refilledAt: number }>();

  return {
    tryTake(key, nowMs) {
      let b = buckets.get(key);
      if (!b) {
        b = { tokens: capacity, refilledAt: nowMs };
      } else {
        const refills = Math.floor((nowMs - b.refilledAt) / refillIntervalMs);
        if (refills > 0) {
          b.tokens = Math.min(capacity, b.tokens + refills);
          b.refilledAt += refills * refillIntervalMs;
        }
        buckets.delete(key);
      }
      buckets.set(key, b);
      if (buckets.size > maxKeys) {
        const oldest = buckets.keys().next().value;
        if (oldest !== undefined) buckets.delete(oldest);
      }
      if (b.tokens <= 0) return false;
      b.tokens -= 1;
      return true;
    },
  };
}
