/**
 * Weekday bucketing: the weekly difficulty ramp (R19/R20, KTD9). A scored
 * population is split by percentile into seven equal-count pools, Monday
 * (0) easiest through Sunday (6) hardest, with a deterministic tie-break so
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

export interface BucketAssignment<T extends ScoredLevel = ScoredLevel> {
  item: T;
  weekday: Weekday;
}

/**
 * Assign every level a weekday by percentile: sorted ascending by score
 * (ties broken by signature, so identical populations bucket identically
 * regardless of input order), rank r of n lands in pool floor(7r / n) —
 * seven pools whose sizes differ by at most one, Monday lowest scores,
 * Sunday highest. Returns assignments in the input's order. Exact
 * duplicates (same score and signature) are interchangeable, so any of
 * them may land on either side of a pool boundary, but the multiset of
 * assignments is always the same.
 */
export function bucketPopulation<T extends ScoredLevel>(
  levels: readonly T[],
): BucketAssignment<T>[] {
  const n = levels.length;
  const order = levels.map((_, i) => i);
  order.sort((a, b) => {
    const la = levels[a]!;
    const lb = levels[b]!;
    if (la.score !== lb.score) return la.score - lb.score;
    return la.signature < lb.signature ? -1 : la.signature > lb.signature ? 1 : 0;
  });

  const assignments = new Array<BucketAssignment<T>>(n);
  for (let rank = 0; rank < n; rank++) {
    const index = order[rank]!;
    assignments[index] = {
      item: levels[index]!,
      weekday: Math.floor((7 * rank) / n) as Weekday,
    };
  }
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
