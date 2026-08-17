/**
 * Size bucketing: the grid-size ramp (R16-R18, KTD5; monthly Sunday ramp
 * R1-R4). Each pool bucket serves one square board size (bucket = size - 6):
 * Monday 6x6 through Saturday 11x11, and Sundays 12x12 through 16x16 by
 * which Sunday of the month the date is. Difficulty scores order candidates
 * WITHIN a bucket's pool (easiest first), with a deterministic signature
 * tie-break so the same population always buckets identically whatever its
 * input order.
 */

/** 0 = Monday ... 6 = Sunday. Day-of-week only — not a pool bucket. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** Pool bucket for a square size: 6x6 -> 0 ... 16x16 -> 10 (bucket = size - 6). */
export type SizeBucket = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

export interface ScoredLevel {
  /** The level's identity (levelSignature); used as the tie-break. */
  signature: string;
  /** Its difficulty score (difficultyScore). */
  score: number;
}

export interface SizedScoredLevel extends ScoredLevel {
  /** Board rows; must equal cols (pool boards are square). */
  rows: number;
  /** Board cols; must equal rows. */
  cols: number;
}

export interface BucketAssignment<T extends ScoredLevel = ScoredLevel> {
  item: T;
  bucket: SizeBucket;
}

/**
 * The pool bucket a square board size belongs to: 6x6 -> 0 ... 16x16 -> 10.
 * Throws for non-square boards or sizes outside 6..16 — those have no pool
 * under the size ramp.
 */
export function bucketForSize(rows: number, cols: number): SizeBucket {
  if (rows !== cols) {
    throw new Error(`Pool boards are square; got ${rows} x ${cols}`);
  }
  if (!Number.isInteger(rows) || rows < 6 || rows > 16) {
    throw new Error(`No pool serves size ${rows} x ${cols} (sizes run 6x6..16x16)`);
  }
  return (rows - 6) as SizeBucket;
}

/**
 * Assign every level the bucket of its board size (bucket = size - 6).
 * Returns assignments sorted by bucket, then ascending score within each
 * pool (ties broken by signature), so the output order doubles as each
 * pool's deterministic easiest-first candidate order — identical for any
 * permutation of the same population.
 */
export function bucketPopulation<T extends SizedScoredLevel>(
  levels: readonly T[],
): BucketAssignment<T>[] {
  const assignments = levels.map((item) => ({
    item,
    bucket: bucketForSize(item.rows, item.cols),
  }));
  assignments.sort((a, b) => {
    if (a.bucket !== b.bucket) return a.bucket - b.bucket;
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

/**
 * The August 2026 transition (R4): the ramp launched mid-month, so its 4th
 * and 5th Sundays serve sizes below their formal ordinals. Dead code after
 * 2026-08-30 — removable once those dates are history.
 */
const SUNDAY_SIZE_OVERRIDES: Record<string, number> = {
  '2026-08-23': 12,
  '2026-08-30': 13,
};

/**
 * The board size a calendar date serves (R1-R4), evaluated in UTC.
 * Monday..Saturday: size = weekday + 6 (6x6..11x11). Sunday: 11 + n where n
 * is which Sunday of the month the date is — 12x12 on first Sundays up to
 * 16x16 on fifth Sundays (a month has at most five, so 16 is the ceiling by
 * construction). Sundays on or before 2026-08-16 predate the monthly ramp
 * and keep the flat 12x12 the weekly ramp served.
 */
export function sizeForDate(isoDate: string): number {
  const weekday = weekdayOfDate(isoDate);
  if (weekday !== 6) return weekday + 6;
  const override = SUNDAY_SIZE_OVERRIDES[isoDate];
  if (override !== undefined) return override;
  if (isoDate <= '2026-08-16') return 12;
  // Which Sunday of the month: day 1-7 -> 1st ... day 29-31 -> 5th.
  const dayOfMonth = Number(isoDate.slice(8, 10));
  const ordinal = Math.ceil(dayOfMonth / 7);
  return 11 + ordinal;
}
