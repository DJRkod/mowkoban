/* U17 first-party analytics tests: written before implementation (red-first).
 *
 * KTD11: the two demand signals (share-link taps, day-2 returns) are
 * date-keyed counters in the counters table — no per-user browsing trail, no
 * raw identifiers stored. Day-2 detection is server-side inside the 'visit'
 * beacon; the owner endpoint reuses session auth gated on the allowlisted
 * Google sub from config (infra supplies OWNER_SUB from SSM).
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { API_PREFIX } from '@mowkoban/api-contract';
import { FakeDdb } from './fakes/ddb';
import { createApp, type App, type AppDeps } from '../src/app';
import type { ApiConfig } from '../src/lib/config';
import type { ApiEventV2 } from '../src/lib/http';
import type { GoogleVerifier } from '../src/auth/google';
import { InvalidCredentialError } from '../src/auth/google';
import { createLogger } from '../src/lib/log';
import { createMintLimiter } from '../src/score/rateLimit';

const SITE_ORIGIN = 'https://mowkoban.test';

/** 12:00Z on the fixture "today" (matches stats.test.ts conventions). */
const NOW = Date.parse('2026-09-14T12:00:00Z');
const TODAY = '2026-09-14';
const YESTERDAY = '2026-09-13';

const OWNER_SUB = 'owner-sub-google';

const config: ApiConfig = {
  googleClientId: 'test-client-id.apps.googleusercontent.com',
  siteOrigins: [SITE_ORIGIN],
  ownerSubs: [OWNER_SUB, 'second-owner-sub'],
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

function makeHarness(overrides: Partial<AppDeps> = {}): Harness {
  const ddb = new FakeDdb();
  ddb.addTable('users', { pk: 'userId' });
  ddb.addTable('sessions', { pk: 'sessionId', indexes: [{ name: 'byUserId', pk: 'userId' }] });
  ddb.addTable('results', { pk: 'identityId', sk: 'date' });
  ddb.addTable('attempts', { pk: 'identityId', sk: 'date' });
  ddb.addTable('friends', { pk: 'userId', sk: 'friendId' });
  ddb.addTable('bank', { pk: 'date' });
  ddb.addTable('counters', { pk: 'counterId' });
  const clock = { now: NOW };
  const app = createApp({
    config,
    ddb,
    verifier: stubVerifier,
    log: createLogger({ write: () => {} }),
    now: () => clock.now,
    ...overrides,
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
  const contentType = res.headers?.['content-type'] ?? '';
  const isJson = contentType.includes('application/json');
  return {
    status: res.statusCode,
    cookies: res.cookies ?? [],
    contentType,
    rawBody: res.body,
    body: res.body && isJson ? JSON.parse(res.body) : undefined,
  };
}

async function signIn(h: Harness, credential: string) {
  const res = await call(h.app, 'POST', '/auth/google', { body: { credential } });
  return res.cookies.find((c: string) => c.startsWith('__Host-session='))?.split(';')[0];
}

function counter(h: Harness, counterId: string): Record<string, unknown> | undefined {
  return h.ddb.items('counters').find((i) => i['counterId'] === counterId);
}

/** The 12-hex sha256 prefix the marker item must use instead of the raw id. */
function expectedHash(id: string): string {
  return createHash('sha256').update(id).digest('hex').slice(0, 12);
}

describe('POST /beacon kind share-tap', () => {
  it("increments today's share-tap counter, again on repeat (raw counter)", async () => {
    const h = makeHarness();
    const first = await call(h.app, 'POST', '/beacon', { body: { kind: 'share-tap' } });
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ ok: true });
    expect(counter(h, `share-tap#${TODAY}`)?.['count']).toBe(1);

    const second = await call(h.app, 'POST', '/beacon', { body: { kind: 'share-tap' } });
    expect(second.status).toBe(200);
    expect(counter(h, `share-tap#${TODAY}`)?.['count']).toBe(2);
  });

  it('rejects an unknown kind with 400', async () => {
    const h = makeHarness();
    const res = await call(h.app, 'POST', '/beacon', { body: { kind: 'pageview' } });
    expect(res.status).toBe(400);
    expect(h.ddb.items('counters')).toHaveLength(0);
  });

  it('rate-limits per IP: an exhausted bucket gets 429, another IP still passes', async () => {
    const h = makeHarness({
      beaconLimiter: createMintLimiter({ capacity: 2, refillIntervalMs: 60_000 }),
    });
    const opts = { body: { kind: 'share-tap' }, headers: { 'x-forwarded-for': '1.2.3.4' } };
    expect((await call(h.app, 'POST', '/beacon', opts)).status).toBe(200);
    expect((await call(h.app, 'POST', '/beacon', opts)).status).toBe(200);
    const limited = await call(h.app, 'POST', '/beacon', opts);
    expect(limited.status).toBe(429);
    expect(counter(h, `share-tap#${TODAY}`)?.['count']).toBe(2);

    const other = await call(h.app, 'POST', '/beacon', {
      body: { kind: 'share-tap' },
      headers: { 'x-forwarded-for': '5.6.7.8' },
    });
    expect(other.status).toBe(200);
  });
});

/* U9: the archive panel-open counter — the usage signal the archived
 * leaderboard's own follow-up work is gated on. Like share-tap it is a raw
 * daily tally: no identity is read and nothing per-user is stored, so a viewer
 * who opens six rows is six opens and no browsing trail. */
describe('POST /beacon kind archive-standings-open', () => {
  it("increments today's counter on every open, storing no identifiers", async () => {
    const h = makeHarness();
    const first = await call(h.app, 'POST', '/beacon', {
      body: { kind: 'archive-standings-open' },
      headers: { 'x-anon-id': ANON },
    });
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ ok: true });
    expect(counter(h, `archive-standings-open#${TODAY}`)?.['count']).toBe(1);

    const second = await call(h.app, 'POST', '/beacon', {
      body: { kind: 'archive-standings-open' },
    });
    expect(second.status).toBe(200);
    expect(counter(h, `archive-standings-open#${TODAY}`)?.['count']).toBe(2);

    // One date-keyed tally and nothing else: the anon id above left no trace.
    expect(h.ddb.items('counters')).toHaveLength(1);
    expect(JSON.stringify(h.ddb.items('counters'))).not.toContain(ANON);
  });
});

describe('POST /beacon kind visit (server-side day-2 detection)', () => {
  it('first result yesterday: increments day2 exactly once; the marker blocks a second visit', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, YESTERDAY);

    const first = await call(h.app, 'POST', '/beacon', {
      body: { kind: 'visit' },
      headers: { 'x-anon-id': ANON },
    });
    expect(first.status).toBe(200);
    expect(counter(h, `day2#${TODAY}`)?.['count']).toBe(1);

    const second = await call(h.app, 'POST', '/beacon', {
      body: { kind: 'visit' },
      headers: { 'x-anon-id': ANON },
    });
    expect(second.status).toBe(200);
    expect(counter(h, `day2#${TODAY}`)?.['count']).toBe(1); // marker blocked the repeat
  });

  /* A result row carries the move sequence that produced it, and this walk
     reads two fields to answer one yes/no. The row it lands on is the OLDEST
     the identity holds -- exactly the row route recovery backfills a route
     onto -- so an unprojected read here gets heavier as recovery succeeds.

     Two halves, both needed. The INPUT assertion is what goes red if the
     projection is dropped: the beacon's behaviour is identical either way, so
     an output assertion could never catch it. The BEHAVIOUR assertion is what
     goes red if the projection omits a field the walk reads -- a real guard
     only because the fake narrows Query results rather than returning whole
     rows. */
  it('reads the first-result probe without its stored route', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, YESTERDAY, { route: ['U', 'R', 'D'] });

    const inputs: Record<string, unknown>[] = [];
    h.ddb.onQuery((table, input) => {
      if (table === 'results') inputs.push(input);
    });
    const res = await call(h.app, 'POST', '/beacon', {
      body: { kind: 'visit' },
      headers: { 'x-anon-id': ANON },
    });

    // The day-2 decision still lands correctly on the narrowed row.
    expect(res.status).toBe(200);
    expect(counter(h, `day2#${TODAY}`)?.['count']).toBe(1);

    expect(inputs).toHaveLength(1);
    const projection = String(inputs[0]!.ProjectionExpression);
    expect(inputs[0]!.ProjectionExpression, 'the probe must project the row').toBeDefined();
    expect(inputs[0]!.ExpressionAttributeNames).toMatchObject({ '#date': 'date' });
    expect(projection.split(',').map((t) => t.trim()).sort()).toEqual(['#date', 'expiresAt']);
    // The row really did carry a route for the projection to leave behind.
    expect(
      h.ddb.items('results').find((r) => r.date === YESTERDAY)!.route,
    ).toEqual(['U', 'R', 'D']);
  });

  it('works for a signed-in identity via the session cookie', async () => {
    const h = makeHarness();
    const cookie = await signIn(h, 'ok:sub-1:Mo Ward');
    seedResult(h.ddb, 'sub-1', YESTERDAY);
    const res = await call(h.app, 'POST', '/beacon', { body: { kind: 'visit' }, cookie });
    expect(res.status).toBe(200);
    expect(counter(h, `day2#${TODAY}`)?.['count']).toBe(1);
  });

  it('never increments when the first-ever result is today', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, TODAY);
    const res = await call(h.app, 'POST', '/beacon', {
      body: { kind: 'visit' },
      headers: { 'x-anon-id': ANON },
    });
    expect(res.status).toBe(200);
    expect(counter(h, `day2#${TODAY}`)).toBeUndefined();
  });

  it('never increments when the first-ever result is long ago, even with a result yesterday', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, '2026-09-01'); // first-ever
    seedResult(h.ddb, ANON, YESTERDAY);
    const res = await call(h.app, 'POST', '/beacon', {
      body: { kind: 'visit' },
      headers: { 'x-anon-id': ANON },
    });
    expect(res.status).toBe(200);
    expect(counter(h, `day2#${TODAY}`)).toBeUndefined();
  });

  it('treats a TTL-expired first row as absent', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, YESTERDAY, { expiresAt: Math.floor(NOW / 1000) - 1 });
    const res = await call(h.app, 'POST', '/beacon', {
      body: { kind: 'visit' },
      headers: { 'x-anon-id': ANON },
    });
    expect(res.status).toBe(200);
    expect(counter(h, `day2#${TODAY}`)).toBeUndefined();
  });

  it('is a no-op without any identity (no session, no x-anon-id)', async () => {
    const h = makeHarness();
    const res = await call(h.app, 'POST', '/beacon', { body: { kind: 'visit' } });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(h.ddb.items('counters')).toHaveLength(0);
  });

  it('stores no raw identifiers: only a 12-hex hash prefix appears in the marker', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, YESTERDAY);
    await call(h.app, 'POST', '/beacon', { body: { kind: 'visit' }, headers: { 'x-anon-id': ANON } });

    const items = h.ddb.items('counters');
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(JSON.stringify(item)).not.toContain(ANON);
    }
    const marker = items.find((i) => String(i['counterId']).startsWith('day2mark#'));
    expect(marker).toBeDefined();
    const suffix = String(marker!['counterId']).split('#')[2];
    expect(suffix).toMatch(/^[0-9a-f]{12}$/);
    expect(suffix).toBe(expectedHash(ANON));
  });
});

describe('GET /owner/stats', () => {
  it('requires a session (401 signed out)', async () => {
    const h = makeHarness();
    const res = await call(h.app, 'GET', '/owner/stats');
    expect(res.status).toBe(401);
  });

  it('returns 403 for an authenticated non-owner, telling them their own sub', async () => {
    const h = makeHarness();
    const cookie = await signIn(h, 'ok:sub-1:Mo Ward');
    const res = await call(h.app, 'GET', '/owner/stats', { cookie });
    expect(res.status).toBe(403);
    // Self-service grant path: the message names the caller's own sub only.
    expect(JSON.stringify(res.body)).toContain('sub-1');
  });

  it('allows any sub on the comma-derived allowlist (second owner)', async () => {
    const h = makeHarness();
    const cookie = await signIn(h, 'ok:second-owner-sub:Roger');
    const res = await call(h.app, 'GET', '/owner/stats', { cookie });
    expect(res.status).toBe(200);
  });

  it('serves a human-readable HTML page when the client accepts text/html', async () => {
    const h = makeHarness();
    const cookie = await signIn(h, `ok:${OWNER_SUB}:Owner`);
    h.ddb.seed('counters', {
      counterId: `agg#${TODAY}`,
      resultCount: 10,
      deviationSum: 4,
      anonCount: 6,
      signedInCount: 4,
      flaggedCount: 2,
      belowOptimalCount: 3,
    });
    h.ddb.seed('counters', { counterId: `archive-standings-open#${TODAY}`, count: 7 });
    const res = await call(h.app, 'GET', '/owner/stats', {
      cookie,
      headers: { accept: 'text/html,application/xhtml+xml' },
    });
    expect(res.status).toBe(200);
    expect(res.contentType).toContain('text/html');
    const html = String(res.rawBody);
    expect(html).toContain('<table>');
    expect(html).toContain(TODAY);
    // Today's row: 10 plays, 4 signed-in, avg +0.4 over optimal.
    expect(html).toContain('<td>10</td>');
    expect(html).toContain('+0.4');
    // The archive panel-open column is readable here too, not JSON-only.
    expect(html).toContain('Archive opens');
    expect(html).toContain('<td>7</td>');
    /* Below-optimum runs. Emphasised rather than plain, and the page says what
     * the figure means, because it is the one column here that is a defect
     * report rather than a statistic -- an operator who reads it as traffic
     * will not go and correct the board. */
    expect(html).toContain('Below optimum');
    expect(html).toContain('<td><strong>3</strong></td>');
    expect(html).toContain("that date's stored best is wrong");
    /* The zero case renders a dash, and that branch is the whole point of the
     * column reading 0 rather than going absent: it is what lets an operator
     * tell "no such runs" from "no data". Every other date in this 30-day
     * window has no aggregate item at all, so the dash must appear. */
    expect(html).toContain('<td>—</td>');
    // CSP-compliant: stylesheet link, no inline style blocks or attributes.
    expect(html).toContain('href="/owner-stats.css"');
    expect(html).not.toContain('<style');
    expect(html).not.toContain('style=');
  });

  it('returns the 30-day series with flagged totals for the owner', async () => {
    const h = makeHarness();
    const cookie = await signIn(h, `ok:${OWNER_SUB}:Owner`);
    h.ddb.seed('counters', { counterId: `share-tap#${TODAY}`, count: 5 });
    h.ddb.seed('counters', { counterId: `share-tap#${YESTERDAY}`, count: 2 });
    h.ddb.seed('counters', { counterId: `day2#${TODAY}`, count: 3 });
    // Only today has archive opens: yesterday proves the field is 0, not absent.
    h.ddb.seed('counters', { counterId: `archive-standings-open#${TODAY}`, count: 7 });
    h.ddb.seed('counters', {
      counterId: `agg#${TODAY}`,
      resultCount: 10,
      deviationSum: 4,
      anonCount: 6,
      signedInCount: 4,
      flaggedCount: 2,
      // Only today carries this: yesterday's absence proves the field reads 0
      // rather than going missing, which is what lets an operator tell "no
      // such runs" from "no data".
      belowOptimalCount: 1,
    });
    h.ddb.seed('counters', {
      counterId: `agg#${YESTERDAY}`,
      resultCount: 8,
      deviationSum: 1,
      anonCount: 8,
      signedInCount: 0,
      flaggedCount: 1,
    });
    // Outside the 30-day window: must not contribute anywhere.
    h.ddb.seed('counters', { counterId: 'share-tap#2026-08-15', count: 99 });
    h.ddb.seed('counters', { counterId: 'agg#2026-08-15', flaggedCount: 99 });

    const res = await call(h.app, 'GET', '/owner/stats', { cookie });
    expect(res.status).toBe(200);
    const days = res.body.days as { date: string; shareTaps: number; day2Returns: number }[];
    expect(days).toHaveLength(30);
    // Ascending, oldest first, ending today (window = today-29 .. today UTC).
    expect(days[0]!.date).toBe('2026-08-16');
    expect(days[29]!.date).toBe(TODAY);
    expect(days[29]).toEqual({
      date: TODAY,
      shareTaps: 5,
      day2Returns: 3,
      archiveStandingsOpens: 7,
      plays: 10,
      signedInPlays: 4,
      avgOverOptimal: 0.4,
      belowOptimalRuns: 1,
    });
    expect(days[28]).toEqual({
      date: YESTERDAY,
      shareTaps: 2,
      day2Returns: 0,
      archiveStandingsOpens: 0,
      plays: 8,
      signedInPlays: 0,
      avgOverOptimal: 0.13,
      belowOptimalRuns: 0,
    });
    // Zero-play day: avgOverOptimal is omitted, not 0 or NaN. belowOptimalRuns
    // is present and 0 -- a count has a correct value at zero, so it follows
    // archiveStandingsOpens rather than the mean.
    expect(days[0]).toEqual({
      date: '2026-08-16',
      shareTaps: 0,
      day2Returns: 0,
      archiveStandingsOpens: 0,
      plays: 0,
      signedInPlays: 0,
      belowOptimalRuns: 0,
    });
    expect(res.body.flaggedResults).toBe(3);
  });

  /* A date with exactly one play is the shape the Owner-grant argument turns
   * on, and it is worth an explicit case rather than an inference: on such a
   * date the row's own `avgOverOptimal` already IS that single player's exact
   * deviation, so the disclosure question for any new field here has to be
   * asked over the whole row and not the field alone. This pins that the new
   * count behaves correctly there and adds nothing an operator could not
   * already read off the row. */
  it('reports a below-optimal run on a date with a single play', async () => {
    const h = makeHarness();
    const cookie = await signIn(h, `ok:${OWNER_SUB}:Owner`);
    h.ddb.seed('counters', {
      counterId: `agg#${TODAY}`,
      resultCount: 1,
      deviationSum: -2,
      anonCount: 1,
      signedInCount: 0,
      flaggedCount: 0,
      belowOptimalCount: 1,
    });

    const res = await call(h.app, 'GET', '/owner/stats', { cookie });
    expect(res.status).toBe(200);
    const days = res.body.days as { date: string; belowOptimalRuns: number; avgOverOptimal?: number }[];
    expect(days[29]).toMatchObject({ date: TODAY, plays: 1, belowOptimalRuns: 1 });
    // Deliberately NOT floored: a mean below zero is the operator's signal that
    // the stored optimum is wrong, and only an Owner reads this figure.
    expect(days[29]!.avgOverOptimal).toBe(-2);

    /* And it renders as `-2`, not `+-2`. The cell prefixes a literal `+` for an
     * ordinary mean, which is exactly the defect fixed on the player-facing
     * surfaces; leaving it here would have shipped the operator version of the
     * same thing on the one row that matters most. */
    const html = String(
      (await call(h.app, 'GET', '/owner/stats', {
        cookie,
        headers: { accept: 'text/html,application/xhtml+xml' },
      })).rawBody,
    );
    expect(html).toContain('<td>-2</td>');
    expect(html).not.toContain('+-2');
  });

  it('403s even the owner sub when config has no ownerSub allowlisted', async () => {
    const noOwnerConfig: ApiConfig = { ...config, ownerSubs: [] };
    const ddb = new FakeDdb();
    ddb.addTable('users', { pk: 'userId' });
    ddb.addTable('sessions', { pk: 'sessionId', indexes: [{ name: 'byUserId', pk: 'userId' }] });
    ddb.addTable('results', { pk: 'identityId', sk: 'date' });
    ddb.addTable('counters', { pk: 'counterId' });
    const clock = { now: NOW };
    const app = createApp({
      config: noOwnerConfig,
      ddb,
      verifier: stubVerifier,
      log: createLogger({ write: () => {} }),
      now: () => clock.now,
    });
    const h: Harness = { ddb, app, clock };
    const cookie = await signIn(h, `ok:${OWNER_SUB}:Owner`);
    const res = await call(h.app, 'GET', '/owner/stats', { cookie });
    expect(res.status).toBe(403);
  });
});
