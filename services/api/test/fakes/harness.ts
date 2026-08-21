/* Shared API test harness.
 *
 * Extracted from friends.test.ts so hidden-optimal.test.ts imports ONE clock
 * definition instead of copying it. That matters more than ordinary reuse:
 * `GET /friends/today` returns `result: null` for every friend whenever the
 * requested date is not the current puzzle, so a suite whose `D` drifts
 * outside the window would pass green with the gate entirely absent. Sharing
 * `NOW`/`TODAY` makes that drift impossible rather than unlikely.
 */
import { API_PREFIX } from '@mowkoban/api-contract';
import { FakeDdb } from './ddb';
import { createApp, type App, type AppDeps } from '../../src/app';
import type { ApiConfig } from '../../src/lib/config';
import type { ApiEventV2 } from '../../src/lib/http';
import type { GoogleVerifier } from '../../src/auth/google';
import { InvalidCredentialError } from '../../src/auth/google';
import { createLogger } from '../../src/lib/log';

export const SITE_ORIGIN = 'https://mowkoban.test';
/** 12:00Z so the calendar date is unambiguous in every timezone. */
export const NOW = Date.parse('2026-09-14T12:00:00Z');
export const TODAY = '2026-09-14';

export const config: ApiConfig = {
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

export const stubVerifier: GoogleVerifier = {
  async verify(credential: string) {
    const parts = credential.split(':');
    if (parts[0] !== 'ok' || !parts[1]) throw new InvalidCredentialError('bad credential');
    return { sub: parts[1], name: parts[2] || undefined };
  },
};

export interface Harness {
  ddb: FakeDdb;
  app: App;
  clock: { now: number };
}

export function makeHarness(extra: Partial<AppDeps> = {}): Harness {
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
export function seedResult(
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

export interface CallOpts {
  body?: unknown;
  origin?: string | null;
  cookie?: string | undefined;
  headers?: Record<string, string>;
  query?: Record<string, string>;
}

export function event(method: string, path: string, opts: CallOpts = {}): ApiEventV2 {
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

export async function call(app: App, method: string, path: string, opts: CallOpts = {}) {
  const res = await app(event(method, path, opts));
  return {
    status: res.statusCode,
    cookies: res.cookies ?? [],
    body: res.body ? JSON.parse(res.body) : undefined,
    rawBody: res.body,
  };
}

/** Sign in and return the session cookie pair. */
export async function signIn(h: Harness, credential: string): Promise<string> {
  const res = await call(h.app, 'POST', '/auth/google', { body: { credential } });
  if (res.status !== 200) throw new Error(`signIn failed: ${res.status}`);
  return res.cookies.find((c: string) => c.startsWith('__Host-session='))!.split(';')[0]!;
}
