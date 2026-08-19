/* Date-range arithmetic for the archive list (U14).
 *
 * The list runs from a range start up to the date before the current puzzle,
 * descending — the current puzzle never appears (it lives in the Today view
 * until its successor is released, R1/R17). Because a date's optimal route is
 * revealed at exactly the instant its successor is released, every date this
 * function returns has already had its route revealed. That is what makes
 * "in the archive with a result but no route" unrepresentable rather than
 * merely unlikely; it holds by construction, not by a matching constant.
 *
 * The range start is the EARLIER of:
 *   - the identity's earliest played date (so history never truncates), or
 *   - a default window of the last DEFAULT_WINDOW_DAYS days (so a returning
 *     visitor still sees a browsable month of past boards).
 * The range is then FLOORED at the site's first official puzzle date
 * (OPEN_BETA_END_DATE): no puzzle file exists before launch, so earlier dates
 * would list rows that 404 when opened. The one exception is Open Beta dates
 * this identity actually played — those stay listed (recap, beta tag) so a
 * beta player's own games never vanish from the archive (R20/AE7).
 * ISO dates are manipulated through Date.UTC so DST shifts can't skip or
 * duplicate a calendar day. */

import { OPEN_BETA_END_DATE } from '@mowkoban/api-contract';

const DAY_MS = 86_400_000;

/** Returning-identity fallback: the archive offers at most this many days back. */
export const DEFAULT_WINDOW_DAYS = 30;

/** The first date the archive lists for everyone (Open Beta dates a player
 * recorded a result on are additionally listed for that player only). */
export const FIRST_ARCHIVE_DATE = OPEN_BETA_END_DATE;

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function toUtcMs(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y!, m! - 1, d!);
}

function toIso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** All archive dates for the list, DESCENDING from the date before the current
 * puzzle to the range start, floored at FIRST_ARCHIVE_DATE except for dates in
 * `playedDates`. `currentIso` is the current puzzle date, not the viewer's
 * local date — the two differ west of Central every evening. */
export function archiveDates(currentIso: string, playedDates: readonly string[] = []): string[] {
  const today = toUtcMs(currentIso);
  const played = playedDates.filter((d) => ISO_DATE.test(d));
  let start = today - DEFAULT_WINDOW_DAYS * DAY_MS;
  for (const d of played) start = Math.min(start, toUtcMs(d));
  const floor = toUtcMs(FIRST_ARCHIVE_DATE);
  const playedSet = new Set(played);
  const out: string[] = [];
  for (let ms = today - DAY_MS; ms >= start; ms -= DAY_MS) {
    const iso = toIso(ms);
    if (ms >= floor || playedSet.has(iso)) out.push(iso);
  }
  return out;
}
