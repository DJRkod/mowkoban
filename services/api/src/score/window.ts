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
  isCurrentPuzzle,
  isValidReleaseDate,
  nextPuzzleDate,
  releaseInstantMs,
} from '@mowkoban/api-contract';
import { ApiFailure } from '../lib/http';

/* isCurrentPuzzle and isRouteRevealed are re-exported unchanged rather than
 * wrapped: they carry no API-specific policy, and a pass-through wrapper is
 * just a second place to keep in sync. windowClosesAt and isLateSubmission
 * below do compose something, so they live here. */
export { isCurrentPuzzle, isRouteRevealed } from '@mowkoban/api-contract';

/** True for a well-formed, calendar-valid `YYYY-MM-DD` inside the supported
 * range. Delegates to the shared validator so the two packages cannot drift on
 * what counts as a date. */
export function isValidIsoDate(date: string): boolean {
  return isValidReleaseDate(date);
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

/** The instant `date` stops being the current puzzle: its successor's release. */
export function windowClosesAt(date: string): number {
  return releaseInstantMs(nextPuzzleDate(date));
}

/**
 * Whether a submission arriving at `nowMs` for `date` records as late.
 *
 * Official exactly while the date is the current puzzle. Two ways to fail: the
 * date has not been released yet (a future-dated submission), or its window has
 * closed.
 *
 * No grace. The boundary here is the same instant as the route reveal, and any
 * slack on this side would mean the route is public while an official result is
 * still recordable — the exploit the reveal gate exists to prevent. See the
 * comment block in packages/api-contract/src/release.ts for the full reasoning.
 */
export function isLateSubmission(date: string, nowMs: number): boolean {
  return !isCurrentPuzzle(date, nowMs);
}
