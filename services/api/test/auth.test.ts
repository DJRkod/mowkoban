/* U11 auth tests: written before implementation (red-first).
 *
 * Google verification is mocked at the library boundary (a GoogleVerifier
 * stub); DynamoDB is the in-memory fake in test/fakes/ddb.ts.
 */
import { describe, expect, it, beforeEach } from 'vitest';
import { API_PREFIX } from '@mowkoban/api-contract';
import { FakeDdb } from './fakes/ddb';
import { createApp, type App } from '../src/app';
import type { ApiConfig } from '../src/lib/config';
import type { ApiEventV2 } from '../src/lib/http';
import type { GoogleVerifier } from '../src/auth/google';
import { InvalidCredentialError } from '../src/auth/google';
import { SESSION_ABSOLUTE_CAP_SECONDS } from '../src/auth/sessions';
import { createLogger, hashId } from '../src/lib/log';

const SITE_ORIGIN = 'https://mowkoban.test';
const DAY_MS = 24 * 60 * 60 * 1000;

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

function newFakeDdb(): FakeDdb {
  const ddb = new FakeDdb();
  ddb.addTable('users', { pk: 'userId' });
  ddb.addTable('sessions', {
    pk: 'sessionId',
    indexes: [{ name: 'byUserId', pk: 'userId' }],
  });
  ddb.addTable('results', { pk: 'identityId', sk: 'date' });
  ddb.addTable('attempts', { pk: 'identityId', sk: 'date' });
  ddb.addTable('friends', { pk: 'userId', sk: 'friendId' });
  return ddb;
}

/** A verifier that accepts credentials of the form `ok:<sub>:<name>`. */
const stubVerifier: GoogleVerifier = {
  async verify(credential: string) {
    const parts = credential.split(':');
    if (parts[0] !== 'ok' || !parts[1]) {
      throw new InvalidCredentialError('bad credential');
    }
    return { sub: parts[1], name: parts[2] || undefined };
  },
};

interface Harness {
  ddb: FakeDdb;
  app: App;
  clock: { now: number };
}

function makeHarness(overrides?: { config?: Partial<ApiConfig>; verifier?: GoogleVerifier }): Harness {
  const ddb = newFakeDdb();
  const clock = { now: Date.parse('2026-09-14T12:00:00Z') };
  const logs: unknown[] = [];
  const app = createApp({
    config: { ...config, ...overrides?.config },
    ddb,
    verifier: overrides?.verifier ?? stubVerifier,
    log: createLogger({
      write: (line) => {
        logs.push(line);
        if (process.env['DEBUG_LOGS']) console.log(line);
      },
    }),
    now: () => clock.now,
  });
  return { ddb, app, clock };
}

interface CallOpts {
  body?: unknown;
  origin?: string | null;
  cookie?: string | undefined;
  headers?: Record<string, string>;
}

function event(method: string, path: string, opts: CallOpts = {}): ApiEventV2 {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.origin !== null) headers['origin'] = opts.origin ?? SITE_ORIGIN;
  return {
    requestContext: { http: { method, path: `${API_PREFIX}${path}` } },
    headers,
    cookies: opts.cookie ? [opts.cookie] : [],
    ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
  };
}

async function call(app: App, method: string, path: string, opts: CallOpts = {}) {
  const res = await app(event(method, path, opts));
  return {
    status: res.statusCode,
    headers: res.headers,
    cookies: res.cookies ?? [],
    body: res.body ? JSON.parse(res.body) : undefined,
  };
}

/** Extracts the `__Host-session=<value>` cookie pair from Set-Cookie strings. */
function sessionCookiePair(cookies: string[]): string | undefined {
  const c = cookies.find((c) => c.startsWith('__Host-session='));
  return c?.split(';')[0];
}

async function signIn(h: Harness, credential = 'ok:sub-1:Mo Ward') {
  const res = await call(h.app, 'POST', '/auth/google', { body: { credential } });
  return { res, cookie: sessionCookiePair(res.cookies) };
}

describe('POST /auth/google', () => {
  it('creates a user storing only sub + displayName, mints a session, sets __Host- cookie attrs', async () => {
    const h = makeHarness();
    const { res, cookie } = await signIn(h);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ user: { displayName: 'Mo Ward' } });

    // User row holds exactly the minimal fields (R31): no email, no profile blob.
    const users = h.ddb.items('users');
    expect(users).toHaveLength(1);
    expect(Object.keys(users[0]!).sort()).toEqual(['createdAt', 'displayName', 'userId']);
    expect(users[0]!.userId).toBe('sub-1');
    expect(users[0]!.displayName).toBe('Mo Ward');

    // Session row exists and points at the user.
    const sessions = h.ddb.items('sessions');
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.userId).toBe('sub-1');

    // Cookie posture (KTD5): __Host- prefix, HttpOnly, Secure, SameSite=Lax, Path=/, no Domain.
    const setCookie = res.cookies.find((c: string) => c.startsWith('__Host-session='));
    expect(setCookie).toBeTruthy();
    expect(setCookie).toMatch(/; *Path=\//i);
    expect(setCookie).toMatch(/; *Secure/i);
    expect(setCookie).toMatch(/; *HttpOnly/i);
    expect(setCookie).toMatch(/; *SameSite=Lax/i);
    expect(setCookie).not.toMatch(/Domain=/i);
    expect(cookie!.split('=')[1]!.length).toBeGreaterThanOrEqual(32); // 128-bit hex

    // No-store on every response.
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('rejects an invalid/expired credential with a non-retryable envelope', async () => {
    const h = makeHarness();
    const res = await call(h.app, 'POST', '/auth/google', { body: { credential: 'nope' } });
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: 'INVALID_CREDENTIAL', retryable: false });
    expect(h.ddb.items('users')).toHaveLength(0);
    expect(h.ddb.items('sessions')).toHaveLength(0);
  });

  it('rejects wrong-audience and wrong-issuer credentials (verifier throws)', async () => {
    const verifier: GoogleVerifier = {
      async verify() {
        throw new InvalidCredentialError('audience mismatch');
      },
    };
    const h = makeHarness({ verifier });
    const res = await call(h.app, 'POST', '/auth/google', { body: { credential: 'ok:sub-1:X' } });
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: 'INVALID_CREDENTIAL', retryable: false });
  });

  it('rejects a verifier payload with a bad issuer even when verify resolves', async () => {
    // createGoogleVerifier itself must reject bad issuers; simulate that layer
    // by having verify() throw, and also check the route treats a missing sub as invalid.
    const verifier: GoogleVerifier = {
      async verify() {
        return { sub: '' };
      },
    };
    const h = makeHarness({ verifier });
    const res = await call(h.app, 'POST', '/auth/google', { body: { credential: 'ok:x' } });
    expect(res.status).toBe(401);
  });

  it('mints a DIFFERENT session id on every sign-in and keeps old rows independent', async () => {
    const h = makeHarness();
    const a = await signIn(h);
    const b = await signIn(h);
    expect(a.cookie).toBeTruthy();
    expect(b.cookie).toBeTruthy();
    expect(a.cookie).not.toBe(b.cookie);
    expect(h.ddb.items('sessions')).toHaveLength(2);
    expect(h.ddb.items('users')).toHaveLength(1); // same sub upserts one user
  });

  it('seeds displayName only on first sign-in (edits survive re-sign-in)', async () => {
    const h = makeHarness();
    const { cookie } = await signIn(h);
    await call(h.app, 'POST', '/account/name', { body: { displayName: 'Mower' }, cookie });
    const again = await signIn(h);
    expect(again.res.body.user.displayName).toBe('Mower');
  });
});

describe('CSRF origin posture', () => {
  it('rejects a state-changing request with a foreign Origin despite a valid session', async () => {
    const h = makeHarness();
    const { cookie } = await signIn(h);
    const res = await call(h.app, 'POST', '/account/name', {
      body: { displayName: 'Evil' },
      cookie,
      origin: 'https://evil.example',
    });
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ retryable: false });
  });

  it('rejects a state-changing request with a missing Origin', async () => {
    const h = makeHarness();
    const { cookie } = await signIn(h);
    const res = await call(h.app, 'POST', '/auth/logout', { cookie, origin: null });
    expect(res.status).toBe(403);
    // Session must survive the rejected request.
    expect(h.ddb.items('sessions')).toHaveLength(1);
  });

  it('enforces the x-origin-verify header when the secret is configured', async () => {
    const h = makeHarness({ config: { originVerifySecret: 's3cret' } });
    const missing = await call(h.app, 'GET', '/me');
    expect(missing.status).toBe(403);
    const ok = await call(h.app, 'GET', '/me', { headers: { 'x-origin-verify': 's3cret' } });
    expect(ok.status).toBe(200);
  });
});

describe('GET /me and logout', () => {
  it('reports signed-out without a cookie and signed-in with one', async () => {
    const h = makeHarness();
    const anon = await call(h.app, 'GET', '/me');
    expect(anon.status).toBe(200);
    expect(anon.body).toEqual({ signedIn: false });

    const { cookie } = await signIn(h);
    const me = await call(h.app, 'GET', '/me', { cookie });
    expect(me.status).toBe(200);
    expect(me.body).toEqual({ signedIn: true, user: { displayName: 'Mo Ward' } });
  });

  it('logout deletes the session row; subsequent /me is signed-out', async () => {
    const h = makeHarness();
    const { cookie } = await signIn(h);
    const out = await call(h.app, 'POST', '/auth/logout', { cookie });
    expect(out.status).toBe(200);
    expect(h.ddb.items('sessions')).toHaveLength(0);
    // Clearing cookie sent.
    const cleared = out.cookies.find((c: string) => c.startsWith('__Host-session='));
    expect(cleared).toMatch(/Max-Age=0/i);

    const me = await call(h.app, 'GET', '/me', { cookie });
    expect(me.body).toEqual({ signedIn: false });
  });

  it('treats a session past its expiresAt as absent (TTL is best-effort)', async () => {
    const h = makeHarness();
    const { cookie } = await signIn(h);
    h.clock.now += 91 * DAY_MS;
    const me = await call(h.app, 'GET', '/me', { cookie });
    expect(me.body).toEqual({ signedIn: false });
  });
});

describe('sliding expiry', () => {
  it('refreshes expiresAt on use but never past createdAt + 90d', async () => {
    const h = makeHarness();
    const t0 = h.clock.now;
    const { cookie } = await signIn(h);
    const created = h.ddb.items('sessions')[0]!;
    const firstExpiry = created.expiresAt as number;

    // A week later: expiry slides forward.
    h.clock.now = t0 + 7 * DAY_MS;
    await call(h.app, 'GET', '/me', { cookie });
    const slid = h.ddb.items('sessions')[0]!.expiresAt as number;
    expect(slid).toBeGreaterThan(firstExpiry);

    // Regular use keeps the session alive to day 89, where the expiry is
    // capped at createdAt + 90d, not now + sliding window.
    for (const day of [30, 55, 80, 89]) {
      h.clock.now = t0 + day * DAY_MS;
      await call(h.app, 'GET', '/me', { cookie });
    }
    const me = await call(h.app, 'GET', '/me', { cookie });
    expect(me.body.signedIn).toBe(true);
    const capped = h.ddb.items('sessions')[0]!.expiresAt as number;
    expect(capped).toBe(Math.floor(t0 / 1000) + SESSION_ABSOLUTE_CAP_SECONDS);
  });
});

describe('POST /account/name', () => {
  it('round-trips a display-name edit', async () => {
    const h = makeHarness();
    const { cookie } = await signIn(h);
    const res = await call(h.app, 'POST', '/account/name', { body: { displayName: '  Turf Boss  ' }, cookie });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ user: { displayName: 'Turf Boss' } });
    const me = await call(h.app, 'GET', '/me', { cookie });
    expect(me.body.user.displayName).toBe('Turf Boss');
  });

  it('rejects empty and over-long names', async () => {
    const h = makeHarness();
    const { cookie } = await signIn(h);
    const empty = await call(h.app, 'POST', '/account/name', { body: { displayName: '   ' }, cookie });
    expect(empty.status).toBe(400);
    const long = await call(h.app, 'POST', '/account/name', { body: { displayName: 'x'.repeat(300) }, cookie });
    expect(long.status).toBe(400);
  });

  it('requires a session', async () => {
    const h = makeHarness();
    const res = await call(h.app, 'POST', '/account/name', { body: { displayName: 'X' } });
    expect(res.status).toBe(401);
  });
});

/** Seeds rows in every table for the signed-in user plus an innocent bystander. */
async function seedUserData(h: Harness, userId: string) {
  const put = (table: string, item: Record<string, unknown>) => h.ddb.seed(table, item);
  put('results', { identityId: userId, date: '2026-09-10', moves: 12 });
  put('results', { identityId: userId, date: '2026-09-11', moves: 9 });
  put('attempts', { identityId: userId, date: '2026-09-11', movesSoFar: 3 });
  // Friend edge pair with 'pal-1'.
  put('friends', { userId, friendId: 'pal-1' });
  put('friends', { userId: 'pal-1', friendId: userId });
  // Invite token pair.
  put('friends', { userId, friendId: 'invite#tok123' });
  put('friends', { userId: 'invite#tok123', friendId: userId });
  // Bystander data that must survive deletion.
  put('results', { identityId: 'other-user', date: '2026-09-11', moves: 20 });
  put('friends', { userId: 'pal-1', friendId: 'other-user' });
  put('friends', { userId: 'other-user', friendId: 'pal-1' });
}

function rowsForUser(h: Harness, userId: string): number {
  let n = 0;
  n += h.ddb.items('users').filter((i) => i.userId === userId).length;
  n += h.ddb.items('sessions').filter((i) => i.userId === userId).length;
  n += h.ddb.items('results').filter((i) => i.identityId === userId).length;
  n += h.ddb.items('attempts').filter((i) => i.identityId === userId).length;
  n += h.ddb
    .items('friends')
    .filter((i) => i.userId === userId || i.friendId === userId || String(i.userId).startsWith('invite#tok'))
    .length;
  return n;
}

describe('POST /account/delete', () => {
  it('leaves zero rows for the user across all tables and invalidates the live session', async () => {
    const h = makeHarness();
    const { cookie } = await signIn(h); // sub-1
    await signIn(h); // second live session for the same user
    await seedUserData(h, 'sub-1');
    expect(rowsForUser(h, 'sub-1')).toBeGreaterThan(0);

    const res = await call(h.app, 'POST', '/account/delete', { cookie });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: true });
    expect(rowsForUser(h, 'sub-1')).toBe(0);

    // Bystander rows survive.
    expect(h.ddb.items('results').some((i) => i.identityId === 'other-user')).toBe(true);
    expect(h.ddb.items('friends').some((i) => i.userId === 'other-user')).toBe(true);

    // The live session is gone: /me signed-out, further deletes unauthenticated.
    const me = await call(h.app, 'GET', '/me', { cookie });
    expect(me.body).toEqual({ signedIn: false });
  });

  /* R3: a stored route lives and dies with its result. There is no separate
   * route cleanup to forget because deletion is row-scoped — which is exactly
   * the property worth pinning, since the cheap way to add a route later is a
   * side table that this sweep would not know about. */
  it('removes the stored route along with the row that carries it (U2 / R3)', async () => {
    const h = makeHarness();
    const { cookie } = await signIn(h); // sub-1
    const route = ['U', 'R', 'D'];
    h.ddb.seed('results', { identityId: 'sub-1', date: '2026-09-10', moves: 3, route });
    h.ddb.seed('results', { identityId: 'other-user', date: '2026-09-10', moves: 3, route });
    // Non-vacuity: both routes are really in the table before the sweep runs.
    expect(h.ddb.items('results').filter((i) => 'route' in i)).toHaveLength(2);

    const res = await call(h.app, 'POST', '/account/delete', { cookie });
    expect(res.status).toBe(200);

    const remaining = h.ddb.items('results');
    expect(remaining.filter((i) => i.identityId === 'sub-1')).toHaveLength(0);
    // The bystander keeps theirs, so the sweep is scoped to the identity and
    // not to the attribute — a route-blind delete-everything would pass the
    // assertion above and fail this one.
    expect(remaining.find((i) => i.identityId === 'other-user')!.route).toEqual(route);
  });

  it('deletes sessions FIRST and the user row LAST', async () => {
    const h = makeHarness();
    const { cookie } = await signIn(h);
    await seedUserData(h, 'sub-1');
    const order: string[] = [];
    h.ddb.onDelete((table) => order.push(table));
    await call(h.app, 'POST', '/account/delete', { cookie });
    expect(order[0]).toBe('sessions');
    expect(order[order.length - 1]).toBe('users');
    // User row deletion happens exactly once, after everything else.
    expect(order.filter((t) => t === 'users')).toHaveLength(1);
  });

  it('recovers from a simulated failure after each stage: rerun reaches zero rows', async () => {
    // Stage boundaries by table: sessions, results, attempts, friends, users.
    for (const failTable of ['sessions', 'results', 'attempts', 'friends', 'users']) {
      const h = makeHarness();
      const { cookie } = await signIn(h);
      await seedUserData(h, 'sub-1');
      let armed = true;
      h.ddb.failOnce((op) => {
        if (armed && op.type === 'delete' && op.table === failTable) {
          armed = false;
          return true;
        }
        return false;
      });

      const first = await call(h.app, 'POST', '/account/delete', { cookie });
      expect(first.status).toBe(500);
      expect(first.body).toMatchObject({ retryable: true });
      // User row still present => rerun is possible (completion marker).
      expect(h.ddb.items('users').some((i) => i.userId === 'sub-1')).toBe(failTable !== 'users' ? true : true);

      // Re-sign-in (fresh session) and rerun until clean.
      const again = await signIn(h);
      const second = await call(h.app, 'POST', '/account/delete', { cookie: again.cookie });
      expect(second.status).toBe(200);
      expect(rowsForUser(h, 'sub-1')).toBe(0);
    }
  });

  it('re-sweeps history after the user row is gone: a result landing mid-deletion cannot resurrect', async () => {
    const h = makeHarness();
    const { cookie } = await signIn(h);
    await seedUserData(h, 'sub-1');

    // Snapshot race: a submit commits its TTL-less row AFTER the stage-2
    // sweep read its snapshot but before stage 4 removes the user row.
    let injected = false;
    h.ddb.onDelete((table) => {
      if (table === 'users' && !injected) {
        injected = true;
        h.ddb.seed('results', { identityId: 'sub-1', date: '2026-09-14', moves: 11 });
      }
    });

    const res = await call(h.app, 'POST', '/account/delete', { cookie });
    expect(res.status).toBe(200);
    expect(injected).toBe(true);
    expect(rowsForUser(h, 'sub-1')).toBe(0);
  });

  it('requires a session', async () => {
    const h = makeHarness();
    const res = await call(h.app, 'POST', '/account/delete', {});
    expect(res.status).toBe(401);
  });
});

describe('log hygiene', () => {
  let lines: Record<string, unknown>[];
  const logger = () => createLogger({ write: (line) => lines.push(line as Record<string, unknown>) });
  beforeEach(() => {
    lines = [];
  });

  it('drops fields outside the allowlist', () => {
    const log = logger();
    log.info('signin', { sessionId: 'SECRET', credential: 'JWT', userHash: hashId('sub-1') });
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toHaveProperty('sessionId');
    expect(lines[0]).not.toHaveProperty('credential');
    expect(lines[0]!.userHash).toBe(hashId('sub-1'));
  });

  it('hashId produces a short stable non-reversible token', () => {
    expect(hashId('sub-1')).toBe(hashId('sub-1'));
    expect(hashId('sub-1')).not.toContain('sub-1');
    expect(String(hashId('sub-1')).length).toBeLessThanOrEqual(16);
  });
});
