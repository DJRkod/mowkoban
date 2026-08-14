/* TTL semantics shared by every read path (reused by U12's claim flow):
 * DynamoDB TTL deletion is best-effort, so a row whose `expiresAt` (epoch
 * seconds) has passed must be treated as absent by application code. */

/** Anonymous rows expire 90 days after creation (KTD10). */
export const ANON_TTL_SECONDS = 90 * 24 * 60 * 60;

/** True when the item carries an `expiresAt` that has already passed. */
export function isExpired(item: { expiresAt?: unknown } | undefined, nowMs: number): boolean {
  if (!item) return false;
  const exp = item.expiresAt;
  return typeof exp === 'number' && exp <= Math.floor(nowMs / 1000);
}

/** The item, or undefined when it is absent or past its TTL. */
export function liveItem<T extends { expiresAt?: unknown }>(
  item: T | undefined,
  nowMs: number,
): T | undefined {
  return item === undefined || isExpired(item, nowMs) ? undefined : item;
}
