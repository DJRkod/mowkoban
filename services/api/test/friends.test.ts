/* U15 friends tests: written before implementation (red-first).
 *
 * Table shapes MATCH the deletion sweep in auth/deleteAccount.ts:
 *   edge:         { userId: A, friendId: B } + mirror { userId: B, friendId: A }
 *   invite token: { userId: A, friendId: 'invite#<tok>' }
 *                 + lookup { userId: 'invite#<tok>', friendId: A }
 *
 * Posture under test (KTD5 / R14 / R31):
 *   - the mutual edge is only ever created by the authenticated confirm POST
 *   - invite-info is a uniform 404 oracle-free lookup, rate-limited per IP
 *   - the today list carries official (late:false) results only; unplayed
 *     friends expose zero board information
 */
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
const NOW = Date.parse('2026-09-14T12:00:00Z');
const TODAY = '2026-09-14';
const TOKEN = /^[0-9a-f]{32}$/;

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

function makeHarness(extra: Partial<AppDeps> = {}): Harness {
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
    ...extra,
  });
  return { ddb, app, clock };
}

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
    rawBody: res.body,
  };
}

async function signIn(h: Harness, credential: string) {
  const res = await call(h.app, 'POST', '/auth/google', { body: { credential } });
  expect(res.status).toBe(200);
  return res.cookies.find((c: string) => c.startsWith('__Host-session='))!.split(';')[0]!;
}

/** Two signed-in accounts: Alice (sub-a) and Bob (sub-b). */
async function twoUsers(h: Harness) {
  const alice = await signIn(h, 'ok:sub-a:Alice');
  const bob = await signIn(h, 'ok:sub-b:Bob');
  return { alice, bob };
}

async function inviteToken(h: Harness, cookie: string): Promise<string> {
  const res = await call(h.app, 'POST', '/friends/invite', { cookie });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

async function befriend(h: Harness, inviterCookie: string, accepterCookie: string) {
  const token = await inviteToken(h, inviterCookie);
  const res = await call(h.app, 'POST', '/friends/confirm', {
    cookie: accepterCookie,
    body: { token },
  });
  expect(res.status).toBe(200);
  return token;
}

function edgeRows(h: Harness) {
  return h.ddb
    .items('friends')
    .filter(
      (r) =>
        !String(r.userId).startsWith('invite#') && !String(r.friendId).startsWith('invite#'),
    );
}

describe('invite token lifecycle', () => {
  it('POST /friends/invite mints a 128-bit hex token once and returns the same one after', async () => {
    const h = makeHarness();
    const { alice } = await twoUsers(h);
    const first = await inviteToken(h, alice);
    expect(first).toMatch(TOKEN);
    const second = await inviteToken(h, alice);
    expect(second).toBe(first);
    // Row pair matches the deletion sweep's shapes exactly.
    const rows = h.ddb.items('friends');
    expect(rows).toContainEqual(expect.objectContaining({ userId: 'sub-a', friendId: `invite#${first}` }));
    expect(rows).toContainEqual(expect.objectContaining({ userId: `invite#${first}`, friendId: 'sub-a' }));
  });

  it('requires a session on every friends endpoint', async () => {
    const h = makeHarness();
    for (const [method, path] of [
      ['POST', '/friends/invite'],
      ['POST', '/friends/invite/regenerate'],
      ['GET', '/friends/invite-info'],
      ['POST', '/friends/confirm'],
      ['POST', '/friends/remove'],
      ['GET', '/friends/today'],
    ] as const) {
      const res = await call(h.app, method, path, {
        query: { token: 'f'.repeat(32), date: TODAY },
        body: {},
      });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });
});

describe('happy path: invite -> confirm -> mutual visibility', () => {
  it('confirm creates the mutual edge, visible in both users today lists', async () => {
    const h = makeHarness();
    const { alice, bob } = await twoUsers(h);
    seedResult(h.ddb, 'sub-a', TODAY, { moves: 11, optimalMoves: 10, timeMs: 42_000 });
    await befriend(h, alice, bob);

    const forAlice = await call(h.app, 'GET', '/friends/today', {
      cookie: alice,
      query: { date: TODAY },
    });
    expect(forAlice.status).toBe(200);
    expect(forAlice.body.date).toBe(TODAY);
    expect(forAlice.body.friends).toEqual([
      { friendId: 'sub-b', displayName: 'Bob', streak: 0, result: null },
    ]);

    const forBob = await call(h.app, 'GET', '/friends/today', {
      cookie: bob,
      query: { date: TODAY },
    });
    expect(forBob.body.friends).toEqual([
      {
        friendId: 'sub-a',
        displayName: 'Alice',
        streak: 1,
        result: { moves: 11, optimalMoves: 10, timeMs: 42_000 },
      },
    ]);
  });

  it('confirm is idempotent: a repeat leaves exactly one edge pair', async () => {
    const h = makeHarness();
    const { alice, bob } = await twoUsers(h);
    const token = await befriend(h, alice, bob);
    const again = await call(h.app, 'POST', '/friends/confirm', { cookie: bob, body: { token } });
    expect(again.status).toBe(200);
    expect(edgeRows(h)).toHaveLength(2); // one edge, both directions
  });
});

describe('the connection is only ever created by the confirm POST', () => {
  it('GET invite-info returns the display name only and creates no edge', async () => {
    const h = makeHarness();
    const { alice, bob } = await twoUsers(h);
    const token = await inviteToken(h, alice);
    const info = await call(h.app, 'GET', '/friends/invite-info', {
      cookie: bob,
      query: { token },
    });
    expect(info.status).toBe(200);
    expect(info.body).toEqual({ displayName: 'Alice' }); // nothing else
    expect(edgeRows(h)).toHaveLength(0);
    const today = await call(h.app, 'GET', '/friends/today', {
      cookie: alice,
      query: { date: TODAY },
    });
    expect(today.body.friends).toEqual([]);
  });
});

describe('uniform not-found (no token oracle)', () => {
  it('an old token after regeneration and an unknown token return byte-identical responses', async () => {
    const h = makeHarness();
    const { alice, bob } = await twoUsers(h);
    const old = await inviteToken(h, alice);
    const regen = await call(h.app, 'POST', '/friends/invite/regenerate', { cookie: alice });
    expect(regen.status).toBe(200);
    expect(regen.body.token).toMatch(TOKEN);
    expect(regen.body.token).not.toBe(old);
    // Old rows are gone (both the invite row and the lookup row).
    const rows = h.ddb.items('friends').map((r) => `${r.userId} ${r.friendId}`);
    expect(rows.some((r) => r.includes(old))).toBe(false);

    const stale = await call(h.app, 'GET', '/friends/invite-info', {
      cookie: bob,
      query: { token: old },
    });
    const unknown = await call(h.app, 'GET', '/friends/invite-info', {
      cookie: bob,
      query: { token: 'f'.repeat(32) },
    });
    const malformed = await call(h.app, 'GET', '/friends/invite-info', {
      cookie: bob,
      query: { token: 'not-a-token' },
    });
    expect(stale.status).toBe(404);
    expect(unknown.status).toBe(stale.status);
    expect(malformed.status).toBe(stale.status);
    expect(unknown.rawBody).toBe(stale.rawBody); // byte-identical
    expect(malformed.rawBody).toBe(stale.rawBody);

    // The regenerated (current) token still resolves.
    const fresh = await call(h.app, 'GET', '/friends/invite-info', {
      cookie: bob,
      query: { token: regen.body.token },
    });
    expect(fresh.status).toBe(200);

    // And a dead token can no longer confirm.
    const confirm = await call(h.app, 'POST', '/friends/confirm', {
      cookie: bob,
      body: { token: old },
    });
    expect(confirm.status).toBe(404);
    expect(edgeRows(h)).toHaveLength(0);
  });

  it('rate-limits invite-info lookups per IP', async () => {
    const h = makeHarness({
      inviteInfoLimiter: createMintLimiter({ capacity: 2, refillIntervalMs: 60_000 }),
    });
    const { bob } = await twoUsers(h);
    const opts = {
      cookie: bob,
      query: { token: 'f'.repeat(32) },
      headers: { 'x-forwarded-for': '203.0.113.9' },
    };
    expect((await call(h.app, 'GET', '/friends/invite-info', opts)).status).toBe(404);
    expect((await call(h.app, 'GET', '/friends/invite-info', opts)).status).toBe(404);
    expect((await call(h.app, 'GET', '/friends/invite-info', opts)).status).toBe(429);
    // A different IP still has its own budget.
    const other = { ...opts, headers: { 'x-forwarded-for': '198.51.100.7' } };
    expect((await call(h.app, 'GET', '/friends/invite-info', other)).status).toBe(404);
  });
});

describe('self-invite', () => {
  it('is a friendly no-op error (400 self-invite) and creates nothing', async () => {
    const h = makeHarness();
    const { alice } = await twoUsers(h);
    const token = await inviteToken(h, alice);
    const res = await call(h.app, 'POST', '/friends/confirm', {
      cookie: alice,
      body: { token },
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('self-invite');
    expect(edgeRows(h)).toHaveLength(0);
  });
});

describe('unfriend', () => {
  it('removes visibility both ways and repeats idempotently', async () => {
    const h = makeHarness();
    const { alice, bob } = await twoUsers(h);
    await befriend(h, alice, bob);
    const remove = await call(h.app, 'POST', '/friends/remove', {
      cookie: bob,
      body: { friendId: 'sub-a' },
    });
    expect(remove.status).toBe(200);
    expect(edgeRows(h)).toHaveLength(0);

    for (const cookie of [alice, bob]) {
      const today = await call(h.app, 'GET', '/friends/today', { cookie, query: { date: TODAY } });
      expect(today.body.friends).toEqual([]);
    }

    const again = await call(h.app, 'POST', '/friends/remove', {
      cookie: bob,
      body: { friendId: 'sub-a' },
    });
    expect(again.status).toBe(200); // idempotent
  });

  it('never deletes invite rows through the remove endpoint', async () => {
    const h = makeHarness();
    const { alice, bob } = await twoUsers(h);
    const token = await inviteToken(h, alice);
    await call(h.app, 'POST', '/friends/remove', {
      cookie: bob,
      body: { friendId: `invite#${token}` },
    });
    // Alice's invite pair is intact.
    expect(await inviteToken(h, alice)).toBe(token);
    const rows = h.ddb.items('friends');
    expect(rows).toContainEqual(expect.objectContaining({ userId: `invite#${token}`, friendId: 'sub-a' }));
  });
});

describe('GET /friends/today', () => {
  // The window this route gates on narrowed from ~26 hours to a single
  // release-to-release span. Every existing case queries TODAY at a clock that
  // always makes TODAY current, so none of them would notice if the predicate
  // stopped narrowing at all. These two ask for a date that is NOT current.
  it('shows nothing for a date that is no longer the current puzzle', async () => {
    const h = makeHarness();
    const { alice, bob } = await twoUsers(h);
    await befriend(h, alice, bob);
    seedResult(h.ddb, 'sub-b', '2026-09-13', { moves: 12, optimalMoves: 10 });

    const res = await call(h.app, 'GET', '/friends/today', {
      cookie: alice,
      query: { date: '2026-09-13' },
    });
    expect(res.status).toBe(200);
    expect(res.body.friends[0].result).toBeNull();
  });

  it('stops showing a result the instant its date stops being current', async () => {
    const h = makeHarness();
    const { alice, bob } = await twoUsers(h);
    await befriend(h, alice, bob);
    seedResult(h.ddb, 'sub-b', TODAY, { moves: 12, optimalMoves: 10 });

    // One millisecond before 2026-09-15 releases, TODAY is still current.
    h.clock.now = Date.parse('2026-09-15T05:00:00Z') - 1;
    const inside = await call(h.app, 'GET', '/friends/today', {
      cookie: alice,
      query: { date: TODAY },
    });
    expect(inside.body.friends[0].result).not.toBeNull();

    h.clock.now = Date.parse('2026-09-15T05:00:00Z');
    const outside = await call(h.app, 'GET', '/friends/today', {
      cookie: alice,
      query: { date: TODAY },
    });
    expect(outside.body.friends[0].result).toBeNull();
  });

  it('never shows a late/archive result: the friend reads as unplayed with zero board info', async () => {
    const h = makeHarness();
    const { alice, bob } = await twoUsers(h);
    await befriend(h, alice, bob);
    seedResult(h.ddb, 'sub-b', TODAY, { late: true, moves: 33, optimalMoves: 10 });

    const res = await call(h.app, 'GET', '/friends/today', {
      cookie: alice,
      query: { date: TODAY },
    });
    expect(res.status).toBe(200);
    const entry = res.body.friends[0];
    // Exact shape: nothing but name, id, streak, and the unplayed marker.
    expect(entry).toEqual({ friendId: 'sub-b', displayName: 'Bob', streak: 0, result: null });
    expect(JSON.stringify(res.body)).not.toContain('33');
  });

  it('includes each friend\'s derived streak (official dates only)', async () => {
    const h = makeHarness();
    const { alice, bob } = await twoUsers(h);
    await befriend(h, alice, bob);
    seedResult(h.ddb, 'sub-b', '2026-09-12');
    seedResult(h.ddb, 'sub-b', '2026-09-13');
    seedResult(h.ddb, 'sub-b', TODAY);
    const res = await call(h.app, 'GET', '/friends/today', {
      cookie: alice,
      query: { date: TODAY },
    });
    expect(res.body.friends[0].streak).toBe(3);
    expect(res.body.friends[0].result).toEqual({ moves: 12, optimalMoves: 10, timeMs: 60_000 });
  });

  it('renders cleanly when an edge references a user mid-deletion (no user row)', async () => {
    const h = makeHarness();
    const { alice, bob } = await twoUsers(h);
    await befriend(h, alice, bob);
    // A half-deleted third account: edge rows exist, user row already gone.
    h.ddb.seed('friends', { userId: 'sub-a', friendId: 'sub-ghost', createdAt: 1 });
    h.ddb.seed('friends', { userId: 'sub-ghost', friendId: 'sub-a', createdAt: 1 });
    const res = await call(h.app, 'GET', '/friends/today', {
      cookie: alice,
      query: { date: TODAY },
    });
    expect(res.status).toBe(200);
    expect(res.body.friends).toEqual([
      { friendId: 'sub-b', displayName: 'Bob', streak: 0, result: null },
    ]);
  });

  it('rejects a malformed date', async () => {
    const h = makeHarness();
    const { alice } = await twoUsers(h);
    const res = await call(h.app, 'GET', '/friends/today', {
      cookie: alice,
      query: { date: 'nope' },
    });
    expect(res.status).toBe(400);
  });
});
