// Streaks-and-stats contract (U13 / R15 / R16).
//
// Endpoints (all under API_PREFIX):
//   GET /streak?date=YYYY-MM-DD (optional) -> StreakResponse
//   GET /stats                             -> StatsResponse
//
// Identity mirrors GET /result: a session cookie wins; otherwise the stored
// anonymous ID travels in the `x-anon-id` header. With no identity at all both
// endpoints return their zero shape (streak 0 / zero games) — never an error.
//
// Streak semantics (the one derivation, used by every surface): streak N means
// N consecutive puzzle dates with an official result, ending at the identity's
// MOST RECENT official date. Official means late:false AND not an Open Beta
// date (see beta.ts — dates before OPEN_BETA_END_DATE never count). Puzzle
// dates are date-only UTC strings — the server never learns a timezone — so a
// streak is alive whether or not today has been played yet. Late (archive)
// results and beta results never extend or heal a streak.

/** Response for GET /streak. `?date=` bounds the walk: the streak ending at
 * the newest official result on or before that date. */
export interface StreakResponse {
  streak: number;
}

/** Number of buckets in StatsResponse.distribution (over-optimal 0..4, 5+). */
export const DISTRIBUTION_BUCKETS = 6;

/** Response for GET /stats. Aggregated from official results only (late:false
 * and not a beta date); late, beta, and expired-anonymous rows appear nowhere. */
export interface StatsResponse {
  /** Official games recorded. Everything below is null/zero when this is 0. */
  gamesPlayed: number;
  /** Mean of (moves - optimalMoves) over official games; null with none. */
  averageOverOptimal: number | null;
  /** Minimum (moves - optimalMoves) over official games; null with none. */
  best: number | null;
  /** Counts of games by over-optimal bucket: [0, 1, 2, 3, 4, 5+]. */
  distribution: number[];
  /** The current streak (see the semantics note above). */
  streak: number;
}
