/* U3 GET /solution tests (red-first, per the go-live plan).
 *
 * The optimal route is revealed ONLY when BOTH gates pass:
 *   (a) GLOBAL: the date's successor has been released (window.ts
 *       isRouteRevealed), which is the same instant the date stopped being
 *       current and the same instant official submissions for it stopped
 *       (score/routes.ts isLate). One comparison behind all three, so no
 *       identity anywhere can still record late:false when a route is public.
 *   (b) PER-IDENTITY: the requesting identity (session cookie wins, else
 *       x-anon-id — same resolution as GET /result) holds a recorded result
 *       for the date. Beta rows satisfy this.
 * Everything else is a 404 in the shared error envelope, and no 404 body ever
 * carries the solution (hidden-optimal rule).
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
import { windowClosesAt } from '../src/score/window';

const SITE_ORIGIN = 'https://mowkoban.test';

/** Official-era "today": 12:00Z means 2026-09-14 is valid in every timezone. */
const NOW = Date.parse('2026-09-14T12:00:00Z');
const TODAY = '2026-09-14';
/** Archived official date: its successor released well before NOW. */
const ARCHIVED = '2026-09-10';
/** Beta-era dates (before OPEN_BETA_END_DATE 2026-08-17). */
const BETA_LIVE_NOW = Date.parse('2026-08-15T12:00:00Z');
const BETA_DATE = '2026-08-15';
const FUTURE = '2026-09-20';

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
  // Day items persist the solution (services/pipeline/src/layout.ts).
  // '2026-03-08' is the spring-forward date: its puzzle day is 23 hours long.
  for (const date of ['2026-03-08', BETA_DATE, '2026-08-16', ARCHIVED, '2026-09-13', TODAY, FUTURE]) {
    ddb.seed('bank', {
      date,
      kind: 'day',
      level: gen.level,
      solution: { cells: gen.solution.cells, directions: SOLUTION },
      moves: gen.optimalMoves,
      optimalMoves: gen.optimalMoves,
    });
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
    raw: res.body,
    body: res.body ? JSON.parse(res.body) : undefined,
  };
}

async function signIn(h: Harness, credential = 'ok:sub-1:Mo Ward') {
  const res = await call(h.app, 'POST', '/auth/google', { body: { credential } });
  return res.cookies.find((c: string) => c.startsWith('__Host-session='))?.split(';')[0];
}

function getSolution(h: Harness, date: string, opts: CallOpts = {}) {
  return call(h.app, 'GET', '/solution', { ...opts, query: { date } });
}

/** A 404 must use the shared envelope and never leak the route (scenario 7). */
function expectHiddenNotFound(res: { status: number; raw: string; body: unknown }) {
  expect(res.status).toBe(404);
  expect(res.body).toMatchObject({ code: 'not-found', retryable: false });
  expect(res.body).not.toHaveProperty('directions');
  expect(res.raw).not.toContain(JSON.stringify(SOLUTION));
}

describe('GET /solution global archival gate (scenario 1, 5)', () => {
  it('404s for the LIVE date even when the identity already holds a result (post-launch)', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, TODAY);
    const res = await getSolution(h, TODAY, { headers: { 'x-anon-id': ANON } });
    expectHiddenNotFound(res);
  });

  it('404s for the LIVE date on a beta date too', async () => {
    const h = makeHarness();
    h.clock.now = BETA_LIVE_NOW;
    seedResult(h.ddb, ANON, BETA_DATE);
    const res = await getSolution(h, BETA_DATE, { headers: { 'x-anon-id': ANON } });
    expectHiddenNotFound(res);
  });

  it("reveals exactly at the successor's release instant, not a millisecond before", async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, '2026-09-13');
    // 2026-09-13 stops being current when 2026-09-14 is released (05:00Z).
    const revealsAt = windowClosesAt('2026-09-13');
    expect(revealsAt).toBe(Date.parse('2026-09-14T05:00:00Z'));

    h.clock.now = revealsAt - 1;
    expectHiddenNotFound(await getSolution(h, '2026-09-13', { headers: { 'x-anon-id': ANON } }));

    h.clock.now = revealsAt;
    const ok = await getSolution(h, '2026-09-13', { headers: { 'x-anon-id': ANON } });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ date: '2026-09-13', directions: SOLUTION });
  });

  // The reveal is defined as the successor's release, so it tracks the short
  // day rather than a fixed 24 hours. A "+24h" rule would still be hiding this.
  it('reveals a 23-hour day after 23 hours', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, '2026-03-08');
    h.clock.now = Date.parse('2026-03-09T05:00:00Z');
    const ok = await getSolution(h, '2026-03-08', { headers: { 'x-anon-id': ANON } });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ date: '2026-03-08', directions: SOLUTION });
  });

  it('404s for a pre-archival future date', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, FUTURE);
    const res = await getSolution(h, FUTURE, { headers: { 'x-anon-id': ANON } });
    expectHiddenNotFound(res);
  });
});

describe('GET /solution per-identity gate (scenarios 2, 3, 4, 6)', () => {
  it('reveals an archived beta date the anonymous identity completed', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, BETA_DATE);
    const res = await getSolution(h, BETA_DATE, { headers: { 'x-anon-id': ANON } });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ date: BETA_DATE, directions: SOLUTION });
  });

  it('reveals an archived official date the signed-in identity completed (session wins)', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    seedResult(h.ddb, 'sub-1', ARCHIVED);
    const res = await getSolution(h, ARCHIVED, { cookie });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ date: ARCHIVED, directions: SOLUTION });
  });

  it('404s for an archived date the identity has NOT played', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, BETA_DATE); // a different date only
    const res = await getSolution(h, ARCHIVED, { headers: { 'x-anon-id': ANON } });
    expectHiddenNotFound(res);
  });

  it("404s for an archived date another identity played (results don't leak across identities)", async () => {
    const h = makeHarness();
    seedResult(h.ddb, 'b'.repeat(32), ARCHIVED);
    const res = await getSolution(h, ARCHIVED, { headers: { 'x-anon-id': ANON } });
    expectHiddenNotFound(res);
  });

  it('404s with no identity at all', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, ARCHIVED);
    const res = await getSolution(h, ARCHIVED);
    expectHiddenNotFound(res);
  });

  it('400s on a malformed date', async () => {
    const h = makeHarness();
    const res = await getSolution(h, 'not-a-date', { headers: { 'x-anon-id': ANON } });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_REQUEST');
  });
});

describe('GET /solution bank item guards (final gate)', () => {
  it('404s when both earlier gates pass but the bank day item has no stored solution', async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, ARCHIVED);
    // Re-seed the bank row for ARCHIVED without a `solution` field.
    h.ddb.seed('bank', { date: ARCHIVED, kind: 'day', level: gen.level, optimalMoves: gen.optimalMoves });
    const res = await getSolution(h, ARCHIVED, { headers: { 'x-anon-id': ANON } });
    expectHiddenNotFound(res);
  });

  it("404s when both earlier gates pass but the bank item's kind is not 'day'", async () => {
    const h = makeHarness();
    seedResult(h.ddb, ANON, ARCHIVED);
    // Re-seed the bank row for ARCHIVED as a non-day kind, solution present.
    h.ddb.seed('bank', {
      date: ARCHIVED,
      kind: 'notice',
      level: gen.level,
      solution: { cells: gen.solution.cells, directions: SOLUTION },
      optimalMoves: gen.optimalMoves,
    });
    const res = await getSolution(h, ARCHIVED, { headers: { 'x-anon-id': ANON } });
    expectHiddenNotFound(res);
  });
});

/* ---- U3: the requester's own route rides along on the reveal ------------ */

/**
 * Deliberately NOT the optimal route, and deliberately 12 moves — the move
 * count seedResult records. Two reasons it must differ from SOLUTION: the
 * hidden-path assertions below look for each sequence in the RAW body, so a
 * shared array would let a leak of one hide behind the absence of the other;
 * and a 200 that echoed the optimal back as `ownRoute` would pass a test
 * written against `SOLUTION` while serving the wrong player's line.
 */
const OWN_ROUTE: Direction[] = ['U', 'U', 'R', 'R', 'D', 'D', 'L', 'R', 'U', 'D', 'L', 'R'];

/** A 404 that must not leak EITHER route (the optimal or the identity's own). */
function expectHidesBothRoutes(res: { status: number; raw: string; body: unknown }) {
  expectHiddenNotFound(res);
  expect(res.raw).not.toContain(JSON.stringify(OWN_ROUTE));
  expect(res.body).not.toHaveProperty('ownRoute');
}

describe('GET /solution own route (R10 server half, R11, R12)', () => {
  it('serves the signed-in identity its own stored route on a revealed date', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    seedResult(h.ddb, 'sub-1', ARCHIVED, { route: OWN_ROUTE });
    const res = await getSolution(h, ARCHIVED, { cookie });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ date: ARCHIVED, directions: SOLUTION, ownRoute: OWN_ROUTE });
  });

  it('404s on an UNREVEALED date without leaking the stored route (R11)', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    seedResult(h.ddb, 'sub-1', TODAY, { route: OWN_ROUTE });
    expectHidesBothRoutes(await getSolution(h, TODAY, { cookie }));
  });

  it('omits ownRoute entirely when the row stores none — 200, not an error or []', async () => {
    /* The pre-U2 population is every row recorded before routes were stored,
     * so this is the common case, not an edge one. It must be indistinguishable
     * from the reveal this route has always served: same status, same keys. */
    const h = makeHarness();
    const cookie = await signIn(h);
    seedResult(h.ddb, 'sub-1', ARCHIVED);
    const res = await getSolution(h, ARCHIVED, { cookie });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ date: ARCHIVED, directions: SOLUTION });
    expect(Object.keys(res.body as object)).toEqual(['date', 'directions']);
  });

  /* R12 in one assertion. Three different reasons to withhold a route must
   * produce ONE byte sequence, because a client that can tell them apart can
   * ask "does a route exist for this date?" without being allowed to see it.
   * Comparing the raw bodies rather than the parsed objects is the point: key
   * ORDER and whitespace are observable too. */
  it('withholds identically whether the date is unrevealed, unplayed, or has no solution', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);

    // (a) played + a route stored, but the date is still live.
    seedResult(h.ddb, 'sub-1', TODAY, { route: OWN_ROUTE });
    const unrevealed = await getSolution(h, TODAY, { cookie });

    // (b) revealed, but this identity never played it.
    const unplayed = await getSolution(h, '2026-08-16', { cookie });

    // (c) revealed and played, but the bank row carries no solution at all.
    seedResult(h.ddb, 'sub-1', ARCHIVED, { route: OWN_ROUTE });
    h.ddb.seed('bank', {
      date: ARCHIVED,
      kind: 'day',
      level: gen.level,
      optimalMoves: gen.optimalMoves,
    });
    const noSolution = await getSolution(h, ARCHIVED, { cookie });

    for (const res of [unrevealed, unplayed, noSolution]) expectHidesBothRoutes(res);
    expect(unplayed.raw).toBe(unrevealed.raw);
    expect(noSolution.raw).toBe(unrevealed.raw);
  });

  /* The composed boundary. Two per-gate tests can both be green while the
   * COMBINATION leaks — see
   * docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md,
   * which is the same defect this file's sibling hidden-optimal.test.ts exists
   * for. So: one fixture, one date, one stored route, and all four
   * (revealed x identity-match) cells evaluated against it. Only the cell where
   * BOTH hold may carry the route, and the other three must be one body. */
  it('evaluates reveal-state x identity-match as a matrix over one fixture', async () => {
    const h = makeHarness();
    const owner = await signIn(h, 'ok:sub-owner:Owner');
    const other = await signIn(h, 'ok:sub-other:Other');
    seedResult(h.ddb, 'sub-owner', ARCHIVED, { route: OWN_ROUTE });
    // `other` holds a result for the SAME date, so the per-identity gate is
    // passed by both callers and only the row lookup separates them. Without
    // this the "other identity" cell would 404 at the gate and prove nothing
    // about whose route gets served.
    seedResult(h.ddb, 'sub-other', ARCHIVED);

    const revealsAt = windowClosesAt(ARCHIVED);
    const at = async (now: number, cookie: string | undefined) => {
      h.clock.now = now;
      return getSolution(h, ARCHIVED, { cookie });
    };

    // revealed x owner: the only cell that may carry the route.
    const hit = await at(NOW, owner);
    expect(hit.status).toBe(200);
    expect(hit.body).toEqual({ date: ARCHIVED, directions: SOLUTION, ownRoute: OWN_ROUTE });

    // revealed x other identity: 200 (they played it too), no route of theirs
    // to serve, and above all not the OWNER's.
    const otherIdentity = await at(NOW, other);
    expect(otherIdentity.status).toBe(200);
    expect(otherIdentity.body).toEqual({ date: ARCHIVED, directions: SOLUTION });
    expect(otherIdentity.raw).not.toContain(JSON.stringify(OWN_ROUTE));

    // unrevealed x owner, and unrevealed x other: one body, no routes at all.
    const beforeReveal = revealsAt - 1;
    const earlyOwner = await at(beforeReveal, owner);
    const earlyOther = await at(beforeReveal, other);
    for (const res of [earlyOwner, earlyOther]) expectHidesBothRoutes(res);
    expect(earlyOther.raw).toBe(earlyOwner.raw);
  });
});
