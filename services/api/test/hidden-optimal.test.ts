/* The hidden-optimal invariant, swept across every API surface.
 *
 * The rule (CONCEPTS.md "Optimal", api-contract/src/score.ts:16): a date's
 * optimal move count appears ONLY in responses to an identity that already
 * holds a recorded result for that date.
 *
 * WHY THIS FILE EXISTS RATHER THAN A PER-ROUTE ASSERTION. The rule was already
 * tested — apps/web/test/attempt.test.tsx asserts the attempt flow's own
 * container never shows an optimal pre-result. That test was correct and could
 * not see the daily friends list, which returned every friend's `optimalMoves`
 * with no check on the *requesting* identity (then GET /friends/today; that
 * route is retired and GET /leaderboard is its successor). One surface enforced the rule, another
 * read the same field without it, and nothing evaluated the relationship. See
 * docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md.
 *
 * WHY THE CORPUS COMES FROM THE ROUTER. A hand-written endpoint list is the
 * failure mode docs/solutions/best-practices/falsifiable-verification-guards.md
 * names directly: a guard "enforced only over the files someone remembered to
 * list." Every route the app registers must be classified here as SWEPT or
 * EXEMPT-with-a-reason, so adding a route fails this suite until someone
 * decides which it is. Asserting the list is non-empty would guard against the
 * table being emptied, not against it being incomplete — a different thing.
 */
import { describe, expect, it } from 'vitest';
import { generateLevel } from '@mowkoban/game-core/generate';
import { isCurrentPuzzle } from '../src/score/window';
import { isBetaDate } from '@mowkoban/api-contract';
import { appRouteKeys } from '../src/app';
import { NOW, TODAY, call, makeHarness, seedResult, signIn, type Harness } from './fakes/harness';

/**
 * D is the date under test, and it is deliberately an ARCHIVE date.
 *
 * It used to be the current puzzle, guarded by an assertion that said so. That
 * guard existed because /leaderboard once returned `result: null` for every
 * entry outside the current-puzzle window, so a D outside it would have made
 * the fan-out sweep pass green with the gate entirely absent. Removing the
 * window check deleted that reasoning rather than inverting it: the route now
 * serves any date the viewer holds a result for, so the window can no longer
 * mask a missing gate — but the sweep would also stop covering the surface the
 * change opened if D stayed current.
 *
 * So D moves to an archive date, and two NEW conditions have to hold for the
 * sweep to prove anything, both asserted below rather than assumed: D must not
 * be a beta date (a late row displays there, so the fan-out could pass on
 * display rather than on the gate), and the seeded rows must be on time (a
 * late row contributes no board fields at all, which would make a clean body
 * prove nothing).
 */
const ARCHIVE_DATE = '2026-09-13'; // the day before TODAY: archived, post-launch
const D = ARCHIVE_DATE;

/**
 * Deliberately distinctive three-digit values. The sweep asserts on the raw
 * serialized body, and a small optimal like 10 collides with digits inside the
 * date string ("2026-09-14") and the streak integer — which would make the
 * guard fail for the wrong reason, or pass by luck. The precedent this
 * generalizes (solution.test.ts expectHiddenNotFound) works because
 * JSON.stringify(SOLUTION) is a long distinctive array; a two-digit number is
 * not. See AE1.
 */
const OPTIMAL = 137;
const MOVES = 139;
const TIME_MS = 443_000;

/**
 * The viewer's own numbers in the positive control, deliberately DIFFERENT
 * from the friend's.
 *
 * Both fan-out routes return the viewer's own row alongside their friends'. If
 * the viewer were seeded at MOVES/TIME_MS, their own row would satisfy the
 * control on its own: the friend fan-out could be entirely dead — a broken
 * edge, a dropped Promise.all, a route that stopped reading other identities —
 * and the control would still find the values it was looking for. It would then
 * be asserting "the route echoes what I seeded for me", not "the route reveals
 * a friend's board once I have played".
 *
 * `optimalMoves` is NOT split: the optimal belongs to the DATE, so every player
 * on D legitimately records the same one, and forcing them apart would encode a
 * state the product cannot produce. The friend's TIME_MS carries the
 * distinguishing weight instead — see the friend-fan-out assertion below.
 */
const VIEWER_MOVES = 151;
const VIEWER_TIME_MS = 271_000;

/**
 * Routes swept for a leak. Every route the app registers must appear in
 * exactly one of SWEPT / EXEMPT.
 *
 * `GET /stats` is NOT here despite carrying optimal-DERIVED values: it emits
 * `averageOverOptimal` and `best` over the viewer's own games and can never
 * contain a specific date's optimal, so sweeping it was coverage theatre. The
 * view half reached the same conclusion about the stats view; the two halves
 * now agree.
 *
 * U3 widened two of these bodies and changed neither classification. Each
 * entry now carries `hasRoute`, a boolean over the VIEWER's own row (R19), and
 * `GET /solution` may carry `ownRoute`, a move sequence. Both are route data,
 * not move counts, so neither can carry a date's optimal — but both are new
 * board-adjacent fields on already-swept routes, which is precisely the case
 * this sweep exists to keep watching rather than to re-argue per field.
 */
const SWEPT = [
  'GET /result',
  'GET /results',
  'GET /leaderboard',
  'GET /solution',
  'POST /score/submit',
] as const;

/**
 * Of the swept routes, those that MUST reveal the optimal once the viewer
 * holds a result. Asserted per-route: an aggregate "at least one revealed it"
 * check lets a route silently stop participating while another covers for it —
 * which is the same not-empty-vs-not-incomplete distinction this file's header
 * makes about the corpus.
 *
 * `GET /solution` is absent for a reason that CHANGED when D moved to an
 * archive date. It used to be unreachable — D was the current puzzle, so
 * `isRouteRevealed` was false and it 404'd in both directions. Now it is
 * revealed and returns 200 for a viewer who played. It still cannot be a
 * reveal control, but on new grounds: its body is
 * `{ date, directions, ownRoute? }` since U3 and carries no move count at all,
 * so there is still no optimal in it to reveal — `ownRoute` is the viewer's
 * own move SEQUENCE, behind the same two gates as `directions`, and its length
 * is the viewer's own recorded `moves`, never the date's optimal. It stays
 * SWEPT — it must not start leaking one.
 */
const REVEALS_WHEN_PLAYED = [
  'GET /result',
  'GET /results',
  'GET /leaderboard',
] as const;

/**
 * Of those, the routes that fan out over OTHER identities, which get the extra
 * friend-fan-out assertion because they can otherwise pass the optimal-reveal
 * control using only the viewer's own row. `/result` and `/results` are about
 * the viewer alone and correctly carry no friend data at all.
 *
 * One entry since U4 retired GET /friends/today. A single-element list is not a
 * reason to collapse this into a bare assertion on `/leaderboard` — but keeping
 * the list only helps if something notices when it is wrong, and until U4
 * nothing did. See the corpus-completeness test that pins it non-empty and
 * requires every entry to also be a reveal control.
 */
const FANS_OUT_TO_FRIENDS = ['GET /leaderboard'] as const;

/**
 * Routes that cannot carry a date's optimal count, with the reason. A route
 * here is a decision, not an oversight — that is the whole point of forcing
 * classification.
 */
const EXEMPT: Record<string, string> = {
  'GET /me': 'session presence and display name only; no per-date data',
  'GET /stats':
    "aggregates over the viewer's OWN games (averageOverOptimal, best); a derived " +
    "deviation, never a specific date's optimal",
  'GET /streak': 'a streak integer derived from which dates were played, never a move count',
  'GET /owner/stats': 'owner-allowlisted aggregate; carries mean over-optimal, never a date optimal',
  'GET /friends/invite-info': 'inviter display name only, by contract',
  'POST /auth/google': 'session establishment',
  'POST /auth/logout': 'session teardown',
  'POST /account/name': 'display name write',
  'POST /account/delete': 'account teardown',
  'POST /claim': 're-keys existing rows; returns counts, not board data',
  'POST /routes':
    'attaches client-supplied routes to rows that already exist; the body is a ' +
    "bare { attached } count and every rejection is the shared envelope. It reads " +
    "the bank day for its LEVEL only -- the optimal count on that item is never " +
    'read and never emitted, on any path',
  'POST /beacon': 'fire-and-forget counter; returns { ok: true }',
  'POST /attempt/start': 'returns { ok: true }',
  'POST /attempt/moves': 'returns { ok: true }',
  'POST /friends/invite': 'invite token only',
  'POST /friends/invite/regenerate': 'invite token only',
  'POST /friends/confirm': 'friend id and display name only',
  'POST /friends/remove': 'returns { removed: true }',
};

const gen = generateLevel(5, 5, 0.85, 0, { seed: 4242 });

/**
 * Viewer holds NO result for D. Friend holds one, at the distinctive values.
 * This is the exact configuration that produced the production bug: the leak
 * only appeared when somebody else had played and you had not.
 */
async function fixture(): Promise<{ h: Harness; viewer: string }> {
  const h = makeHarness();
  const viewer = await signIn(h, 'ok:sub-viewer:Viewer');
  const friend = await signIn(h, 'ok:sub-friend:Friend');

  // Mutual edge, created the only way it can be — the explicit confirm POST.
  const invite = await call(h.app, 'POST', '/friends/invite', { cookie: friend });
  const confirm = await call(h.app, 'POST', '/friends/confirm', {
    cookie: viewer,
    body: { token: invite.body.token },
  });
  // Assert the edge exists. Without this, a change to the invite shape or the
  // rate limiter leaves an empty friends list whose body trivially lacks 137,
  // and the sweep reports the friends surface as covered while exercising
  // nothing.
  if (confirm.status !== 200) throw new Error(`fixture: confirm failed (${confirm.status})`);

  seedResult(h.ddb, 'sub-friend', D, {
    moves: MOVES,
    optimalMoves: OPTIMAL,
    timeMs: TIME_MS,
  });
  h.ddb.seed('bank', {
    date: D,
    kind: 'day',
    level: gen.level,
    solution: { cells: gen.solution.cells, directions: gen.solution.directions },
    moves: OPTIMAL,
    optimalMoves: OPTIMAL,
  });
  return { h, viewer };
}

/** Call every swept endpoint as `cookie`, returning raw bodies by route key. */
async function sweep(h: Harness, cookie: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const get = async (key: string, path: string, query?: Record<string, string>) => {
    const res = await call(h.app, 'GET', path, { cookie, ...(query ? { query } : {}) });
    out[key] = res.rawBody ?? '';
  };
  await get('GET /result', '/result', { date: D });
  await get('GET /results', '/results');
  await get('GET /leaderboard', '/leaderboard', { date: D });
  await get('GET /solution', '/solution', { date: D });
  // A submit that fails validation must not leak the optimal on its way out.
  // A submit that SUCCEEDS is the moment the identity gains a result for D, so
  // revealing par there is the contract, not a leak — hence the failing shape.
  //
  // The directions are a legal-but-incomplete route rather than garbage: with
  // an illegal move the referee rejects at the legality check, several steps
  // before `day.optimalMoves` is ever read, so the call would exercise a path
  // that structurally cannot leak and read as covered anyway.
  const bad = await call(h.app, 'POST', '/score/submit', {
    cookie,
    body: {
      date: D,
      attemptId: 'incomplete-attempt',
      directions: gen.solution.directions.slice(0, 1),
      clientElapsedMs: 1000,
    },
  });
  out['POST /score/submit'] = bad.rawBody ?? '';
  return out;
}

describe('hidden-optimal invariant: corpus completeness', () => {
  it('every registered route is classified as swept or exempt', () => {
    const classified = new Set<string>([...SWEPT, ...Object.keys(EXEMPT)]);
    const unclassified = appRouteKeys().filter((k) => !classified.has(k));
    expect(
      unclassified,
      'New route(s) registered with no hidden-optimal classification. Add each to ' +
        'SWEPT (if it can carry a date optimal) or to EXEMPT with a reason. ' +
        'Silently omitting a route is how the original bug survived.',
    ).toEqual([]);
  });

  it('no exempt route is exempt without a stated reason', () => {
    for (const [route, reason] of Object.entries(EXEMPT)) {
      expect(reason.trim().length, `${route} has an empty exemption reason`).toBeGreaterThan(0);
    }
  });

  it('classification does not drift from the router', () => {
    // A route removed from the app but left in a list is stale bookkeeping that
    // would quietly shrink the sweep.
    const registered = new Set(appRouteKeys());
    const stale = [...SWEPT, ...Object.keys(EXEMPT)].filter((k) => !registered.has(k));
    expect(stale, 'classified routes that no longer exist on the router').toEqual([]);
  });

  /* FANS_OUT_TO_FRIENDS was the one list here with no counter-pressure.
   *
   * SWEPT and EXEMPT are diffed against appRouteKeys() above, and
   * REVEALS_WHEN_PLAYED is asserted with toEqual against the routes that
   * actually revealed — shorten either and something fails. FANS_OUT_TO_FRIENDS
   * is consumed only by a bare `for` loop, so emptying it makes that loop a
   * no-op and the suite stays green. That matters more than it looks: the
   * comment above REVEALS_WHEN_PLAYED records that its equality check is
   * satisfiable with the fan-out entirely dead, because the viewer's own row
   * carries the same date optimal. The fan-out loop is the only assertion tying
   * the sweep to a FRIEND's row.
   *
   * U4 shortened this list from two entries to one, which is what made the
   * missing pressure worth adding rather than merely noting. */
  it('the fan-out proof cannot be emptied, and every fan-out route is a reveal control', () => {
    expect(
      FANS_OUT_TO_FRIENDS.length,
      'the fan-out loop is the only assertion tying this sweep to a friend row; ' +
        'an empty list makes it a silent no-op',
    ).toBeGreaterThan(0);
    expect(
      REVEALS_WHEN_PLAYED,
      'a fan-out route must also be a reveal control, or its loop asserts on a body ' +
        'nothing proved was revealing in the first place',
    ).toEqual(expect.arrayContaining([...FANS_OUT_TO_FRIENDS]));
  });
});

describe('hidden-optimal invariant: no surface reveals an optimal pre-result', () => {
  it('D is an archive date whose rows can still carry board fields', () => {
    /* Guards the guard, in the three ways that matter now that the window
     * check is gone:
     *   - D is genuinely archived, so the sweep covers the newly opened
     *     surface rather than the one it always covered;
     *   - D is not a beta date, where a late row displays regardless of the
     *     gate and the fan-out could pass without it;
     *   - D is on or after launch, so a result for it is representable.
     * Any of these silently flipping turns the fan-out loop below into an
     * assertion about nothing. */
    expect(isCurrentPuzzle(D, NOW)).toBe(false);
    expect(isBetaDate(D)).toBe(false);
    expect(D < TODAY).toBe(true);
  });

  it('the fixture optimal cannot collide with incidental digits', () => {
    // If OPTIMAL appeared inside the date or a plausible streak/time value,
    // a clean body could fail and the natural repair — reverting to a parsed
    // field check — would discard the property this suite exists to hold.
    expect(D).not.toContain(String(OPTIMAL));
    expect(String(MOVES)).not.toBe(String(OPTIMAL));
  });

  it('withholds the optimal from every swept endpoint when the viewer has no result', async () => {
    const { h, viewer } = await fixture();
    const bodies = await sweep(h, viewer);

    expect(Object.keys(bodies).sort()).toEqual([...SWEPT].sort());
    for (const [route, raw] of Object.entries(bodies)) {
      // All three board fields, not just the optimal. KTD1: a friend's move
      // count bounds par on its own, so a regression that strips optimalMoves
      // and keeps moves is still the leak. The view half already asserted all
      // three; asserting fewer here made the two halves disagree about what
      // the shared invariant is.
      expect(raw, `${route} leaked D's optimal count`).not.toContain(String(OPTIMAL));
      expect(raw, `${route} leaked D's move count`).not.toContain(String(MOVES));
      expect(raw, `${route} leaked the friend's time`).not.toContain(String(TIME_MS));
    }
  });

  it('positive control: the same sweep reveals it once the viewer holds a result', async () => {
    // Without this, the suite passes whenever the fixture has no optimal to
    // leak — the vacuous-guard failure mode this whole file is aimed at.
    const { h, viewer } = await fixture();
    // The viewer's own numbers, distinct from the friend's — see VIEWER_MOVES.
    seedResult(h.ddb, 'sub-viewer', D, {
      moves: VIEWER_MOVES,
      optimalMoves: OPTIMAL,
      timeMs: VIEWER_TIME_MS,
    });
    const bodies = await sweep(h, viewer);

    const revealing = Object.entries(bodies)
      .filter(([, raw]) => raw.includes(String(OPTIMAL)))
      .map(([route]) => route)
      .sort();
    // Per-route, not "at least one". An aggregate check lets a route stop
    // participating — a renamed query param, a 400, a broken fixture edge —
    // while another route keeps the control green, which is the same
    // not-empty-vs-not-incomplete mistake the corpus check exists to avoid.
    expect(
      revealing,
      'a route that should reveal the optimal to a played identity did not — it is ' +
        'no longer being exercised, so its entry in the negative sweep proves nothing',
    ).toEqual([...REVEALS_WHEN_PLAYED].sort());

    // The optimal alone does not prove the FRIEND's row was reached: the
    // viewer's own row carries the same date optimal, so the check above is
    // satisfiable with the fan-out entirely dead. The friend's move count and
    // time are seeded nowhere else, so they can only have come from the
    // friend's row — which is the row the negative sweep claims to be gating.
    for (const route of FANS_OUT_TO_FRIENDS) {
      const raw = bodies[route] ?? '';
      expect(raw, `${route} revealed the optimal but never reached the friend's row`).toContain(
        String(MOVES),
      );
      expect(raw, `${route} did not carry the friend's time`).toContain(String(TIME_MS));
    }
  });
});
