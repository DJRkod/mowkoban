/* Seasonal unlock (U9): has this player earned a seasonal theme?
 *
 * A seasonal theme is earned by FINISHING its puzzle — a recorded result for a
 * date falling on the theme's own seasonal month-day (R24). Finishing late
 * counts exactly as much as finishing on time, so nothing here reads the `late`
 * flag; doing so would be the easiest way to accidentally require an on-time
 * finish.
 *
 * Two independent sources answer the question and they combine as OR, never AND
 * (KTD14). A durable device record is read at import time, so the very first
 * paint is already correct with no network at all; the account's result list is
 * authoritative whenever it answers. Requiring both would fail R26 twice over —
 * offline the server does not answer, and on a second device the device record
 * is absent.
 *
 * Nothing here ever REVOKES. An absent row can mean a TTL-expired anonymous
 * identity rather than a result that never existed, and taking a theme away from
 * a player who earned it is worse than leaving it granted. So the set is written
 * by evidence and cleared by nothing (outside tests).
 *
 * Deliberately dependency-free: it knows nothing about the theme registry, and
 * the caller passes both the seasons it cares about and the function that
 * fetches results. That keeps `styles/` from reaching into a view's network
 * layer, and makes every rule here testable with literal arrays.
 */
import { createSignal } from 'solid-js';

/** localStorage key holding the month-days this device has seen earned. */
export const EARNED_STORAGE_KEY = 'mowkoban:earned-seasons';

/** `MM-DD`. A season is identified by month-day, not by a full date, so the
 * rule keeps working every year (KTD13). */
const MONTH_DAY = /^\d{2}-\d{2}$/;

/** `YYYY-MM-DD`, checked on the way IN from storage and from the wire: a date
 * that is not a date can only ever earn nothing. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The month-day of an ISO date, or null for anything that is not one.
 *
 * Slicing is safe only behind the shape check: `'2026-10-31'.slice(5)` is
 * `'10-31'`, but so is the slice of any 10-character string, which is how a
 * loose version of this accepts `'yesterday!'`. */
function monthDayOf(date: unknown): string | null {
  if (typeof date !== 'string' || !ISO_DATE.test(date)) return null;
  return date.slice(5);
}

/** The device's record, rejected wholesale unless it is an array of month-days.
 * A partially-valid value is treated as absent rather than salvaged: this grants
 * a theme, so a coerced value must read as "not earned", never as "earned". */
function readStored(): ReadonlySet<string> {
  try {
    const raw = localStorage.getItem(EARNED_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    if (!parsed.every((m) => typeof m === 'string' && MONTH_DAY.test(m))) return new Set();
    return new Set(parsed as string[]);
  } catch {
    return new Set();
  }
}

const [earned, setEarned] = createSignal<ReadonlySet<string>>(readStored());

/** Reactive: the seasons this player has earned, as month-days. */
export const earnedSeasons = earned;

/**
 * Has this player earned the theme whose season is this month-day?
 *
 * Reactive, so a picker reading it re-renders the moment a result list arrives
 * mid-session.
 */
export function isSeasonEarned(monthDay: string): boolean {
  return earned().has(monthDay);
}

function persist(seasons: ReadonlySet<string>): void {
  try {
    localStorage.setItem(EARNED_STORAGE_KEY, JSON.stringify([...seasons]));
  } catch {
    /* storage full or unavailable: the theme still holds for this session */
  }
}

/**
 * Record that the player holds results for these dates.
 *
 * Only `seasons` are recorded, so an ordinary Tuesday never becomes a durable
 * entry just because it was finished. Additive by construction — a season
 * already earned stays earned whatever this list contains.
 */
export function noteFinishedDates(
  results: readonly { date: string }[],
  seasons: readonly string[],
): void {
  if (!Array.isArray(results) || seasons.length === 0) return;
  const wanted = new Set(seasons);
  const next = new Set(earned());
  let added = false;
  for (const result of results) {
    const monthDay = monthDayOf(result?.date);
    if (monthDay === null || !wanted.has(monthDay) || next.has(monthDay)) continue;
    next.add(monthDay);
    added = true;
  }
  if (!added) return;
  setEarned(next);
  persist(next);
}

/**
 * Confirm against the account, when it is worth asking.
 *
 * Skips the request entirely when every season asked about is already earned —
 * which is what makes the device record pay for itself: once a player has the
 * theme it costs no request on any later boot, forever. Never throws, and never
 * clears: a refused or malformed answer leaves the device's record standing.
 */
export async function confirmEarnedFromServer(
  seasons: readonly string[],
  fetchResults: () => Promise<readonly { date: string }[]>,
): Promise<void> {
  const unknown = seasons.filter((monthDay) => !earned().has(monthDay));
  if (unknown.length === 0) return;
  try {
    noteFinishedDates(await fetchResults(), unknown);
  } catch {
    /* offline, refused, or malformed: the device's own record still stands */
  }
}

/** TEST ONLY: forget every earned season, in memory and on the device. */
export function resetUnlockForTest(): void {
  setEarned(new Set<string>());
  try {
    localStorage.removeItem(EARNED_STORAGE_KEY);
  } catch {
    /* nothing to clean up if storage is unavailable */
  }
}
