import { OPEN_BETA_END_DATE } from '@mowkoban/api-contract';

/** R1: puzzle identity is the LOCAL calendar date — rollover at client-local midnight. */
export function dateForToday(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** The one ambient beta check: is the client-local date still inside the Open
 * Beta? Drives only non-recorded surfaces (badge, ready line, claim copy) —
 * recorded outcomes render from the server's `beta` wire field instead. */
export function isBetaNow(today?: string): boolean {
  return (today ?? dateForToday()) < OPEN_BETA_END_DATE;
}
