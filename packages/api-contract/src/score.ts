// Scoring contract (U10 / KTD10 / KTD16). Lateness is the release rule: see
// release.ts, and plan docs/plans/2026-08-18-001-feat-fixed-release-time-plan.md.
//
// Endpoints (all under API_PREFIX; POSTs are Origin-checked server-side):
//   POST /attempt/start  AttemptStartRequest -> AttemptAckResponse
//   POST /attempt/moves  AttemptMovesRequest -> AttemptAckResponse
//   POST /score/submit   ScoreSubmitRequest  -> ScoreSubmitResponse
//   GET  /result?date=YYYY-MM-DD             -> ResultResponse
//
// Anonymous identity: the server mints a 128-bit hex `anonId` on a first
// anonymous submission and returns it once in ScoreSubmitResponse. The client
// stores it locally and presents it on later calls — in the request body for
// POST /score/submit (`anonId`) and in the `x-anon-id` header for GET /result.
// When a session cookie is present the anonId is IGNORED (KTD10 precedence).
//
// The optimal move count appears ONLY in post-result responses (hidden par);
// no response ever includes the solution.

/** Move directions, mirroring game-core's Direction (kept dependency-free). */
export type MoveDirection = 'U' | 'D' | 'L' | 'R';

/** Shape of a server-minted anonymous identity: 128 bits as lowercase hex. */
export const ANON_ID_PATTERN = /^[0-9a-f]{32}$/;

/** Body for POST /attempt/start. Signed-in: persists the attempt; anonymous: no-op. */
export interface AttemptStartRequest {
  /** Claimed puzzle date, YYYY-MM-DD. */
  date: string;
  /** Client-generated attempt identifier (KTD16). */
  attemptId: string;
}

/** Body for POST /attempt/moves: batch-append to the persisted attempt. */
export interface AttemptMovesRequest {
  date: string;
  attemptId: string;
  moves: MoveDirection[];
}

/** Response for both attempt endpoints. */
export interface AttemptAckResponse {
  ok: true;
}

/** Body for POST /score/submit. */
export interface ScoreSubmitRequest {
  date: string;
  attemptId: string;
  /** The full move sequence from the start state. */
  directions: MoveDirection[];
  /** Client-reported wall-clock elapsed time in milliseconds. */
  clientElapsedMs: number;
  /** Stored anonymous identity; ignored when a session is present. */
  anonId?: string;
}

/** Response for POST /score/submit (also returned on idempotent resubmission). */
export interface ScoreSubmitResponse {
  moves: number;
  /** First reveal of the day's par (hidden-par rule). */
  optimalMoves: number;
  /** Moves that stepped onto an already-mowed tile. */
  wasted: number;
  timeMs: number;
  /** False unless the submission arrived while its date was the current puzzle. */
  late: boolean;
  /** True for Open Beta puzzle dates (before OPEN_BETA_END_DATE): recorded and
   * visible, but permanently excluded from streaks, stats, and history. */
  beta?: boolean;
  /** Present only when the server minted a fresh anonymous identity. */
  anonId?: string;
  /** Current streak derived after recording (U13); the share card shows it.
   * OMITTED on beta results — no streak claim is ever made for a beta game. */
  streak?: number;
}

/** One row of GET /results — a played date for the U14 archive list.
 * Same identity resolution as GET /result (session cookie wins; anonymous
 * identity travels in the `x-anon-id` header). Rows are ordered by date
 * DESCENDING; TTL-expired anonymous rows never appear. An unresolvable
 * identity yields an empty list, not an error. */
export interface ResultListEntry {
  date: string;
  moves: number;
  optimalMoves: number;
  late: boolean;
  /** True for Open Beta puzzle dates — listed and tagged, never counted. */
  beta?: boolean;
}

/** Response for GET /results: the identity's played dates, descending. */
export type ResultsListResponse = ResultListEntry[];

/** Response for GET /result?date=YYYY-MM-DD. */
export interface ResultResponse {
  date: string;
  moves: number;
  optimalMoves: number;
  wasted: number;
  timeMs: number;
  late: boolean;
  /** True for Open Beta puzzle dates — the recap shows the beta note from
   * this field only, never from a clock. */
  beta?: boolean;
  /** Current streak (U13) so the recap screen shows it without extra calls.
   * OMITTED on beta results. */
  streak?: number;
}
