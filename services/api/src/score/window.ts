/* Release-window predicates for the API.
 *
 * Every puzzle date becomes current at midnight US Central and stops being
 * current when the next date is released. The arithmetic lives in
 * @mowkoban/api-contract's release module, which the web client shares; this
 * file is the API's thin view over it plus the date-validation helpers the
 * routes need.
 *
 * The CloudFront edge date-gate (infra/lib/date-gate.js) reimplements the same
 * release rule because CloudFront Functions cannot import; the shared vectors
 * in packages/game-core/src/window-vectors.json pin both against each other
 * (KTD6), and services/api/test/score.test.ts enumerates them from this side.
 *
 * Superseded: the old KTD7 +/-grace window (start = date - 15h, end = date +
 * 37h) and the 24h in-window-start extension. Both existed to accommodate a
 * puzzle date being live across a ~26-hour global window. Under a single
 * release instant that window is zero, so lateness is a boundary test and
 * archival is the successor's release.
 */
import {
  SUBMISSION_GRACE_MS,
  isCurrentPuzzle as isCurrentPuzzleDate,
  isRouteRevealed as isRouteRevealedAt,
  nextPuzzleDate,
  releaseInstantMs,
} from '@mowkoban/api-contract';
import { ApiFailure } from '../lib/http';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a well-formed, calendar-valid `YYYY-MM-DD`. */
export function isValidIsoDate(date: string): boolean {
  if (!ISO_DATE.test(date)) return false;
  const t = Date.parse(`${date}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === date;
}

/** True for a results-table sort key that is a real puzzle date. The claim
 * marker row (date: 'meta', see claim/routes.ts) shares the results table, so
 * every history/streak walk must skip non-date sort keys or it would anchor a
 * streak on the marker (previousDate('meta') throws) and emit phantom archive
 * entries. */
export function isPuzzleDate(date: string): boolean {
  return isValidIsoDate(date);
}

/** A request-supplied date, or the shared 400 failure every route uses. */
export function requireDate(raw: unknown): string {
  if (typeof raw !== 'string' || !isValidIsoDate(raw)) {
    throw new ApiFailure(400, 'BAD_REQUEST', 'date must be a valid YYYY-MM-DD', false);
  }
  return raw;
}

/** Whether `date` is the live puzzle at `nowMs`. */
export function isCurrentPuzzle(date: string, nowMs: number): boolean {
  return isCurrentPuzzleDate(date, nowMs);
}

/** The instant `date` stops being the current puzzle: its successor's release. */
export function windowClosesAt(date: string): number {
  return releaseInstantMs(nextPuzzleDate(date));
}

/**
 * Whether a submission arriving at `nowMs` for `date` records as late.
 *
 * Official means the date was live when the run finished. Two ways to fail:
 * the date has not been released yet (a future-dated submission), or its
 * window closed more than the skew grace ago.
 *
 * The grace is keyed to arrival rather than completion because the server can
 * only derive completion time for signed-in players, and splitting the rule by
 * identity is exactly what retiring the in-window-start extension removed. At
 * two minutes it is a clock-skew allowance: by the time it lapses the next
 * puzzle and this date's route have been public for two minutes.
 */
export function isLateSubmission(date: string, nowMs: number): boolean {
  if (nowMs < releaseInstantMs(date)) return true;
  return nowMs >= windowClosesAt(date) + SUBMISSION_GRACE_MS;
}

/**
 * GLOBAL reveal predicate (U3 solution reveal): true once no identity anywhere
 * can still record an official result for `date`, which under a single release
 * instant is simply the moment its successor is released. The per-identity half
 * of the rule lives in solution/routes.ts.
 */
export function isRouteRevealed(date: string, nowMs: number): boolean {
  return isRouteRevealedAt(date, nowMs);
}
