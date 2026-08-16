/**
 * Weekday bucketing: the weekly grid-size ramp (R16-R18, KTD5). Each
 * weekday serves one square board size — Monday 6x6 through Sunday 12x12 —
 * so a level's pool is fixed by its size (weekday = size - 6). Difficulty
 * scores no longer choose the weekday; they order candidates WITHIN a
 * weekday pool (easiest first), with a deterministic signature tie-break so
 * the same population always buckets identically whatever its input order.
 */

/** 0 = Monday ... 6 = Sunday. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface ScoredLevel {
  /** The level's identity (levelSignature); used as the tie-break. */
  signature: string;
  /** Its difficulty score (difficultyScore). */
  score: number;
}

export interface SizedScoredLevel extends ScoredLevel {
  /** Board rows; must equal cols (weekday boards are square). */
  rows: number;
  /** Board cols; must equal rows. */
  cols: number;
}

export interface BucketAssignment<T extends ScoredLevel = ScoredLevel> {
  item: T;
  weekday: Weekday;
}

/**
 * The weekday a square board size belongs to: 6x6 -> Monday (0) ...
 * 12x12 -> Sunday (6). Throws for non-square boards or sizes outside
 * 6..12 — those have no weekday under the size ramp.
 */
export function weekdayForSize(rows: number, cols: number): Weekday {
  if (rows !== cols) {
    throw new Error(`Weekday boards are square; got ${rows} x ${cols}`);
  }
  if (!Number.isInteger(rows) || rows < 6 || rows > 12) {
    throw new Error(`No weekday serves size ${rows} x ${cols} (sizes run 6x6..12x12)`);
  }
  return (rows - 6) as Weekday;
}

/**
 * Assign every level the weekday of its board size (weekday = size - 6).
 * Returns assignments sorted by weekday, then ascending score within each
 * pool (ties broken by signature), so the output order doubles as each
 * pool's deterministic easiest-first candidate order — identical for any
 * permutation of the same population.
 */
export function bucketPopulation<T extends SizedScoredLevel>(
  levels: readonly T[],
): BucketAssignment<T>[] {
  const assignments = levels.map((item) => ({
    item,
    weekday: weekdayForSize(item.rows, item.cols),
  }));
  assignments.sort((a, b) => {
    if (a.weekday !== b.weekday) return a.weekday - b.weekday;
    if (a.item.score !== b.item.score) return a.item.score - b.item.score;
    return a.item.signature < b.item.signature ? -1 : a.item.signature > b.item.signature ? 1 : 0;
  });
  return assignments;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Weekday of a calendar date `YYYY-MM-DD`, evaluated in UTC, Monday = 0.
 * Throws on anything that is not a valid ISO calendar date.
 */
export function weekdayOfDate(isoDate: string): Weekday {
  const match = ISO_DATE.exec(isoDate);
  if (!match) throw new Error(`Not an ISO date (YYYY-MM-DD): ${isoDate}`);
  const [, y, mo, d] = match;
  const time = Date.UTC(Number(y), Number(mo) - 1, Number(d));
  const date = new Date(time);
  if (
    date.getUTCFullYear() !== Number(y) ||
    date.getUTCMonth() !== Number(mo) - 1 ||
    date.getUTCDate() !== Number(d)
  ) {
    throw new Error(`Not a real calendar date: ${isoDate}`);
  }
  // getUTCDay: 0 = Sunday ... 6 = Saturday; rotate so Monday = 0.
  return ((date.getUTCDay() + 6) % 7) as Weekday;
}
