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
// N consecutive puzzle dates with an official (late:false) result, ending at
// the identity's MOST RECENT official date. Puzzle dates are date-only UTC
// strings — the server never learns a timezone — so a streak is alive whether
// or not today has been played yet. Late (archive) results never extend or
// heal a streak.

/** Response for GET /streak. `?date=` bounds the walk: the streak ending at
 * the newest official result on or before that date. */
export interface StreakResponse {
  streak: number;
}

/** Number of buckets in StatsResponse.distribution (over-optimal 0..4, 5+). */
export const DISTRIBUTION_BUCKETS = 6;

/** Response for GET /stats. Aggregated from official (late:false) results
 * only; late and expired-anonymous rows appear nowhere. */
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
