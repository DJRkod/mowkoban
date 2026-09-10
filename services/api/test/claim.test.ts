/* U12 claim-on-sign-in tests: written before implementation (red-first).
 *
 * POST /claim { anonId } (session required, Origin-checked) transfers the
 * anonymous identity's server-held results into the signed-in account:
 *   - marker first: the anon identity is marked claimed-by-account (one-time
 *     credential, KTD10) via a conditional write racing claims cannot both win;
 *   - per-date conditional Put under the account (fills only empty dates;
 *     collision -> the account's row stands) THEN delete of the anonymous row,
 *     making the claim resumable and idempotent from any prefix;
 *   - claimed result rows lose their TTL attribute (they survive past 90 days);
 *   - unknown, malformed, already-claimed, and expired anonIds all produce the
 *     identical uniform { claimed: 0 } success response (no enumeration oracle).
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
import { createMintLimiter } from '../src/score/rateLimit';
import { CLAIM_MARKER_DATE } from '../src/claim/routes';

const SITE_ORIGIN = 'https://mowkoban.test';

/** 12:00Z is comfortably after TODAY's release instant (05:00Z) and before its successor's. */
const NOW = Date.parse('2026-09-14T12:00:00Z');
const TODAY = '2026-09-14';
const DAY_SECONDS = 24 * 60 * 60;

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
    solution: { cells: [], directions: [] },
    optimalMoves: gen.optimalMoves,
  });

  const clock = { now: NOW };
  const app = createApp({
    config,
    ddb,
    verifier: stubVerifier,
    log: createLogger({ write: () => {} }),
    now: () => clock.now,
    mintLimiter: createMintLimiter(),
  });
  return { ddb, app, clock };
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

async function signIn(h: Harness, credential = 'ok:sub-1:Mo Ward'): Promise<string> {
  const res = await call(h.app, 'POST', '/auth/google', { body: { credential } });
  const cookie = res.cookies.find((c: string) => c.startsWith('__Host-session='))?.split(';')[0];
  if (!cookie) throw new Error('sign-in did not set a session cookie');
  return cookie;
}

/** A well-formed 32-hex anonymous ID distinct per suffix. */
function anonId(suffix = '0'): string {
  return suffix.padStart(32, 'a').slice(0, 32);
}

/** Seed an anonymous result row exactly as U10's submit path writes it. */
function seedAnonResult(
  h: Harness,
  id: string,
  date: string,
  overrides: Record<string, unknown> = {},
) {
  const nowSec = Math.floor(h.clock.now / 1000);
  h.ddb.seed('results', {
    identityId: id,
    date,
    moves: 12,
    optimalMoves: 10,
    wasted: 2,
    timeMs: 34_000,
    late: false,
    flagged: false,
    attemptId: `attempt-${date}`,
    createdAt: nowSec,
    expiresAt: nowSec + 90 * DAY_SECONDS,
    ...overrides,
  });
}

function accountRows(h: Harness, userId: string) {
  return h.ddb.items('results').filter((r) => r.identityId === userId);
}

function anonRows(h: Harness, id: string) {
  return h.ddb
    .items('results')
    .filter((r) => r.identityId === id && r.date !== CLAIM_MARKER_DATE);
}

describe('POST /claim — happy path (AE1)', () => {
  it("claims today's anonymous result into a fresh account, dropping the TTL", async () => {
    const h = makeHarness();

    // Play anonymously through the real referee to obtain a minted anonId.
    const submit = await call(h.app, 'POST', '/score/submit', {
      body: {
        date: TODAY,
        attemptId: 'attempt-1',
        directions: SOLUTION,
        clientElapsedMs: SOLUTION.length * 1000,
      },
    });
    expect(submit.status).toBe(200);
    const id = submit.body.anonId as string;
    expect(id).toMatch(/^[0-9a-f]{32}$/);

    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/claim', { body: { anonId: id }, cookie });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ claimed: 1 });

    // The result is now keyed by the account and carries no TTL attribute.
    const rows = accountRows(h, 'sub-1');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      identityId: 'sub-1',
      date: TODAY,
      moves: SOLUTION.length,
      optimalMoves: gen.optimalMoves,
      late: false,
    });
    expect(rows[0]).not.toHaveProperty('expiresAt');

    // The anonymous row is gone and the identity is marked consumed.
    expect(anonRows(h, id)).toHaveLength(0);
    const marker = h.ddb
      .items('results')
      .find((r) => r.identityId === id && r.date === CLAIM_MARKER_DATE);
    expect(marker).toMatchObject({ claimedBy: 'sub-1' });

    // GET /result now serves it to the signed-in account.
    const read = await call(h.app, 'GET', '/result', { cookie, query: { date: TODAY } });
    expect(read.status).toBe(200);
    expect(read.body.moves).toBe(SOLUTION.length);
  });

  it("transfers today's live anonymous attempt row to the account", async () => {
    const h = makeHarness();
    const id = anonId('1');
    const nowSec = Math.floor(h.clock.now / 1000);
    seedAnonResult(h, id, '2026-09-13');
    h.ddb.seed('attempts', {
      identityId: id,
      date: TODAY,
      attemptId: 'attempt-live',
      startedAt: h.clock.now,
      moves: ['U', 'R'],
      expiresAt: nowSec + 90 * DAY_SECONDS,
    });

    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/claim', { body: { anonId: id }, cookie });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ claimed: 1 });

    const attempts = h.ddb.items('attempts');
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({
      identityId: 'sub-1',
      date: TODAY,
      attemptId: 'attempt-live',
      moves: ['U', 'R'],
    });
  });
});

describe('POST /claim — the route rides with the row (AE9 / R3)', () => {
  /* The seeded route is SYNTHETIC, deliberately so. The submit path writes a
   * route on account rows only (R18), so no production write ever puts one on
   * the anonymous row this claim reads. That is the point rather than a flaw:
   * AE9's post-claim upload lands routes on rows that arrived through this
   * transfer, so the transfer has to carry a route it never itself creates,
   * and only a fixture can put one there to prove that it does. */
  it('transfers the route onto the account row, unchanged', async () => {
    const h = makeHarness();
    const id = anonId('e');
    const route: Direction[] = ['U', 'R', 'R', 'D', 'L'];
    seedAnonResult(h, id, TODAY, { route, moves: route.length });

    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/claim', { body: { anonId: id }, cookie });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ claimed: 1 });

    const rows = accountRows(h, 'sub-1');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.route).toEqual(route);
    // The transfer moves the whole row rather than a field list, which is why
    // it carries an attribute it predates — and the TTL still drops, so the
    // row genuinely went through the claim path and was not merely left alone.
    expect(rows[0]).not.toHaveProperty('expiresAt');
    expect(anonRows(h, id)).toHaveLength(0);
  });
});

describe('POST /claim — collision (AE2 rule)', () => {
  it("keeps the account's row byte-identical and discards the anonymous one", async () => {
    const h = makeHarness();
    const cookie = await signIn(h);

    // The account already played today through the referee.
    await call(h.app, 'POST', '/score/submit', {
      body: {
        date: TODAY,
        attemptId: 'attempt-acct',
        directions: SOLUTION,
        clientElapsedMs: SOLUTION.length * 1000,
      },
      cookie,
    });
    const before = accountRows(h, 'sub-1');
    expect(before).toHaveLength(1);

    // An anonymous identity also holds a result for the same date.
    const id = anonId('2');
    seedAnonResult(h, id, TODAY, { moves: 99 });

    const res = await call(h.app, 'POST', '/claim', { body: { anonId: id }, cookie });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ claimed: 0 });

    // Byte-identical account row; anonymous row deleted.
    expect(accountRows(h, 'sub-1')).toEqual(before);
    expect(anonRows(h, id)).toHaveLength(0);
  });
});

describe('POST /claim — idempotence', () => {
  it('a second claim by the same account returns claimed:0 and changes nothing', async () => {
    const h = makeHarness();
    const id = anonId('3');
    seedAnonResult(h, id, '2026-09-12');
    seedAnonResult(h, id, '2026-09-13');

    const cookie = await signIn(h);
    const first = await call(h.app, 'POST', '/claim', { body: { anonId: id }, cookie });
    expect(first.body).toEqual({ claimed: 2 });

    const snapshot = h.ddb.items('results');
    const second = await call(h.app, 'POST', '/claim', { body: { anonId: id }, cookie });
    expect(second.status).toBe(200);
    expect(second.body).toEqual({ claimed: 0 });
    expect(h.ddb.items('results')).toEqual(snapshot);
  });
});

describe('POST /claim — crash resume', () => {
  it('a crash after k of N dates followed by a rerun converges with no loss or duplication', async () => {
    const h = makeHarness();
    const id = anonId('4');
    const dates = ['2026-09-10', '2026-09-11', '2026-09-12', '2026-09-13'];
    for (const d of dates) seedAnonResult(h, id, d);

    const cookie = await signIn(h);
    // Crash on the k-th (here: 2nd) per-date Put under the account.
    let puts = 0;
    h.ddb.failOnce(
      (op) =>
        op.type === 'put' &&
        op.table === 'results' &&
        (op.input.Item as { identityId: string }).identityId === 'sub-1' &&
        ++puts === 2,
    );

    const crashed = await call(h.app, 'POST', '/claim', { body: { anonId: id }, cookie });
    expect(crashed.status).toBe(500);

    const rerun = await call(h.app, 'POST', '/claim', { body: { anonId: id }, cookie });
    expect(rerun.status).toBe(200);

    // Every date transferred exactly once, none lost, none duplicated.
    const rows = accountRows(h, 'sub-1');
    expect(rows.map((r) => r.date).sort()).toEqual(dates);
    for (const row of rows) expect(row).not.toHaveProperty('expiresAt');
    expect(anonRows(h, id)).toHaveLength(0);
  });
});

describe('POST /claim — concurrent claims by different accounts', () => {
  it('exactly one account wins; the loser gets the uniform empty response', async () => {
    const h = makeHarness();
    const id = anonId('5');
    seedAnonResult(h, id, '2026-09-13');
    seedAnonResult(h, id, TODAY);

    const cookieA = await signIn(h, 'ok:sub-A:Alice');
    const cookieB = await signIn(h, 'ok:sub-B:Bob');

    // Interleave: A's claim marks the identity but crashes before any transfer,
    // then B races in, then A resumes — the DynamoDB-race worst case.
    h.ddb.failOnce(
      (op) =>
        op.type === 'put' &&
        op.table === 'results' &&
        (op.input.Item as { identityId: string }).identityId === 'sub-A',
    );
    const aCrashed = await call(h.app, 'POST', '/claim', { body: { anonId: id }, cookie: cookieA });
    expect(aCrashed.status).toBe(500);

    const b = await call(h.app, 'POST', '/claim', { body: { anonId: id }, cookie: cookieB });
    expect(b.status).toBe(200);
    expect(b.body).toEqual({ claimed: 0 }); // uniform: indistinguishable from empty
    expect(accountRows(h, 'sub-B')).toHaveLength(0);

    const aResumed = await call(h.app, 'POST', '/claim', { body: { anonId: id }, cookie: cookieA });
    expect(aResumed.status).toBe(200);
    expect(aResumed.body).toEqual({ claimed: 2 });

    // No row transferred twice, nothing stranded.
    expect(accountRows(h, 'sub-A').map((r) => r.date).sort()).toEqual(['2026-09-13', TODAY]);
    expect(accountRows(h, 'sub-B')).toHaveLength(0);
    expect(anonRows(h, id)).toHaveLength(0);
  });
});

describe('POST /claim — no enumeration oracle', () => {
  it('unknown, malformed, and expired anonIds return the identical response', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);

    const unknown = await call(h.app, 'POST', '/claim', {
      body: { anonId: anonId('6') },
      cookie,
    });
    const malformed = await call(h.app, 'POST', '/claim', {
      body: { anonId: 'not-a-hex-id' },
      cookie,
    });
    const missing = await call(h.app, 'POST', '/claim', { body: {}, cookie });

    // Expired: every row of this identity is past its TTL.
    const expired = anonId('7');
    const past = Math.floor(h.clock.now / 1000) - 10;
    seedAnonResult(h, expired, '2026-09-01', { expiresAt: past });
    const expiredRes = await call(h.app, 'POST', '/claim', { body: { anonId: expired }, cookie });

    for (const res of [unknown, malformed, missing, expiredRes]) {
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ claimed: 0 });
    }
    expect(accountRows(h, 'sub-1')).toHaveLength(0);
  });

  it('an anonId already claimed by a different account gets the same uniform response', async () => {
    const h = makeHarness();
    const id = anonId('8');
    seedAnonResult(h, id, TODAY);

    const cookieA = await signIn(h, 'ok:sub-A:Alice');
    await call(h.app, 'POST', '/claim', { body: { anonId: id }, cookie: cookieA });

    const cookieB = await signIn(h, 'ok:sub-B:Bob');
    const res = await call(h.app, 'POST', '/claim', { body: { anonId: id }, cookie: cookieB });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ claimed: 0 });
    expect(accountRows(h, 'sub-A')).toHaveLength(1);
    expect(accountRows(h, 'sub-B')).toHaveLength(0);
  });
});

describe('POST /claim — TTL semantics', () => {
  it('a result row past its expiresAt is treated as absent (not claimed)', async () => {
    const h = makeHarness();
    const id = anonId('9');
    const past = Math.floor(h.clock.now / 1000) - 10;
    seedAnonResult(h, id, '2026-09-01', { expiresAt: past }); // dead
    seedAnonResult(h, id, TODAY); // live

    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/claim', { body: { anonId: id }, cookie });
    expect(res.body).toEqual({ claimed: 1 });
    const dates = accountRows(h, 'sub-1').map((r) => r.date);
    expect(dates).toEqual([TODAY]);
  });

  it('claimed rows survive past 90 days (no TTL attribute present)', async () => {
    const h = makeHarness();
    const id = anonId('b');
    seedAnonResult(h, id, TODAY);
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/claim', { body: { anonId: id }, cookie });

    // 91 days later the account still reads its result.
    h.clock.now = NOW + 91 * DAY_SECONDS * 1000;
    const cookie2 = await signIn(h); // fresh session; the old one expired
    const read = await call(h.app, 'GET', '/result', { cookie: cookie2, query: { date: TODAY } });
    expect(read.status).toBe(200);
    expect(read.body.date).toBe(TODAY);
  });
});

describe('POST /claim — guards', () => {
  it('requires a session', async () => {
    const h = makeHarness();
    const res = await call(h.app, 'POST', '/claim', { body: { anonId: anonId('c') } });
    expect(res.status).toBe(401);
  });

  it('rejects a cross-origin request despite a valid session', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/claim', {
      body: { anonId: anonId('d') },
      cookie,
      origin: 'https://evil.example',
    });
    expect(res.status).toBe(403);
  });
});
