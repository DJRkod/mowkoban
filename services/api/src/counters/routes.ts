/* First-party analytics counters (U17, KTD11) — demand signals without
 * surveillance.
 *
 *   POST /beacon       fire-and-forget signals: 'share-tap' |
 *                      'archive-standings-open' | 'visit'
 *   GET  /owner/stats  owner-only 30-day series + flagged-result total
 *
 * Counters are date-keyed aggregate items in the counters table (same table
 * as U10's 'agg#<date>' rows, different counterId prefixes):
 *
 *   { counterId: 'share-tap#<YYYY-MM-DD>', count }   raw share-link landings
 *   { counterId: 'archive-standings-open#<YYYY-MM-DD>', count }
 *       archived-leaderboard panel opens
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
  type BeaconKind,
  type BeaconRequest,
  type BeaconResponse,
  type OwnerStatsDay,
  type OwnerStatsResponse,
} from '@mowkoban/api-contract';
import { ApiFailure, clientIp, isConditionalCheckFailed, type BaseDeps, type RequestContext, type Router } from '../lib/http';
import { hashId } from '../lib/log';
import { requireSession, resolveIdentity, type DocClientLike } from '../auth/sessions';
import { createMintLimiter, type MintLimiter } from '../score/rateLimit';
import { aggCounterId } from '../score/routes';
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

/** UTC calendar date for an epoch-ms instant. */
function utcDate(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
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
  const identityId = await resolveIdentity(ctx);
  if (!identityId) return;

  const res = await ctx.ddb.send(
    new QueryCommand({
      TableName: ctx.config.tables.results,
      KeyConditionExpression: 'identityId = :id',
      ExpressionAttributeValues: { ':id': identityId },
      /* The two fields the walk below reads, and not the player's own route.
       *
       * This asks one question -- "was this identity's first result yesterday"
       * -- and the row it lands on is the OLDEST one the identity holds, which
       * is exactly the row route recovery backfills a move sequence onto. So
       * an unprojected read here gets heavier precisely as recovery succeeds.
       *
       * Every other reader of this table is projected (stats/streak.ts,
       * stats/routes.ts, GET /results, score/boardResult.ts, loadResult's
       * excludeRoute, holdsLiveResult); this one sat outside that sweep
       * because the beacon is not part of the recap path anyone was looking at.
       *
       * Payload and deserialization only -- DynamoDB still evaluates and bills
       * the whole item. `date` is a reserved word, so it travels aliased. */
      ProjectionExpression: '#date, expiresAt',
      ExpressionAttributeNames: { '#date': 'date' },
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
    if (isConditionalCheckFailed(err)) return; // already counted today
    throw err;
  }
  await bumpCounter(ctx, `day2#${today}`);
}

/* Beacon kinds the server records as a plain daily total, with no identity
 * read and no dedup marker. `visit` is deliberately NOT here: it is the one
 * kind the server draws a conclusion from (day-2 detection), which needs the
 * identity and a marker row. */
const RAW_TALLY_KINDS: readonly BeaconKind[] = ['share-tap', 'archive-standings-open'];

export function registerCounterRoutes(router: Router<CounterDeps>): void {
  router.register('POST', '/beacon', async (ctx: Ctx) => {
    const body = (ctx.body ?? {}) as Partial<BeaconRequest>;
    const today = utcDate(ctx.now());
    const limiter = ctx.beaconLimiter ?? defaultBeaconLimiter;
    /* Keyed per KIND, not per IP alone. The bucket was sized for one `visit` a
     * boot plus the occasional share tap; archive panel opens are per-row and
     * can be a dozen in a sitting, so one shared bucket would let them starve
     * `visit` — and behind NAT, starve it for everyone on that address. Every
     * beacon failure is swallowed client-side, so the symptom would have been a
     * quietly under-counted signal rather than an error anyone reported.
     *
     * Reading `body` first costs one cast; the throttle still runs before any
     * table write. An unrecognised kind gets its own bucket, then 400s. */
    if (!limiter.tryTake(`${String(body.kind)}:${clientIp(ctx)}`, ctx.now())) {
      throw new ApiFailure(429, 'rate-limited', 'too many beacons; retry later', true);
    }
    if (body.kind !== undefined && RAW_TALLY_KINDS.includes(body.kind)) {
      /* Membership, not a branch each: these kinds are identical in every way
       * that matters — no identity read, no identifiers stored, a raw daily
       * tally keyed on the kind itself. The question each answers is "did this
       * happen at all, and how often today", which a total answers without
       * knowing who did it or to which day. A fourth such kind should be a
       * one-word edit here, not a fourth copy of the same three lines.
       *
       * The interpolation is safe because membership is checked first, so
       * `body.kind` can only be one of the literals above. */
      await bumpCounter(ctx, `${body.kind}#${today}`);
    } else if (body.kind === 'visit') {
      await recordVisit(ctx, today);
    } else {
      throw new ApiFailure(400, 'BAD_REQUEST', 'unknown beacon kind', false);
    }
    const response: BeaconResponse = { ok: true };
    return { status: 200, body: response };
  });

  router.register('GET', '/owner/stats', async (ctx: Ctx) => {
    const session = await requireSession(ctx);
    if (!ctx.config.ownerSubs.includes(session.userId)) {
      // Self-service grant path: the 403 tells a signed-in visitor their own
      // Google sub (their identifier, nothing about anyone else), so adding
      // them is "append this value to the OWNER_SUB allowlist" — no email
      // lookup exists because no email is ever stored.
      throw new ApiFailure(
        403,
        'FORBIDDEN',
        `owner only. Your Google sub is ${session.userId} — to grant this account access, append it (comma-separated) to the OWNER_SUB allowlist (SSM /mowkoban/owner-sub) and redeploy the API stack.`,
        false,
      );
    }

    // The window's dates, oldest first, ending today (UTC).
    const dates: string[] = [];
    let d = utcDate(ctx.now());
    for (let i = 0; i < OWNER_STATS_WINDOW_DAYS; i++) {
      dates.unshift(d);
      d = previousDate(d);
    }

    const getItem = async (counterId: string): Promise<Record<string, unknown>> => {
      const res = await ctx.ddb.send(
        new GetCommand({ TableName: ctx.config.tables.counters, Key: { counterId } }),
      );
      return (res.Item as Record<string, unknown> | undefined) ?? {};
    };
    const num = (item: Record<string, unknown>, attr: string): number => {
      const value = item[attr];
      return typeof value === 'number' ? value : 0;
    };

    let flaggedResults = 0;
    const days: OwnerStatsDay[] = [];
    for (const date of dates) {
      const [shareTap, day2, archiveOpen, agg] = await Promise.all([
        getItem(`share-tap#${date}`),
        getItem(`day2#${date}`),
        getItem(`archive-standings-open#${date}`),
        getItem(aggCounterId(date)),
      ]);
      const plays = num(agg, 'resultCount');
      days.push({
        date,
        shareTaps: num(shareTap, 'count'),
        day2Returns: num(day2, 'count'),
        // 0 rather than omitted on a day nobody opened one: a missing item is
        // "no opens", and the reader has to be able to tell that from a gap.
        archiveStandingsOpens: num(archiveOpen, 'count'),
        plays,
        signedInPlays: num(agg, 'signedInCount'),
        belowOptimalRuns: num(agg, 'belowOptimalCount'),
        ...(plays > 0
          ? { avgOverOptimal: Math.round((num(agg, 'deviationSum') / plays) * 100) / 100 }
          : {}),
      });
      flaggedResults += num(agg, 'flaggedCount');
    }

    const response: OwnerStatsResponse = { days, flaggedResults };
    // Content negotiation: a browser visit gets the readable page, tools and
    // the JSON contract are untouched (no Accept: text/html -> JSON).
    if ((ctx.headers['accept'] ?? '').includes('text/html')) {
      return {
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: renderOwnerStatsHtml(response),
      };
    }
    return { status: 200, body: response };
  });
}

/**
 * Owner stats as a small static HTML page. Styling comes from the site
 * origin's /owner-stats.css — the CloudFront CSP (style-src 'self' ...)
 * applies to /api/* responses too, so inline <style> would be blocked.
 * All interpolated values are server-derived dates and numbers; nothing
 * user-controlled is embedded.
 */
export function renderOwnerStatsHtml(stats: OwnerStatsResponse): string {
  const newestFirst = [...stats.days].reverse();
  const total = (pick: (d: OwnerStatsDay) => number): number =>
    stats.days.reduce((sum, d) => sum + pick(d), 0);
  const rows = newestFirst
    .map(
      (d) => `<tr>
  <td>${d.date}</td>
  <td>${d.plays}</td>
  <td>${d.signedInPlays}</td>
  <td>${d.avgOverOptimal === undefined ? '—' : `${d.avgOverOptimal < 0 ? '' : '+'}${d.avgOverOptimal}`}</td>
  <td>${d.belowOptimalRuns === 0 ? '—' : `<strong>${d.belowOptimalRuns}</strong>`}</td>
  <td>${d.day2Returns}</td>
  <td>${d.shareTaps}</td>
  <td>${d.archiveStandingsOpens}</td>
</tr>`,
    )
    .join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Mowkoban — owner stats</title>
<link rel="stylesheet" href="/owner-stats.css">
</head>
<body>
<h1>Mowkoban owner stats</h1>
<p>Last ${stats.days.length} days (UTC), newest first.
Totals: <strong>${total((d) => d.plays)}</strong> plays
(${total((d) => d.signedInPlays)} signed-in),
<strong>${total((d) => d.day2Returns)}</strong> day-2 returns,
<strong>${total((d) => d.shareTaps)}</strong> share taps,
<strong>${total((d) => d.archiveStandingsOpens)}</strong> archive standings opens,
<strong>${stats.flaggedResults}</strong> flagged results,
<strong>${total((d) => d.belowOptimalRuns)}</strong> runs below a stated optimum.</p>
<p>A run below a stated optimum means that date's stored best is wrong and
everyone who played it afterwards was scored against a number no route needs.
Any figure above zero is a board to correct, not a statistic to watch.</p>
<table>
<thead><tr><th>Date</th><th>Plays</th><th>Signed-in</th><th>Avg over optimal</th><th>Below optimum</th><th>Day-2 returns</th><th>Share taps</th><th>Archive opens</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
<p class="foot">JSON: same URL with <code>Accept: application/json</code> (or any non-browser client).</p>
</body>
</html>`;
}
