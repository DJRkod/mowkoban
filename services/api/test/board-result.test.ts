/* The late/beta/TTL display rule, and the agreement between the two live
 * routes that apply it.
 *
 * Why this file exists: GET /friends/today and GET /leaderboard are live at the
 * SAME TIME during the compatibility window (KTD8/KTD9). Until this change each
 * had its own copy of `row && (!row.late || isBetaDate(date))`, with nothing
 * asserting the two copies agreed — the same configuration that produced the
 * 001 leak, reintroduced one level down. Editing one copy would have shown two
 * clients different results for the same day, and every existing test would
 * have stayed green.
 *
 * Two halves:
 *   1. The pure rule across the late/beta/TTL cross-product.
 *   2. A route-level sweep asserting both endpoints report the SAME board
 *      result for the same seeded row. This half fails if either route stops
 *      calling the shared helper. It is also the only coverage `/leaderboard`
 *      has of the beta branch — beta.test.ts predates the route and exercises
 *      `/friends/today` only.
 */
import { describe, expect, it } from 'vitest';
import { OPEN_BETA_END_DATE } from '@mowkoban/api-contract';
import { displayableResult } from '../src/score/boardResult';
import { NOW, TODAY, call, makeHarness, seedResult, signIn, type Harness } from './fakes/harness';

/** A beta puzzle date (strictly before OPEN_BETA_END_DATE) and its noon. */
const BETA_DATE = '2026-08-15';
const BETA_NOW = Date.parse(`${BETA_DATE}T12:00:00Z`);

describe('displayableResult', () => {
  const row = { moves: 12, optimalMoves: 9, timeMs: 30_000 };

  it('displays an official row', () => {
    expect(displayableResult({ ...row, late: false }, TODAY, NOW)).toEqual(row);
  });

  it('withholds a late row outside the beta', () => {
    expect(displayableResult({ ...row, late: true }, TODAY, NOW)).toBeNull();
  });

  it('displays a late row ON a beta date — beta results are visible, only uncounted', () => {
    expect(displayableResult({ ...row, late: true }, BETA_DATE, BETA_NOW)).toEqual(row);
  });

  it('withholds a late row on launch day itself (the boundary is exclusive)', () => {
    const launchNow = Date.parse(`${OPEN_BETA_END_DATE}T12:00:00Z`);
    expect(displayableResult({ ...row, late: true }, OPEN_BETA_END_DATE, launchNow)).toBeNull();
  });

  it('withholds a TTL-expired row', () => {
    const expired = { ...row, late: false, expiresAt: Math.floor(NOW / 1000) - 60 };
    expect(displayableResult(expired, TODAY, NOW)).toBeNull();
  });

  it('withholds an absent row', () => {
    expect(displayableResult(undefined, TODAY, NOW)).toBeNull();
  });

  it('never puts a storage field on the wire', () => {
    // `late` and `expiresAt` are storage concerns. A spread-based
    // implementation passes every other assertion here and still leaks them.
    // The TTL is deliberately in the FUTURE — `expiresAt: 1` is epoch second 1,
    // which makes the row expired and the result null before the assertion can
    // say anything about its keys.
    const live = { ...row, late: false, expiresAt: Math.floor(NOW / 1000) + 3600 };
    const out = displayableResult(live, TODAY, NOW)!;
    expect(Object.keys(out).sort()).toEqual(['moves', 'optimalMoves', 'timeMs']);
  });
});

/* ---- Route-level agreement ---------------------------------------------- */

/** Alice (`sub-a`, the viewer) befriended to Fran (`sub-f`). */
async function pair(h: Harness): Promise<string> {
  const alice = await signIn(h, 'ok:sub-a:Alice');
  const fran = await signIn(h, 'ok:sub-f:Fran');
  const invite = await call(h.app, 'POST', '/friends/invite', { cookie: fran });
  const confirm = await call(h.app, 'POST', '/friends/confirm', {
    cookie: alice,
    body: { token: invite.body.token },
  });
  expect(confirm.status, 'befriend').toBe(200);
  return alice;
}

type Board = { moves: number; optimalMoves: number; timeMs: number } | null;

/** Fran's board result as each of the two live routes reports it. */
async function franOnBothRoutes(h: Harness, cookie: string, date: string) {
  const [old, next] = await Promise.all([
    call(h.app, 'GET', '/friends/today', { cookie, query: { date } }),
    call(h.app, 'GET', '/leaderboard', { cookie, query: { date } }),
  ]);
  expect(old.status, '/friends/today').toBe(200);
  expect(next.status, '/leaderboard').toBe(200);
  const oldRow = (old.body.friends as { displayName: string; result: Board }[]).find(
    (f) => f.displayName === 'Fran',
  );
  const nextRow = (next.body.entries as { displayName: string; result: Board }[]).find(
    (e) => e.displayName === 'Fran',
  );
  expect(oldRow, 'Fran on /friends/today').toBeDefined();
  expect(nextRow, 'Fran on /leaderboard').toBeDefined();
  return { old: oldRow!.result, next: nextRow!.result };
}

describe('GET /friends/today and GET /leaderboard agree on the display rule', () => {
  const shown = { moves: 12, optimalMoves: 9, timeMs: 30_000 };
  const cases = [
    { name: 'an official row', late: false, date: TODAY, now: NOW, expected: shown },
    { name: 'a late row outside the beta', late: true, date: TODAY, now: NOW, expected: null },
    {
      name: 'a late row on a beta date',
      late: true,
      date: BETA_DATE,
      now: BETA_NOW,
      expected: shown,
    },
  ] as const;

  for (const c of cases) {
    it(`agree on ${c.name}`, async () => {
      const h = makeHarness();
      h.clock.now = c.now;
      const cookie = await pair(h);
      // The viewer holds a live result either way, so `showResults` is
      // satisfied on both routes and the FRIEND's row is the only variable.
      seedResult(h.ddb, 'sub-a', c.date, { moves: 20, timeMs: 60_000, late: c.late });
      seedResult(h.ddb, 'sub-f', c.date, { ...shown, late: c.late });

      const { old, next } = await franOnBothRoutes(h, cookie, c.date);
      // Agreement is the property the shared helper exists for...
      expect(next).toEqual(old);
      // ...but agreement alone is satisfied by both returning null always, so
      // pin the concrete value too.
      expect(next).toEqual(c.expected);
    });
  }

  it('agree that an unplayed viewer sees no board fields at all', async () => {
    // The viewer has NOT played, so both routes must withhold Fran's row even
    // though Fran's own row would display fine. This is the 001 gate, asserted
    // across both live surfaces at once.
    const h = makeHarness();
    const cookie = await pair(h);
    seedResult(h.ddb, 'sub-f', TODAY, shown);

    const { old, next } = await franOnBothRoutes(h, cookie, TODAY);
    expect(next).toEqual(old);
    expect(next).toBeNull();
  });
});
