// Open Beta boundary (go-live plan KTD1): one shared constant, consumed by the
// web client (topbar badge), the API (result flagging + exclusions), and tests.
// Beta status is a pure function of the puzzle date — nothing is stored, so
// rows recorded before this code deployed classify identically (no backfill).

/** First official puzzle date. Every puzzle date before this is Open Beta. */
export const OPEN_BETA_END_DATE = '2026-08-17';

/** Whether a puzzle date is an Open Beta date (never counts toward streaks,
 * stats, or history). Lexicographic compare — ISO `YYYY-MM-DD` string order is
 * chronological order, so no Date parsing and no timezone enters the rule. */
export function isBetaDate(date: string): boolean {
  return date < OPEN_BETA_END_DATE;
}
