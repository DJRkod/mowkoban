/* Streaks-and-stats routes (U13 / R15 / R16).
 *
 *   GET /streak?date=YYYY-MM-DD (optional)  -> { streak }
 *   GET /stats                              -> personal aggregates + streak
 *
 * Identity mirrors GET /result (KTD10): a live session wins; otherwise the
 * anonymous ID presented in the `x-anon-id` header. With no identity at all
 * both endpoints return their zero shape — a fresh visitor sees the
 * play-your-first-puzzle page, never an error.
 *
 * Cost note: /streak is O(streak length) via the shared derivation in
 * streak.ts. /stats is the ONE endpoint allowed to read the identity's full
 * history — a paginated Query over all of their result rows (bounded in
 * practice by one row per day since the account existed). Late (late:true)
 * and expired-anonymous rows are excluded from every aggregate.
 */
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { DISTRIBUTION_BUCKETS, type StatsResponse, type StreakResponse } from '@mowkoban/api-contract';
import { ApiFailure, type BaseDeps, type RequestContext, type Router } from '../lib/http';
import { getSession, type DocClientLike } from '../auth/sessions';
import { liveItem } from '../score/ttl';
import { isValidIsoDate } from '../score/window';
import { deriveStreak } from './streak';

export interface StatsDeps extends BaseDeps {
  ddb: DocClientLike;
  /** Injectable clock (epoch ms). */
  now: () => number;
}

type Ctx = RequestContext & StatsDeps;

const ANON_ID = /^[0-9a-f]{32}$/;

/** Result-row fields the stats aggregation reads. */
interface HistoryRow {
  date: string;
  moves: number;
  optimalMoves: number;
  late: boolean;
  expiresAt?: number;
}

/** Session first, x-anon-id header otherwise — exactly GET /result's rule. */
async function readIdentity(ctx: Ctx): Promise<string | undefined> {
  const session = await getSession(ctx.ddb, ctx.config, ctx.cookies, ctx.now());
  if (session) return session.userId;
  const anonHeader = ctx.headers['x-anon-id'];
  return anonHeader && ANON_ID.test(anonHeader) ? anonHeader : undefined;
}

/** Full official history: paginated Query (the documented full-read cost). */
async function loadOfficialHistory(ctx: Ctx, identityId: string): Promise<HistoryRow[]> {
  const rows: HistoryRow[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const res = await ctx.ddb.send(
      new QueryCommand({
        TableName: ctx.config.tables.results,
        KeyConditionExpression: 'identityId = :id',
        ExpressionAttributeValues: { ':id': identityId },
        ...(startKey !== undefined ? { ExclusiveStartKey: startKey } : {}),
      }),
    );
    for (const raw of (res.Items ?? []) as HistoryRow[]) {
      const item = liveItem(raw, ctx.now());
      if (item && !item.late) rows.push(item);
    }
    startKey = res.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (startKey !== undefined);
  return rows;
}

const ZERO_STATS: StatsResponse = {
  gamesPlayed: 0,
  averageOverOptimal: null,
  best: null,
  distribution: new Array<number>(DISTRIBUTION_BUCKETS).fill(0),
  streak: 0,
};

export function registerStatsRoutes(router: Router<StatsDeps>): void {
  router.register('GET', '/streak', async (ctx: Ctx) => {
    const asOf = ctx.query['date'];
    if (asOf !== undefined && !isValidIsoDate(asOf)) {
      throw new ApiFailure(400, 'BAD_REQUEST', 'date must be a valid YYYY-MM-DD', false);
    }
    const identityId = await readIdentity(ctx);
    const streak = identityId
      ? await deriveStreak(ctx.ddb, ctx.config.tables.results, identityId, ctx.now(), asOf)
      : 0;
    const response: StreakResponse = { streak };
    return { status: 200, body: response };
  });

  router.register('GET', '/stats', async (ctx: Ctx) => {
    const identityId = await readIdentity(ctx);
    if (!identityId) return { status: 200, body: ZERO_STATS };

    const history = await loadOfficialHistory(ctx, identityId);
    if (history.length === 0) return { status: 200, body: ZERO_STATS };

    const distribution = new Array<number>(DISTRIBUTION_BUCKETS).fill(0);
    let sum = 0;
    let best = Number.POSITIVE_INFINITY;
    for (const row of history) {
      const over = Math.max(0, row.moves - row.optimalMoves);
      sum += over;
      if (over < best) best = over;
      const bucket = Math.min(over, DISTRIBUTION_BUCKETS - 1);
      distribution[bucket] = (distribution[bucket] ?? 0) + 1;
    }
    const streak = await deriveStreak(ctx.ddb, ctx.config.tables.results, identityId, ctx.now());
    const response: StatsResponse = {
      gamesPlayed: history.length,
      averageOverOptimal: sum / history.length,
      best,
      distribution,
      streak,
    };
    return { status: 200, body: response };
  });
}
