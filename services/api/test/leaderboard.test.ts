/* GET /leaderboard (U1 / R3-R6, R8, R10).
 *
 * The daily list, ranked, with the viewer in it. Ordering is the substance of
 * this unit — the tie rules and the unplayed partition are the part most
 * likely to be implemented plausibly but wrongly — so the ordering scenarios
 * lead.
 *
 * The route was registered alongside GET /friends/today rather than replacing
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

describe('GET /leaderboard payload cost', () => {
  /* A result row now carries the player's own route, and this board reads one
   * row PER FRIEND every time it opens — so an unprojected Get multiplies a
   * whole move sequence by the size of the board. `deriveStreak` and
   * GET /results were given projections for exactly this reason; this read is
   * their sibling and was missed.
   *
   * Asserted on the Get INPUT rather than on the returned entries, because the
   * entries look identical either way: the route never reaches the response,
   * it just rides the wire to get discarded. An assertion on output cannot
   * fail when the projection is deleted, which makes it not a guard at all.
   * See docs/solutions/best-practices/falsifiable-verification-guards.md. */
  it('projects each per-friend result read to the fields the board rule uses', async () => {
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo']);
    seedResult(h.ddb, 'sub-a', TODAY, { moves: 12 });
    seedResult(h.ddb, 'sub-b', TODAY, { moves: 10 });

    const gets: Record<string, unknown>[] = [];
    h.ddb.onOp((op) => {
      if (op.type === 'get' && op.table === 'results') gets.push(op.input);
    });
    const res = await board(h, c['sub-a']!);
    expect(res.status).toBe(200);

    /* EVERY read of the results table on this request is projected -- there is
       no longer an unprojected one to exclude. Two shapes reach this table:
       the board rule's per-member read (score/boardResult.ts), and the route
       reveal gate (score/holdsLiveResult.ts), which asks a boolean and now
       names `createdAt` purely so its reply can never be empty.

       Asserted as exact attribute SETS, not substrings. `toContain('moves')`
       is satisfied by the `moves` inside `optimalMoves`, so the obvious form
       of this assertion survives deleting `moves` from the projection -- a
       guard that cannot fail for the field most likely to be dropped.
       Equality also subsumes a separate not.toContain('route'). */
    const attrsOf = (input: Record<string, unknown>): string[] =>
      String(input.ProjectionExpression)
        .split(',')
        .map((token) => token.trim())
        .sort();

    expect(gets.every((input) => input.ProjectionExpression !== undefined)).toBe(true);

    const boardReads = gets.filter((input) => attrsOf(input).includes('timeMs'));
    expect(boardReads).toHaveLength(res.body.entries.length);
    for (const input of boardReads) {
      expect(attrsOf(input)).toEqual(['expiresAt', 'late', 'moves', 'optimalMoves', 'timeMs']);
    }

    // The gate read: a boolean's worth of row, and never the route.
    const gateReads = gets.filter((input) => !attrsOf(input).includes('timeMs'));
    expect(gateReads.length).toBeGreaterThan(0);
    for (const input of gateReads) {
      expect(attrsOf(input)).toEqual(['createdAt', 'expiresAt']);
    }
  });

  /* The other half, and the one the request-shape assertion above cannot make:
     that the projected row still satisfies the board rule. This is only a real
     guard now that the fake applies ProjectionExpression on Get -- before, it
     returned the whole row regardless and a projection missing `timeMs` would
     have rendered a correct board in every test and an empty one in
     production. */
  it('renders a full board entry from the projected row alone', async () => {
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo']);
    seedResult(h.ddb, 'sub-a', TODAY, { moves: 12, optimalMoves: 10, timeMs: 61_000 });
    seedResult(h.ddb, 'sub-b', TODAY, {
      moves: 10,
      optimalMoves: 10,
      timeMs: 42_000,
      // The attribute the projection exists to leave behind.
      route: ['U', 'R', 'D'],
    });

    const res = await board(h, c['sub-a']!);
    expect(res.status).toBe(200);

    const bo = res.body.entries.find((e: { displayName: string }) => e.displayName === 'Bo');
    expect(bo.result).toEqual({ moves: 10, optimalMoves: 10, timeMs: 42_000 });
    expect(bo.late).toBe(false);
    expect('route' in bo).toBe(false);
    expect(JSON.stringify(res.body)).not.toContain('"U"');
  });
});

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
    // `friendId` survives the gate too, and the roster has to stay ACTIONABLE:
    // the remove control keys on it, so withholding it here would strip every
    // Remove button from a viewer who simply has not played yet.
    expect(
      res.body.entries
        .filter((e: { you: boolean }) => !e.you)
        .every((e: { friendId?: string }) => typeof e.friendId === 'string'),
    ).toBe(true);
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

  /* A guard, not a live bug. `displayableResult` (src/score/boardResult.ts)
   * builds `{ moves, optimalMoves, timeMs }` field by field, so a stored route
   * (U2 / R1) cannot reach the wire today. It is pinned here because this is
   * the only surface that serves ANOTHER identity's result row, and its own
   * docstrings record this leak class happening once already: the exact key
   * set is what a future `...row` would have to get past. */
  it("keeps an entry's exact key set for a row carrying a route (U2 / R18)", async () => {
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo']);
    seedResult(h.ddb, 'sub-a', TODAY, { moves: 12 });
    seedResult(h.ddb, 'sub-b', TODAY, { moves: 10, route: ['U', 'R', 'R', 'D'] });

    const res = await board(h, c['sub-a']!);
    expect(res.status).toBe(200);
    const bo = res.body.entries.find((e: { displayName: string }) => e.displayName === 'Bo');
    // Non-vacuous: Bo's row DISPLAYS, so the entry below was built from the
    // route-carrying row rather than emptied out by the per-identity gate.
    expect(bo.result).toEqual({ moves: 10, optimalMoves: 10, timeMs: 60_000 });
    expect(Object.keys(bo.result).sort()).toEqual(['moves', 'optimalMoves', 'timeMs']);
    expect(Object.keys(bo).sort()).toEqual(['displayName', 'friendId', 'late', 'result', 'you']);
    expect(res.rawBody).not.toContain('route');
  });

  /* The TTL branch of the per-identity gate.
   *
   * This case lived in friends.test.ts's `GET /friends/today per-identity gate`
   * block until U4 deleted it with the route. The property did NOT die with the
   * route: `holdsLiveResult` still gates this endpoint and GET /solution
   * (KTD2), and a row past its `expiresAt` must not open either. Nothing else
   * in the suite covers it — every other viewer seeding is TTL-less, and
   * board-result.test.ts's TTL case exercises `displayableResult` on the
   * SUBJECT's row, not the gate on the VIEWER's.
   *
   * Verified by mutation: replacing `liveItem(...)` with `res.Item !== undefined`
   * in holdsLiveResult.ts leaves the rest of the API suite green and fails only
   * this test. */
  it('a TTL-expired viewer row does not open the gate', async () => {
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo']);
    seedResult(h.ddb, 'sub-b', TODAY, { moves: 139, optimalMoves: 137, timeMs: 44_000 });
    // Lapsed one second ago: present in the table, but not a live result.
    seedResult(h.ddb, 'sub-a', TODAY, { expiresAt: Math.floor(NOW / 1000) - 1 });

    const res = await board(h, c['sub-a']!);
    expect(res.body.viewerPlayed).toBe(false);
    // Non-empty with names, so the assertion below cannot pass vacuously.
    expect(res.body.entries.length).toBe(2);
    expect(res.body.entries.every((e: { result: unknown }) => e.result === null)).toBe(true);
    expect(res.rawBody).not.toContain('137');
    expect(res.rawBody).not.toContain('139');
    expect(res.rawBody).not.toContain('44000');
  });

  /* The other half of the gate's discrimination: it is keyed on the REQUESTED
   * date, not on "has this viewer ever played". solution.test.ts covers this
   * for the shared helper; this pins it at THIS route's call site, where the
   * date is threaded through separately. */
  it('a result for a different date does not open the gate', async () => {
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo']);
    seedResult(h.ddb, 'sub-b', TODAY, { moves: 139, optimalMoves: 137, timeMs: 44_000 });
    seedResult(h.ddb, 'sub-a', '2026-09-13'); // played, but not today

    const res = await board(h, c['sub-a']!);
    expect(res.body.viewerPlayed).toBe(false);
    expect(res.body.entries.length).toBe(2);
    expect(res.body.entries.every((e: { result: unknown }) => e.result === null)).toBe(true);
    expect(res.rawBody).not.toContain('137');
    expect(res.rawBody).not.toContain('139');
    expect(res.rawBody).not.toContain('44000');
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

  /* The archive window. This block replaces a test that asserted the exact
   * opposite — that a date which had stopped being the current puzzle showed
   * nothing at all. That was the rule until the Archive gained a Leaderboard;
   * what survives the change is the PER-DATE gate, not the window. */
  it('shows a past date to a viewer who holds a result for it', async () => {
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo']);
    seedResult(h.ddb, 'sub-a', TODAY, { moves: 12 });
    seedResult(h.ddb, 'sub-b', TODAY, { moves: 10 });
    h.clock.now = Date.parse('2026-09-15T05:00:00Z'); // TODAY is now archive

    const res = await board(h, c['sub-a']!);
    expect(res.body.viewerPlayed).toBe(true);
    expect(order(res.body)).toEqual(['Bo', 'Alice']);
    expect(res.body.entries.every((e: { result: unknown }) => e.result !== null)).toBe(true);
  });

  it('still withholds a past date from a viewer who holds no result for it', async () => {
    // The gate is what bounds the change; only the window check was removed.
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo']);
    seedResult(h.ddb, 'sub-b', TODAY, { moves: 10 }); // Bo played; Alice did not
    h.clock.now = Date.parse('2026-09-15T05:00:00Z');

    const res = await board(h, c['sub-a']!);
    expect(res.body.viewerPlayed).toBe(false);
    expect(res.body.entries.every((e: { result: unknown }) => e.result === null)).toBe(true);
    // `late` never survives the gate: a viewer who has not played must not
    // learn which of their friends did, let alone when.
    expect(res.body.entries.every((e: { late: unknown }) => e.late === false)).toBe(true);
    expect(res.rawBody).not.toContain('"moves":10');
  });

  it('marks a friend who recorded late, and withholds their board fields', async () => {
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo']);
    seedResult(h.ddb, 'sub-a', TODAY, { moves: 12 });
    seedResult(h.ddb, 'sub-b', TODAY, { moves: 10, late: true });
    h.clock.now = Date.parse('2026-09-15T05:00:00Z');

    const res = await board(h, c['sub-a']!);
    const bo = res.body.entries.find((e: { displayName: string }) => e.displayName === 'Bo');
    expect(bo.late).toBe(true);
    expect(bo.result).toBeNull();
    // Late is not a ranking: Bo sorts with the unplayed, behind Alice.
    expect(order(res.body)).toEqual(['Alice', 'Bo']);
  });

  it('marks the viewer late when they caught up from the Archive', async () => {
    // holdsLiveResult does not consider lateness, so a catch-up run opens the
    // gate — and then contributes nothing to the board it just unlocked. The
    // viewer must be told why rather than rendered blank.
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo']);
    seedResult(h.ddb, 'sub-a', TODAY, { moves: 12, late: true });
    seedResult(h.ddb, 'sub-b', TODAY, { moves: 10 });
    h.clock.now = Date.parse('2026-09-15T05:00:00Z');

    const res = await board(h, c['sub-a']!);
    expect(res.body.viewerPlayed).toBe(true);
    const me = res.body.entries.find((e: { you: boolean }) => e.you);
    expect(me.late).toBe(true);
    expect(me.result).toBeNull();
    expect(order(res.body)).toEqual(['Bo', 'Alice']);
  });

  it('serves each date its own board, so the date parameter is load-bearing', async () => {
    // A route that ignored `date` and always read the current puzzle would
    // pass every single-date assertion above.
    const h = makeHarness();
    const c = await friends(h, ['sub-b', 'Bo']);
    const earlier = '2026-09-13';
    seedResult(h.ddb, 'sub-a', TODAY, { moves: 12 });
    seedResult(h.ddb, 'sub-b', TODAY, { moves: 10 });
    seedResult(h.ddb, 'sub-a', earlier, { moves: 30 });
    h.clock.now = Date.parse('2026-09-15T05:00:00Z');

    const today = await board(h, c['sub-a']!, TODAY);
    const before = await board(h, c['sub-a']!, earlier);
    expect(order(today.body)).toEqual(['Bo', 'Alice']);
    expect(order(before.body)).toEqual(['Alice', 'Bo']); // Bo never played it
    const meEarlier = before.body.entries.find((e: { you: boolean }) => e.you);
    expect(meEarlier.result.moves).toBe(30);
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
});
