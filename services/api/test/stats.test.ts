/* U13 streaks-and-stats tests: written before implementation (red-first).
 *
 * Streak = consecutive puzzle dates (date-string arithmetic, UTC/date-only)
 * ending at the identity's most recent official (late:false) result, derived
 * on read from the results table in descending date order, stopping at the
 * first gap — O(streak length), never a full history read.
 *
 * DynamoDB is the in-memory fake in test/fakes/ddb.ts, extended with honest
 * Query pagination semantics (ScanIndexForward, Limit, ExclusiveStartKey).
 */
import { describe, expect, it } from 'vitest';
import { API_PREFIX } from '@mowkoban/api-contract';
import { generateLevel } from '@mowkoban/game-core/generate';
import type { Direction } from '@mowkoban/game-core';
import { FakeDdb } from './fakes/ddb';
import { createApp, type App } from '../src/app';
import type { ApiConfig } from '../src/lib/config';
import type { ApiEventV2 } from '../src/lib/http';
import type { GoogleVerifier } from '../src/auth/google';
import { InvalidCredentialError } from '../src/auth/google';
import { createLogger } from '../src/lib/log';
import { deriveStreak, previousDate, STREAK_PAGE_SIZE } from '../src/stats/streak';

const SITE_ORIGIN = 'https://mowkoban.test';

/** 12:00Z on the fixture "today" (matches score.test.ts conventions). */
const NOW = Date.parse('2026-09-14T12:00:00Z');
const TODAY = '2026-09-14';

/** A ProjectionExpression as the exact attribute set it asks for.
 *
 * Projections are asserted as SETS rather than with `toContain`, because
 * substring matching cannot tell a term from a sibling that contains it:
 * `toContain('moves')` is satisfied by `optimalMoves`, so that form survives
 * deleting the very field it names. Same helper shape as leaderboard.test.ts.
 */
const attrsOf = (projection: string): string[] =>
  projection
    .split(',')
    .map((token) => token.trim())
    .sort();

const config: ApiConfig = {
  googleClientId: 'test-client-id.apps.googleusercontent.com',
  siteOrigins: [SITE_ORIGIN],
  ownerSubs: [],
  tables: {
    users: 'users',
    sessions: 'sessions',
    results: 'results',
    attempts: 'attempts',
    friends: 'friends',
    bank: 'bank',
    counters: 'counters',
  },
};

const gen = generateLevel(5, 5, 0.85, 0, { seed: 1234 });
const SOLUTION: Direction[] = gen.solution.directions;

const stubVerifier: GoogleVerifier = {
  async verify(credential: string) {
    const parts = credential.split(':');
    if (parts[0] !== 'ok' || !parts[1]) throw new InvalidCredentialError('bad credential');
    return { sub: parts[1], name: parts[2] || undefined };
  },
};

interface Harness {
  ddb: FakeDdb;
  app: App;
  clock: { now: number };
}

function makeHarness(): Harness {
  const ddb = new FakeDdb();
  ddb.addTable('users', { pk: 'userId' });
  ddb.addTable('sessions', { pk: 'sessionId', indexes: [{ name: 'byUserId', pk: 'userId' }] });
  ddb.addTable('results', { pk: 'identityId', sk: 'date' });
  ddb.addTable('attempts', { pk: 'identityId', sk: 'date' });
  ddb.addTable('friends', { pk: 'userId', sk: 'friendId' });
  ddb.addTable('bank', { pk: 'date' });
  ddb.addTable('counters', { pk: 'counterId' });
  ddb.seed('bank', {
    date: TODAY,
    kind: 'day',
    level: gen.level,
    optimalMoves: gen.optimalMoves,
  });
  const clock = { now: NOW };
  const app = createApp({
    config,
    ddb,
    verifier: stubVerifier,
    log: createLogger({ write: () => {} }),
    now: () => clock.now,
  });
  return { ddb, app, clock };
}

const ANON = 'a'.repeat(32);

/** Seed one result row shaped like score/routes.ts writes it. */
function seedResult(
  ddb: FakeDdb,
  identityId: string,
  date: string,
  overrides: Record<string, unknown> = {},
): void {
  ddb.seed('results', {
    identityId,
    date,
    moves: 12,
    optimalMoves: 10,
    wasted: 2,
    timeMs: 60_000,
    late: false,
    flagged: false,
    attemptId: `attempt-${date}`,
    createdAt: Math.floor(NOW / 1000),
    ...overrides,
  });
}

interface CallOpts {
  body?: unknown;
  origin?: string | null;
  cookie?: string | undefined;
  headers?: Record<string, string>;
  query?: Record<string, string>;
}

function event(method: string, path: string, opts: CallOpts = {}): ApiEventV2 {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.origin !== null) headers['origin'] = opts.origin ?? SITE_ORIGIN;
  return {
    requestContext: { http: { method, path: `${API_PREFIX}${path}` } },
    headers,
    cookies: opts.cookie ? [opts.cookie] : [],
    ...(opts.query ? { queryStringParameters: opts.query } : {}),
    ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
  };
}

async function call(app: App, method: string, path: string, opts: CallOpts = {}) {
  const res = await app(event(method, path, opts));
  return {
    status: res.statusCode,
    cookies: res.cookies ?? [],
    body: res.body ? JSON.parse(res.body) : undefined,
  };
}

async function signIn(h: Harness, credential = 'ok:sub-1:Mo Ward') {
  const res = await call(h.app, 'POST', '/auth/google', { body: { credential } });
  return res.cookies.find((c: string) => c.startsWith('__Host-session='))?.split(';')[0];
}

describe('previousDate', () => {
  it('does date-only UTC arithmetic across month and year boundaries', () => {
    expect(previousDate('2026-09-14')).toBe('2026-09-13');
    expect(previousDate('2026-09-01')).toBe('2026-08-31');
    expect(previousDate('2026-01-01')).toBe('2025-12-31');
    expect(previousDate('2024-03-01')).toBe('2024-02-29'); // leap year
  });
});

describe('streak derivation', () => {
  it('counts a 23:50/00:10-style adjacent pair as two consecutive dates (AE3)', async () => {
    const h = makeHarness();
    // Finished 2026-09-12 at 23:50 local, then 2026-09-13 at 00:10 local:
    // the server only ever sees the two consecutive puzzle dates.
    seedResult(h.ddb, ANON, '2026-09-12', { createdAt: Math.floor(Date.parse('2026-09-13T03:50:00Z') / 1000) });
    seedResult(h.ddb, ANON, '2026-09-13', { createdAt: Math.floor(Date.parse('2026-09-13T04:10:00Z') / 1000) });
    expect(await deriveStreak(h.ddb, 'results', ANON, NOW)).toBe(2);
  });

  it('is alive without today being played: counts back from the newest official date', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, '2026-09-10');
    seedResult(h.ddb, ANON, '2026-09-11');
    // Today (2026-09-14) unplayed: streak 2 means 2 consecutive dates ending 08-11.
    expect(await deriveStreak(h.ddb, 'results', ANON, NOW)).toBe(2);
  });

  it('breaks at a missed date', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, '2026-09-10');
    seedResult(h.ddb, ANON, '2026-09-11');
    // 2026-09-12 missed.
    seedResult(h.ddb, ANON, '2026-09-13');
    seedResult(h.ddb, ANON, '2026-09-14');
    expect(await deriveStreak(h.ddb, 'results', ANON, NOW)).toBe(2);
  });

  it('a late result on an intervening date neither heals nor extends the streak (AE6)', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, '2026-09-11');
    seedResult(h.ddb, ANON, '2026-09-12');
    seedResult(h.ddb, ANON, '2026-09-13', { late: true }); // archive make-up play
    seedResult(h.ddb, ANON, '2026-09-14');
    expect(await deriveStreak(h.ddb, 'results', ANON, NOW)).toBe(1);
  });

  it('a late result NEWER than the last official one does not move the anchor', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, '2026-09-09');
    seedResult(h.ddb, ANON, '2026-09-10');
    seedResult(h.ddb, ANON, '2026-09-13', { late: true });
    expect(await deriveStreak(h.ddb, 'results', ANON, NOW)).toBe(2);
  });

  it('treats an expired anonymous row as absent', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, '2026-09-13');
    seedResult(h.ddb, ANON, '2026-09-14', { expiresAt: Math.floor(NOW / 1000) - 1 });
    expect(await deriveStreak(h.ddb, 'results', ANON, NOW)).toBe(1);
  });

  it('returns 0 for an empty history', async () => {
    const h = makeHarness();
    expect(await deriveStreak(h.ddb, 'results', ANON, NOW)).toBe(0);
  });

  it('queries descending and stops at the first gap: O(streak), not O(history)', async () => {
    const h = makeHarness();
    // 300 consecutive official dates ending 2025-12-31 (a long history)...
    let date = '2025-12-31';
    for (let i = 0; i < 300; i++) {
      seedResult(h.ddb, ANON, date);
      date = previousDate(date);
    }
    // ...then a gap, then a 3-day current streak ending 2026-09-14.
    seedResult(h.ddb, ANON, '2026-09-12');
    seedResult(h.ddb, ANON, '2026-09-13');
    seedResult(h.ddb, ANON, '2026-09-14');

    const queries: { limit: number | undefined; returned: number; forward: unknown }[] = [];
    h.ddb.onQuery((table, input, returned) => {
      if (table === 'results') {
        queries.push({
          limit: input.Limit as number | undefined,
          returned,
          forward: input.ScanIndexForward,
        });
      }
    });
    expect(await deriveStreak(h.ddb, 'results', ANON, NOW)).toBe(3);
    expect(queries).toHaveLength(1); // one page sufficed; never a full read
    expect(queries[0]!.forward).toBe(false); // descending
    expect(queries[0]!.limit).toBe(STREAK_PAGE_SIZE);
    expect(queries[0]!.returned).toBeLessThanOrEqual(STREAK_PAGE_SIZE); // ~streak-length examined, not 303
  });

  /* The derivation reads three fields and is about to share a row with a stored
   * route, so it must ask for only those three. Asserted on the query INPUT,
   * not on returned item shape: what matters is what goes over the wire.
   *
   * `date` is a DynamoDB reserved word. A bare token in a ProjectionExpression
   * throws ValidationException in production on every path that derives a
   * streak -- the submit response, GET /result, /streak and /stats -- so the
   * alias is asserted separately from the field list. */
  it('projects to the three fields it reads, with the reserved word aliased', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, '2026-09-14');

    const inputs: Record<string, unknown>[] = [];
    h.ddb.onQuery((table, input) => {
      if (table === 'results') inputs.push(input);
    });
    await deriveStreak(h.ddb, 'results', ANON, NOW);

    expect(inputs).toHaveLength(1);
    const input = inputs[0]!;
    expect(input.ExpressionAttributeNames).toMatchObject({ '#date': 'date' });
    const projection = String(input.ProjectionExpression);
    expect(attrsOf(projection)).toEqual(['#date', 'expiresAt', 'late']);
    // The alias exists to keep the bare reserved word off the wire.
    expect(projection).not.toMatch(/(^|[\s,])date([\s,]|$)/);
  });

  it('skips the claim marker row (date "meta" sorts after every YYYY-MM-DD)', async () => {
    const h = makeHarness();
    const nowSec = Math.floor(NOW / 1000);
    // Mid-claim state: the marker is written FIRST, before rows transfer, so a
    // client still reading via the anonId sees marker + result rows together.
    h.ddb.seed('results', {
      identityId: ANON,
      date: 'meta',
      claimedBy: 'sub-1',
      claimedAt: nowSec,
      expiresAt: nowSec + 90 * 24 * 60 * 60,
    });
    seedResult(h.ddb, ANON, '2026-09-13');
    seedResult(h.ddb, ANON, '2026-09-14');
    // Descending, the marker is the FIRST row: it must not anchor the streak
    // (its missing `late` reads official) nor reach previousDate('meta').
    expect(await deriveStreak(h.ddb, 'results', ANON, NOW)).toBe(2);
    // Marker-only partition: streak 0, no throw.
    const lone = 'b'.repeat(32);
    h.ddb.seed('results', {
      identityId: lone,
      date: 'meta',
      claimedBy: 'sub-1',
      claimedAt: nowSec,
      expiresAt: nowSec + 60,
    });
    expect(await deriveStreak(h.ddb, 'results', lone, NOW)).toBe(0);
  });

  it('mid-claim state: transferred rows without TTL derive the same streak as a clean fixture', async () => {
    const h = makeHarness();
    const dates = ['2026-09-11', '2026-09-12', '2026-09-13', '2026-09-14'];
    // "sub-x" as a claim rerun would leave it: TTL cleared, original anonymous
    // attemptIds and old createdAt stamps preserved.
    for (const d of dates) {
      seedResult(h.ddb, 'sub-x', d, { attemptId: `anon-${d}`, createdAt: 1_000_000 });
    }
    // A clean identity that simply played the same final dates.
    for (const d of dates) seedResult(h.ddb, 'sub-clean', d);
    const claimed = await deriveStreak(h.ddb, 'results', 'sub-x', NOW);
    const clean = await deriveStreak(h.ddb, 'results', 'sub-clean', NOW);
    expect(claimed).toBe(clean);
    expect(claimed).toBe(4);
  });
});

describe('GET /streak', () => {
  it('returns the current streak for the anonymous x-anon-id identity', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, '2026-09-13');
    seedResult(h.ddb, ANON, '2026-09-14');
    const res = await call(h.app, 'GET', '/streak', { headers: { 'x-anon-id': ANON } });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ streak: 2 });
  });

  it('honors the optional ?date= upper bound', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, '2026-09-10');
    seedResult(h.ddb, ANON, '2026-09-11');
    seedResult(h.ddb, ANON, '2026-09-14');
    const asOf = await call(h.app, 'GET', '/streak', {
      headers: { 'x-anon-id': ANON },
      query: { date: '2026-09-11' },
    });
    expect(asOf.body).toEqual({ streak: 2 });
    const current = await call(h.app, 'GET', '/streak', { headers: { 'x-anon-id': ANON } });
    expect(current.body).toEqual({ streak: 1 });
  });

  it('returns streak 0 when no identity is presented', async () => {
    const h = makeHarness();
    const res = await call(h.app, 'GET', '/streak');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ streak: 0 });
  });
});

describe('GET /stats', () => {
  /* The full-history walk is the HEAVIEST reader of the results table: it
   * pages every official row for the identity rather than stopping at the
   * first gap the way deriveStreak does. A result row now also carries the
   * player's own route, so an unprojected walk drags a move sequence per row
   * across the wire for the five fields HistoryRow declares.
   *
   * deriveStreak was given a projection for exactly this reason (see the
   * sibling assertion above). This one is its heavier twin and was left
   * behind. Asserted on the query INPUT, because the aggregates come out
   * identical either way -- an output assertion here could never go red. */
  it('projects the full-history walk, with the reserved word aliased', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    seedResult(h.ddb, 'sub-1', '2026-09-13', { moves: 10, optimalMoves: 10 });
    seedResult(h.ddb, 'sub-1', '2026-09-14', { moves: 11, optimalMoves: 10 });

    const inputs: Record<string, unknown>[] = [];
    h.ddb.onQuery((table, input) => {
      if (table === 'results') inputs.push(input);
    });
    const res = await call(h.app, 'GET', '/stats', { cookie });
    expect(res.status).toBe(200);

    // The streak derivation queries this table too; every one of them must be
    // projected, so this asserts across all of them rather than picking one.
    expect(inputs.length).toBeGreaterThan(0);
    for (const input of inputs) {
      expect(input.ExpressionAttributeNames).toMatchObject({ '#date': 'date' });
      const projection = String(input.ProjectionExpression);
      /* Two different projections reach this table on one /stats call: the
         history walk (no Limit) reads the fields it aggregates on, the streak
         derivation (paged, so Limit is set) reads only what it needs to find
         the gap. Asserted exactly, per branch -- a shared subset would be
         satisfied by either one and pin neither. */
      expect(attrsOf(projection)).toEqual(
        input.Limit === undefined
          ? ['#date', 'expiresAt', 'late', 'moves', 'optimalMoves']
          : ['#date', 'expiresAt', 'late'],
      );
      expect(attrsOf(projection)).not.toContain('route');
      // The alias exists to keep the bare reserved word off the wire.
      expect(projection).not.toMatch(/(^|[\s,])date([\s,]|$)/);
    }
    /* The history branch above only runs if a history query happened at all;
       without this, a /stats that somehow issued only streak queries would
       satisfy every assertion in the loop. */
    expect(inputs.some((i) => i.Limit === undefined)).toBe(true);
  });

  it('aggregates official results only: distribution buckets exact for a fixture history', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    // over-optimal values: 0, 0, 1, 2, 5, 9 (buckets: 0->2, 1->1, 2->1, 5+->2)
    seedResult(h.ddb, 'sub-1', '2026-09-08', { moves: 10, optimalMoves: 10 });
    seedResult(h.ddb, 'sub-1', '2026-09-09', { moves: 8, optimalMoves: 8 });
    seedResult(h.ddb, 'sub-1', '2026-09-10', { moves: 11, optimalMoves: 10 });
    seedResult(h.ddb, 'sub-1', '2026-09-11', { moves: 12, optimalMoves: 10 });
    seedResult(h.ddb, 'sub-1', '2026-09-13', { moves: 15, optimalMoves: 10 });
    seedResult(h.ddb, 'sub-1', '2026-09-14', { moves: 19, optimalMoves: 10 });
    // Late and expired rows must not appear anywhere in the aggregates.
    seedResult(h.ddb, 'sub-1', '2026-09-12', { late: true, moves: 30, optimalMoves: 10 });
    seedResult(h.ddb, 'sub-1', '2026-09-01', {
      moves: 40,
      optimalMoves: 10,
      expiresAt: Math.floor(NOW / 1000) - 1,
    });

    const res = await call(h.app, 'GET', '/stats', { cookie });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      gamesPlayed: 6,
      averageOverOptimal: (0 + 0 + 1 + 2 + 5 + 9) / 6,
      best: 0,
      distribution: [2, 1, 1, 0, 0, 2],
      // 08-12 is late: the streak is 08-13..08-14 only.
      streak: 2,
    });
  });

  it('returns the zero-games shape for an identity with no official results', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, '2026-09-12', { late: true }); // late-only history
    const res = await call(h.app, 'GET', '/stats', { headers: { 'x-anon-id': ANON } });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      gamesPlayed: 0,
      averageOverOptimal: null,
      best: null,
      distribution: [0, 0, 0, 0, 0, 0],
      streak: 0,
    });
  });

  /* U6/R12: a result recorded below its date's stated optimum.
   *
   * This endpoint already floored each contribution at zero, so no change was
   * needed here -- which is exactly why it is worth a test. The floor was
   * unguarded, and it is the reason the player-facing stats view needs nothing
   * from this feature. Remove it and `averageOverOptimal` and `best` both go
   * negative, and the distribution bucket index goes out of range. */
  it('floors a below-optimum result at zero in the average, best, and buckets', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, '2026-09-13', { moves: 8, optimalMoves: 10 });
    seedResult(h.ddb, ANON, '2026-09-14', { moves: 12, optimalMoves: 10 });

    const stats = await call(h.app, 'GET', '/stats', { headers: { 'x-anon-id': ANON } });
    expect(stats.status).toBe(200);
    expect(stats.body).toMatchObject({
      gamesPlayed: 2,
      // (0 + 2) / 2, not (-2 + 2) / 2 = 0 by cancellation -- the asymmetric
      // pair is what makes the floor visible rather than coincidental.
      averageOverOptimal: 1,
      best: 0,
      distribution: [1, 0, 1, 0, 0, 0],
    });
  });

  it('excludes the claim marker row from streak, counts, and buckets (no 500)', async () => {
    const h = makeHarness();
    const nowSec = Math.floor(NOW / 1000);
    h.ddb.seed('results', {
      identityId: ANON,
      date: 'meta',
      claimedBy: 'sub-1',
      claimedAt: nowSec,
      expiresAt: nowSec + 90 * 24 * 60 * 60,
    });
    seedResult(h.ddb, ANON, '2026-09-13', { moves: 10, optimalMoves: 10 });
    seedResult(h.ddb, ANON, '2026-09-14', { moves: 11, optimalMoves: 10 });

    const stats = await call(h.app, 'GET', '/stats', { headers: { 'x-anon-id': ANON } });
    expect(stats.status).toBe(200);
    expect(stats.body).toEqual({
      gamesPlayed: 2,
      averageOverOptimal: 0.5,
      best: 0,
      distribution: [1, 1, 0, 0, 0, 0],
      streak: 2,
    });

    const streak = await call(h.app, 'GET', '/streak', { headers: { 'x-anon-id': ANON } });
    expect(streak.status).toBe(200);
    expect(streak.body).toEqual({ streak: 2 });
  });

  it('returns the zero-games shape when no identity is presented at all', async () => {
    const h = makeHarness();
    const res = await call(h.app, 'GET', '/stats');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ gamesPlayed: 0, streak: 0 });
  });
});

describe('streak in score flow responses', () => {
  it('POST /score/submit and GET /result both carry the derived streak', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    seedResult(h.ddb, 'sub-1', '2026-09-12');
    seedResult(h.ddb, 'sub-1', '2026-09-13');
    const submit = await call(h.app, 'POST', '/score/submit', {
      body: {
        date: TODAY,
        attemptId: 'attempt-1',
        directions: SOLUTION,
        clientElapsedMs: SOLUTION.length * 1000,
      },
      cookie,
    });
    expect(submit.status).toBe(200);
    expect(submit.body.streak).toBe(3);

    const result = await call(h.app, 'GET', '/result', { query: { date: TODAY }, cookie });
    expect(result.status).toBe(200);
    expect(result.body.streak).toBe(3);
  });
});
