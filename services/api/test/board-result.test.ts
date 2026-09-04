/* The late/beta/TTL display rule, and the route that applies it.
 *
 * Why this file exists: GET /friends/today and GET /leaderboard were once live
 * at the SAME TIME (KTD8/KTD9), and each had its own copy of
 * `row && (!row.late || isBetaDate(date))` with nothing asserting the copies
 * agreed — the same configuration that produced the 001 leak, one level down.
 * Editing one copy would have shown two clients different results for the same
 * day, and every existing test would have stayed green. The fix was to extract
 * the rule; this file is what holds it extracted.
 *
 * U4 retired `/friends/today`, so the second half is no longer a two-route
 * AGREEMENT check. It is kept as a route-level sweep because agreement was
 * never the only thing it proved: it also pins the concrete displayed value per
 * case, which is the reason to re-pair rather than delete if a second display
 * surface ever appears.
 *
 * Be precise about what that half does and does not catch. `displayableResult`
 * has FOUR behaviours (official, late-outside-beta, late-on-a-beta-date, and
 * TTL-expired) and the route-level sweep exercises all four — the TTL case was
 * added with U4, because without it an inline reimplementation of
 * `row && (!row.late || isBetaDate(date))` that simply omitted the TTL branch
 * would pass every route-level assertion in this file while the unit tests
 * below stayed green on a helper that no longer had a caller.
 *
 * Two halves:
 *   1. The pure rule across the late/beta/TTL cross-product.
 *   2. A route-level sweep asserting `/leaderboard` reports the expected board
 *      result for each seeded row, TTL included.
 */
import { describe, expect, it } from 'vitest';
import { OPEN_BETA_END_DATE } from '@mowkoban/api-contract';
import { displayableResult } from '../src/score/boardResult';
import { NOW, TODAY, call, makeHarness, seedResult, signIn, type Harness } from './fakes/harness';

/** A beta puzzle date (strictly before OPEN_BETA_END_DATE) and its noon. */
const BETA_DATE = '2026-08-15';
const BETA_NOW = Date.parse(`${BETA_DATE}T12:00:00Z`);

/* The rule now answers two questions, not one: what a row displays, and
 * whether a live row was recorded late. They are separate because the beta
 * carve-out makes them disagree — a late row on a beta date DISPLAYS and is
 * still late. Collapsing them back into a single nullable would reinstate the
 * ambiguity `late` exists to remove: a null result cannot say whether its
 * subject played. Every case below asserts BOTH fields, so a change that gets
 * one right and the other wrong cannot pass. */
describe('displayableResult', () => {
  const row = { moves: 12, optimalMoves: 9, timeMs: 30_000 };

  it('displays an official row, not late', () => {
    expect(displayableResult({ ...row, late: false }, TODAY, NOW)).toEqual({
      result: row,
      late: false,
    });
  });

  it('withholds a late row outside the beta, and says it was late', () => {
    expect(displayableResult({ ...row, late: true }, TODAY, NOW)).toEqual({
      result: null,
      late: true,
    });
  });

  it('displays a late row ON a beta date — beta results are visible, only uncounted — and still reports it late', () => {
    // `late` is a fact about the stored row, not about whether it displayed.
    // The beta rule governs counting, not lateness, so these two disagree here
    // and that disagreement is the point.
    expect(displayableResult({ ...row, late: true }, BETA_DATE, BETA_NOW)).toEqual({
      result: row,
      late: true,
    });
  });

  it('withholds a late row on launch day itself (the boundary is exclusive)', () => {
    const launchNow = Date.parse(`${OPEN_BETA_END_DATE}T12:00:00Z`);
    expect(displayableResult({ ...row, late: true }, OPEN_BETA_END_DATE, launchNow)).toEqual({
      result: null,
      late: true,
    });
  });

  it('withholds a TTL-expired row and does NOT call it late — it is absent, a different claim', () => {
    const expired = { ...row, late: true, expiresAt: Math.floor(NOW / 1000) - 60 };
    // Seeded `late: true` deliberately: an expired row must report `late:
    // false` because it contributes nothing at all, and reading lateness off a
    // row the TTL already removed would resurrect it as a participation signal.
    expect(displayableResult(expired, TODAY, NOW)).toEqual({ result: null, late: false });
  });

  it('withholds an absent row and does not call it late', () => {
    expect(displayableResult(undefined, TODAY, NOW)).toEqual({ result: null, late: false });
  });

  it('never puts a storage field on the wire', () => {
    // `late` and `expiresAt` are storage concerns. A spread-based
    // implementation passes every other assertion here and still leaks them.
    // The TTL is deliberately in the FUTURE — `expiresAt: 1` is epoch second 1,
    // which makes the row expired and the result null before the assertion can
    // say anything about its keys.
    const live = { ...row, late: false, expiresAt: Math.floor(NOW / 1000) + 3600 };
    const out = displayableResult(live, TODAY, NOW).result!;
    expect(Object.keys(out).sort()).toEqual(['moves', 'optimalMoves', 'timeMs']);
  });
});

/* ---- Route-level application of the rule --------------------------------- */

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

/** Fran's board result as the daily list reports it. */
async function franOnLeaderboard(h: Harness, cookie: string, date: string): Promise<Board> {
  const res = await call(h.app, 'GET', '/leaderboard', { cookie, query: { date } });
  expect(res.status, '/leaderboard').toBe(200);
  const row = (res.body.entries as { displayName: string; result: Board }[]).find(
    (e) => e.displayName === 'Fran',
  );
  // Fran must be PRESENT and her result withheld — an absent row would satisfy
  // a null assertion for the wrong reason.
  expect(row, 'Fran on /leaderboard').toBeDefined();
  return row!.result;
}

describe('GET /leaderboard applies the shared display rule', () => {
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
    it(`displays ${c.name} as the shared rule says`, async () => {
      const h = makeHarness();
      h.clock.now = c.now;
      const cookie = await pair(h);
      // The viewer holds a live result either way, so `showResults` is
      // satisfied and the FRIEND's row is the only variable.
      seedResult(h.ddb, 'sub-a', c.date, { moves: 20, timeMs: 60_000, late: c.late });
      seedResult(h.ddb, 'sub-f', c.date, { ...shown, late: c.late });

      // The concrete value, not merely "some value": a rule that returned
      // null in every case would satisfy a looser assertion in two of three.
      expect(await franOnLeaderboard(h, cookie, c.date)).toEqual(c.expected);
    });
  }

  /* The fourth `displayableResult` behaviour, at the route level.
   *
   * Without this the sweep exercised three of the helper's four branches, so an
   * inline reimplementation of `row && (!row.late || isBetaDate(date))` that
   * simply omitted the TTL check would pass every assertion in this file while
   * the unit tests above stayed green on a helper that no longer had a caller.
   *
   * Distinct from the viewer-gate TTL case in leaderboard.test.ts: that one
   * expires the VIEWER's row and closes the gate; this one expires the SUBJECT's
   * row with the gate wide open. */
  it('displays a TTL-expired row as absent even with the gate open', async () => {
    const h = makeHarness();
    const cookie = await pair(h);
    seedResult(h.ddb, 'sub-a', TODAY, { moves: 20 }); // viewer live: gate open
    seedResult(h.ddb, 'sub-f', TODAY, { ...shown, expiresAt: Math.floor(NOW / 1000) - 60 });

    expect(await franOnLeaderboard(h, cookie, TODAY)).toBeNull();
  });

  it('withholds every board field from an unplayed viewer', async () => {
    // The viewer has NOT played, so the route must withhold Fran's result even
    // though Fran's own row would display fine. This is the 001 gate.
    const h = makeHarness();
    const cookie = await pair(h);
    seedResult(h.ddb, 'sub-f', TODAY, shown);

    expect(await franOnLeaderboard(h, cookie, TODAY)).toBeNull();
  });
});
