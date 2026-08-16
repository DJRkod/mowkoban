/* KTD7 date-window math: the server derives the valid window itself.
 *
 * A claimed puzzle date is on-time iff that calendar date is currently valid
 * somewhere on Earth (UTC-12 .. UTC+14), padded by a 1-hour grace margin on
 * both ends:
 *
 *   start = date 00:00 UTC - 14h (UTC+14 midnight) - 1h grace
 *   end   = date 24:00 UTC + 12h (UTC-12 midnight) + 1h grace
 *
 * The same math (and the shared vector file
 * packages/game-core/src/window-vectors.json) drives the CloudFront edge
 * date-gate so the two runtimes cannot drift (KTD6).
 */
import { ApiFailure } from '../lib/http';

const HOUR_MS = 60 * 60 * 1000;
const GRACE_MS = 1 * HOUR_MS;
const EARLIEST_TZ_OFFSET_MS = 14 * HOUR_MS; // UTC+14
const LATEST_TZ_OFFSET_MS = 12 * HOUR_MS; // UTC-12
const DAY_MS = 24 * HOUR_MS;

/** After the window closes, an in-window server-persisted attempt-start keeps
 * a submission official for this long (KTD7's R26-honoring exception). */
export const IN_WINDOW_START_EXTENSION_MS = 24 * HOUR_MS;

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

export interface DateWindow {
  /** Earliest instant (inclusive, epoch ms) the date is claimable. */
  startMs: number;
  /** Latest instant (inclusive, epoch ms) the date is claimable. */
  endMs: number;
}

export function dateWindow(date: string): DateWindow {
  const dayStartUtc = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(dayStartUtc)) throw new Error(`Not an ISO date: ${date}`);
  return {
    startMs: dayStartUtc - EARLIEST_TZ_OFFSET_MS - GRACE_MS,
    endMs: dayStartUtc + DAY_MS + LATEST_TZ_OFFSET_MS + GRACE_MS,
  };
}

/** Whether `date` is valid somewhere on Earth at `nowMs` (grace included). */
export function withinWindow(date: string, nowMs: number): boolean {
  const w = dateWindow(date);
  return nowMs >= w.startMs && nowMs <= w.endMs;
}

/** GLOBAL archival predicate (U3 solution reveal): true only when NO
 * submission path could still record an official (late:false) result for ANY
 * identity. The last such path is isLate's R26 exception (score/routes.ts):
 * a signed-in player whose server-persisted attempt start fell inside the
 * window stays official until `endMs + IN_WINDOW_START_EXTENSION_MS`, so the
 * date is archived only strictly after that instant. */
export function isArchived(date: string, nowMs: number): boolean {
  return nowMs > dateWindow(date).endMs + IN_WINDOW_START_EXTENSION_MS;
}
