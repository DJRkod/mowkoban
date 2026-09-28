/* U10 scoring referee tests: written before implementation (red-first).
 *
 * The server is the referee: it replays the submitted directions against the
 * bank's day item, enforces the release window, one official result per
 * identity x date, idempotent resubmission, and durable aggregates.
 *
 * DynamoDB is the in-memory fake in test/fakes/ddb.ts; the fixture level is
 * generated via game-core's generateLevel with a fixed seed so the optimal
 * solution is known, plus a tiny handcrafted level with a known fence for the
 * fence-crossing rejection.
 */
import { describe, expect, it } from 'vitest';
import { QueryCommand, type QueryCommandInput } from '@aws-sdk/lib-dynamodb';
import { API_PREFIX } from '@mowkoban/api-contract';
import { generateLevel } from '@mowkoban/game-core/generate';
import type { Direction, Level } from '@mowkoban/game-core';
import windowVectors from '../../../packages/game-core/src/window-vectors.json';
import { FakeDdb, type FakeOp } from './fakes/ddb';
import { createApp, type App } from '../src/app';
import type { ApiConfig } from '../src/lib/config';
import type { ApiEventV2 } from '../src/lib/http';
import type { GoogleVerifier } from '../src/auth/google';
import { InvalidCredentialError } from '../src/auth/google';
import { createLogger } from '../src/lib/log';
import { ANON_TTL_SECONDS } from '../src/score/ttl';
import {
  MAX_COUNTED_DEVIATION,
  allPlayersAverage,
  isBeforeAveragingStarted,
} from '../src/score/allPlayersAverage';
import { isCurrentPuzzle, isLateSubmission, isRouteRevealed, windowClosesAt } from '../src/score/window';
import { createMintLimiter } from '../src/score/rateLimit';

const SITE_ORIGIN = 'https://mowkoban.test';

/** The clock all tests start at (12:00Z means TODAY is valid in every timezone). */
const NOW = Date.parse('2026-09-14T12:00:00Z');
const TODAY = '2026-09-14';

/** A ProjectionExpression as the exact attribute set it asks for.
 *
 * Projections are asserted as SETS rather than with `toContain`, because
 * substring matching cannot tell a term from a sibling that contains it:
 * `toContain('moves')` is satisfied by `optimalMoves`, so that form survives
 * deleting the very field it names. Same helper shape as stats.test.ts.
 */
const attrsOf = (projection: string): string[] =>
  projection
    .split(',')
    .map((token) => token.trim())
    .sort();

/** The deploy-configured suppression boundary these tests run against.
 *
 * A test-local value, NOT imported from the source — the production value now
 * arrives from deploy config, so there is no constant to import, and a test
 * that fetched it from the code under test would be feeding the subject its
 * own oracle (which is exactly how the old constant became untestable). */
const START = '2026-08-21';

const config: ApiConfig = {
  googleClientId: 'test-client-id.apps.googleusercontent.com',
  siteOrigins: [SITE_ORIGIN],
  ownerSubs: [],
  allPlayersAverageStartDate: START,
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

/* Fixture 1: a seeded generated level whose optimal solution is known. */
const gen = generateLevel(5, 5, 0.85, 0, { seed: 1234 });
const SOLUTION: Direction[] = gen.solution.directions;

/* Fixture 2: handcrafted 2x2 with a fence between (0,0) and (1,0).
 * Solution R,D,L mows everything; D from the start crosses the fence. */
const fencedLevel: Level = {
  size: { rows: 2, cols: 2 },
  grid: [
    ['Mowed', 'Grass'],
    ['Grass', 'Grass'],
  ],
  start: { row: 0, col: 0 },
  fences: [[{ row: 0, col: 0 }, { row: 1, col: 0 }]],
};
const FENCED_SOLUTION: Direction[] = ['R', 'D', 'L'];
/* A second COMPLETE route over the same 2x2 board: the trailing R re-enters an
 * already-mowed cell, which replay counts as wasted rather than illegal. U2's
 * "the stored route does not change" scenarios need a route that differs from
 * the one already stored, or they assert nothing. */
const WASTEFUL_FENCED_SOLUTION: Direction[] = [...FENCED_SOLUTION, 'R'];

function dayItem(date: string, level: Level, optimalMoves: number) {
  return {
    date,
    kind: 'day',
    level,
    solution: { cells: [], directions: [] }, // handler must never echo this
    moves: optimalMoves,
    optimalMoves,
    signature: 'sig',
    bucket: 4,
    seed: 1234,
    metrics: {},
    score: 50,
    weightsVersion: 'v1',
    assignedAt: '2026-09-01T00:00:00Z',
    publishedAt: '2026-09-13T00:00:00Z',
  };
}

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

function makeHarness(opts: { log?: ReturnType<typeof createLogger> } = {}): Harness {
  const ddb = new FakeDdb();
  ddb.addTable('users', { pk: 'userId' });
  ddb.addTable('sessions', { pk: 'sessionId', indexes: [{ name: 'byUserId', pk: 'userId' }] });
  ddb.addTable('results', { pk: 'identityId', sk: 'date' });
  ddb.addTable('attempts', { pk: 'identityId', sk: 'date' });
  ddb.addTable('friends', { pk: 'userId', sk: 'friendId' });
  ddb.addTable('bank', { pk: 'date' });
  ddb.addTable('counters', { pk: 'counterId' });
  ddb.seed('bank', dayItem(TODAY, gen.level, gen.optimalMoves));
  ddb.seed('bank', dayItem('2026-09-10', gen.level, gen.optimalMoves));
  ddb.seed('bank', dayItem('2026-09-13', fencedLevel, FENCED_SOLUTION.length));

  const clock = { now: NOW };
  const app = createApp({
    config,
    ddb,
    verifier: stubVerifier,
    log: opts.log ?? createLogger({ write: () => {} }),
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

async function signIn(h: Harness, credential = 'ok:sub-1:Mo Ward') {
  const res = await call(h.app, 'POST', '/auth/google', { body: { credential } });
  const cookie = res.cookies.find((c: string) => c.startsWith('__Host-session='))?.split(';')[0];
  return cookie;
}

function submitBody(overrides: Record<string, unknown> = {}) {
  return {
    date: TODAY,
    attemptId: 'attempt-1',
    directions: SOLUTION,
    clientElapsedMs: SOLUTION.length * 1000,
    ...overrides,
  };
}

describe('window.ts (shared release vectors)', () => {
  // The same file is enumerated by infra/test/date-gate.test.ts against the
  // edge function's independent reimplementation. Both sides must agree, which
  // is the only thing preventing drift between the two runtimes.
  it('evaluates every entry in window-vectors.json correctly', () => {
    expect(windowVectors.length).toBeGreaterThan(5);
    for (const v of windowVectors) {
      const at = `${v.date} at ${v.nowUtc}: ${v.note}`;
      expect(isCurrentPuzzle(v.date, Date.parse(v.nowUtc)), at).toBe(v.isCurrent);
      expect(isRouteRevealed(v.date, Date.parse(v.nowUtc)), at).toBe(v.routeRevealed);
      // Lateness decides whether a result counts, so it belongs in the shared
      // fixture rather than only in assertions derived from the code under test.
      expect(isLateSubmission(v.date, Date.parse(v.nowUtc)), at).toBe(v.late);
    }
  });

  it("closes a date's window at its successor's release instant", () => {
    expect(windowClosesAt('2026-09-14')).toBe(Date.parse('2026-09-15T05:00:00Z'));
    // The 23-hour day: 2026-03-08 closes 23h after it opened, not 24.
    expect(windowClosesAt('2026-03-08')).toBe(Date.parse('2026-03-09T05:00:00Z'));
  });

  it('treats a future-dated submission as late', () => {
    expect(isLateSubmission('2026-09-20', NOW)).toBe(true);
  });

  // The invariant the whole two-gate reveal design exists to enforce: once a
  // date's route is public, NOBODY can still record an official result for it.
  // Asserted directly rather than inferred from the two boundaries separately,
  // because the failure mode is precisely that each boundary looks correct in
  // isolation while they overlap.
  it('never reveals a route while an official submission is still possible', () => {
    for (const date of ['2026-09-13', '2026-03-08', '2026-11-01', '2026-08-25']) {
      const closes = windowClosesAt(date);
      for (const offset of [-3_600_000, -1000, -1, 0, 1, 1000, 60_000, 119_999, 120_000, 300_000]) {
        const now = closes + offset;
        if (isRouteRevealed(date, now)) {
          expect(
            isLateSubmission(date, now),
            `${date}: route revealed at close${offset >= 0 ? '+' : ''}${offset}ms but an official submission is still accepted`,
          ).toBe(true);
        }
      }
    }
  });

  // Literal instants, not values derived from windowClosesAt: an assertion
  // computed from the function under test drifts with it and stays green.
  it('is official exactly while the date is current, with no grace either side', () => {
    expect(isLateSubmission(TODAY, Date.parse('2026-09-14T04:59:59Z'))).toBe(true);
    expect(isLateSubmission(TODAY, Date.parse('2026-09-14T05:00:00Z'))).toBe(false);
    expect(isLateSubmission(TODAY, Date.parse('2026-09-15T04:59:59Z'))).toBe(false);
    expect(isLateSubmission(TODAY, Date.parse('2026-09-15T05:00:00Z'))).toBe(true);
  });
});

describe('POST /score/submit — happy path', () => {
  it('records a valid signed-in solution and returns moves/optimal/wasted, never the solution', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      moves: SOLUTION.length,
      optimalMoves: gen.optimalMoves,
      wasted: 0,
      timeMs: SOLUTION.length * 1000,
      late: false,
    });
    expect(res.body).not.toHaveProperty('solution');
    expect(res.body).not.toHaveProperty('anonId');

    const rows = h.ddb.items('results');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      identityId: 'sub-1',
      date: TODAY,
      moves: SOLUTION.length,
      optimalMoves: gen.optimalMoves,
      wasted: 0,
      late: false,
      flagged: false,
      attemptId: 'attempt-1',
    });
    // Signed-in rows never carry the TTL attribute (KTD10).
    expect(rows[0]).not.toHaveProperty('expiresAt');
  });

  it('carries the derived streak in the submit response (U13 share-card wiring)', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    expect(res.status).toBe(200);
    expect(res.body.streak).toBe(1); // first official result -> streak of 1
  });

  it('increments the per-date aggregate item in the counters table', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    const agg = h.ddb.items('counters').find((i) => i.counterId === `agg#${TODAY}`);
    expect(agg).toMatchObject({
      resultCount: 1,
      deviationSum: 0,
      signedInCount: 1,
      anonCount: 0,
      flaggedCount: 0,
    });
  });
});

/*
 * A run that finishes below the day's stated optimum.
 *
 * This is already the referee's behaviour and these tests change no production
 * code -- they exist because nothing stated it. The handler copies the day's
 * `optimalMoves` onto the result row and never compares it to the player's
 * move count, so such a run is recorded exactly as played. That is what the
 * wrong-optimum signal depends on: the row is the durable evidence that a
 * board's stated best was beaten.
 *
 * Without a pin here, someone adding a plausibility guard beside the existing
 * `flagged` computation has no reason to know it matters, and a clamp would
 * look like a tidy-up rather than the loss of the only record.
 */
describe('POST /score/submit — a run below the day\'s stated optimum', () => {
  /** Re-seed TODAY with an optimum one move above what the route achieves. */
  function withInflatedOptimum(h: Harness, by = 1) {
    h.ddb.seed('bank', dayItem(TODAY, gen.level, SOLUTION.length + by));
  }

  it('records the run as played rather than rejecting it', async () => {
    const h = makeHarness();
    withInflatedOptimum(h);
    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });

    expect(res.status).toBe(200);
    const rows = h.ddb.items('results');
    expect(rows).toHaveLength(1);
    // The player's real count, not clamped up to the stated optimum.
    expect(rows[0]!['moves']).toBe(SOLUTION.length);
    // The day's stated number, unaltered by the run that beat it.
    expect(rows[0]!['optimalMoves']).toBe(SOLUTION.length + 1);
  });

  it('returns the real move count and the stated optimum in the response', async () => {
    const h = makeHarness();
    withInflatedOptimum(h);
    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });

    expect(res.body).toMatchObject({
      moves: SOLUTION.length,
      optimalMoves: SOLUTION.length + 1,
    });
  });

  /* Vacuity pin. Without it, a fixture that silently failed to submit would
   * satisfy "no clamp was applied" by recording nothing at all. Same route,
   * same harness, an honest optimum -- the row must still say the same thing
   * about `moves`, which is what proves the assertions above are about the
   * recorded value. */
  it('records the same move count when the stated optimum is honest', async () => {
    const h = makeHarness();
    withInflatedOptimum(h, 0);
    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });

    expect(res.status).toBe(200);
    const rows = h.ddb.items('results');
    expect(rows[0]!['moves']).toBe(SOLUTION.length);
    expect(rows[0]!['optimalMoves']).toBe(SOLUTION.length);
  });

  it('counts the run in the date\'s below-optimal tally', async () => {
    const h = makeHarness();
    withInflatedOptimum(h);
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });

    const agg = h.ddb.items('counters').find((i) => i.counterId === `agg#${TODAY}`);
    expect(agg).toMatchObject({ resultCount: 1, belowOptimalCount: 1 });
  });

  /* The tally is a VALUE on the single aggregate expression, not a branch. An
   * ordinary run must still write the attribute as 0, and the rest of the
   * aggregate must still increment -- a ConditionExpression or a second update
   * would abort or skip the whole bump for every ordinary submit, which is the
   * failure this assertion exists for. */
  it('writes the tally as zero for an ordinary run rather than skipping the bump', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });

    const agg = h.ddb.items('counters').find((i) => i.counterId === `agg#${TODAY}`);
    expect(agg).toMatchObject({ resultCount: 1, belowOptimalCount: 0 });
  });

  it('does not count a run that merely matches the stated optimum', async () => {
    // Strict inequality: matching the best route is the ordinary achievement,
    // not evidence the stored number is wrong.
    const h = makeHarness();
    withInflatedOptimum(h, 0);
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });

    const agg = h.ddb.items('counters').find((i) => i.counterId === `agg#${TODAY}`);
    expect(agg).toMatchObject({ belowOptimalCount: 0 });
  });

  it('counts two such runs by different identities separately', async () => {
    const h = makeHarness();
    withInflatedOptimum(h);
    const first = await signIn(h, 'ok:sub-1:Mo Ward');
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie: first });
    const second = await signIn(h, 'ok:sub-2:Other Player');
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie: second });

    const agg = h.ddb.items('counters').find((i) => i.counterId === `agg#${TODAY}`);
    expect(agg).toMatchObject({ resultCount: 2, belowOptimalCount: 2 });
  });

  it('logs the affected date, and no identity alongside it', async () => {
    const lines: Record<string, unknown>[] = [];
    const h = makeHarness({
      log: createLogger({ write: (line) => lines.push(line as Record<string, unknown>) }),
    });
    withInflatedOptimum(h);
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });

    const emitted = lines.filter((l) => l['event'] === 'below-optimal-run');
    expect(emitted).toHaveLength(1);
    // The date must SURVIVE the field allowlist. Asserting only the event name
    // would pass over a line carrying nothing, which is the defect the logger's
    // own history records: an unlisted field is dropped silently.
    expect(emitted[0]!['date']).toBe(TODAY);
    // Deliberately no identity here, even though the adjacent score-recorded
    // line carries one. A date beside an identityHash is the pairing the
    // allowlist used to make structurally impossible.
    expect(emitted[0]).not.toHaveProperty('identityHash');
    expect(emitted[0]).not.toHaveProperty('userHash');
    expect(emitted[0]).not.toHaveProperty('sessionHash');
  });

  it('logs nothing for an ordinary run', async () => {
    const lines: Record<string, unknown>[] = [];
    const h = makeHarness({
      log: createLogger({ write: (line) => lines.push(line as Record<string, unknown>) }),
    });
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });

    expect(lines.filter((l) => l['event'] === 'below-optimal-run')).toHaveLength(0);
    // The vacuity pin for the test above: this harness DOES capture submit-path
    // lines, so an empty result there would have meant a broken sink.
    expect(lines.filter((l) => l['event'] === 'score-recorded')).toHaveLength(1);
  });

  it('still refuses an incomplete route on such a day', async () => {
    // The relaxation is about the stored number, never about what counts as a
    // finished lawn. An inflated optimum does not make a short route pass.
    const h = makeHarness();
    withInflatedOptimum(h);
    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ directions: SOLUTION.slice(0, -1) }),
      cookie,
    });

    expect(res.status).toBe(422);
    expect(h.ddb.items('results')).toHaveLength(0);
  });
});

describe('POST /score/submit — replay rejections', () => {
  it('rejects a route crossing a fence with 422 illegal-route; nothing recorded, attempt row intact (AE5)', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/attempt/start', {
      body: { date: '2026-09-13', attemptId: 'a-1' },
      cookie,
    });
    const before = h.ddb.items('attempts');
    expect(before).toHaveLength(1);

    const res = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ date: '2026-09-13', attemptId: 'a-1', directions: ['D', 'R', 'U'] }),
      cookie,
    });
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: 'illegal-route', retryable: false });
    expect(h.ddb.items('results')).toHaveLength(0);
    expect(h.ddb.items('counters')).toHaveLength(0);
    expect(h.ddb.items('attempts')).toEqual(before); // resumable
  });

  it('rejects a legal-but-incomplete sequence with 422 incomplete-route; nothing recorded', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ date: '2026-09-13', directions: ['R'] }),
      cookie,
    });
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: 'incomplete-route', retryable: false });
    expect(h.ddb.items('results')).toHaveLength(0);
  });

  it('404s an unknown date without leaking anything', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ date: '2026-09-12' }),
      cookie,
    });
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ code: 'unknown-date', retryable: false });
  });
});

describe('POST /score/submit — one result per identity x date', () => {
  it('returns the stored score as success on identical resubmission (lost response)', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    const first = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    expect(first.status).toBe(200);
    const again = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
    expect(h.ddb.items('results')).toHaveLength(1);
    // Aggregate counted exactly once.
    const agg = h.ddb.items('counters').find((i) => i.counterId === `agg#${TODAY}`);
    expect(agg?.resultCount).toBe(1);
  });

  it('rejects a different attemptId for an already-recorded date with 409, no overwrite', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    const stored = h.ddb.items('results')[0];
    const res = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ attemptId: 'attempt-2', clientElapsedMs: 999999 }),
      cookie,
    });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'already-played', retryable: false });
    expect(h.ddb.items('results')).toEqual([stored]);
  });
});

/* U2: the route stored beside the result (R1, R2, R18).
 *
 * The route is the one field on this row that no response echoes back, so
 * these assertions are the only place its lifecycle is pinned: written on
 * account rows, absent on anonymous ones, never written without a result, and
 * never rewritten once a result stands.
 */
describe('POST /score/submit — the stored route', () => {
  it('persists the submitted directions on a signed-in row (R1)', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    expect(res.status).toBe(200);
    const row = h.ddb.items('results')[0]!;
    expect(row.route).toEqual(SOLUTION);
    // R13's premise: the stored route and the recorded move count come out of
    // the same replayed run, so a reader may treat a disagreement between them
    // as corruption rather than as a second legitimate shape.
    expect(row.moves).toBe(SOLUTION.length);
  });

  // Covers AE13. The TTL assertion is not decoration: it proves this row took
  // the anonymous branch of the pair of `anonymous` ternaries, so the missing
  // route is the gate doing its job and not a row that was never written.
  it('persists NO route on an anonymous row (AE13 / R18)', async () => {
    const h = makeHarness();
    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody() });
    expect(res.status).toBe(200);
    const row = h.ddb.items('results')[0]!;
    expect(row.identityId).toBe(res.body.anonId);
    expect(row.expiresAt).toBe(Math.floor(h.clock.now / 1000) + ANON_TTL_SECONDS);
    expect(row).not.toHaveProperty('route');
  });

  // R2: a route is only ever written alongside the result the same submission
  // produced, so a submission that records no result records no route either.
  it('persists no row, and so no route, for an illegal or an incomplete route', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    const illegal = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ date: '2026-09-13', attemptId: 'a-1', directions: ['D', 'R', 'U'] }),
      cookie,
    });
    expect(illegal.status).toBe(422);
    const incomplete = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ date: '2026-09-13', attemptId: 'a-1', directions: ['R'] }),
      cookie,
    });
    expect(incomplete.status).toBe(422);
    expect(h.ddb.items('results')).toHaveLength(0);

    // Non-vacuity: the SAME identity and date do store a route the moment the
    // route replays clean, so the empty table above is the rejection at work
    // rather than a harness that never writes here at all.
    const ok = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ date: '2026-09-13', attemptId: 'a-1', directions: FENCED_SOLUTION }),
      cookie,
    });
    expect(ok.status).toBe(200);
    expect(h.ddb.items('results')[0]!.route).toEqual(FENCED_SOLUTION);
  });

  it('leaves the stored route untouched on an idempotent resubmission of the same attempt', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    const body = submitBody({ date: '2026-09-13', attemptId: 'a-1', directions: FENCED_SOLUTION });
    const first = await call(h.app, 'POST', '/score/submit', { body, cookie });
    expect(first.status).toBe(200);

    // Same attemptId, DIFFERENT route. Resending the identical route would
    // pass whether or not the idempotent branch rewrote the row, which is no
    // assertion at all; a wasteful variant makes the rewrite visible.
    const again = await call(h.app, 'POST', '/score/submit', {
      body: { ...body, directions: WASTEFUL_FENCED_SOLUTION },
      cookie,
    });
    expect(again.status).toBe(200);
    const rows = h.ddb.items('results');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.route).toEqual(FENCED_SOLUTION);
    expect(rows[0]!.wasted).toBe(0); // the first run's score, not the resend's
  });

  it("leaves the first run's route standing when a different attempt is refused with 409", async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    const first = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ date: '2026-09-13', attemptId: 'a-1', directions: FENCED_SOLUTION }),
      cookie,
    });
    expect(first.status).toBe(200);

    const res = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ date: '2026-09-13', attemptId: 'a-2', directions: WASTEFUL_FENCED_SOLUTION }),
      cookie,
    });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'already-played' });
    const rows = h.ddb.items('results');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.route).toEqual(FENCED_SOLUTION);
    expect(rows[0]!.attemptId).toBe('a-1');
  });

  /* The submit response is deliberately NOT widened by U2: the client that
   * just played already holds the route it sent, and every extra field here is
   * a field the hidden-optimal rule has to be re-argued about.
   *
   * An EXACT key set rather than a subset match, because a subset match is
   * precisely what a future `...row` spread would slip past unnoticed. */
  it('returns a submit body whose key set is unchanged', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual([
      'beta',
      'late',
      'moves',
      'optimalMoves',
      'streak',
      'timeMs',
      'wasted',
    ]);
  });
});

describe('POST /score/submit — release window', () => {
  it('records an out-of-window claimed date with late:true, never official', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    // 2026-09-10's window closed 2026-09-11T13:00Z; NOW is days later.
    const res = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ date: '2026-09-10' }),
      cookie,
    });
    expect(res.status).toBe(200);
    expect(res.body.late).toBe(true);
    const row = h.ddb.items('results')[0]!;
    expect(row.late).toBe(true);
    // Official semantics: late:false is reserved for in-window submissions.
    const official = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    expect(official.body.late).toBe(false);
  });

  it('accepts a submission arriving one second before the boundary', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    // TODAY's window closes when 2026-09-15 releases, at 05:00Z.
    h.clock.now = Date.parse('2026-09-15T04:59:59Z');
    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    expect(res.status).toBe(200);
    expect(res.body.late).toBe(false);
  });

  // The in-window-start exception is retired: a server-persisted start inside
  // the window no longer buys a signed-in player any time past the boundary.
  // There is also no grace on the far side — at this instant the successor is
  // released and this date's route is public, so an official path here would be
  // an official path to a published answer.
  it('records late one second past the boundary, even with a persisted start', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/attempt/start', {
      body: { date: TODAY, attemptId: 'attempt-1' },
      cookie,
    });
    h.clock.now = Date.parse('2026-09-15T05:00:01Z');
    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    expect(res.status).toBe(200);
    expect(res.body.late).toBe(true);
  });
});

// Covers R10. Lateness is identity-independent — the whole point of retiring
// the in-window-start exception was that anonymous players had no persisted
// start and so were treated strictly worse than signed-in ones.
describe('POST /score/submit — lateness is identity-independent', () => {
  it('treats an anonymous identity exactly like a signed-in one', async () => {
    const inWindow = Date.parse('2026-09-15T04:59:59Z');
    const pastBoundary = Date.parse('2026-09-15T05:00:01Z');

    const anonEarly = makeHarness();
    anonEarly.clock.now = inWindow;
    const a = await call(anonEarly.app, 'POST', '/score/submit', { body: submitBody() });
    expect(a.body.late).toBe(false);

    const anonLate = makeHarness();
    anonLate.clock.now = pastBoundary;
    const b = await call(anonLate.app, 'POST', '/score/submit', { body: submitBody() });
    expect(b.body.late).toBe(true);

    const signed = makeHarness();
    const cookie = await signIn(signed);
    signed.clock.now = pastBoundary;
    const c = await call(signed.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    expect(c.body.late).toBe(b.body.late);
  });
});

describe('POST /score/submit — anonymous identity', () => {
  it('mints an anonymous ID, returns it, and the result row carries a 90-day TTL', async () => {
    const h = makeHarness();
    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody() });
    expect(res.status).toBe(200);
    expect(res.body.anonId).toMatch(/^[0-9a-f]{32}$/);
    const row = h.ddb.items('results')[0]!;
    expect(row.identityId).toBe(res.body.anonId);
    expect(row.expiresAt).toBe(Math.floor(h.clock.now / 1000) + 90 * 24 * 60 * 60);
    const agg = h.ddb.items('counters').find((i) => i.counterId === `agg#${TODAY}`);
    expect(agg).toMatchObject({ anonCount: 1, signedInCount: 0 });
  });

  it('reuses a provided anonId without minting a new one', async () => {
    const h = makeHarness();
    const anonId = 'a'.repeat(32);
    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody({ anonId }) });
    expect(res.status).toBe(200);
    expect(h.ddb.items('results')[0]!.identityId).toBe(anonId);
  });

  it('ignores a stale anonId alongside a session: records to the account, no TTL', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ anonId: 'b'.repeat(32) }),
      cookie,
    });
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('anonId');
    const rows = h.ddb.items('results');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.identityId).toBe('sub-1');
    expect(rows[0]).not.toHaveProperty('expiresAt');
  });

  it('records under the owning account when the anonId carries a live claim marker', async () => {
    const h = makeHarness();
    const anonId = 'a'.repeat(32);
    const nowSec = Math.floor(h.clock.now / 1000);
    // The marker the claim flow writes (claim/routes.ts): credential consumed.
    h.ddb.seed('results', {
      identityId: anonId,
      date: 'meta',
      claimedBy: 'sub-1',
      claimedAt: nowSec,
      expiresAt: nowSec + 90 * 24 * 60 * 60,
    });

    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody({ anonId }) });
    expect(res.status).toBe(200);
    // No minted anonId rides back: the credential is dead.
    expect(res.body).not.toHaveProperty('anonId');

    const rows = h.ddb.items('results').filter((r) => r.date !== 'meta');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ identityId: 'sub-1', date: TODAY });
    // Account row: never a TTL.
    expect(rows[0]).not.toHaveProperty('expiresAt');
    const agg = h.ddb.items('counters').find((i) => i.counterId === `agg#${TODAY}`);
    expect(agg).toMatchObject({ signedInCount: 1, anonCount: 0 });
  });

  it('ignores an EXPIRED claim marker: records under the anonId as before', async () => {
    const h = makeHarness();
    const anonId = 'a'.repeat(32);
    h.ddb.seed('results', {
      identityId: anonId,
      date: 'meta',
      claimedBy: 'sub-1',
      claimedAt: 0,
      expiresAt: Math.floor(h.clock.now / 1000) - 1, // lapsed with the identity
    });
    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody({ anonId }) });
    expect(res.status).toBe(200);
    const rows = h.ddb.items('results').filter((r) => r.date !== 'meta');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.identityId).toBe(anonId);
  });

  it('rate-limits an anonymous-ID minting burst from one IP with 429 retryable', async () => {
    const h = makeHarness();
    let limited;
    for (let i = 0; i < 25; i++) {
      limited = await call(h.app, 'POST', '/score/submit', {
        body: submitBody(),
        headers: { 'x-forwarded-for': '203.0.113.9' },
      });
      if (limited.status === 429) break;
    }
    expect(limited!.status).toBe(429);
    expect(limited!.body).toMatchObject({ retryable: true });
    // A different IP can still mint.
    const other = await call(h.app, 'POST', '/score/submit', {
      body: submitBody(),
      headers: { 'x-forwarded-for': '198.51.100.1' },
    });
    expect(other.status).toBe(200);
  });

  it('keys the mint limiter on the infrastructure-appended XFF entry, not the spoofable first one', async () => {
    const h = makeHarness();
    // The client controls the leading entries; CloudFront appends the viewer
    // address (second-from-last once API Gateway adds its own hop entry).
    let limited;
    for (let i = 0; i < 25; i++) {
      limited = await call(h.app, 'POST', '/score/submit', {
        body: submitBody(),
        headers: { 'x-forwarded-for': `10.${i}.0.1, 203.0.113.50, 172.31.0.9` },
      });
      if (limited.status === 429) break;
    }
    expect(limited!.status).toBe(429); // spoofed first entries did not evade
    // A genuinely different viewer address still mints.
    const other = await call(h.app, 'POST', '/score/submit', {
      body: submitBody(),
      headers: { 'x-forwarded-for': '10.0.0.1, 198.51.100.77, 172.31.0.9' },
    });
    expect(other.status).toBe(200);
  });
});

describe('POST /score/submit — aggregate bump is best-effort', () => {
  it('still returns 200 with the recorded score when the counters update throws', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    h.ddb.failOnce((op) => op.type === 'update' && op.table === 'counters');
    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ moves: SOLUTION.length, late: false });
    // The result committed; only the aggregate increment was lost.
    expect(h.ddb.items('results')).toHaveLength(1);
    expect(h.ddb.items('counters')).toHaveLength(0);
  });
});

describe('POST /score/submit — plausibility flag', () => {
  it('sets flagged:true below the ms-per-move threshold, false at normal pace; never rejects', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    const fast = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ clientElapsedMs: SOLUTION.length * 149 }),
      cookie,
    });
    expect(fast.status).toBe(200);
    expect(h.ddb.items('results')[0]!.flagged).toBe(true);
    const agg = h.ddb.items('counters').find((i) => i.counterId === `agg#${TODAY}`);
    expect(agg?.flaggedCount).toBe(1);

    const cookie2 = await signIn(h, 'ok:sub-2:Flo');
    await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ clientElapsedMs: SOLUTION.length * 1000 }),
      cookie: cookie2,
    });
    const normal = h.ddb.items('results').find((r) => r.identityId === 'sub-2');
    expect(normal!.flagged).toBe(false);
  });
});

describe('attempt endpoints', () => {
  it('attempt-start and moves are successful no-ops for anonymous visitors', async () => {
    const h = makeHarness();
    const start = await call(h.app, 'POST', '/attempt/start', {
      body: { date: TODAY, attemptId: 'a-1' },
    });
    expect(start.status).toBe(200);
    const moves = await call(h.app, 'POST', '/attempt/moves', {
      body: { date: TODAY, attemptId: 'a-1', moves: ['R'] },
    });
    expect(moves.status).toBe(200);
    expect(h.ddb.items('attempts')).toHaveLength(0);
  });

  it('rejects a moves batch carrying a different attemptId than the stored row', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/attempt/start', { body: { date: TODAY, attemptId: 'a-1' }, cookie });
    const res = await call(h.app, 'POST', '/attempt/moves', {
      body: { date: TODAY, attemptId: 'a-OTHER', moves: ['R'] },
      cookie,
    });
    expect(res.status).toBe(409);
    expect(h.ddb.items('attempts')[0]!.moves).toEqual([]);
  });

  it('integration: attempt-start, batched moves, then submit reconstructs and records the same run', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/attempt/start', {
      body: { date: TODAY, attemptId: 'attempt-1' },
      cookie,
    });
    const half = Math.ceil(SOLUTION.length / 2);
    await call(h.app, 'POST', '/attempt/moves', {
      body: { date: TODAY, attemptId: 'attempt-1', moves: SOLUTION.slice(0, half) },
      cookie,
    });
    await call(h.app, 'POST', '/attempt/moves', {
      body: { date: TODAY, attemptId: 'attempt-1', moves: SOLUTION.slice(half) },
      cookie,
    });
    // The server-persisted attempt now holds the full run.
    expect(h.ddb.items('attempts')[0]!.moves).toEqual(SOLUTION);

    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ moves: SOLUTION.length, late: false });
    expect(h.ddb.items('results')).toHaveLength(1);
  });
});

describe('GET /result', () => {
  it('returns the signed-in identity result and 404 when absent', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    const missing = await call(h.app, 'GET', '/result', { query: { date: TODAY }, cookie });
    expect(missing.status).toBe(404);

    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    const res = await call(h.app, 'GET', '/result', { query: { date: TODAY }, cookie });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      date: TODAY,
      moves: SOLUTION.length,
      optimalMoves: gen.optimalMoves,
      wasted: 0,
      late: false,
    });
    expect(res.body).not.toHaveProperty('solution');
  });

  /* A result row carries the move sequence that produced it, and this handler
     builds a response that never mentions it -- so an unprojected read drags a
     whole route across the wire on every recap load. deriveStreak, GET /results
     and the friends board each got a projection for exactly this; this reader
     was the one left behind.

     Two halves, and both are needed. The INPUT assertion is what goes red if
     the projection is dropped (the response is built field by field and looks
     identical either way). The RESPONSE assertion is what goes red if the
     projection omits a field the handler reads -- a real guard only because
     the fake now narrows Get results rather than returning the whole row. */
  it('reads the result row without its stored route', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });

    const gets: Record<string, unknown>[] = [];
    h.ddb.onOp((op) => {
      if (op.type === 'get' && op.table === 'results') gets.push(op.input);
    });
    const res = await call(h.app, 'GET', '/result', { query: { date: TODAY }, cookie });

    expect(res.status).toBe(200);
    // Every field the handler puts on the wire survived the narrowing.
    expect(res.body).toMatchObject({
      date: TODAY,
      moves: SOLUTION.length,
      optimalMoves: gen.optimalMoves,
      wasted: 0,
      late: false,
    });
    expect(JSON.stringify(res.body)).not.toContain('"U"');

    expect(gets).toHaveLength(1);
    const projection = String(gets[0]!.ProjectionExpression);
    expect(projection).not.toContain('route');
    expect(gets[0]!.ExpressionAttributeNames).toMatchObject({ '#date': 'date' });
    // The submit path stored one, so the row really does have a route to omit.
    const row = h.ddb.items('results').find((r) => r.date === TODAY);
    expect(row!.route).toEqual(SOLUTION);
  });

  it('resolves an anonymous identity via the x-anon-id header', async () => {
    const h = makeHarness();
    const submit = await call(h.app, 'POST', '/score/submit', { body: submitBody() });
    const anonId = submit.body.anonId as string;
    const res = await call(h.app, 'GET', '/result', {
      query: { date: TODAY },
      headers: { 'x-anon-id': anonId },
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ date: TODAY, moves: SOLUTION.length });
  });

  it('treats a result row past its expiresAt as absent (TTL helper)', async () => {
    const h = makeHarness();
    const anonId = 'c'.repeat(32);
    h.ddb.seed('results', {
      identityId: anonId,
      date: TODAY,
      moves: 10,
      optimalMoves: 10,
      wasted: 0,
      timeMs: 10_000,
      late: false,
      flagged: false,
      attemptId: 'old',
      createdAt: 0,
      expiresAt: Math.floor(h.clock.now / 1000) - 1, // already past
    });
    const res = await call(h.app, 'GET', '/result', {
      query: { date: TODAY },
      headers: { 'x-anon-id': anonId },
    });
    expect(res.status).toBe(404);
  });
});

describe('GET /results (U14 archive listing)', () => {
  function resultRow(identityId: string, date: string, overrides: Record<string, unknown> = {}) {
    return {
      identityId,
      date,
      moves: 12,
      optimalMoves: 10,
      wasted: 2,
      timeMs: 45_000,
      late: false,
      flagged: false,
      attemptId: `a-${date}`,
      createdAt: 0,
      ...overrides,
    };
  }

  it('returns the signed-in identity rows descending with only {date, moves, optimalMoves, late, beta, hasRoute}', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    h.ddb.seed('results', resultRow('sub-1', '2026-09-01'));
    h.ddb.seed('results', resultRow('sub-1', '2026-09-10', { late: true, moves: 15 }));
    h.ddb.seed('results', resultRow('sub-1', '2026-09-05'));

    const res = await call(h.app, 'GET', '/results', { cookie });
    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      { date: '2026-09-10', moves: 15, optimalMoves: 10, late: true, beta: false, hasRoute: false },
      { date: '2026-09-05', moves: 12, optimalMoves: 10, late: false, beta: false, hasRoute: false },
      { date: '2026-09-01', moves: 12, optimalMoves: 10, late: false, beta: false, hasRoute: false },
    ]);
  });

  it('omits TTL-expired rows', async () => {
    const h = makeHarness();
    const anonId = 'd'.repeat(32);
    h.ddb.seed('results', resultRow(anonId, '2026-09-05', { expiresAt: Math.floor(h.clock.now / 1000) + 60 }));
    h.ddb.seed('results', resultRow(anonId, '2026-09-06', { expiresAt: Math.floor(h.clock.now / 1000) - 1 }));

    const res = await call(h.app, 'GET', '/results', { headers: { 'x-anon-id': anonId } });
    expect(res.status).toBe(200);
    expect(res.body.map((r: { date: string }) => r.date)).toEqual(['2026-09-05']);
  });

  it('resolves an anonymous identity via x-anon-id; a foreign identity sees nothing', async () => {
    const h = makeHarness();
    const anonId = 'e'.repeat(32);
    h.ddb.seed('results', resultRow(anonId, '2026-09-05'));

    const mine = await call(h.app, 'GET', '/results', { headers: { 'x-anon-id': anonId } });
    expect(mine.status).toBe(200);
    expect(mine.body).toHaveLength(1);

    const foreign = await call(h.app, 'GET', '/results', { headers: { 'x-anon-id': 'f'.repeat(32) } });
    expect(foreign.status).toBe(200);
    expect(foreign.body).toEqual([]);

    const anonymous = await call(h.app, 'GET', '/results', {});
    expect(anonymous.status).toBe(200);
    expect(anonymous.body).toEqual([]);
  });

  it('never emits the claim marker row as a phantom entry', async () => {
    const h = makeHarness();
    const anonId = 'a'.repeat(32);
    const nowSec = Math.floor(h.clock.now / 1000);
    h.ddb.seed('results', resultRow(anonId, '2026-09-13', { expiresAt: nowSec + 60 }));
    // The claim flow's marker row shares the identity's partition ('meta'
    // sorts after every YYYY-MM-DD, so it is the first row descending).
    h.ddb.seed('results', {
      identityId: anonId,
      date: 'meta',
      claimedBy: 'sub-9',
      claimedAt: nowSec,
      expiresAt: nowSec + 60,
    });
    const res = await call(h.app, 'GET', '/results', { headers: { 'x-anon-id': anonId } });
    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      { date: '2026-09-13', moves: 12, optimalMoves: 10, late: false, beta: false, hasRoute: false },
    ]);
  });

  it('pages through a history larger than one Query page, still descending', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    const dates: string[] = [];
    for (let i = 1; i <= 120; i++) {
      const d = new Date(Date.UTC(2026, 0, 1) + (i - 1) * 86_400_000).toISOString().slice(0, 10);
      dates.push(d);
      h.ddb.seed('results', resultRow('sub-1', d));
    }
    const res = await call(h.app, 'GET', '/results', { cookie });
    expect(res.status).toBe(200);
    expect(res.body.map((r: { date: string }) => r.date)).toEqual([...dates].reverse());
  });

  /* U3 / R19. The flag exists so a client can find the dates the server has no
   * route for without asking about any of them one at a time; the whole value
   * of routing it through this list instead of GET /solution is that it must
   * NOT carry route data (KTD2). So the assertion is on the EXACT key set, not
   * on `hasRoute` alone: `toMatchObject`, or checking the flag and moving on,
   * would stay green if the route itself were spliced in beside it. */
  it('reports hasRoute per date and carries no route content in any entry', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    // A distinctive sequence, so a leak is findable in the serialized body
    // even if it arrived under a key this test never thought to name.
    const stored: Direction[] = ['U', 'U', 'R', 'R', 'D', 'D', 'L', 'L', 'U', 'R'];
    h.ddb.seed('results', resultRow('sub-1', '2026-09-05', { route: stored }));
    h.ddb.seed('results', resultRow('sub-1', '2026-09-01')); // pre-U2 row: no route

    const res = await call(h.app, 'GET', '/results', { cookie });
    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      { date: '2026-09-05', moves: 12, optimalMoves: 10, late: false, beta: false, hasRoute: true },
      { date: '2026-09-01', moves: 12, optimalMoves: 10, late: false, beta: false, hasRoute: false },
    ]);
    expect(JSON.stringify(res.body)).not.toContain(JSON.stringify(stored));
    for (const entry of res.body as object[]) {
      expect(Object.keys(entry)).toEqual(['date', 'moves', 'optimalMoves', 'late', 'beta', 'hasRoute']);
    }
  });

  /* The listing reads five fields and route PRESENCE, and shares its rows with
   * a stored move sequence -- so it must ask for only those. Asserted on the
   * query INPUT, not on the response body: the body has never carried a route,
   * so it stays green no matter how much crosses the wire to produce it.
   *
   * `date` is a DynamoDB reserved word; a bare token throws ValidationException
   * in production, so the alias is asserted separately from the field list.
   *
   * `route[0]` rather than `route` is the whole point: DynamoDB returns a
   * one-element list when a route exists and omits the attribute when it does
   * not, which is exactly what `hasRoute` asks. */
  it('projects to the fields it reads, aliasing the reserved word and asking route by presence', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    h.ddb.seed('results', resultRow('sub-1', '2026-09-05', { route: ['U', 'R'] }));

    const inputs: Record<string, unknown>[] = [];
    h.ddb.onQuery((table, input) => {
      if (table === 'results') inputs.push(input);
    });
    const res = await call(h.app, 'GET', '/results', { cookie });
    expect(res.status).toBe(200);

    expect(inputs).toHaveLength(1);
    const input = inputs[0]!;
    expect(input.ExpressionAttributeNames).toMatchObject({ '#date': 'date' });
    const projection = String(input.ProjectionExpression);
    /* An exact attribute SET, not a bag of substrings. `toContain('moves')` is
       satisfied by the `moves` inside `optimalMoves`, so the obvious form of
       this assertion stays green with `moves` deleted from the projection --
       a guard that cannot fail for the field most likely to be dropped.
       `expiresAt` is liveItem's TTL check. Mirrors leaderboard.test.ts. */
    expect(attrsOf(projection)).toEqual([
      '#date',
      'expiresAt',
      'late',
      'moves',
      'optimalMoves',
      'route[0]',
    ]);
    // Presence, not payload: the indexed path, never the bare attribute.
    expect(projection).toContain('route[0]');
    expect(projection).not.toMatch(/(^|[\s,])route([\s,]|$)/);
    // The alias exists to keep the bare reserved word off the wire.
    expect(projection).not.toMatch(/(^|[\s,])date([\s,]|$)/);
  });

  /* The projection is only as good as what it actually withholds, so replay the
   * handler's OWN captured query through the fake and look at what it hands
   * back. A future change that projects the whole `route` attribute keeps every
   * body assertion above green -- the route was never in the body -- and turns
   * this one red, which is the only place that cost is visible. */
  it('reports hasRoute exactly, and never has more than one route element to read', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    const stored: Direction[] = ['U', 'U', 'R', 'R', 'D', 'D', 'L', 'L', 'U', 'R'];
    expect(stored.length).toBeGreaterThan(1); // or the assertion below is vacuous
    h.ddb.seed('results', resultRow('sub-1', '2026-09-05', { route: stored }));
    h.ddb.seed('results', resultRow('sub-1', '2026-09-01')); // no route

    const inputs: Record<string, unknown>[] = [];
    h.ddb.onQuery((table, input) => {
      if (table === 'results') inputs.push(input);
    });
    const res = await call(h.app, 'GET', '/results', { cookie });
    expect(res.status).toBe(200);
    expect(res.body.map((r: { date: string; hasRoute: boolean }) => [r.date, r.hasRoute])).toEqual([
      ['2026-09-05', true],
      ['2026-09-01', false],
    ]);

    expect(inputs).toHaveLength(1);
    // The handler's own input, replayed verbatim -- so this reads exactly what
    // the handler read, not a projection this test invented.
    const replayed = await h.ddb.send(new QueryCommand(inputs[0]! as QueryCommandInput));
    const items = (replayed.Items ?? []) as { date: string; route?: unknown }[];
    expect(items).toHaveLength(2);
    const withRoute = items.find((i) => i.date === '2026-09-05')!;
    expect(Array.isArray(withRoute.route)).toBe(true); // still answers hasRoute
    expect(withRoute.route as unknown[]).toHaveLength(1); // ...on one element, not ten
    expect(items.find((i) => i.date === '2026-09-01')!.route).toBeUndefined();
  });
});


/* ---- 003 U1: on-time aggregate counters -------------------------------- */

/** The per-date aggregate item, or undefined. */
function agg(h: Harness, date = TODAY) {
  return h.ddb.items('counters').find((i) => i.counterId === `agg#${date}`);
}

describe('per-date aggregate — on-time counters (003 U1)', () => {
  // The LATE case leads deliberately. The whole value of this unit is what it
  // does NOT count, and a suite that only covered the on-time path would pass
  // against an unconditional `ADD onTimeCount :one` — the exact bug the
  // valued-not-branched shape (KTD2) exists to prevent.
  it('R2/AE3: a late result moves the all-inclusive counters and NOT the on-time ones', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    // 2026-09-10's window closed long before NOW, so this records late:true.
    const res = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ date: '2026-09-10' }),
      cookie,
    });
    expect(res.body.late, 'fixture must actually be late or this proves nothing').toBe(true);

    expect(agg(h, '2026-09-10')).toMatchObject({
      resultCount: 1,
      deviationSum: 0,
      onTimeCount: 0,
      onTimeDeviationSum: 0,
    });
  });

  it('an on-time result increments both on-time attributes by its over-optimal', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    expect(res.body.late).toBe(false);
    // SOLUTION is the optimal route, so over-optimal is 0 here — which makes
    // the count the load-bearing assertion. A non-zero deviation is covered by
    // the mixed-date case below.
    expect(agg(h)).toMatchObject({ onTimeCount: 1, onTimeDeviationSum: 0 });
  });

  /* A run BELOW the stated optimum contributes zero, not a negative.
   *
   * `onTimeDeviationSum` feeds the all-player average, which players read. A
   * negative contribution drags that figure below zero -- a number nobody can
   * interpret on a surface answering "how did everyone do". The cap above
   * already existed; this is the matching floor. */
  it('floors a below-optimum run at zero in the on-time deviation sum', async () => {
    const h = makeHarness();
    h.ddb.seed('bank', dayItem(TODAY, gen.level, SOLUTION.length + 5));
    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    expect(res.body.late, 'fixture must be on time or this proves nothing').toBe(false);

    expect(agg(h)).toMatchObject({ onTimeCount: 1, onTimeDeviationSum: 0 });
    // The operator-facing sum is deliberately NOT floored (KTD6): a negative
    // there is the signal that the stored optimum is wrong.
    expect(agg(h)!['deviationSum']).toBe(-5);
  });

  it('AE7/R8: the five pre-existing attributes are untouched on a mixed date', async () => {
    // The owner stats page reads these on trust. If this feature changed any
    // of them, that page would silently start reporting different numbers.
    const h = makeHarness();
    const a = await signIn(h, 'ok:sub-a:Ann');
    const b = await signIn(h, 'ok:sub-b:Bo');
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie: a });
    // Same date, second identity, submitted late by moving the clock past the
    // window rather than by changing the date — so both rows land on ONE
    // aggregate item and the mixed case is real.
    h.clock.now = Date.parse('2026-09-20T12:00:00Z');
    const late = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie: b });
    expect(late.body.late, 'second submission must be late').toBe(true);

    expect(agg(h)).toMatchObject({
      resultCount: 2, // all-inclusive: both
      deviationSum: 0,
      anonCount: 0,
      signedInCount: 2,
      flaggedCount: 0,
      onTimeCount: 1, // on-time: only the first
      onTimeDeviationSum: 0,
    });
  });

  it('AE4: an anonymous and a signed-in on-time result both count', async () => {
    const h = makeHarness();
    const anon = await call(h.app, 'POST', '/score/submit', { body: submitBody() });
    expect(anon.status).toBe(200);
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });

    expect(agg(h)).toMatchObject({ anonCount: 1, signedInCount: 1, onTimeCount: 2 });
  });

  it('an aggregate item written before this change reads as 0, not undefined-throws', async () => {
    // Pre-003 items carry none of the new attributes (KTD3). ADD on a missing
    // numeric attribute treats it as 0, so a legacy item must simply start
    // accumulating rather than failing the write.
    const h = makeHarness();
    h.ddb.seed('counters', {
      counterId: `agg#${TODAY}`,
      resultCount: 5,
      deviationSum: 12,
      anonCount: 2,
      signedInCount: 3,
      flaggedCount: 0,
    });
    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    expect(res.status).toBe(200);

    expect(agg(h)).toMatchObject({
      resultCount: 6, // legacy value carried forward
      onTimeCount: 1, // new attribute started from an implicit 0
      onTimeDeviationSum: 0,
    });
  });

  it('the idempotent resubmission path does not double-increment', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    const again = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    expect(again.status).toBe(200);

    expect(agg(h)).toMatchObject({ resultCount: 1, onTimeCount: 1 });
  });

  it('a live row is already-played and never re-bumps the aggregate', async () => {
    // The OUTCOME half of the race guard (#7): a second submit against a live
    // row must 409 and leave the aggregate untouched.
    //
    // Read the next test before trusting this one. FakeDdb is a synchronous
    // Map, so it is ALWAYS strongly consistent and can never interleave two
    // submits. Both halves of the actual fix — the ConsistentRead on the
    // recovery read, and the ConditionExpression on the replacement Put — are
    // therefore invisible to any behavioural test here: deleting either leaves
    // this test green. Verified, not assumed. The mechanisms are asserted
    // directly below instead.
    const h = makeHarness();
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    expect(agg(h)).toMatchObject({ resultCount: 1, onTimeCount: 1 });

    const second = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ attemptId: 'a-different-attempt' }),
      cookie,
    });
    expect(second.status, 'a live row is already-played, never replaceable').toBe(409);
    expect(agg(h)).toMatchObject({ resultCount: 1, onTimeCount: 1 });
    expect(h.ddb.items('results')).toHaveLength(1);
  });

  it('#7: the recovery read is consistent and the replacement Put is guarded', async () => {
    /* The MECHANISM half, asserted directly because the fake cannot express
     * the failure. Same reasoning as the KTD16 ConsistentRead test above: when
     * the environment structurally cannot reproduce a race, assert the call
     * shape rather than pretend a behavioural test covers it.
     *
     * What each mechanism defends:
     *   - ConsistentRead on the recovery loadResult: an eventually-consistent
     *     read can miss a row a CONCURRENT submit just wrote — the very race
     *     that caused this conditional-check failure — and a stale "absent"
     *     answer routes the loser into the replacement path.
     *   - ConditionExpression on the replacement Put: read-then-write is not
     *     atomic even with a consistent read, so the write itself must assert
     *     the expiry it is premised on. Without it, the loser re-runs
     *     bumpAggregate and double-counts one human into the floor.
     */
    const h = makeHarness();
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });

    const seen: FakeOp[] = [];
    h.ddb.failOnce((op) => {
      seen.push(op);
      return false;
    });
    // Force the conditional-check recovery path: same identity+date, new id.
    await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ attemptId: 'a-different-attempt' }),
      cookie,
    });

    const recoveryRead = seen.find((o) => o.type === 'get' && o.table === 'results');
    expect(recoveryRead, 'no results read on the recovery path').toBeDefined();
    expect(recoveryRead?.input['ConsistentRead']).toBe(true);
  });

  it('#7: the TTL-replacement Put is guarded by the expiry it assumes', async () => {
    // The second mechanism, asserted on the REAL call. Reaching it needs the
    // replacement branch to actually run, which needs a genuinely expired row —
    // so this drives the anonymous TTL path rather than reading source.
    const h = makeHarness();
    const first = await call(h.app, 'POST', '/score/submit', { body: submitBody() });
    const anonId = first.body.anonId as string;
    h.clock.now = NOW + (ANON_TTL_SECONDS + 60) * 1000;

    const seen: FakeOp[] = [];
    h.ddb.failOnce((op) => {
      seen.push(op);
      return false;
    });
    const replaced = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ anonId }),
    });
    expect(replaced.status).toBe(200);

    // The replacement Put is the results write that carries a condition
    // mentioning expiresAt. The FIRST Put on this path is the optimistic
    // attribute_not_exists one that failed; this is the guarded retry.
    const guarded = seen.filter(
      (o) =>
        o.type === 'put' &&
        o.table === 'results' &&
        String(o.input['ConditionExpression'] ?? '').includes('expiresAt'),
    );
    expect(
      guarded,
      'the TTL-replacement Put lost its guard — a stale read can now re-bump',
    ).toHaveLength(1);
    expect(guarded[0]?.input['ConditionExpression']).toBe(
      'attribute_not_exists(identityId) OR expiresAt <= :nowSec',
    );
  });

  it('KTD6: a failing counters write still returns the recorded score', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    h.ddb.failOnce((op) => op.type === 'update' && op.table === 'counters');
    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    expect(res.status).toBe(200);
    expect(h.ddb.items('results')).toHaveLength(1);
  });

  it('the TTL-replacement path contributes ZERO on-time', async () => {
    // What this pins, exactly: the TTL-expiry REPLACEMENT path contributes
    // nothing on-time, because ANON_TTL_SECONDS (90 days) exceeds the ~24h
    // puzzle window, so a replacement submission is necessarily late. Drop that
    // TTL below the window and re-running bumpAggregate could inflate
    // onTimeCount with nothing else in the suite failing.
    //
    // NOT a k-anonymity guarantee, and NOT the only route to the floor — an
    // earlier version of this comment claimed both. POST /score/submit accepts
    // any client-supplied 32-hex anonId on pattern match alone, so one actor
    // can already manufacture finishers without any TTL expiry involved. The
    // floor is a bound on ACCIDENTAL exposure only; see the header comment in
    // src/score/allPlayersAverage.ts for the full scope.
    expect(
      ANON_TTL_SECONDS,
      'TTL no longer exceeds the puzzle window — the 3-finisher floor is now ' +
        'reachable by a single anonymous identity replacing its own expired row',
    ).toBeGreaterThan(48 * 60 * 60);

    const h = makeHarness();
    const first = await call(h.app, 'POST', '/score/submit', { body: submitBody() });
    const anonId = first.body.anonId as string;
    expect(agg(h)).toMatchObject({ onTimeCount: 1 });

    // Past the row's TTL: the stored result is treated as absent and replaced,
    // which re-runs bumpAggregate for the same identity and date.
    h.clock.now = NOW + (ANON_TTL_SECONDS + 60) * 1000;
    // The anonId travels in the BODY. The first version of this test sent it
    // as `headers: { 'x-anon-id': anonId }`, copying the GET /result idiom —
    // but POST /score/submit reads `body.anonId` and never calls
    // resolveIdentity, so the header was ignored, a FRESH identity was minted,
    // and the replacement branch was never entered. The assertions below
    // passed anyway, because two different identities each wrote a row.
    const replaced = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ anonId }),
    });
    expect(replaced.status).toBe(200);
    expect(replaced.body.late, 'a replacement is necessarily late').toBe(true);

    // Anti-fallback guards: prove we took the REPLACEMENT path, not the mint
    // path. A minted identity would return a fresh anonId and leave two rows.
    expect(replaced.body.anonId, 'minted a new identity: replacement path not taken').toBeUndefined();
    expect(h.ddb.items('results'), 'replacement rewrites one row, never adds').toHaveLength(1);

    // resultCount advanced (the bump re-ran); the on-time pair did not move.
    expect(agg(h)).toMatchObject({ resultCount: 2, onTimeCount: 1, onTimeDeviationSum: 0 });
  });
});

/* ---- 003 U2: allPlayersAverage on both responses ------------------------ */

/** TODAY (2026-09-14) is comfortably after the start constant, so KTD3b never
 * silently masks a result in these tests. */
const AVG_DATE = TODAY;

/** Seed the aggregate item directly. These tests are about the READ rule, and
 * driving n finishers through submit would need n identities per case.
 *
 * The all-inclusive pair is deliberately DIVERGENT from the on-time pair.
 * The first version set `resultCount: onTimeCount` and
 * `deviationSum: onTimeDeviationSum`, which made every response test run
 * against a fixture where the two pairs were numerically identical — so
 * reading the WRONG pair was undetectable. A reviewer proved it: repointing
 * the fresh-submit extraction at resultCount/deviationSum left the whole API
 * suite green. The extra late results modelled here (+9 each, per AE3) are
 * exactly what must NOT reach the figure. */
function seedAgg(h: Harness, onTimeCount: number, onTimeDeviationSum: number, date = AVG_DATE) {
  const lateResults = 4;
  const lateDeviation = 9;
  h.ddb.seed('counters', {
    counterId: `agg#${date}`,
    // All-inclusive: the on-time rows PLUS four late ones at +9.
    resultCount: onTimeCount + lateResults,
    deviationSum: onTimeDeviationSum + lateResults * lateDeviation,
    anonCount: 0,
    signedInCount: onTimeCount + lateResults,
    flaggedCount: 0,
    onTimeCount,
    onTimeDeviationSum,
  });
}

function resultFor(h: Harness, cookie: string | undefined, date = AVG_DATE) {
  return call(h.app, 'GET', '/result', { query: { date }, cookie });
}

/** A legal, COMPLETE route two moves longer than optimal (over-optimal +2).
 *
 * Every other fixture in this file submits SOLUTION, the optimal route, so
 * `moves - optimalMoves` was 0 in every write-path assertion — which let the
 * `':onTimeDev'` term be hardcoded to 0 with the whole suite green. Stepping
 * right and back re-treads an already-mowed tile: legal, counted as wasted,
 * and the lawn still finishes. */
const SUBOPTIMAL: Direction[] = ['R', 'L', ...SOLUTION];
const SUBOPTIMAL_DEVIATION = 2;

describe('per-date aggregate — deviation reaches the on-time sum (003 U1)', () => {
  it('an on-time suboptimal result adds its OVER-OPTIMAL, not 1 and not 0', async () => {
    // The `':onTimeDev'` term's only non-zero coverage. Without this, that
    // term could be hardcoded to 0 and nothing would fail.
    const h = makeHarness();
    const cookie = await signIn(h);
    const res = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ directions: SUBOPTIMAL }),
      cookie,
    });
    expect(res.status, 'the suboptimal route must be accepted as complete').toBe(200);
    expect(res.body.late).toBe(false);
    // Guard the fixture itself: if the route ever became optimal, the
    // assertion below would pass trivially against 0.
    const deviation = res.body.moves - res.body.optimalMoves;
    expect(deviation, 'fixture is no longer suboptimal').toBe(SUBOPTIMAL_DEVIATION);

    expect(agg(h)).toMatchObject({
      onTimeCount: 1,
      onTimeDeviationSum: SUBOPTIMAL_DEVIATION,
      deviationSum: SUBOPTIMAL_DEVIATION,
    });
  });

  it('KTD11: one result cannot contribute more than the cap to the on-time sum', async () => {
    // Without this, a single result contributes its full over-optimal to the
    // published figure. requireDirections permits 10,000 moves against an
    // optimal near 20, so one result could move the mean by thousands — and
    // because an anonymous identity is any client-supplied 32-hex string, that
    // is attacker-controlled. The cap bounds the damage.
    const h = makeHarness();
    const cookie = await signIn(h);
    // A legal, complete route padded far past the cap by re-treading mowed
    // tiles. Built from the same R,L detour the SUBOPTIMAL fixture uses.
    const padding: Direction[] = [];
    for (let i = 0; i < MAX_COUNTED_DEVIATION; i++) padding.push('R', 'L');
    const res = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ directions: [...padding, ...SOLUTION] }),
      cookie,
    });
    expect(res.status, 'the padded route must still be accepted').toBe(200);
    const deviation = res.body.moves - res.body.optimalMoves;
    // Guard the fixture: it must genuinely exceed the cap, or the assertion
    // below passes for the wrong reason.
    expect(deviation, 'fixture no longer exceeds the cap').toBeGreaterThan(MAX_COUNTED_DEVIATION);

    const a = agg(h)!;
    expect(a['onTimeDeviationSum'], 'capped').toBe(MAX_COUNTED_DEVIATION);
    // R8/AE7: the all-inclusive sum is UNCAPPED and keeps its exact meaning,
    // because GET /owner/stats reads it.
    expect(a['deviationSum'], 'all-inclusive stays uncapped').toBe(deviation);
  });

  it('AE3: a late suboptimal result moves the all-inclusive sum ONLY', async () => {
    // The two sums now diverge, which is the state seedAgg could not express.
    const h = makeHarness();
    const a = await signIn(h, 'ok:sub-a:Ann');
    const b = await signIn(h, 'ok:sub-b:Bo');
    await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ directions: SUBOPTIMAL }),
      cookie: a,
    });
    h.clock.now = Date.parse('2026-09-20T12:00:00Z'); // past the window
    const late = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ directions: SUBOPTIMAL }),
      cookie: b,
    });
    expect(late.body.late, 'second submission must be late').toBe(true);

    expect(agg(h)).toMatchObject({
      resultCount: 2,
      deviationSum: SUBOPTIMAL_DEVIATION * 2, // both
      onTimeCount: 1,
      onTimeDeviationSum: SUBOPTIMAL_DEVIATION, // the on-time one only
    });
  });
});

describe('allPlayersAverage helper — floor, suppression, rounding (003 U2)', () => {
  it('AE1: four on-time results at 0,0,1,1 average to 0.5', () => {
    expect(allPlayersAverage(4, 2, AVG_DATE, START)).toBe(0.5);
  });

  it('the exact boundary: 2 withheld, 3 shown, 4 shown', () => {
    // The security-relevant edge. An off-by-one publishes a TWO-person
    // average, which anyone who played subtracts themselves out of to recover
    // the other player's exact score — the deanonymization the floor exists
    // for (KTD4). Testing "some" and "enough" would not see it.
    expect(allPlayersAverage(2, 4, AVG_DATE, START)).toBeUndefined();
    expect(allPlayersAverage(3, 6, AVG_DATE, START)).toBe(2);
    expect(allPlayersAverage(4, 8, AVG_DATE, START)).toBe(2);
  });

  it('a genuine zero is a VALUE, not an absence', () => {
    // Every on-time finisher hit optimal — plausible on an easy puzzle at
    // n=3, and exactly the case a truthiness check destroys.
    expect(allPlayersAverage(3, 0, AVG_DATE, START)).toBe(0);
  });

  it('rounds to one decimal', () => {
    expect(allPlayersAverage(3, 2, AVG_DATE, START)).toBe(0.7); // 0.666… -> 0.7
    expect(allPlayersAverage(3, 1, AVG_DATE, START)).toBe(0.3); // 0.333… -> 0.3
  });

  it('KTD3b: suppressed at and before the start date, whatever the count', () => {
    expect(allPlayersAverage(50, 100, START, START)).toBeUndefined();
    expect(allPlayersAverage(50, 100, '2020-01-01', START)).toBeUndefined();
    // ...and available for a date after it, or the suppression would be total.
    expect(allPlayersAverage(50, 100, '2026-09-01', START)).toBe(2);
  });

  it('FAILS CLOSED: an unconfigured deploy suppresses every date', () => {
    // The whole reason this moved from a source constant to deploy config.
    // As a constant, forgetting to update it published a partial day's mean as
    // the whole day's — unrecoverable, since the counters are ADD-only. As
    // config, forgetting it shows nothing. Omission must be the SAFE direction,
    // so `undefined` cannot mean "no suppression".
    expect(allPlayersAverage(50, 100, '2026-09-01', undefined)).toBeUndefined();
    expect(allPlayersAverage(3, 6, AVG_DATE, undefined)).toBeUndefined();
    expect(isBeforeAveragingStarted('2099-12-31', undefined)).toBe(true);
  });
});

describe('GET /result — allPlayersAverage (003 U2)', () => {
  it('AE2/KTD4: absent at two finishers, present at three', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });

    seedAgg(h, 2, 4); // overwrite what submit wrote, to control n exactly
    const two = await resultFor(h, cookie);
    expect(two.status).toBe(200);
    expect('allPlayersAverage' in two.body).toBe(false);

    seedAgg(h, 3, 6);
    const three = await resultFor(h, cookie);
    expect(three.body.allPlayersAverage).toBe(2);
  });

  it('AE6: a date with no on-time attributes returns NO KEY — not null, not 0', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    // A pre-003 aggregate item: the five old attributes, neither new one.
    h.ddb.seed('counters', {
      counterId: `agg#${AVG_DATE}`,
      resultCount: 9,
      deviationSum: 20,
      anonCount: 4,
      signedInCount: 5,
      flaggedCount: 0,
    });
    const res = await resultFor(h, cookie);
    expect(res.status).toBe(200);
    expect('allPlayersAverage' in res.body).toBe(false);
  });

  it('the zero case survives to the wire — key PRESENT, value 0', async () => {
    // Key presence and value asserted separately. A truthiness spread
    // (`...(avg ? { avg } : {})`) drops the key here while every other
    // scenario in this file still passes.
    const h = makeHarness();
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    seedAgg(h, 3, 0);
    const res = await resultFor(h, cookie);
    expect('allPlayersAverage' in res.body).toBe(true);
    expect(res.body.allPlayersAverage).toBe(0);
  });

  it('KTD12: the response carries the figure and neither underlying number', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    seedAgg(h, 7, 14);
    const res = await resultFor(h, cookie);
    expect(res.body.allPlayersAverage).toBe(2);
    expect(JSON.stringify(res.body)).not.toContain('onTime');
  });

  it('KTD6/F6: a failing counters READ returns 200 with the field omitted, never 500', async () => {
    // GET /result does not touch the counters table today and must not gain a
    // failure mode from it — a transient aggregate problem 500-ing an endpoint
    // that currently always succeeds, for a decorative figure.
    const h = makeHarness();
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    seedAgg(h, 5, 10);
    h.ddb.failOnce((op) => op.type === 'get' && op.table === 'counters');

    const res = await resultFor(h, cookie);
    expect(res.status).toBe(200);
    expect(res.body.moves).toBe(SOLUTION.length);
    expect('allPlayersAverage' in res.body).toBe(false);
  });

  it('KTD16: the counters read is strongly consistent', async () => {
    // Without ConsistentRead the third finisher sees the figure on submit and
    // loses it on the very next load, because a stale replica still says
    // onTimeCount: 2. The fake is synchronous, so no behavioural test can
    // catch that — the flag itself has to be asserted.
    const h = makeHarness();
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    seedAgg(h, 3, 6);

    // failOnce's predicate runs against every op and stays armed while it
    // returns false, so it doubles as a spy without failing anything.
    const seen: FakeOp[] = [];
    h.ddb.failOnce((op) => {
      seen.push(op);
      return false;
    });
    await resultFor(h, cookie);

    const read = seen.find((o) => o.type === 'get' && o.table === 'counters');
    expect(read, 'no counters read was issued at all').toBeDefined();
    expect(read?.input['ConsistentRead']).toBe(true);
  });
});

describe('POST /score/submit — allPlayersAverage (003 U2)', () => {
  it('AE5/KTD7: the third on-time finisher sees a figure INCLUDING their own score', async () => {
    // R5. Three distinct identities finish the same date on time; the third
    // must not receive an average computed over only the first two.
    const h = makeHarness();
    const a = await signIn(h, 'ok:sub-a:Ann');
    const b = await signIn(h, 'ok:sub-b:Bo');
    const c = await signIn(h, 'ok:sub-c:Cy');
    const first = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie: a });
    expect('allPlayersAverage' in first.body, 'one finisher is below the floor').toBe(false);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie: b });
    const third = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie: c });

    // All three played the optimal route, so the mean is 0 — which is also the
    // value a truthiness spread would drop, hence the presence assertion.
    expect('allPlayersAverage' in third.body).toBe(true);
    expect(third.body.allPlayersAverage).toBe(0);
    // Three counted, not two: the submitter's own row is in the figure.
    expect(agg(h)?.onTimeCount).toBe(3);
  });

  it('KTD7: the aggregate update asks for ALL_NEW, and a fresh submit needs no second read', async () => {
    // ALL_NEW specifically. The test fake returns `Attributes` ONLY for that
    // mode, so the otherwise-natural UPDATED_NEW yields {} and the field
    // silently disappears from every fresh submit — with nothing pointing at
    // the harness rather than the code. Asserted directly so the next reader
    // does not have to rediscover it.
    const h = makeHarness();
    const cookie = await signIn(h);
    const seen: FakeOp[] = [];
    h.ddb.failOnce((op) => {
      seen.push(op);
      return false;
    });
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });

    const update = seen.find((o) => o.type === 'update' && o.table === 'counters');
    expect(update?.input['ReturnValues']).toBe('ALL_NEW');
    // And no separate counters GET on the fresh-submit path — the totals rode
    // back on the update.
    expect(seen.filter((o) => o.type === 'get' && o.table === 'counters')).toHaveLength(0);
  });

  it('an idempotent resubmission returns the same figure as GET /result', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    seedAgg(h, 4, 6);

    const again = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    const viaResult = await resultFor(h, cookie);
    expect(again.status).toBe(200);
    expect(again.body.allPlayersAverage).toBe(1.5);
    expect(again.body.allPlayersAverage).toBe(viaResult.body.allPlayersAverage);
  });

  it('the ALL_NEW write path and the ConsistentRead read path agree, end to end', async () => {
    /* THE cross-path invariant (paired-boundaries-need-an-invariant-test.md,
     * cited by name in allPlayersAverage.ts).
     *
     * The shared helper proves the two paths cannot disagree about how to
     * INTERPRET the numbers. It says nothing about whether they are handed the
     * SAME numbers: the submit response extracts totals from the
     * UpdateCommand's ALL_NEW attributes, while GET /result extracts them from
     * a separate ConsistentRead GetItem. Those are two independent retrieval
     * mechanisms over one row.
     *
     * The pre-existing "resubmission returns the same figure as GET /result"
     * test LOOKS like this invariant but is not: both of its sides call
     * readAllPlayersAverage, so it compares one implementation with itself.
     *
     * Everything here is driven through real submits — no seedAgg — so the
     * aggregate is whatever bumpAggregate actually wrote. Deviations differ
     * per player so a wrong-but-plausible mean cannot coincide with the right
     * one, and one LATE result is included so the on-time and all-inclusive
     * totals genuinely diverge: reading the wrong counter pair yields a
     * different number rather than the same one.
     */
    const h = makeHarness();
    const a = await signIn(h, 'ok:sub-a:Ann');
    const b = await signIn(h, 'ok:sub-b:Bo');
    const c = await signIn(h, 'ok:sub-c:Cy');
    const d = await signIn(h, 'ok:sub-d:Di');

    // Two on-time finishers: one optimal (+0), one suboptimal (+2).
    await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie: a });
    await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ directions: SUBOPTIMAL }),
      cookie: b,
    });
    // A late suboptimal result: contributes to the all-inclusive pair only.
    const savedNow = h.clock.now;
    h.clock.now = Date.parse('2026-09-20T12:00:00Z');
    const late = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ directions: SUBOPTIMAL }),
      cookie: d,
    });
    expect(late.body.late).toBe(true);
    h.clock.now = savedNow;

    // The third ON-TIME finisher crosses the floor. Its response figure comes
    // from the ALL_NEW return.
    const third = await call(h.app, 'POST', '/score/submit', {
      body: submitBody({ directions: SUBOPTIMAL }),
      cookie: c,
    });
    expect(third.status).toBe(200);

    // on-time: 0 + 2 + 2 over 3 finishers -> 1.3 (repeating, rounded).
    const expected = Math.round((4 / 3) * 10) / 10;
    expect(expected).toBe(1.3);
    expect(third.body.allPlayersAverage, 'write path (ALL_NEW)').toBe(expected);

    // The read path, over the SAME unseeded state.
    const viaResult = await call(h.app, 'GET', '/result', {
      query: { date: AVG_DATE },
      cookie: c,
    });
    expect(viaResult.body.allPlayersAverage, 'read path (ConsistentRead)').toBe(expected);
    // The relationship itself — the thing neither per-path test can express.
    expect(viaResult.body.allPlayersAverage).toBe(third.body.allPlayersAverage);

    // And prove the divergence is real, so "reads the wrong pair" would show:
    // all-inclusive would be 6/4 = 1.5, not 1.3.
    expect(agg(h)).toMatchObject({
      resultCount: 4,
      deviationSum: 6,
      onTimeCount: 3,
      onTimeDeviationSum: 4,
    });
  });

  it('KTD6: a failing aggregate WRITE omits the field rather than failing the submit', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    h.ddb.failOnce((op) => op.type === 'update' && op.table === 'counters');
    const res = await call(h.app, 'POST', '/score/submit', { body: submitBody(), cookie });
    expect(res.status).toBe(200);
    expect(res.body.moves).toBe(SOLUTION.length);
    expect('allPlayersAverage' in res.body).toBe(false);
  });

  it('KTD3b/F5: suppressed for a date at or before the start constant', async () => {
    const h = makeHarness();
    const cookie = await signIn(h);
    // Plenty of finishers, but the date itself is suppressed outright.
    seedAgg(h, 25, 50, START);
    h.ddb.seed('results', {
      identityId: 'sub-1',
      date: START,
      moves: 5,
      optimalMoves: 4,
      wasted: 1,
      timeMs: 60_000,
      late: true,
      flagged: false,
    });
    const res = await resultFor(h, cookie, START);
    expect(res.status).toBe(200);
    expect('allPlayersAverage' in res.body).toBe(false);
  });
});
