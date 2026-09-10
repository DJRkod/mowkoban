// Own-route recovery (plan 2026-09-08-001, KTD6/KTD10): the one-off window in
// which a signed-in device offers the server every local route it still holds,
// so routes recorded before routes followed accounts are not stranded on the
// browser that played them.
//
//   POST /routes  RouteUploadRequest -> RouteUploadResponse   (session required)
//
// Two dates and a bound live here rather than on either side of the wire. The
// client reads them to decide whether to scan at all and how much to offer; the
// API reads them to decide what it will accept. A constant duplicated per side
// is a constant that can disagree, and the disagreement would be invisible —
// a closed window looks exactly like an open one that found nothing.
//
// Kept dependency-free, like the rest of this package.

import type { MoveDirection } from './score';

/**
 * The instant recovery stops: the first date on which no upload is offered and
 * none is accepted (R17). Deploy date + 90 days, matching the anonymous-row TTL
 * in services/api/src/score/ttl.ts — a route that outlives the identity that
 * could claim it has nowhere to land.
 *
 * COUPLED TO THE DEPLOY DATE, and nothing enforces that. If the deploy slips
 * past the date this was chosen against, the window silently shortens; move it
 * rather than letting it stand.
 */
export const ROUTE_RECOVERY_END_DATE = '2026-12-08';

/**
 * Whether recovery is still open on `today` (an ISO `YYYY-MM-DD`, derived from
 * the release schedule so both sides mean the same "today" — see
 * `currentPuzzleDate` in release.ts).
 *
 * Lexicographic compare, exactly as `isBetaDate`: ISO string order is
 * chronological order, so no Date parsing and no timezone enters the rule.
 */
export function isRouteRecoveryOpen(today: string): boolean {
  return today < ROUTE_RECOVERY_END_DATE;
}

/**
 * The date local route storage shipped (commit ab40527). No result recorded
 * before it carries a route on ANY device, so no recovery, and no instruction
 * to go looking on another one, can help a date below this floor (R15).
 *
 * Fixed and knowable, which is the whole reason it is a constant: the absence
 * hint would otherwise have to guess whether a missing route was never recorded
 * or merely lives elsewhere.
 */
export const LOCAL_ROUTE_STORAGE_START = '2026-08-26';

/** Whether a puzzle date predates local route storage — i.e. no device
 * anywhere holds a route for it. Same shape and same compare as `isBetaDate`. */
export function isBeforeLocalRouteStorage(date: string): boolean {
  return date < LOCAL_ROUTE_STORAGE_START;
}

/**
 * Maximum dated routes in one upload (R20). The client truncates to it and the
 * API rejects a payload past it before reading any stored data, so the bound is
 * enforced on the side that cannot be edited by whoever is calling.
 *
 * NOT sized above the largest offer that can exist — no such bound exists. A
 * device stores a route for every puzzle date it plays, ARCHIVE dates included
 * (saveOwnRoute in apps/web/src/attempt/AttemptFlow.tsx), so one browser can
 * hold a key per date ever played, reaching back to launch. That set can and
 * eventually will exceed 150; the recoverable span between
 * LOCAL_ROUTE_STORAGE_START and ROUTE_RECOVERY_END_DATE bounds which dates are
 * WORTH offering, not how many a device holds.
 *
 * 150 is therefore a cost ceiling on one request, and truncation is a normal
 * outcome rather than an error: the client truncates newest-first, so the dates
 * a player most likely cares about go first, and a device holding more
 * converges over successive mounts while the window is open. Raising it trades
 * that convergence for a longer worst-case request — see the round-trip budget
 * in the POST /routes loop before moving it.
 */
export const MAX_ROUTE_UPLOAD_ENTRIES = 150;

/** One offered route: the date it was played and the move sequence recorded
 * for it on this device. Per-route length is bounded by the same limit the
 * submit path applies to `directions` (R20). */
export interface RouteUploadEntry {
  date: string;
  directions: MoveDirection[];
}

/** Body for POST /routes. */
export interface RouteUploadRequest {
  routes: RouteUploadEntry[];
}

/**
 * Response for POST /routes — a bare count and nothing else.
 *
 * `attached` is the number of offered dates that carry the offered route once
 * the request finishes. A date whose route the server ALREADY held counts here
 * too, so re-sending an identical payload returns the identical number
 * (per-date idempotency, KTD4).
 *
 * Deliberately uninformative beyond that: a date skipped because the identity
 * holds no result for it and a date rejected because its replay disagreed are
 * both simply absent from the count, so the endpoint cannot be used to learn
 * which dates an identity holds.
 */
export interface RouteUploadResponse {
  attached: number;
}
