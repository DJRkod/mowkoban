/* Network layer for the attempt flow. Puzzle files come from the static CDN
 * path (/puzzles/YYYY-MM-DD.json — a stripped Level, never a solution); all
 * dynamic calls go under the api-contract prefix with the shared error
 * envelope (KTD16). */
import type { Direction, Level } from '@mowkoban/game-core/engine';
import type {
  ApiError,
  AttemptMovesRequest,
  AttemptStartRequest,
  ResultResponse,
  RouteUploadRequest,
  ScoreSubmitRequest,
  ScoreSubmitResponse,
} from '@mowkoban/api-contract';
import { apiPrefix } from '../config';
import { storedAnonId } from './storage';

/** Fetch the day's stripped level. Throws when unavailable. */
export async function fetchPuzzle(date: string): Promise<Level> {
  const res = await fetch(`/puzzles/${date}.json`);
  if (!res.ok) throw new Error(`puzzle for ${date} unavailable: ${res.status}`);
  return (await res.json()) as Level;
}

/** The identity's stored result for a date, or null when the day is unplayed. */
export async function fetchResult(date: string): Promise<ResultResponse | null> {
  try {
    const anonId = storedAnonId();
    const res = await fetch(`${apiPrefix}/result?date=${date}`, {
      credentials: 'same-origin',
      headers: anonId ? { 'x-anon-id': anonId } : {},
    });
    if (!res.ok) return null;
    return (await res.json()) as ResultResponse;
  } catch {
    return null;
  }
}

/** What a revealed date's `/solution` carries back to the board. */
export interface SolutionRoutes {
  /** One optimal route for the date (R4: one of possibly several). */
  directions: Direction[];
  /**
   * The REQUESTING IDENTITY's own route, when the server holds one (R10).
   * Absent means the server has none to give — never that the device has
   * none; the caller falls back to its local copy.
   */
  ownRoute?: Direction[];
}

/** The routes for an ARCHIVED completed date, or null. The server only
 * reveals a solution once the date can no longer receive an official
 * submission and this identity holds a result for it — pre-archival dates
 * always 404 (the hidden-optimal rule).
 *
 * The single null is deliberately three answers at once — network failure,
 * non-2xx, and a body without directions — because nothing here can tell them
 * apart and the caller retries on all three. It is therefore NOT a settled
 * "there is no own route": a caller that gates rendering on the own route must
 * treat this resolving at all as the answer, however it resolved (R21). */
export async function fetchSolution(date: string): Promise<SolutionRoutes | null> {
  try {
    const anonId = storedAnonId();
    const res = await fetch(`${apiPrefix}/solution?date=${date}`, {
      credentials: 'same-origin',
      headers: anonId ? { 'x-anon-id': anonId } : {},
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { directions?: Direction[]; ownRoute?: Direction[] };
    if (!Array.isArray(body.directions)) return null;
    return {
      directions: body.directions,
      ...(Array.isArray(body.ownRoute) ? { ownRoute: body.ownRoute } : {}),
    };
  } catch {
    return null;
  }
}

async function post(path: string, body: unknown): Promise<Response> {
  return fetch(`${apiPrefix}${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** Fire-and-forget attempt start (server persists for signed-in, no-op otherwise). */
export function postAttemptStart(body: AttemptStartRequest): void {
  void post('/attempt/start', body).catch(() => {});
}

/**
 * Offer this device's local routes for dates the server holds none for
 * (R5, own-route recovery).
 *
 * Swallows everything, like the rest of this module — but for a stronger
 * reason than the readers above. The player never asked for this and is never
 * told it happened (R9), so there is nobody to report a failure TO: the offer
 * is simply made again on the next Archive or Leaderboard mount, and stops
 * being made at all once the server reports the routes as held (R22).
 *
 * The caller bounds `routes` to MAX_ROUTE_UPLOAD_ENTRIES before calling; this
 * is the transport, not the policy.
 */
/**
 * Offer the server routes this device holds. Never throws, never surfaces.
 *
 * Resolves TRUE only when the server actually answered — which is not the same
 * as "the routes attached". The response is a bare count that deliberately
 * will not say which dates it refused, so the one thing a caller can learn
 * here is whether a verdict was reached at all. `recoverOwnRoutes` needs
 * exactly that to stop re-offering a route the referee keeps refusing, without
 * also retiring one whose request died on a dead network.
 *
 * Same shape as `postAttemptMoves` above, for the same reason: swallowing the
 * error is right, but swallowing the DISTINCTION is what turns a transient
 * failure into a permanent one.
 */
export async function uploadOwnRoutes(body: RouteUploadRequest): Promise<boolean> {
  try {
    const res = await post('/routes', body);
    return res.ok;
  } catch {
    /* invisible by design: nothing on screen depends on this */
    return false;
  }
}

/** Batched move append. Resolves true on ack so the caller can advance its cursor. */
export async function postAttemptMoves(body: AttemptMovesRequest): Promise<boolean> {
  try {
    const res = await post('/attempt/moves', body);
    return res.ok;
  } catch {
    return false;
  }
}

export type SubmitOutcome =
  | { kind: 'recorded'; result: ScoreSubmitResponse }
  | { kind: 'rejected'; error: ApiError }
  | { kind: 'retry' };

/**
 * One submission try (R30 policy lives in the caller): network failure or a
 * retryable envelope → 'retry'; a non-retryable envelope → terminal 'rejected'.
 */
export async function submitScore(body: ScoreSubmitRequest): Promise<SubmitOutcome> {
  let res: Response;
  try {
    res = await post('/score/submit', body);
  } catch {
    return { kind: 'retry' };
  }
  if (res.ok) {
    return { kind: 'recorded', result: (await res.json()) as ScoreSubmitResponse };
  }
  let error: ApiError | null = null;
  try {
    error = (await res.json()) as ApiError;
  } catch {
    /* no parseable envelope */
  }
  if (error && error.retryable === false) return { kind: 'rejected', error };
  return { kind: 'retry' };
}
