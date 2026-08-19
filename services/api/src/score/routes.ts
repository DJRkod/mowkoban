/* Scoring routes (U10) — the server as referee (KTD7/KTD10/KTD16).
 *
 *   POST /attempt/start  persist a signed-in attempt start (anonymous: no-op)
 *   POST /attempt/moves  batch-append moves to the persisted attempt
 *   POST /score/submit   replay, window check, one official result, aggregate
 *   GET  /result         the identity's stored result for a date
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
import { ANON_ID_PATTERN, isBetaDate } from '@mowkoban/api-contract';
import type {
  AttemptAckResponse,
  AttemptMovesRequest,
  AttemptStartRequest,
  ResultListEntry,
  ResultResponse,
  ScoreSubmitRequest,
  ScoreSubmitResponse,
} from '@mowkoban/api-contract';
import { replay, type Direction, type Level } from '@mowkoban/game-core';
import { ApiFailure, clientIp, isConditionalCheckFailed, type BaseDeps, type RequestContext, type Router } from '../lib/http';
import { hashId } from '../lib/log';
import { getSession, resolveIdentity, type DocClientLike } from '../auth/sessions';
import { CLAIM_MARKER_DATE } from '../claim/routes';
import { deriveStreak } from '../stats/streak';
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
}

interface AttemptItem {
  identityId: string;
  date: string;
  attemptId: string;
  startedAt: number; // epoch ms (compared against the KTD7 window)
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

async function loadDay(ctx: Ctx, date: string): Promise<DayItem> {
  const res = await ctx.ddb.send(
    new GetCommand({ TableName: ctx.config.tables.bank, Key: { date } }),
  );
  const item = res.Item as DayItem | undefined;
  if (!item || item.kind !== 'day') {
    throw new ApiFailure(404, 'unknown-date', 'no puzzle for that date', false);
  }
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
): Promise<ResultItem | undefined> {
  const res = await ctx.ddb.send(
    new GetCommand({ TableName: ctx.config.tables.results, Key: { identityId, date } }),
  );
  return liveItem(res.Item as ResultItem | undefined, ctx.now());
}

/**
 * Lateness: official (late:false) when the submission arrives while the date is
 * the current puzzle, or within the skew grace after its window closed.
 *
 * Identity-independent by design. The previous rule kept a signed-in player
 * official for 24h past window close when a server-persisted attempt start fell
 * inside the window; that existed to protect stragglers inside the ~26-hour
 * local-date window and gave anonymous players strictly worse treatment. With
 * the window collapsed to a single release instant and the date's route public
 * the moment it closes, there is no honest way to keep an official path open
 * past the boundary, so the exception is gone and everyone gets the same rule.
 */
function isLate(date: string, nowMs: number): boolean {
  return isLateSubmission(date, nowMs);
}

function toSubmitResponse(row: ResultItem, streak: number | undefined, mintedAnonId?: string): ScoreSubmitResponse {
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
 *     flaggedCount:  results with the plausibility flag set }
 * Written with a plain ADD update, so it is eventually consistent with the
 * results table (a crash between the two writes loses at most one increment).
 */
async function bumpAggregate(ctx: Ctx, row: ResultItem, anonymous: boolean): Promise<void> {
  await ctx.ddb.send(
    new UpdateCommand({
      TableName: ctx.config.tables.counters,
      Key: { counterId: aggCounterId(row.date) },
      UpdateExpression:
        'ADD resultCount :one, deviationSum :dev, anonCount :anon, signedInCount :signed, flaggedCount :flag',
      ExpressionAttributeValues: {
        ':one': 1,
        ':dev': row.moves - row.optimalMoves,
        ':anon': anonymous ? 1 : 0,
        ':signed': anonymous ? 0 : 1,
        ':flag': row.flagged ? 1 : 0,
      },
    }),
  );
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
      const stored = await loadResult(ctx, identityId, date);
      if (stored) {
        if (stored.attemptId === attemptId) {
          // Idempotent resubmission after a lost response: same score, no
          // second aggregate increment.
          return {
            status: 200,
            body: toSubmitResponse(stored, await currentStreak(ctx, identityId, stored.date), mintedAnonId),
          };
        }
        throw new ApiFailure(409, 'already-played', 'a result is already recorded for that date', false);
      }
      // The stored row exists but is past its TTL: treat as absent and replace.
      await ctx.ddb.send(new PutCommand({ TableName: ctx.config.tables.results, Item: row }));
    }

    // 7. Per-date aggregate (shape documented on bumpAggregate; U16 reads it).
    // Best-effort: the result row is already committed, so failing the whole
    // request here would 500 a recorded score AND permanently drop the
    // increment (the idempotent-resubmission path never re-bumps). The
    // aggregate is eventually consistent by design; log and move on.
    try {
      await bumpAggregate(ctx, row, anonymous);
    } catch (err) {
      ctx.log.warn('aggregate-bump-failed', {
        identityHash: hashId(identityId),
        error: err instanceof Error ? err.message : String(err),
      });
    }

    ctx.log.info('score-recorded', { identityHash: hashId(identityId) });

    // 8. Post-result response: first reveal of optimalMoves, never the
    //    solution — plus the streak the share card consumes (U13).
    return {
      status: 200,
      body: toSubmitResponse(row, await currentStreak(ctx, identityId, row.date), mintedAnonId),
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
    const stored = identityId ? await loadResult(ctx, identityId, date) : undefined;
    if (!stored) throw new ApiFailure(404, 'not-found', 'no result for that date', false);
    // U13: the recap screen reads the streak straight off this response —
    // except for beta results, which make no streak claim (KTD3).
    const streak = await currentStreak(ctx, stored.identityId, stored.date);
    const response: ResultResponse = {
      date: stored.date,
      moves: stored.moves,
      optimalMoves: stored.optimalMoves,
      wasted: stored.wasted,
      timeMs: stored.timeMs,
      late: stored.late,
      beta: isBetaDate(stored.date),
      ...(streak !== undefined ? { streak } : {}),
    };
    return { status: 200, body: response };
  });
}
