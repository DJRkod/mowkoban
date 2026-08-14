/* Date-range arithmetic for the archive list (U14).
 *
 * The list runs from a range start up to YESTERDAY, descending — the current
 * local date never appears (today lives in the Today view until its window
 * passes, R1/R17). The range start is the EARLIER of:
 *   - the identity's earliest played date (so history never truncates), or
 *   - a default window of the last DEFAULT_WINDOW_DAYS days (so a fresh
 *     visitor still sees a browsable month of past boards).
 * ISO dates are manipulated through Date.UTC so DST shifts can't skip or
 * duplicate a calendar day. */

const DAY_MS = 86_400_000;

/** Fresh-identity fallback: the archive always offers at least this many days. */
export const DEFAULT_WINDOW_DAYS = 30;

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function toUtcMs(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y!, m! - 1, d!);
}

function toIso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** All archive dates for the list, DESCENDING from yesterday to the range start. */
export function archiveDates(todayIso: string, earliestPlayed?: string): string[] {
  const today = toUtcMs(todayIso);
  let start = today - DEFAULT_WINDOW_DAYS * DAY_MS;
  if (earliestPlayed && ISO_DATE.test(earliestPlayed)) {
    start = Math.min(start, toUtcMs(earliestPlayed));
  }
  const out: string[] = [];
  for (let ms = today - DAY_MS; ms >= start; ms -= DAY_MS) out.push(toIso(ms));
  return out;
}
