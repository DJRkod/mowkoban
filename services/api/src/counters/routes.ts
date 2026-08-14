/* First-party analytics counters (U17, KTD11) — demand signals without
 * surveillance.
 *
 *   POST /beacon       fire-and-forget signals: 'share-tap' | 'visit'
 *   GET  /owner/stats  owner-only 30-day series + flagged-result total
 *
 * Counters are date-keyed aggregate items in the counters table (same table
 * as U10's 'agg#<date>' rows, different counterId prefixes):
 *
 *   { counterId: 'share-tap#<YYYY-MM-DD>', count }   raw share-link landings
 *   { counterId: 'day2#<YYYY-MM-DD>',      count }   day-2 returns
 *   { counterId: 'day2mark#<date>#<hash>', expiresAt }  once-per-identity-per-
 *       day dedup marker; <hash> is hashId()'s 12-hex sha256 prefix, so no raw
 *       identifier is ever stored and no per-user browsing trail exists.
 *
 * Day-2 detection is SERVER-side, inside the 'visit' beacon: an identity whose
 * first-ever stored result is dated yesterday (UTC) counts once. The client
 * never claims a day-2 return itself.
 *
 * The owner gate reuses normal session auth: the session user's Google sub
 * must equal config.ownerSub (infra supplies OWNER_SUB from SSM Parameter
 * Store; unset means the endpoint 403s for everyone).
 */
import { GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  OWNER_STATS_WINDOW_DAYS,
  type BeaconRequest,
  type BeaconResponse,
  type OwnerStatsDay,
  type OwnerStatsResponse,
} from '@mowkoban/api-contract';
import { ApiFailure, type BaseDeps, type RequestContext, type Router } from '../lib/http';
import { hashId } from '../lib/log';
import { getSession, type DocClientLike } from '../auth/sessions';
import { createMintLimiter, type MintLimiter } from '../score/rateLimit';
import { liveItem } from '../score/ttl';
import { previousDate } from '../stats/streak';

export interface CounterDeps extends BaseDeps {
  ddb: DocClientLike;
  /** Injectable clock (epoch ms). */
  now: () => number;
  /** Per-IP beacon limiter (defaults to a light per-instance token bucket). */
  beaconLimiter?: MintLimiter;
}

type Ctx = RequestContext & CounterDeps;

/** Light per-IP throttle: bursts of 20, one token back every 3 seconds. */
const defaultBeaconLimiter = createMintLimiter({ capacity: 20, refillIntervalMs: 3_000 });

/** Dedup markers only need to outlive their day; expire them after two. */
const DAY2_MARKER_TTL_SECONDS = 2 * 24 * 60 * 60;

const ANON_ID = /^[0-9a-f]{32}$/;

/** UTC calendar date for an epoch-ms instant. */
function utcDate(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function clientIp(ctx: Ctx): string {
  return ctx.headers['x-forwarded-for']?.split(',')[0]?.trim() || 'unknown';
}

/** ADD-increment a plain { counterId, count } item. */
async function bumpCounter(ctx: Ctx, counterId: string): Promise<void> {
  await ctx.ddb.send(
    new UpdateCommand({
      TableName: ctx.config.tables.counters,
      Key: { counterId },
      UpdateExpression: 'ADD #c :one',
      ExpressionAttributeNames: { '#c': 'count' },
      ExpressionAttributeValues: { ':one': 1 },
    }),
  );
}

/**
 * Server-side day-2 detection for a 'visit': identity resolved exactly like
 * the score routes (session first, else a well-formed x-anon-id header; none
 * → no-op). The first-ever result is one ascending Query of Limit 1.
 */
async function recordVisit(ctx: Ctx, today: string): Promise<void> {
  const session = await getSession(ctx.ddb, ctx.config, ctx.cookies, ctx.now());
  const anonHeader = ctx.headers['x-anon-id'];
  const identityId =
    session?.userId ?? (anonHeader && ANON_ID.test(anonHeader) ? anonHeader : undefined);
  if (!identityId) return;

  const res = await ctx.ddb.send(
    new QueryCommand({
      TableName: ctx.config.tables.results,
      KeyConditionExpression: 'identityId = :id',
      ExpressionAttributeValues: { ':id': identityId },
      ScanIndexForward: true, // oldest date first
      Limit: 1,
    }),
  );
  const first = liveItem(
    (res.Items as { date: string; expiresAt?: number }[] | undefined)?.[0],
    ctx.now(),
  );
  if (!first || first.date !== previousDate(today)) return;

  // Once per identity per day: the marker stores only a 12-hex hash prefix.
  try {
    await ctx.ddb.send(
      new PutCommand({
        TableName: ctx.config.tables.counters,
        Item: {
          counterId: `day2mark#${today}#${hashId(identityId)}`,
          expiresAt: Math.floor(ctx.now() / 1000) + DAY2_MARKER_TTL_SECONDS,
        },
        ConditionExpression: 'attribute_not_exists(counterId)',
      }),
    );
  } catch (err) {
    if ((err as Error).name === 'ConditionalCheckFailedException') return; // already counted today
    throw err;
  }
  await bumpCounter(ctx, `day2#${today}`);
}

export function registerCounterRoutes(router: Router<CounterDeps>): void {
  router.register('POST', '/beacon', async (ctx: Ctx) => {
    const limiter = ctx.beaconLimiter ?? defaultBeaconLimiter;
    if (!limiter.tryTake(clientIp(ctx), ctx.now())) {
      throw new ApiFailure(429, 'rate-limited', 'too many beacons; retry later', true);
    }
    const body = (ctx.body ?? {}) as Partial<BeaconRequest>;
    const today = utcDate(ctx.now());
    if (body.kind === 'share-tap') {
      // No identity read, no identifiers stored: a raw daily tally.
      await bumpCounter(ctx, `share-tap#${today}`);
    } else if (body.kind === 'visit') {
      await recordVisit(ctx, today);
    } else {
      throw new ApiFailure(400, 'BAD_REQUEST', 'unknown beacon kind', false);
    }
    const response: BeaconResponse = { ok: true };
    return { status: 200, body: response };
  });

  router.register('GET', '/owner/stats', async (ctx: Ctx) => {
    const session = await getSession(ctx.ddb, ctx.config, ctx.cookies, ctx.now());
    if (!session) throw new ApiFailure(401, 'UNAUTHENTICATED', 'sign-in required', false);
    if (!ctx.config.ownerSub || session.userId !== ctx.config.ownerSub) {
      throw new ApiFailure(403, 'FORBIDDEN', 'owner only', false);
    }

    // The window's dates, oldest first, ending today (UTC).
    const dates: string[] = [];
    let d = utcDate(ctx.now());
    for (let i = 0; i < OWNER_STATS_WINDOW_DAYS; i++) {
      dates.unshift(d);
      d = previousDate(d);
    }

    const count = async (counterId: string, attr: string): Promise<number> => {
      const res = await ctx.ddb.send(
        new GetCommand({ TableName: ctx.config.tables.counters, Key: { counterId } }),
      );
      const value = (res.Item as Record<string, unknown> | undefined)?.[attr];
      return typeof value === 'number' ? value : 0;
    };

    let flaggedResults = 0;
    const days: OwnerStatsDay[] = [];
    for (const date of dates) {
      const [shareTaps, day2Returns, flagged] = await Promise.all([
        count(`share-tap#${date}`, 'count'),
        count(`day2#${date}`, 'count'),
        count(`agg#${date}`, 'flaggedCount'),
      ]);
      days.push({ date, shareTaps, day2Returns });
      flaggedResults += flagged;
    }

    const response: OwnerStatsResponse = { days, flaggedResults };
    return { status: 200, body: response };
  });
}
