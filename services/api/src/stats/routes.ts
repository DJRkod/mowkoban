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
 * practice by one row per day since the account existed). Late (late:true),
 * Open Beta (isOfficial in streak.ts), and expired-anonymous rows are
 * excluded from every aggregate.
 */
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { DISTRIBUTION_BUCKETS, type StatsResponse, type StreakResponse } from '@mowkoban/api-contract';
import { type BaseDeps, type RequestContext, type Router } from '../lib/http';
import { resolveIdentity, type DocClientLike } from '../auth/sessions';
import { liveItem } from '../score/ttl';
import { isPuzzleDate, requireDate } from '../score/window';
import { deriveStreak, isOfficial } from './streak';

export interface StatsDeps extends BaseDeps {
  ddb: DocClientLike;
  /** Injectable clock (epoch ms). */
  now: () => number;
}

type Ctx = RequestContext & StatsDeps;

/** Result-row fields the stats aggregation reads. */
interface HistoryRow {
  date: string;
  moves: number;
  optimalMoves: number;
  late: boolean;
  expiresAt?: number;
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
        /* Ask for only the five fields HistoryRow declares, for the same
         * reason deriveStreak does (stats/streak.ts) — a result row also
         * carries the player's own route, and this is the HEAVIEST reader of
         * the results table: it pages the identity's entire official history
         * rather than stopping at the first gap.
         *
         * Payload, deserialization and latency only. DynamoDB evaluates and
         * bills the whole item either way.
         *
         * `date` is a reserved word, so it travels aliased. */
        ProjectionExpression: '#date, moves, optimalMoves, late, expiresAt',
        ExpressionAttributeNames: { '#date': 'date' },
        ...(startKey !== undefined ? { ExclusiveStartKey: startKey } : {}),
      }),
    );
    for (const raw of (res.Items ?? []) as HistoryRow[]) {
      const item = liveItem(raw, ctx.now());
      if (item && isOfficial(item) && isPuzzleDate(item.date)) rows.push(item);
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
    if (asOf !== undefined) requireDate(asOf);
    const identityId = await resolveIdentity(ctx);
    const streak = identityId
      ? await deriveStreak(ctx.ddb, ctx.config.tables.results, identityId, ctx.now(), asOf)
      : 0;
    const response: StreakResponse = { streak };
    return { status: 200, body: response };
  });

  router.register('GET', '/stats', async (ctx: Ctx) => {
    const identityId = await resolveIdentity(ctx);
    if (!identityId) return { status: 200, body: ZERO_STATS };

    // The full history and the streak are independent derivations.
    const [history, streak] = await Promise.all([
      loadOfficialHistory(ctx, identityId),
      deriveStreak(ctx.ddb, ctx.config.tables.results, identityId, ctx.now()),
    ]);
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
