/* GET /leaderboard (U1 / R3-R6, R8, R10).
 *
 * The daily list, ranked, with the viewer in it. Ordering is the substance of
 * this unit — the tie rules and the unplayed partition are the part most
 * likely to be implemented plausibly but wrongly — so the ordering scenarios
 * lead.
 *
 * The route is registered alongside GET /friends/today rather than replacing
 * it: the API and the web bundle deploy separately, so the old client must
 * keep reading the shape it already knows until it is replaced (KTD8).
 */
import { describe, expect, it } from 'vitest';
import { NOW, TODAY, call, makeHarness, seedResult, signIn, type Harness } from './fakes/harness';

/** Alice is `sub-a` and the viewer throughout unless stated otherwise. */
async function friends(h: Harness, ...names: [sub: string, display: string][]) {
  const alice = await signIn(h, 'ok:sub-a:Alice');
  const cookies: Record<string, string> = { 'sub-a': alice };
  for (const [sub, display] of names) {
    const cookie = await signIn(h, `ok:${sub}:${display}`);
    cookies[sub] = cookie;
    const invite = await call(h.app, 'POST', '/friends/invite', { cookie });
    const confirm = await call(h.app, 'POST', '/friends/confirm', {
      cookie: alice,
      body: { token: invite.body.token },
    });
    expect(confirm.status, `befriend ${sub}`).toBe(200);
  }
  return cookies;
}

function board(h: Harness, cookie: string, date = TODAY) {
  return call(h.app, 'GET', '/leaderboard', { cookie, query: { date } });
}

/** Display names in returned order — the assertion most scenarios need. */
function order(body: { entries: { displayName: string }[] }): string[] {
  return body.entries.map((e) => e.displayName);
}

describe('GET /leaderboard ordering', () => {
  it('ranks by moves ascending with the viewer among them (AE1)', async () => {
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo'], ['sub-c', 'Cy'], ['sub-d', 'Di']);
    seedResult(h.ddb, 'sub-a', TODAY, { moves: 12 });
    seedResult(h.ddb, 'sub-b', TODAY, { moves: 10 });
    seedResult(h.ddb, 'sub-c', TODAY, { moves: 14 });
    // Di is unseeded: unplayed.

    const res = await board(h, c['sub-a']!);
    expect(res.status).toBe(200);
    expect(order(res.body)).toEqual(['Bo', 'Alice', 'Cy', 'Di']);

    const me = res.body.entries.find((e: { you: boolean }) => e.you);
    expect(me.displayName).toBe('Alice');
    expect(me.result.moves).toBe(12);
    // No removing yourself from your own leaderboard (KTD11).
    expect('friendId' in me).toBe(false);
    expect(res.body.entries.filter((e: { you: boolean }) => e.you)).toHaveLength(1);
  });

  it('breaks a moves tie on elapsed time (AE2)', async () => {
    // The faster time is given to the LATER id on purpose. With the obvious
    // seeding (faster time to sub-a) the id tiebreak produces the same order,
    // so deleting `|| am.timeMs - bm.timeMs` from the comparator left this
    // test green — it could not distinguish a time-aware implementation from
    // a time-blind one. Now the two keys disagree and only the correct one
    // yields this order.
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo']);
    seedResult(h.ddb, 'sub-a', TODAY, { moves: 11, timeMs: 55_000 });
    seedResult(h.ddb, 'sub-b', TODAY, { moves: 11, timeMs: 40_000 });

    expect(order((await board(h, c['sub-a']!)).body)).toEqual(['Bo', 'Alice']);
  });

  it('is stable across repeated calls on identical data (AE3)', async () => {
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo'], ['sub-c', 'Cy']);
    seedResult(h.ddb, 'sub-a', TODAY, { moves: 11, timeMs: 40_000 });
    seedResult(h.ddb, 'sub-b', TODAY, { moves: 12, timeMs: 50_000 });
    seedResult(h.ddb, 'sub-c', TODAY, { moves: 12, timeMs: 50_000 });

    const first = order((await board(h, c['sub-a']!)).body);
    const second = order((await board(h, c['sub-a']!)).body);
    expect(second).toEqual(first);
  });

  it('does not order by display name (KTD10)', async () => {
    // Zed is sub-b, Ann is sub-c: the name order is the reverse of the id
    // order. A name-based tiebreak would be a user-controlled input to
    // ranking — rename yourself to move up among tied players.
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Zed'], ['sub-c', 'Ann']);
    seedResult(h.ddb, 'sub-a', TODAY, { moves: 9 });
    seedResult(h.ddb, 'sub-b', TODAY, { moves: 12, timeMs: 50_000 });
    seedResult(h.ddb, 'sub-c', TODAY, { moves: 12, timeMs: 50_000 });

    expect(order((await board(h, c['sub-a']!)).body)).toEqual(['Alice', 'Zed', 'Ann']);
  });

  it('sorts every unplayed entry after every ranked one (R6)', async () => {
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo'], ['sub-c', 'Cy'], ['sub-d', 'Di']);
    seedResult(h.ddb, 'sub-a', TODAY, { moves: 20 });

    const res = await board(h, c['sub-a']!);
    expect(order(res.body)).toEqual(['Alice', 'Bo', 'Cy', 'Di']);
    expect(res.body.entries.slice(1).every((e: { result: unknown }) => e.result === null)).toBe(true);
  });

  it('gives the viewer a well-defined position despite carrying no friendId', async () => {
    // The scenario that breaks if the tiebreak is read off the wire entry:
    // the viewer's row deliberately has no `friendId`, so an entry-derived key
    // would be undefined for exactly one row.
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo']);
    seedResult(h.ddb, 'sub-a', TODAY, { moves: 11, timeMs: 40_000 });
    seedResult(h.ddb, 'sub-b', TODAY, { moves: 11, timeMs: 40_000 });

    // Asserts the CONCRETE order, not just self-consistency. Under an
    // entry-derived key the viewer's row has `friendId: undefined`, both
    // `undefined < 'sub-b'` and `undefined > 'sub-b'` are false, the
    // comparator returns 0, and a stable sort preserves input order — which
    // is identical on every call. Self-consistency cannot see that; the
    // expected order can.
    const first = order((await board(h, c['sub-a']!)).body);
    expect(first).toEqual(['Alice', 'Bo']); // sub-a < sub-b on the internal key
    expect(order((await board(h, c['sub-a']!)).body)).toEqual(first);
  });
});

describe('GET /leaderboard gating and shape', () => {
  it('withholds every board field while the viewer has not played (AE7 / R10)', async () => {
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo']);
    seedResult(h.ddb, 'sub-b', TODAY, { moves: 139, optimalMoves: 137, timeMs: 44_000 });

    const res = await board(h, c['sub-a']!);
    expect(res.body.viewerPlayed).toBe(false);
    // Non-empty with names: this is what fails if the gate is applied to the
    // fan-out instead of the result read, and without it the assertion below
    // passes vacuously against an empty array.
    expect(res.body.entries.length).toBe(2);
    expect(res.body.entries.every((e: { displayName: string }) => e.displayName.length > 0)).toBe(true);
    expect(res.body.entries.every((e: { result: unknown }) => e.result === null)).toBe(true);
    expect(res.rawBody).not.toContain('137');
    expect(res.rawBody).not.toContain('139');
    expect(res.rawBody).not.toContain('44000');
  });

  it('carries no streak anywhere (AE4 / R8)', async () => {
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo']);
    seedResult(h.ddb, 'sub-a', TODAY);
    seedResult(h.ddb, 'sub-b', TODAY);
    seedResult(h.ddb, 'sub-b', '2026-09-13');

    const res = await board(h, c['sub-a']!);
    expect(res.rawBody).not.toContain('streak');
  });

  it('returns just the viewer when they have no friends', async () => {
    const h = makeHarness();
    const alice = await signIn(h, 'ok:sub-a:Alice');
    seedResult(h.ddb, 'sub-a', TODAY, { moves: 12 });

    const res = await board(h, alice);
    expect(res.status).toBe(200);
    expect(res.body.entries).toHaveLength(1);
    expect(res.body.entries[0].you).toBe(true);
  });

  it('omits a friend mid-deletion without disturbing the rest', async () => {
    // Built by seeding the edge pair for an identity that never signed in, so
    // no user row exists — the same state account deletion leaves behind
    // mid-sweep. (The fake has no delete, and fabricating one would test the
    // fake rather than the route.)
    const h = makeHarness();
    const c = await friends(h, ['sub-c', 'Cy']);
    seedResult(h.ddb, 'sub-a', TODAY, { moves: 9 });
    seedResult(h.ddb, 'sub-c', TODAY, { moves: 15 });
    h.ddb.seed('friends', { userId: 'sub-a', friendId: 'ghost', createdAt: 0 });
    h.ddb.seed('friends', { userId: 'ghost', friendId: 'sub-a', createdAt: 0 });

    const res = await board(h, c['sub-a']!);
    expect(order(res.body)).toEqual(['Alice', 'Cy']);
  });

  it('errors rather than silently dropping the viewer when their user row is gone', async () => {
    // Dropping the viewer would leave them absent from their own leaderboard,
    // and with exactly one friend would render that friend as a one-row board.
    // A session for an identity with no user row is the same mid-deletion
    // window, seen from the viewer's side.
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo']);
    h.ddb.seed('sessions', {
      sessionId: 'ghost-session',
      userId: 'ghost-viewer',
      expiresAt: Math.floor(NOW / 1000) + 3600,
    });
    seedResult(h.ddb, 'ghost-viewer', TODAY);
    expect(c['sub-b']).toBeTruthy();

    const res = await call(h.app, 'GET', '/leaderboard', {
      cookie: '__Host-session=ghost-session',
      query: { date: TODAY },
    });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('not-found');
  });

  it('sorts a late friend into the unplayed partition', async () => {
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo']);
    seedResult(h.ddb, 'sub-a', TODAY, { moves: 30 });
    seedResult(h.ddb, 'sub-b', TODAY, { late: true, moves: 5, optimalMoves: 4 });

    const res = await board(h, c['sub-a']!);
    // Bo's 5 moves would rank first if lateness were ignored.
    expect(order(res.body)).toEqual(['Alice', 'Bo']);
    expect(res.body.entries[1].result).toBeNull();
    expect(res.rawBody).not.toContain('"moves":5');
  });

  it('shows nothing for a date that is no longer the current puzzle', async () => {
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo']);
    seedResult(h.ddb, 'sub-a', TODAY);
    seedResult(h.ddb, 'sub-b', TODAY);
    h.clock.now = Date.parse('2026-09-15T05:00:00Z'); // TODAY is now archive

    const res = await board(h, c['sub-a']!);
    // viewerPlayed reports the viewer alone, so it stays true out of window.
    expect(res.body.viewerPlayed).toBe(true);
    expect(res.body.entries.every((e: { result: unknown }) => e.result === null)).toBe(true);
  });

  it('requires a session', async () => {
    const h = makeHarness();
    const res = await call(h.app, 'GET', '/leaderboard', { query: { date: TODAY } });
    expect(res.status).toBe(401);
  });

  it('rejects a malformed date', async () => {
    const h = makeHarness();
    const alice = await signIn(h, 'ok:sub-a:Alice');
    const res = await call(h.app, 'GET', '/leaderboard', { cookie: alice, query: { date: 'nope' } });
    expect(res.status).toBe(400);
  });

  it('leaves GET /friends/today untouched during the compatibility window', async () => {
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo']);
    seedResult(h.ddb, 'sub-a', TODAY);
    seedResult(h.ddb, 'sub-b', TODAY, { moves: 11 });

    const old = await call(h.app, 'GET', '/friends/today', {
      cookie: c['sub-a']!,
      query: { date: TODAY },
    });
    expect(old.status).toBe(200);
    expect(old.body.friends[0]).toEqual({
      friendId: 'sub-b',
      displayName: 'Bo',
      streak: 1,
      result: { moves: 11, optimalMoves: 10, timeMs: 60_000 },
    });
    expect(NOW).toBeGreaterThan(0); // clock shared with the new route
  });
});
