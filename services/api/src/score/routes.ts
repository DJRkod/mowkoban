/* Scoring routes (U10) — the server as referee (KTD10/KTD16).
 *
 *   POST /attempt/start  persist a signed-in attempt start (anonymous: no-op)
 *   POST /attempt/moves  batch-append moves to the persisted attempt
 *   POST /score/submit   replay, window check, one official result, aggregate
 *   GET  /result         the identity's stored result for a date
 *   POST /routes         attach device-held routes to rows already recorded
 *
 * Identity precedence (KTD10): a live session always wins; a stale anonId sent
 * alongside one is ignored and writes go to the account. Anonymous identity is
 * a server-minted 128-bit hex ID: submitted in the body for /score/submit and
 * presented in the `x-anon-id` header for GET /result.
 *
 * No response ever contains the day's solution; the optimal move count first
 * appears in the post-result submit/result responses (hidden-par rule).
 */
import { randomBytes } from 'node:crypto';
import { GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  ANON_ID_PATTERN,
  MAX_ROUTE_UPLOAD_ENTRIES,
  currentPuzzleDate,
  isBetaDate,
  isRouteRecoveryOpen,
} from '@mowkoban/api-contract';
import type {
  AttemptAckResponse,
  AttemptMovesRequest,
  AttemptStartRequest,
  ResultListEntry,
  ResultResponse,
  RouteUploadEntry,
  RouteUploadRequest,
  RouteUploadResponse,
  ScoreSubmitRequest,
  ScoreSubmitResponse,
} from '@mowkoban/api-contract';
import { replay, type Direction, type Level } from '@mowkoban/game-core';
import { ApiFailure, clientIp, isConditionalCheckFailed, type BaseDeps, type RequestContext, type Router } from '../lib/http';
import { hashId } from '../lib/log';
import { getSession, requireSession, resolveIdentity, type DocClientLike } from '../auth/sessions';
import { CLAIM_MARKER_DATE } from '../claim/routes';
import { deriveStreak } from '../stats/streak';
import {
  MAX_COUNTED_DEVIATION,
  allPlayersAverage,
  isBeforeAveragingStarted,
  num,
} from './allPlayersAverage';
import { createMintLimiter, type MintLimiter } from './rateLimit';
import { ANON_TTL_SECONDS, liveItem } from './ttl';
import { isLateSubmission, isPuzzleDate, requireDate } from './window';

export interface ScoreDeps extends BaseDeps {
  ddb: DocClientLike;
  /** Injectable clock (epoch ms). */
  now: () => number;
  /** Per-IP anonymous-ID minting limiter (see rateLimit.ts for semantics). */
  mintLimiter?: MintLimiter;
}

type Ctx = RequestContext & ScoreDeps;

/** Default per-instance limiter when the app supplies none (production path). */
const defaultMintLimiter = createMintLimiter();

/** Below this many milliseconds per move a result is flagged (never rejected). */
export const DEFAULT_FLAG_MS_PER_MOVE = 150;

/** Query page size for GET /results (U14 archive listing). */
export const RESULTS_PAGE_SIZE = 100;
const MAX_DIRECTIONS = 10_000;
const MAX_ATTEMPT_ID_LENGTH = 128;

/**
 * Dates POST /routes works on at once (see the loop there for the round-trip
 * budget this exists to protect).
 *
 * A divisor of the entry cap's worst case rather than a round guess: 150 dates
 * at up to three sequential round trips each is ~450 deep serially, and 20 at a
 * time makes it ~24 — comfortably inside a 10s Lambda even at a slow 50ms per
 * call. Small enough that a single upload cannot flood the table's throughput,
 * and small enough that the peak in-flight count stays a number rather than
 * "whatever the client sent".
 */
const ROUTE_UPLOAD_CHUNK = 20;

/** What one offered date came to. The three buckets the tally counts, and the
 * three the response's `attached` is derived from. */
type Outcome = 'accepted' | 'skipped' | 'rejected';

interface ResultItem {
  identityId: string;
  date: string;
  moves: number;
  optimalMoves: number;
  wasted: number;
  timeMs: number;
  late: boolean;
  flagged: boolean;
  attemptId: string;
  createdAt: number; // epoch seconds
  /** Only on anonymous rows (DynamoDB TTL, epoch seconds). */
  expiresAt?: number;
  /** The move sequence that produced this result (R1). Signed-in rows only:
   * an anonymous identity is itself device-local, so there is no account for a
   * route to follow, and storing one would let GET /solution serve it back to
   * anyone presenting the same x-anon-id header (R18).
   *
   * Stored as the submitted array rather than a packed string. `replay` has
   * already proved it legal and complete, the read path serves the same shape
   * back, and no transformation means no second place for the encoding to be
   * wrong. Worst case is MAX_DIRECTIONS moves at a few bytes per element --
   * tens of KB against DynamoDB's 400KB item ceiling, and a real route on a
   * 16x16 board is two orders of magnitude smaller than that. */
  route?: Direction[];
}

interface AttemptItem {
  identityId: string;
  date: string;
  attemptId: string;
  startedAt: number; // epoch ms; write-only since the lateness read was retired
  moves: Direction[];
  expiresAt: number; // epoch seconds (attempt rows always expire)
}

/** Bank day item fields the referee reads (full layout in services/pipeline/src/layout.ts). */
interface DayItem {
  date: string;
  kind: string;
  level: Level;
  optimalMoves: number;
}

function badRequest(message: string): ApiFailure {
  return new ApiFailure(400, 'BAD_REQUEST', message, false);
}

function requireAttemptId(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_ATTEMPT_ID_LENGTH) {
    throw badRequest('attemptId is required');
  }
  return raw;
}

function requireDirections(raw: unknown, field: string): Direction[] {
  if (!Array.isArray(raw) || raw.length > MAX_DIRECTIONS) {
    throw badRequest(`${field} must be an array of directions`);
  }
  for (const d of raw) {
    if (d !== 'U' && d !== 'D' && d !== 'L' && d !== 'R') {
      throw badRequest(`${field} must contain only U/D/L/R`);
    }
  }
  return raw as Direction[];
}

function mintAnonId(): string {
  return randomBytes(16).toString('hex'); // 128 bits
}

async function findDay(ctx: Ctx, date: string): Promise<DayItem | undefined> {
  const res = await ctx.ddb.send(
    new GetCommand({ TableName: ctx.config.tables.bank, Key: { date } }),
  );
  const item = res.Item as DayItem | undefined;
  return item && item.kind === 'day' ? item : undefined;
}

/* Split from `findDay` for POST /routes, which loops over client-supplied
 * dates: there a missing bank day is one entry the referee cannot judge, not
 * grounds to fail the whole request. Callers that judge a single date keep the
 * throwing form so their error precedence is unchanged. */
async function loadDay(ctx: Ctx, date: string): Promise<DayItem> {
  const item = await findDay(ctx, date);
  if (!item) throw new ApiFailure(404, 'unknown-date', 'no puzzle for that date', false);
  return item;
}

/* `loadAttempt` lived here and was read by exactly one caller: the retired
 * in-window-start lateness exception. With that gone, nothing reads a persisted
 * attempt back, so the attempts table is now WRITE-ONLY — /attempt/start and
 * /attempt/moves still write, claim/routes.ts re-keys the rows on sign-in, and
 * auth/deleteAccount.ts purges them.
 *
 * The write path is deliberately left in place. Whether those rows still earn
 * their keep (referee evidence, anti-cheat, cross-device resume) is a separate
 * question with its own migration and privacy review; retiring them as a
 * drive-by in a scheduling change would be the wrong way to answer it.
 */

async function loadResult(
  ctx: Ctx,
  identityId: string,
  date: string,
  /** `consistent: true` for reads that decide a WRITE (the conditional-check
   * recovery path). Ordinary display reads stay eventually consistent — they
   * only render what is already recorded, so a replica lagging by milliseconds
   * changes nothing a player can observe. */
  opts: { consistent?: boolean; excludeRoute?: boolean } = {},
): Promise<ResultItem | undefined> {
  const res = await ctx.ddb.send(
    new GetCommand({
      TableName: ctx.config.tables.results,
      Key: { identityId, date },
      ...(opts.consistent ? { ConsistentRead: true } : {}),
      /* `excludeRoute` for the callers that read a result to DESCRIBE it. A
       * row now carries the move sequence that produced it, and a recap load
       * drags the whole thing across the wire to build a response that never
       * mentions it -- the same waste `deriveStreak`, `GET /results` and the
       * board read were each given a projection to avoid.
       *
       * Stated as every field EXCEPT `route` rather than as the fields each
       * caller happens to read, because this helper is shared: a caller that
       * later reads one more field would otherwise get `undefined` at a
       * distance, with no type error. Only `route` is ever worth omitting, and
       * only the two POST /routes call sites need it.
       *
       * `date` is a DynamoDB reserved word and travels aliased. */
      ...(opts.excludeRoute
        ? {
            ProjectionExpression:
              'identityId, #date, moves, optimalMoves, wasted, timeMs, late, flagged, attemptId, createdAt, expiresAt',
            ExpressionAttributeNames: { '#date': 'date' },
          }
        : {}),
    }),
  );
  return liveItem(res.Item as ResultItem | undefined, ctx.now());
}

/**
 * Lateness: official (late:false) exactly while the date is the current puzzle.
 *
 * Identity-independent, and with no grace on either side. The previous rule kept
 * a signed-in player official for 24h past window close when a server-persisted
 * attempt start fell inside the window; that protected stragglers inside the
 * ~26-hour local-date window and gave anonymous players strictly worse
 * treatment. A later revision replaced it with a small arrival grace, which was
 * worse: the route goes public the moment the window closes, so any slack here
 * is an official path to a published answer. The boundary is now shared with
 * the reveal by construction.
 */
function isLate(date: string, nowMs: number): boolean {
  return isLateSubmission(date, nowMs);
}

function toSubmitResponse(
  row: ResultItem,
  streak: number | undefined,
  mintedAnonId?: string,
  average?: number,
): ScoreSubmitResponse {
  return {
    moves: row.moves,
    optimalMoves: row.optimalMoves,
    wasted: row.wasted,
    timeMs: row.timeMs,
    late: row.late,
    // KTD1/KTD3: beta is derived from the date, never stored, and always on
    // the wire as an explicit boolean.
    beta: isBetaDate(row.date),
    ...(streak !== undefined ? { streak } : {}),
    ...(mintedAnonId !== undefined ? { anonId: mintedAnonId } : {}),
    // `!== undefined`, NOT truthiness. A genuine 0 means every on-time
    // finisher hit optimal — plausible on an easy puzzle at n=3 — and
    // `...(average ? { average } : {})` would silently drop exactly that case
    // while every other test kept passing (KTD5).
    ...(average !== undefined ? { allPlayersAverage: average } : {}),
  };
}

/** U13 wiring: the current streak, derived AFTER recording, rides on the
 * submit and result responses so the share card and recap screen show it
 * without extra round trips. One derivation everywhere (stats/streak.ts).
 * KTD3: beta results make NO streak claim — the field is omitted entirely
 * (and the derivation skipped). */
async function currentStreak(ctx: Ctx, identityId: string, date: string): Promise<number | undefined> {
  if (isBetaDate(date)) return undefined;
  return deriveStreak(ctx.ddb, ctx.config.tables.results, identityId, ctx.now());
}

/** Counters-table PK of a date's per-date aggregate (shape on bumpAggregate). */
export function aggCounterId(date: string): string {
  return `agg#${date}`;
}

/**
 * Per-date aggregate item (counters table) — consumed by U16 recalibration:
 *   { counterId: 'agg#<YYYY-MM-DD>',
 *     resultCount:   total recorded results for the date,
 *     deviationSum:  sum over results of (moves - optimalMoves),
 *     anonCount:     results recorded to anonymous identities,
 *     signedInCount: results recorded to accounts,
 *     flaggedCount:  results with the plausibility flag set,
 *
 *     onTimeCount:        results recorded while the date was the CURRENT
 *                         puzzle — i.e. `late: false` (003 / R2),
 *     onTimeDeviationSum: sum of (moves - optimalMoves) over those same
 *                         on-time results }
 *
 * The first five are all-inclusive and their meaning is UNCHANGED — the owner
 * stats page reads them on trust (R8/AE7), so the on-time pair was added
 * alongside rather than by narrowing any existing attribute.
 *
 * Both new attributes are absent on items written before 003 shipped. Every
 * reader must default a missing attribute to 0 (the `num()` idiom in
 * counters/routes.ts), which is what makes historical dates degrade to "no
 * average" rather than throwing (KTD3).
 *
 * FLAGGED RESULTS ARE INCLUDED, deliberately (KTD11). `flagged` marks
 * implausibly FAST play (`timeMs / moves < flagThreshold`), not an implausible
 * move count, so excluding flagged rows would not defend the average against
 * the case that actually distorts it: one player wandering hundreds of moves
 * over optimal at an ordinary pace, never flagged, moving the figure by +100
 * at the 3-finisher floor. The real control would be capping each result's
 * contribution to `onTimeDeviationSum` — computable as another value in this
 * same expression. Not adopted here: it is a new mechanism nobody asked for,
 * and since `onTimeDeviationSum` is new it can be capped later without
 * touching anything existing.
 *
 * Written with a plain ADD update, so it is eventually consistent with the
 * results table (a crash between the two writes loses at most one increment).
 */
async function bumpAggregate(
  ctx: Ctx,
  row: ResultItem,
  anonymous: boolean,
): Promise<Record<string, unknown> | undefined> {
  const res = await ctx.ddb.send(
    new UpdateCommand({
      TableName: ctx.config.tables.counters,
      Key: { counterId: aggCounterId(row.date) },
      // ONE expression, on every path. The on-time terms contribute a VALUE of
      // zero for a late result rather than being skipped by a branch (KTD2):
      // a second code path is a path that can be reached in one case and
      // missed in another, and "counts things it should not" is precisely the
      // failure this unit exists to prevent.
      UpdateExpression:
        'ADD resultCount :one, deviationSum :dev, anonCount :anon, signedInCount :signed, ' +
        'flaggedCount :flag, onTimeCount :onTime, onTimeDeviationSum :onTimeDev, ' +
        'belowOptimalCount :below',
      ExpressionAttributeValues: {
        ':one': 1,
        ':dev': row.moves - row.optimalMoves,
        ':anon': anonymous ? 1 : 0,
        ':signed': anonymous ? 0 : 1,
        ':flag': row.flagged ? 1 : 0,
        ':onTime': row.late ? 0 : 1,
        /* Runs that finished in FEWER moves than the day's stated optimum,
         * which means the stored number is wrong (see below-optimal-run).
         * Strict inequality: matching the optimum is the ordinary achievement.
         *
         * A VALUE, not a branch, per KTD2 above — an ordinary run contributes
         * zero rather than skipping the update. A ConditionExpression here
         * would abort the whole aggregate for every ordinary submit. */
        ':below': row.moves < row.optimalMoves ? 1 : 0,
        // Capped (KTD11 / MAX_COUNTED_DEVIATION). Still a VALUE, not a branch,
        // so KTD2's one-expression-on-every-path shape is unchanged. The cap
        // applies ONLY to this new attribute — `:dev` above stays uncapped
        // because GET /owner/stats reads deviationSum and R8/AE7 require its
        // meaning unchanged.
        /* Floored at zero as well as capped above. A run BELOW the stated
         * optimum contributes a negative deviation otherwise, dragging the
         * player-facing all-player average below zero -- a figure no player
         * could interpret, on a surface that is supposed to answer "how did
         * everyone do". The uncapped `:dev` above stays unfloored on purpose:
         * that one is the operator's signal (KTD6). */
        ':onTimeDev': row.late
          ? 0
          : Math.max(0, Math.min(row.moves - row.optimalMoves, MAX_COUNTED_DEVIATION)),
      },
      // KTD7: the increment already happens inside this request, so returning
      // the updated item gives the submit response its post-bump totals for
      // free — including the submitter's own result, which is what R5 needs.
      //
      // ALL_NEW, not the otherwise-natural UPDATED_NEW: the test fake returns
      // `Attributes` ONLY for ALL_NEW (test/fakes/ddb.ts), so UPDATED_NEW
      // yields {} and every fresh-submit test fails with nothing pointing at
      // the harness rather than the code.
      ReturnValues: 'ALL_NEW',
    }),
  );
  return res.Attributes as Record<string, unknown> | undefined;
}

/**
 * The date's all-player average read from the aggregate item (003 U2).
 *
 * Used by the two paths that do NOT perform an increment: GET /result and the
 * idempotent resubmission. A fresh submit takes its totals from bumpAggregate's
 * return instead, with no second round trip.
 *
 * NEVER THROWS (KTD6/F6). This is the load-bearing half of the best-effort
 * rule: GET /result touches only the results table today, so an unguarded read
 * here would turn a transient counters problem into a 500 on an endpoint that
 * currently always succeeds — for a figure that is decoration on a screen
 * whose primary content is the player's own result. A failure is logged and
 * treated as zero finishers, which the floor then hides.
 */
async function readAllPlayersAverage(
  ctx: Ctx,
  date: string,
  identityId: string,
): Promise<number | undefined> {
  // Skip the read entirely for dates that can never show the figure — no point
  // spending a round trip to be told what config already decided. Note this
  // sits OUTSIDE the try: it must stay total, because Promise.all callers rely
  // on this function never rejecting. Adding an await above the try would
  // reintroduce a 500 path on GET /result.
  const startDate = ctx.config.allPlayersAverageStartDate;
  if (isBeforeAveragingStarted(date, startDate)) return undefined;
  try {
    const res = await ctx.ddb.send(
      new GetCommand({
        TableName: ctx.config.tables.counters,
        Key: { counterId: aggCounterId(date) },
        // KTD16: a default GetItem is eventually consistent, so a stale
        // replica would return onTimeCount: 2 to the third finisher and the
        // figure they just saw on submit would vanish on the next page load.
        // One strongly consistent single-item read; negligible cost.
        ConsistentRead: true,
      }),
    );
    const item = (res.Item ?? {}) as Record<string, unknown>;
    return allPlayersAverage(
      num(item['onTimeCount']),
      num(item['onTimeDeviationSum']),
      date,
      startDate,
    );
  } catch (err) {
    /* Field names must come from log.ts's ALLOWED_FIELDS — anything else is
     * dropped silently. This line has now been wrong twice: first with
     * { date, err }, neither of which is allowlisted, so it shipped with NO
     * context while the doc above claimed it was "logged"; then with only
     * { table, error }, which logs the failure but not WHOSE request it was.
     *
     * `identityHash` and `count` are both allowlisted. The hash gives the
     * correlation a bare table name cannot, and `count: 1` gives the event a
     * countable signal — needed because on the wire a failed read is
     * INDISTINGUISHABLE from below-the-floor (both omit the key), so without
     * it there is no way to tell a dead feature from correct suppression.
     * Runbook 7.1 says to search for this event and expect zero hits. */
    ctx.log.warn('all-players-average-read-failed', {
      table: 'counters',
      identityHash: hashId(identityId),
      count: 1,
      error: err instanceof Error ? err.message : String(err),
    });
    return undefined;
  }
}

export function registerScoreRoutes(router: Router<ScoreDeps>): void {
  router.register('POST', '/attempt/start', async (ctx: Ctx) => {
    const body = (ctx.body ?? {}) as Partial<AttemptStartRequest>;
    const date = requireDate(body.date);
    const attemptId = requireAttemptId(body.attemptId);
    const session = await getSession(ctx.ddb, ctx.config, ctx.cookies, ctx.now());
    const response: AttemptAckResponse = { ok: true };
    // Anonymous visitors persist attempts locally; the start is a no-op success.
    if (!session) return { status: 200, body: response };

    const nowMs = ctx.now();
    const item: AttemptItem = {
      identityId: session.userId,
      date,
      attemptId,
      startedAt: nowMs,
      moves: [],
      expiresAt: Math.floor(nowMs / 1000) + ANON_TTL_SECONDS,
    };
    // A re-start (new attemptId) replaces the previous attempt for the date.
    await ctx.ddb.send(new PutCommand({ TableName: ctx.config.tables.attempts, Item: item }));
    return { status: 200, body: response };
  });

  router.register('POST', '/attempt/moves', async (ctx: Ctx) => {
    const body = (ctx.body ?? {}) as Partial<AttemptMovesRequest>;
    const date = requireDate(body.date);
    const attemptId = requireAttemptId(body.attemptId);
    const moves = requireDirections(body.moves, 'moves');
    const session = await getSession(ctx.ddb, ctx.config, ctx.cookies, ctx.now());
    const response: AttemptAckResponse = { ok: true };
    if (!session) return { status: 200, body: response };

    try {
      await ctx.ddb.send(
        new UpdateCommand({
          TableName: ctx.config.tables.attempts,
          Key: { identityId: session.userId, date },
          UpdateExpression: 'SET moves = list_append(moves, :m)',
          ConditionExpression: 'attemptId = :aid',
          ExpressionAttributeValues: { ':m': moves, ':aid': attemptId },
        }),
      );
    } catch (err) {
      if (isConditionalCheckFailed(err)) {
        throw new ApiFailure(409, 'attempt-mismatch', 'no matching attempt for that date', false);
      }
      throw err;
    }
    return { status: 200, body: response };
  });

  router.register('POST', '/score/submit', async (ctx: Ctx) => {
    const body = (ctx.body ?? {}) as Partial<ScoreSubmitRequest>;
    const date = requireDate(body.date);
    const attemptId = requireAttemptId(body.attemptId);
    const directions = requireDirections(body.directions, 'directions');
    if (typeof body.clientElapsedMs !== 'number' || !Number.isFinite(body.clientElapsedMs) || body.clientElapsedMs < 0) {
      throw badRequest('clientElapsedMs must be a non-negative number');
    }
    const timeMs = Math.floor(body.clientElapsedMs);

    // 1 + 2. The session read and the bank read are independent; fetch them
    // concurrently. The day lookup's failure is deferred until after identity
    // resolution so client-visible error precedence is unchanged.
    const [session, dayOutcome] = await Promise.all([
      getSession(ctx.ddb, ctx.config, ctx.cookies, ctx.now()),
      loadDay(ctx, date).then(
        (day) => ({ ok: true as const, day }),
        (err: unknown) => ({ ok: false as const, err }),
      ),
    ]);

    // 1. Identity (KTD10): session first; a stale anonId beside it is ignored.
    let identityId: string;
    let anonymous: boolean;
    let mintedAnonId: string | undefined;
    if (session) {
      identityId = session.userId;
      anonymous = false;
    } else if (typeof body.anonId === 'string' && ANON_ID_PATTERN.test(body.anonId)) {
      // Claim contract (documented in claim/routes.ts): a live marker row means
      // the anonId is a consumed one-time credential — record the result under
      // the owning account (no TTL, no minted anonId), never the dead anonId.
      const markerRes = await ctx.ddb.send(
        new GetCommand({
          TableName: ctx.config.tables.results,
          Key: { identityId: body.anonId, date: CLAIM_MARKER_DATE },
        }),
      );
      const marker = liveItem(
        markerRes.Item as { claimedBy?: string; expiresAt?: number } | undefined,
        ctx.now(),
      );
      if (marker && typeof marker.claimedBy === 'string') {
        identityId = marker.claimedBy;
        anonymous = false;
      } else {
        identityId = body.anonId;
        anonymous = true;
      }
    } else {
      const limiter = ctx.mintLimiter ?? defaultMintLimiter;
      if (!limiter.tryTake(clientIp(ctx), ctx.now())) {
        throw new ApiFailure(429, 'rate-limited', 'too many new identities; retry later', true);
      }
      mintedAnonId = mintAnonId();
      identityId = mintedAnonId;
      anonymous = true;
    }

    // 2. The day's puzzle from the bank.
    if (!dayOutcome.ok) throw dayOutcome.err;
    const day = dayOutcome.day;

    // 3. Replay is the referee: illegal or incomplete routes record nothing,
    //    and the attempt row stays intact so the player can resume (AE5).
    const outcome = replay(day.level, directions);
    if (!outcome.legal) {
      throw new ApiFailure(422, 'illegal-route', 'move sequence is not legal for this level', false);
    }
    if (!outcome.complete) {
      throw new ApiFailure(422, 'incomplete-route', 'board is not fully mowed', false);
    }

    // 4. Release window.
    const late = isLate(date, ctx.now());

    // 6. Plausibility flag: implausibly fast play is marked, never rejected.
    const flagThreshold = ctx.config.flagMsPerMove ?? DEFAULT_FLAG_MS_PER_MOVE;
    const nowSec = Math.floor(ctx.now() / 1000);
    const row: ResultItem = {
      identityId,
      date,
      moves: outcome.moves,
      optimalMoves: day.optimalMoves,
      wasted: outcome.wasted,
      timeMs,
      late,
      flagged: outcome.moves > 0 && timeMs / outcome.moves < flagThreshold,
      attemptId,
      createdAt: nowSec,
      // Unclaimed anonymous rows expire (KTD10); account rows never carry TTL.
      ...(anonymous ? { expiresAt: nowSec + ANON_TTL_SECONDS } : {}),
      /* R1/R18: the winning move sequence, on account rows only. `directions`
       * is the array replay just refereed, so the stored route and the move
       * count beside it provably came from the same run — the guarantee the
       * device-local write at AttemptFlow.tsx:555 could only approximate.
       *
       * Keyed off the same `anonymous` flag as the TTL above, so the two
       * account/anonymous distinctions on this row can never disagree. Note a
       * caller presenting a CONSUMED anonId lands here with anonymous:false and
       * does store a route: that path already records the result itself to the
       * owning account, so the route grants nothing the result did not. */
      ...(anonymous ? {} : { route: directions }),
    };

    // 5. One official result per identity x date.
    try {
      await ctx.ddb.send(
        new PutCommand({
          TableName: ctx.config.tables.results,
          Item: row,
          ConditionExpression: 'attribute_not_exists(identityId)',
        }),
      );
    } catch (err) {
      if (!isConditionalCheckFailed(err)) throw err;
      // STRONGLY CONSISTENT on purpose. This read decides whether the existing
      // row is live (idempotent replay / 409) or expired (replace and re-bump).
      // An eventually-consistent read can miss a row written moments ago by a
      // CONCURRENT submit for the same identity+date — the very race that just
      // caused this conditional-check failure — and a stale "absent" answer
      // sends the loser down the replacement path, re-running bumpAggregate and
      // double-counting one human into the floor's denominator.
      const stored = await loadResult(ctx, identityId, date, {
        consistent: true,
        excludeRoute: true,
      });
      if (stored) {
        if (stored.attemptId === attemptId) {
          // Idempotent resubmission after a lost response: same score, no
          // second aggregate increment. Because there is no bump here, the
          // average comes from the READ path — the same one GET /result uses.
          //
          // NOTE that this shared path is exactly why the resubmission-equals-
          // GET-/result test is NOT the cross-path invariant it looks like:
          // both sides call readAllPlayersAverage, so it compares one
          // implementation with itself. The real two-implementation risk is the
          // ALL_NEW write path below versus this read; see the divergent-
          // counter test in score.test.ts.
          //
          // Independent reads, so concurrent (see GET /result).
          const [streak, average] = await Promise.all([
            currentStreak(ctx, identityId, stored.date),
            readAllPlayersAverage(ctx, stored.date, identityId),
          ]);
          return {
            status: 200,
            body: toSubmitResponse(stored, streak, mintedAnonId, average),
          };
        }
        throw new ApiFailure(409, 'already-played', 'a result is already recorded for that date', false);
      }
      // The stored row exists but is past its TTL: treat as absent and replace.
      //
      // GUARDED, not a bare Put. The consistent read above closes the common
      // race, but read-then-write is still not atomic: another submit can land
      // between them. The condition makes the write itself assert the expiry it
      // is premised on — replace only when the row is genuinely absent or
      // genuinely expired. A condition failure means someone else won, which is
      // exactly the already-played case, so it routes to 409 rather than
      // falling through to a second bumpAggregate.
      try {
        await ctx.ddb.send(
          new PutCommand({
            TableName: ctx.config.tables.results,
            Item: row,
            ConditionExpression: 'attribute_not_exists(identityId) OR expiresAt <= :nowSec',
            ExpressionAttributeValues: { ':nowSec': nowSec },
          }),
        );
      } catch (replaceErr) {
        if (!isConditionalCheckFailed(replaceErr)) throw replaceErr;
        throw new ApiFailure(
          409,
          'already-played',
          'a result is already recorded for that date',
          false,
        );
      }
    }

    // 7. Per-date aggregate (shape documented on bumpAggregate; U16 reads it).
    // Best-effort: the result row is already committed, so failing the whole
    // request here would 500 a recorded score AND permanently drop the
    // increment (the idempotent-resubmission path never re-bumps). The
    // aggregate is eventually consistent by design; log and move on.
    // The post-bump totals ride back on the same update (KTD7), so the
    // submitter's own just-recorded result is included in the figure they see
    // (R5) with no extra read. Undefined when the bump failed — in which case
    // the field is simply omitted, exactly as below the floor.
    let bumped: Record<string, unknown> | undefined;
    try {
      bumped = await bumpAggregate(ctx, row, anonymous);
    } catch (err) {
      ctx.log.warn('aggregate-bump-failed', {
        identityHash: hashId(identityId),
        error: err instanceof Error ? err.message : String(err),
      });
    }
    const average =
      bumped === undefined
        ? undefined
        : allPlayersAverage(
            num(bumped['onTimeCount']),
            num(bumped['onTimeDeviationSum']),
            row.date,
            ctx.config.allPlayersAverageStartDate,
          );

    ctx.log.info('score-recorded', { identityHash: hashId(identityId) });

    /* A run that finished BELOW the day's stated optimum. The stored number is
     * wrong and every later player that day is scored against it, so this is
     * the one submit-path event worth waking someone for: the metric filter in
     * infra/lib/jobs-stack.ts turns this term into an alarm, and the per-date
     * `belowOptimalCount` above puts it on the owner stats page.
     *
     * Both of those are summaries. The durable evidence is the result row,
     * which stores the player's moves and the optimum they were scored against
     * for as long as the result lives.
     *
     * NO identity field, deliberately, and not merely because none is needed:
     * the `score-recorded` line above emits an identityHash, and a date beside
     * one is the pairing lib/log.ts could previously make impossible. Keeping
     * this line to the date alone is what holds that line. */
    if (row.moves < row.optimalMoves) {
      ctx.log.warn('below-optimal-run', { date: row.date });
    }

    // 8. Post-result response: first reveal of optimalMoves, never the
    //    solution — plus the streak the share card consumes (U13).
    return {
      status: 200,
      body: toSubmitResponse(
        row,
        await currentStreak(ctx, identityId, row.date),
        mintedAnonId,
        average,
      ),
    };
  });

  /** U14 archive listing: every stored result for the identity, date
   * DESCENDING, via a paginated Query on the results table. Identity mirrors
   * GET /result (session first, else x-anon-id); no identity → empty list.
   * TTL-expired anonymous rows are filtered out (DynamoDB deletes lazily). */
  router.register('GET', '/results', async (ctx: Ctx) => {
    const identityId = await resolveIdentity(ctx);
    const body: ResultListEntry[] = [];
    if (identityId) {
      const nowMs = ctx.now();
      let startKey: Record<string, unknown> | undefined;
      do {
        const res = await ctx.ddb.send(
          new QueryCommand({
            TableName: ctx.config.tables.results,
            KeyConditionExpression: 'identityId = :id',
            ExpressionAttributeValues: { ':id': identityId },
            /* Ask for only the fields the loop below reads: the four listed
             * fields, `expiresAt` for liveItem's TTL check, and route
             * PRESENCE. Same reasoning as deriveStreak's projection
             * (stats/streak.ts) -- a result row carries the player's whole
             * move sequence, and without this every row on every page drags
             * one across the wire so the handler can compute one boolean.
             * That cost stopped being once-per-Archive-open when the recovery
             * flow started calling this on every Leaderboard mount.
             *
             * `route[0]` is presence WITHOUT payload: DynamoDB returns `route`
             * as a one-element list when the row has a route and omits the
             * attribute entirely when it does not, so `Array.isArray` below
             * still answers exactly the same question while one element
             * crosses the wire instead of the whole sequence.
             *
             * Bounds payload, deserialization and latency, NOT read capacity:
             * DynamoDB evaluates and bills the full item either way.
             *
             * `date` is a reserved word, so it travels aliased -- a bare token
             * throws ValidationException in production. */
            ProjectionExpression: '#date, moves, optimalMoves, late, expiresAt, route[0]',
            ExpressionAttributeNames: { '#date': 'date' },
            ScanIndexForward: false, // newest date first
            Limit: RESULTS_PAGE_SIZE,
            ...(startKey ? { ExclusiveStartKey: startKey } : {}),
          }),
        );
        for (const raw of (res.Items ?? []) as ResultItem[]) {
          const item = liveItem(raw, nowMs);
          if (!item) continue;
          if (!isPuzzleDate(item.date)) continue; // claim marker row: not a result
          body.push({
            date: item.date,
            moves: item.moves,
            optimalMoves: item.optimalMoves,
            late: item.late,
            // Beta rows are listed and tagged, never counted (KTD2/KTD3).
            beta: isBetaDate(item.date),
            /* PRESENCE ONLY, never the route itself (R19/KTD2). The route
             * needs GET /solution's two gates; this flag does not, and cannot
             * ride that route, because the client needs the answer for every
             * date at once and the Archive already calls fetchResults().
             *
             * It does not weaken R12: it derives solely from the requesting
             * identity's OWN row — already the only rows this list reads — so
             * it discloses nothing about another identity, about the board, or
             * about whether the date's route is revealed.
             *
             * Same presence rule as /solution's ownRoute (solution/routes.ts):
             * the two must agree, or a client skips a date on a flag the
             * reveal then contradicts. */
            hasRoute: Array.isArray(item.route),
          });
        }
        startKey = res.LastEvaluatedKey as Record<string, unknown> | undefined;
      } while (startKey);
    }
    return { status: 200, body };
  });

  router.register('GET', '/result', async (ctx: Ctx) => {
    const date = requireDate(ctx.query['date']);
    // Anonymous identity travels in the x-anon-id header (documented in the
    // contract); ignored when a session is present (KTD10).
    const identityId = await resolveIdentity(ctx);
    const stored = identityId
      ? await loadResult(ctx, identityId, date, { excludeRoute: true })
      : undefined;
    if (!stored) throw new ApiFailure(404, 'not-found', 'no result for that date', false);
    // U13: the recap screen reads the streak straight off this response —
    // except for beta results, which make no streak claim (KTD3).
    // Independent reads — the streak queries `results`, the average reads
    // `counters` — so they run concurrently. Awaiting them in sequence added a
    // whole round trip to every recap load; this handler already uses the same
    // Promise.all shape for its other independent reads.
    //
    // readAllPlayersAverage is guarded internally: this endpoint does not touch
    // the counters table today and must not gain a failure mode from it
    // (KTD6/F6). Promise.all is safe here only because of that — it rejects on
    // the first rejection, so an unguarded read would 500 the endpoint.
    const [streak, average] = await Promise.all([
      currentStreak(ctx, stored.identityId, stored.date),
      readAllPlayersAverage(ctx, stored.date, stored.identityId),
    ]);
    const response: ResultResponse = {
      date: stored.date,
      moves: stored.moves,
      optimalMoves: stored.optimalMoves,
      wasted: stored.wasted,
      timeMs: stored.timeMs,
      late: stored.late,
      beta: isBetaDate(stored.date),
      ...(streak !== undefined ? { streak } : {}),
      // Presence, not truthiness — a real 0 must survive (KTD5).
      ...(average !== undefined ? { allPlayersAverage: average } : {}),
    };
    return { status: 200, body: response };
  });

  /**
   * Route recovery (R5-R8, R17, R20 / KTD3): attach routes this identity's
   * device still holds to result rows the server already recorded.
   *
   * It lives in this module rather than a sibling because `requireDirections`,
   * `MAX_DIRECTIONS`, `loadResult` and `findDay` are all module-private — a
   * sibling would need four new exports or four duplicates, and a duplicated
   * direction validator is exactly the drift R20 exists to prevent.
   *
   * WHAT THE ACCEPTANCE TEST PROVES, AND WHAT IT DOES NOT. Replaying an offer
   * against the date's level proves it is a legal, complete solution of the
   * length already recorded. It does NOT prove authorship. Requiring the
   * WASTED count to match as well narrows the case where two distinct
   * identities share one browser and a signed-in player's row meets another
   * person's date-keyed local route; it does not close it, and pruning a route
   * attached that way is out of scope. See the plan's Risks section — do not
   * read this comment as a stronger claim than that.
   *
   * The recorded result is never touched (R8): the only write below sets
   * `route`, on a row that must already exist.
   */
  router.register('POST', '/routes', async (ctx: Ctx) => {
    // KTD9: a SESSION, not resolveIdentity. resolveIdentity honours a
    // client-supplied `x-anon-id`, so a forged header would attach routes to an
    // anonymous identity — the exact thing R18 forbids. Gate first, so a
    // caller without one never reaches the body at all.
    const session = await requireSession(ctx);
    const identityId = session.userId;
    const identityHash = hashId(identityId);

    /* R17, server half. `currentPuzzleDate` rather than a fresh notion of
     * "today" so the client's decision not to scan and the server's refusal to
     * accept are the same comparison against the same calendar. Before any
     * stored data is read: a closed window costs one session lookup. */
    if (!isRouteRecoveryOpen(currentPuzzleDate(ctx.now()))) {
      throw new ApiFailure(403, 'recovery-closed', 'the route recovery window has closed', false);
    }

    // R20. Validated in full before a single result row is read, so an
    // oversized or malformed payload cannot cost a stored lookup.
    const body = (ctx.body ?? {}) as Partial<RouteUploadRequest>;
    const raw = body.routes;
    if (!Array.isArray(raw)) throw badRequest('routes must be an array');
    if (raw.length > MAX_ROUTE_UPLOAD_ENTRIES) {
      // Tallied before the throw: an over-cap request is the one rejection the
      // per-request counts below would otherwise never see, and a client
      // truncating incorrectly is invisible without it (AE15).
      ctx.log.info('routes-uploaded', {
        identityHash,
        offered: raw.length,
        accepted: 0,
        skipped: 0,
        rejected: 0,
        over_cap: 1,
      });
      throw badRequest(`routes must hold at most ${MAX_ROUTE_UPLOAD_ENTRIES} entries`);
    }

    /* One entry per date, first occurrence winning. A repeated date does no
     * extra work (the second pass would find the route the first attached) but
     * would inflate `accepted`, and that count is the plan's only measure of
     * recovered volume. */
    const offers = new Map<string, RouteUploadEntry>();
    for (const item of raw) {
      const entry = (item ?? {}) as Partial<RouteUploadEntry>;
      const date = requireDate(entry.date);
      const directions = requireDirections(entry.directions, 'directions');
      if (!offers.has(date)) offers.set(date, { date, directions });
    }

    /* Per-date work in the shape of /claim's loop (claim/routes.ts:196-208),
     * with the one difference KTD3 names: this iterates CLIENT input, which is
     * why the cap above exists and /claim needs none.
     *
     * One date's outcome, and nothing else: the caller tallies, so this can run
     * alongside its siblings without any shared counter to race on. */
    const attach = async (offer: RouteUploadEntry): Promise<Outcome> => {
      /* Eventually consistent on purpose, unlike the submit path's
       * recovery read: nothing here depends on seeing a row written
       * milliseconds ago, and the conditional write below — not this read — is
       * what makes the attach atomic. `moves` and `wasted` never change after
       * the row is recorded (R8), so they cannot be read stale. */
      const row = await loadResult(ctx, identityId, offer.date);

      // No result for the date: nothing to attach to. Indistinguishable from
      // an accepted-zero in the response, by design.
      if (!row) return 'skipped';

      /* Already carries a route: it stands (R7). An offer IDENTICAL to what is
       * stored still counts as attached, so re-sending a payload this endpoint
       * already accepted returns the same number — the per-date idempotency
       * KTD4 asks for. A DIFFERENT stored route is a skip: the write below
       * would not overwrite it either, and counting it would claim a recovery
       * that did not happen. */
      if (row.route !== undefined) {
        return sameRoute(row.route, offer.directions) ? 'accepted' : 'skipped';
      }

      // The referee, unchanged and in the same direction as the submit path.
      // A date with no bank day cannot be judged, so it is rejected rather
      // than 404-ing the whole request.
      const day = await findDay(ctx, offer.date);
      if (!day) return 'rejected';
      const outcome = replay(day.level, offer.directions);
      if (
        !outcome.legal ||
        !outcome.complete ||
        outcome.moves !== row.moves ||
        outcome.wasted !== row.wasted
      ) {
        return 'rejected';
      }

      /* KTD4's conditional write, the `markClaimed` idiom
       * (claim/routes.ts:104-118). KTD4 asks for BOTH halves of the state this
       * write assumes, so the condition asserts both: `attribute_exists`
       * refuses a row that vanished since the read, and `attribute_not_exists`
       * refuses a row that gained a route since it.
       *
       * The second half is not redundant with `if_not_exists`. `if_not_exists`
       * makes the SET a silent no-op against a concurrent route, but the Update
       * still SUCCEEDS — which would count an `accepted` for a write that did
       * not happen, and claim a date now carrying somebody else's route. The
       * non-race branch above already calls that same state a skip; the
       * condition is what makes the racing branch agree with it. `if_not_exists`
       * stays as a second belt: even mis-conditioned, the write cannot overwrite.
       *
       * `route` is not a DynamoDB reserved word today, but it is aliased
       * anyway — the same defence `services/pipeline/src/assign.ts:90` applies
       * to `date`. An unaliased reserved name fails in production only; the
       * test fake does not enforce the list, so nothing here would catch it.
       *
       * SET touches `route` and nothing else: no upload path may modify a
       * recorded result (R8). */
      try {
        await ctx.ddb.send(
          new UpdateCommand({
            TableName: ctx.config.tables.results,
            Key: { identityId, date: offer.date },
            UpdateExpression: 'SET #route = if_not_exists(#route, :r)',
            ConditionExpression: 'attribute_exists(identityId) AND attribute_not_exists(#route)',
            ExpressionAttributeNames: { '#route': 'route' },
            ExpressionAttributeValues: { ':r': offer.directions },
          }),
        );
      } catch (err) {
        if (!isConditionalCheckFailed(err)) throw err;
        /* The row went away, or a route landed, between the read and the
         * write.
         *
         * `attached` counts the offered dates that CARRY the offered route
         * once the request finishes (see RouteUploadResponse) — an end state,
         * not a record of which request did the writing. So the losing side of
         * a two-tab race that landed the SAME route has to answer the way the
         * non-racing branch above answers it, or the documented per-date
         * idempotency silently holds only when nothing raced.
         *
         * CONSISTENT, because this read decides a count against a write that
         * just happened: an eventually-consistent replica can still be showing
         * the pre-race absence, which would report the opposite of the truth.
         * One extra read on the rare conditional-failure path — the submit
         * path already pays exactly this cost for exactly this reason. */
        const landed = await loadResult(ctx, identityId, offer.date, { consistent: true });
        if (!landed?.route) return 'skipped';
        return sameRoute(landed.route, offer.directions) ? 'accepted' : 'skipped';
      }
      return 'accepted';
    };

    /* Dates run in bounded-concurrency chunks, not strictly one at a time.
     *
     * Each date costs up to three sequential round trips (result read, bank
     * read, conditional write) and MAX_ROUTE_UPLOAD_ENTRIES is 150, so serially
     * that is up to ~450 round trips inside a Lambda whose timeout is 10s
     * (infra/lib/api-stack.ts). Above ~20ms per call the budget is gone and API
     * Gateway returns a bare 504 — and the tally below, the ONE signal that
     * would show saturation, sits after this work, so it is missing precisely
     * when it is needed. Chunking cuts the round-trip depth by ~20x.
     *
     * Safe because dates are independent: each reads and writes its own row,
     * every counter is derived after the fact from returned outcomes, and the
     * conditional write is already correct against a concurrent writer (that is
     * what it is for). Awaiting per chunk rather than firing all 150 at once
     * keeps the peak in-flight request count bounded. */
    let accepted = 0;
    let skipped = 0;
    let rejected = 0;
    const queue = [...offers.values()];
    for (let i = 0; i < queue.length; i += ROUTE_UPLOAD_CHUNK) {
      const outcomes = await Promise.all(queue.slice(i, i + ROUTE_UPLOAD_CHUNK).map(attach));
      for (const outcome of outcomes) {
        if (outcome === 'accepted') accepted += 1;
        else if (outcome === 'skipped') skipped += 1;
        else rejected += 1;
      }
    }

    /* Counts only, matching the `score-recorded` and `claimed` log shapes: an
     * identityHash and nothing else identifying. NO dates and NO route
     * content — the field allowlist in lib/log.ts enforces that, but the call
     * site should not be relying on it to. `offered` separates accept-rate
     * from arrival-rate; without it a small `accepted` cannot distinguish
     * saturation from devices that never arrived (plan Risks).
     *
     * `raw.length`, NOT `offers.size`: dates that ARRIVED, the same meaning the
     * over-cap branch above logs. The two branches summing different quantities
     * would break the one field the risk analysis leans on. The post-dedup
     * figure needs no field of its own — it is `accepted + skipped + rejected`,
     * and the gap from `offered` is exactly the duplicates collapsed. */
    ctx.log.info('routes-uploaded', {
      identityHash,
      offered: raw.length,
      accepted,
      skipped,
      rejected,
      over_cap: 0,
    });

    const response: RouteUploadResponse = { attached: accepted };
    return { status: 200, body: response };
  });
}

/** Whether two move sequences are the same route. Used only to recognise a
 * re-send of a route already stored (see POST /routes). */
function sameRoute(a: readonly Direction[], b: readonly Direction[]): boolean {
  return a.length === b.length && a.every((d, i) => d === b[i]);
}
