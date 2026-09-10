/* U2 Open Beta semantics tests (red-first, per the go-live plan).
 *
 * Beta status is derived from the puzzle date alone (KTD1): dates before
 * OPEN_BETA_END_DATE (2026-08-17) are beta. Beta results record and display
 * everywhere, but are excluded from streak derivation and stats aggregates
 * (KTD2), and their submit/result responses carry `beta: true` and NO
 * `streak` key (KTD3). Plus KTD11: SITE_ORIGIN becomes a comma-separated
 * allowlist (`config.siteOrigins`).
 */
import { describe, expect, it } from 'vitest';
import { API_PREFIX, isBetaDate, OPEN_BETA_END_DATE } from '@mowkoban/api-contract';
import { generateLevel } from '@mowkoban/game-core/generate';
import type { Direction } from '@mowkoban/game-core';
import { FakeDdb } from './fakes/ddb';
import { createApp, type App } from '../src/app';
import { loadConfigFromEnv, type ApiConfig } from '../src/lib/config';
import type { ApiEventV2 } from '../src/lib/http';
import type { GoogleVerifier } from '../src/auth/google';
import { InvalidCredentialError } from '../src/auth/google';
import { createLogger } from '../src/lib/log';
import { deriveStreak } from '../src/stats/streak';

const SITE_ORIGIN = 'https://mowkoban.test';
const SECOND_ORIGIN = 'https://second.mowkoban.test';

/** Beta-era "today": 12:00Z on 2026-08-15, two days before launch. */
const NOW = Date.parse('2026-08-15T12:00:00Z');
const TODAY = '2026-08-15'; // beta date
const LAUNCH = OPEN_BETA_END_DATE; // 2026-08-17, first official date

const config: ApiConfig = {
  googleClientId: 'test-client-id.apps.googleusercontent.com',
  siteOrigins: [SITE_ORIGIN, SECOND_ORIGIN],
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
  // Puzzles exist for the beta days and the first official days alike.
  for (const date of ['2026-08-15', '2026-08-16', '2026-08-17', '2026-08-18']) {
    ddb.seed('bank', { date, kind: 'day', level: gen.level, optimalMoves: gen.optimalMoves });
  }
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

function submitBody(date: string, overrides: Record<string, unknown> = {}) {
  return {
    date,
    attemptId: `attempt-${date}`,
    directions: SOLUTION,
    clientElapsedMs: SOLUTION.length * 1000,
    ...overrides,
  };
}

describe('isBetaDate boundary (scenario 7)', () => {
  it('is true strictly before 2026-08-17 and false from launch day on', () => {
    expect(isBetaDate('2026-08-15')).toBe(true);
    expect(isBetaDate('2026-08-16')).toBe(true);
    expect(isBetaDate('2026-08-17')).toBe(false);
    expect(isBetaDate('2026-08-18')).toBe(false);
  });
});

describe('beta submit (AE1)', () => {
  it('records, returns beta:true with NO streak key, and stays out of stats/streak', async () => {
    const h = makeHarness();
    const submit = await call(h.app, 'POST', '/score/submit', { body: submitBody(TODAY) });
    expect(submit.status).toBe(200);
    expect(submit.body.beta).toBe(true);
    expect(submit.body).not.toHaveProperty('streak');
    const id = submit.body.anonId as string;
    expect(id).toMatch(/^[0-9a-f]{32}$/);

    const stats = await call(h.app, 'GET', '/stats', { headers: { 'x-anon-id': id } });
    expect(stats.status).toBe(200);
    expect(stats.body).toMatchObject({ gamesPlayed: 0, streak: 0 });

    const streak = await call(h.app, 'GET', '/streak', { headers: { 'x-anon-id': id } });
    expect(streak.body).toEqual({ streak: 0 });
  });
});

describe('mixed beta/official history (AE2)', () => {
  it('beta days neither anchor, extend, nor break the streak', async () => {
    const h = makeHarness();
    h.clock.now = Date.parse('2026-08-18T12:00:00Z');
    seedResult(h.ddb, ANON, '2026-08-15');
    seedResult(h.ddb, ANON, '2026-08-16');
    seedResult(h.ddb, ANON, '2026-08-17');
    seedResult(h.ddb, ANON, '2026-08-18');
    expect(await deriveStreak(h.ddb, 'results', ANON, h.clock.now)).toBe(2);
  });

  it('a MISSED beta day does not break the official streak either', async () => {
    const h = makeHarness();
    h.clock.now = Date.parse('2026-08-18T12:00:00Z');
    seedResult(h.ddb, ANON, '2026-08-15'); // 08-16 unplayed
    seedResult(h.ddb, ANON, '2026-08-17');
    seedResult(h.ddb, ANON, '2026-08-18');
    expect(await deriveStreak(h.ddb, 'results', ANON, h.clock.now)).toBe(2);
  });

  it('a beta-only history derives streak 0 (beta never anchors)', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, '2026-08-15');
    seedResult(h.ddb, ANON, '2026-08-16');
    expect(await deriveStreak(h.ddb, 'results', ANON, NOW)).toBe(0);
  });

  it('GET /stats aggregates official rows only, alongside the beta-aware streak', async () => {
    const h = makeHarness();
    h.clock.now = Date.parse('2026-08-18T12:00:00Z');
    seedResult(h.ddb, ANON, '2026-08-15', { moves: 30, optimalMoves: 10 }); // beta: excluded
    seedResult(h.ddb, ANON, '2026-08-17', { moves: 11, optimalMoves: 10 });
    seedResult(h.ddb, ANON, '2026-08-18', { moves: 10, optimalMoves: 10 });
    const res = await call(h.app, 'GET', '/stats', { headers: { 'x-anon-id': ANON } });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      gamesPlayed: 2,
      averageOverOptimal: 0.5,
      best: 0,
      distribution: [1, 1, 0, 0, 0, 0],
      streak: 2,
    });
  });
});

describe('claimed beta rows stay excluded (AE3)', () => {
  it('claiming an anonymous beta result into an account changes no stats/streak', async () => {
    const h = makeHarness();
    const submit = await call(h.app, 'POST', '/score/submit', { body: submitBody(TODAY) });
    const id = submit.body.anonId as string;

    const cookie = await signIn(h);
    const claim = await call(h.app, 'POST', '/claim', { body: { anonId: id }, cookie });
    expect(claim.status).toBe(200);
    expect(claim.body).toEqual({ claimed: 1 });

    // The row now lives under the account — still beta, still excluded.
    const stats = await call(h.app, 'GET', '/stats', { cookie });
    expect(stats.body).toMatchObject({ gamesPlayed: 0, streak: 0 });
    const streak = await call(h.app, 'GET', '/streak', { cookie });
    expect(streak.body).toEqual({ streak: 0 });

    // ...but it is still visible: recap and archive both serve it, beta-tagged.
    const result = await call(h.app, 'GET', '/result', { cookie, query: { date: TODAY } });
    expect(result.status).toBe(200);
    expect(result.body.beta).toBe(true);
  });
});

describe('late beta result (AE6)', () => {
  it('an archive-window submission for a beta date carries beta:true beside late:true', async () => {
    const h = makeHarness();
    // 2026-08-16's window is long closed; anonymous archive play records late.
    h.clock.now = Date.parse('2026-08-20T12:00:00Z');
    const submit = await call(h.app, 'POST', '/score/submit', { body: submitBody('2026-08-16') });
    expect(submit.status).toBe(200);
    expect(submit.body.late).toBe(true);
    expect(submit.body.beta).toBe(true);
    expect(submit.body).not.toHaveProperty('streak');
  });
});

describe('friends during beta (scenario 5)', () => {
  /* Beta results DISPLAY everywhere; they are only excluded from counting
   * (KTD2). Observed through GET /leaderboard since U4 retired
   * GET /friends/today.
   *
   * These two tests no longer assert a friend's streak — the leaderboard never
   * carried one (R8) and the retired route was the last that did. Beta streak
   * semantics are not thereby unguarded: they are pinned directly on the
   * viewer's own streak in 'mixed beta/official history (AE2)' above, which is
   * where the rule actually lives.
   */
  it('a friend with only a beta result still shows that result', async () => {
    const h = makeHarness();
    const alice = await signIn(h, 'ok:sub-a:Alice');
    const bob = await signIn(h, 'ok:sub-b:Bob');
    const invite = await call(h.app, 'POST', '/friends/invite', { cookie: alice });
    const token = invite.body.token as string;
    const confirm = await call(h.app, 'POST', '/friends/confirm', { cookie: bob, body: { token } });
    expect(confirm.status).toBe(200);

    seedResult(h.ddb, 'sub-b', TODAY); // beta-date official-window play
    // Alice's own beta row opens the per-identity gate. A beta result IS a
    // recorded result — the hidden-optimal rule asks whether you played, not
    // whether it counted. Without it she would see nothing to assert on.
    seedResult(h.ddb, 'sub-a', TODAY);
    const res = await call(h.app, 'GET', '/leaderboard', { cookie: alice, query: { date: TODAY } });
    expect(res.status).toBe(200);
    expect(res.body.entries).toContainEqual({
      friendId: 'sub-b',
      displayName: 'Bob',
      you: false,
      late: false,
      result: { moves: 12, optimalMoves: 10, timeMs: 60_000 },
    });
  });

  it("a friend's LATE result on a beta date still shows (beta visibility overrides late-hiding)", async () => {
    const h = makeHarness();
    const alice = await signIn(h, 'ok:sub-a:Alice');
    const bob = await signIn(h, 'ok:sub-b:Bob');
    const invite = await call(h.app, 'POST', '/friends/invite', { cookie: alice });
    const token = invite.body.token as string;
    const confirm = await call(h.app, 'POST', '/friends/confirm', { cookie: bob, body: { token } });
    expect(confirm.status).toBe(200);

    // late:true would normally hide a result, but during Open Beta results
    // display everywhere (KTD2) — beta only excludes from counting, never from
    // display.
    seedResult(h.ddb, 'sub-b', TODAY, { late: true, moves: 15, optimalMoves: 10 });
    seedResult(h.ddb, 'sub-a', TODAY); // opens the per-identity gate (see above)
    const res = await call(h.app, 'GET', '/leaderboard', { cookie: alice, query: { date: TODAY } });
    expect(res.status).toBe(200);
    // `late` and `result` disagree here, and that is the point: the beta rule
    // governs COUNTING, not lateness, so Bob's row both displays and reports
    // itself late. A shape that collapsed the two would have to pick one lie.
    expect(res.body.entries).toContainEqual({
      friendId: 'sub-b',
      displayName: 'Bob',
      you: false,
      late: true,
      result: { moves: 15, optimalMoves: 10, timeMs: 60_000 },
    });
  });
});

describe('beta on the wire (scenario 6 + boundary)', () => {
  it('GET /results tags beta rows true and post-launch rows false', async () => {
    const h = makeHarness();
    h.clock.now = Date.parse('2026-08-18T12:00:00Z');
    seedResult(h.ddb, ANON, '2026-08-16');
    seedResult(h.ddb, ANON, '2026-08-17');
    const res = await call(h.app, 'GET', '/results', { headers: { 'x-anon-id': ANON } });
    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      { date: '2026-08-17', moves: 12, optimalMoves: 10, late: false, beta: false, hasRoute: false },
      { date: '2026-08-16', moves: 12, optimalMoves: 10, late: false, beta: true, hasRoute: false },
    ]);
  });

  it('GET /result: beta date -> beta:true and no streak; launch date -> beta false with streak', async () => {
    const h = makeHarness();
    h.clock.now = Date.parse('2026-08-17T12:00:00Z');
    seedResult(h.ddb, ANON, '2026-08-16');
    seedResult(h.ddb, ANON, LAUNCH);

    const beta = await call(h.app, 'GET', '/result', {
      headers: { 'x-anon-id': ANON },
      query: { date: '2026-08-16' },
    });
    expect(beta.status).toBe(200);
    expect(beta.body.beta).toBe(true);
    expect(beta.body).not.toHaveProperty('streak');

    const official = await call(h.app, 'GET', '/result', {
      headers: { 'x-anon-id': ANON },
      query: { date: LAUNCH },
    });
    expect(official.status).toBe(200);
    expect(official.body.beta).toBe(false);
    expect(official.body.streak).toBe(1);
  });

  it('a launch-day submit keeps the streak field (boundary: 2026-08-17 is official)', async () => {
    const h = makeHarness();
    h.clock.now = Date.parse('2026-08-17T12:00:00Z');
    const submit = await call(h.app, 'POST', '/score/submit', { body: submitBody(LAUNCH) });
    expect(submit.status).toBe(200);
    expect(submit.body.beta).toBe(false);
    expect(submit.body.streak).toBe(1);
  });
});

describe('SITE_ORIGIN allowlist (KTD11, scenario 8)', () => {
  it('loadConfigFromEnv parses a comma-separated allowlist (trimming, dropping empties)', () => {
    const cfg = loadConfigFromEnv({
      GOOGLE_CLIENT_ID: 'cid',
      SITE_ORIGIN: 'https://a.com, https://b.net,,',
    });
    expect(cfg.siteOrigins).toEqual(['https://a.com', 'https://b.net']);
  });

  it('a single-value SITE_ORIGIN still works', () => {
    const cfg = loadConfigFromEnv({ GOOGLE_CLIENT_ID: 'cid', SITE_ORIGIN: 'https://only.example' });
    expect(cfg.siteOrigins).toEqual(['https://only.example']);
  });

  it('non-GET requests pass with ANY allowlisted Origin and 403 otherwise', async () => {
    const h = makeHarness();
    const body = { date: TODAY, attemptId: 'a-1' };
    const first = await call(h.app, 'POST', '/attempt/start', { body, origin: SITE_ORIGIN });
    expect(first.status).toBe(200);
    const second = await call(h.app, 'POST', '/attempt/start', { body, origin: SECOND_ORIGIN });
    expect(second.status).toBe(200);
    const outsider = await call(h.app, 'POST', '/attempt/start', {
      body,
      origin: 'https://evil.example',
    });
    expect(outsider.status).toBe(403);
    expect(outsider.body.code).toBe('ORIGIN_FORBIDDEN');
  });
});
