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
 *
 * Scope note: this file covers the GRAPH. The daily list it used to observe
 * through was GET /friends/today, retired in U4; the few tests that need to see
 * an edge take the shortest route to that fact through GET /leaderboard, whose
 * own ordering, gating, and result-display rules belong to leaderboard.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { createMintLimiter } from '../src/score/rateLimit';
import { TODAY, call, makeHarness, seedResult, signIn, type Harness } from './fakes/harness';

const TOKEN = /^[0-9a-f]{32}$/;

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
      // The daily list left this set with GET /friends/today (U4); its own
      // session requirement is pinned in leaderboard.test.ts.
    ] as const) {
      const res = await call(h.app, method, path, {
        query: { token: 'f'.repeat(32), date: TODAY },
        body: {},
      });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });
});

describe('GET /friends/today is retired (U4)', () => {
  it('is not registered, for a signed-in caller as much as an anonymous one', async () => {
    const h = makeHarness();
    const { alice } = await twoUsers(h);
    // The signed-in case is the load-bearing one: a registered /friends/today
    // answers a valid session and a well-formed date with 200, so only an
    // absent route can 404 here. The anonymous case is a cheap second reading —
    // a registered session-required route would answer it 401, so a 404 there
    // independently rules out registration.
    for (const cookie of [alice, undefined]) {
      const res = await call(h.app, 'GET', '/friends/today', {
        ...(cookie ? { cookie } : {}),
        query: { date: TODAY },
      });
      expect(res.status, cookie ? 'signed in' : 'anonymous').toBe(404);
    }
  });
});

describe('happy path: invite -> confirm -> mutual visibility', () => {
  /* Observed through GET /leaderboard since U4 retired GET /friends/today.
   * The claim under test is the GRAPH — that confirm creates a mutual edge each
   * side can see — so it only needs a daily list that reflects the edge. The
   * leaderboard's own ordering and gating rules are leaderboard.test.ts's. */
  it('confirm creates the mutual edge, visible to both users', async () => {
    const h = makeHarness();
    const { alice, bob } = await twoUsers(h);
    seedResult(h.ddb, 'sub-a', TODAY, { moves: 11, optimalMoves: 10, timeMs: 42_000 });
    // Bob must have played too, or the per-identity gate withholds Alice's
    // result from him and this stops being a test of MUTUAL visibility.
    seedResult(h.ddb, 'sub-b', TODAY, { moves: 15, optimalMoves: 10, timeMs: 51_000 });
    await befriend(h, alice, bob);

    const forAlice = await call(h.app, 'GET', '/leaderboard', {
      cookie: alice,
      query: { date: TODAY },
    });
    expect(forAlice.status).toBe(200);
    expect(forAlice.body.date).toBe(TODAY);
    expect(forAlice.body.viewerPlayed).toBe(true);
    // The viewer is an ordinary entry, so Bob is the one with a friendId.
    expect(forAlice.body.entries).toContainEqual({
      friendId: 'sub-b',
      displayName: 'Bob',
      you: false,
      late: false,
      result: { moves: 15, optimalMoves: 10, timeMs: 51_000 },
    });

    const forBob = await call(h.app, 'GET', '/leaderboard', {
      cookie: bob,
      query: { date: TODAY },
    });
    expect(forBob.body.entries).toContainEqual({
      friendId: 'sub-a',
      displayName: 'Alice',
      you: false,
      late: false,
      result: { moves: 11, optimalMoves: 10, timeMs: 42_000 },
    });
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
    const list = await call(h.app, 'GET', '/leaderboard', {
      cookie: alice,
      query: { date: TODAY },
    });
    // Nobody was added: the viewer is always an entry, so "no friends" is a
    // list of exactly one, and that one is her (KTD14).
    expect(list.body.entries).toHaveLength(1);
    expect(list.body.entries[0].you).toBe(true);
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
      const list = await call(h.app, 'GET', '/leaderboard', { cookie, query: { date: TODAY } });
      // Each side is now alone on their own list — the viewer's own entry
      // remains, so an emptied graph reads as length 1, not 0 (KTD14).
      expect(list.body.entries).toHaveLength(1);
      expect(list.body.entries[0].you).toBe(true);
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

