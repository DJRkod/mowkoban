/* U4 POST /routes tests — the one-off recovery upload.
 *
 * The endpoint attaches a route a device still holds to a result row the
 * server already recorded. Everything it does is a refusal until proven
 * otherwise:
 *   - a SESSION is required (KTD9) — never `x-anon-id`, which is forgeable and
 *     would attach routes to an anonymous identity against R18;
 *   - the recovery window must still be open (R17, server half);
 *   - the payload must be within the shared entry cap, and every entry must
 *     pass the same date and direction validators the submit path uses (R20) —
 *     all of it before a single stored row is read;
 *   - and the offer must replay LEGAL, COMPLETE, and at exactly the move count
 *     AND wasted count already recorded (R6). The wasted half is what narrows
 *     the shared-browser collision; the acceptance tests below are the guard
 *     that keeps it in the condition.
 * A rejected or skipped offer leaves the row byte-for-byte as it was (R7/R8),
 * which is why the assertions here compare whole rows rather than statuses.
 */
import { describe, expect, it } from 'vitest';
import {
  API_PREFIX,
  MAX_ROUTE_UPLOAD_ENTRIES,
  ROUTE_RECOVERY_END_DATE,
} from '@mowkoban/api-contract';
import { generateLevel } from '@mowkoban/game-core/generate';
import { replay, type Direction } from '@mowkoban/game-core';
import { createLogger } from '../src/lib/log';
import type { FakeOp } from './fakes/ddb';
import { NOW, call, makeHarness, seedResult, signIn, type Harness } from './fakes/harness';

/** Archive dates, all well inside the recovery window at NOW (2026-09-14). */
const D1 = '2026-09-10';
const D2 = '2026-09-11';
const D3 = '2026-09-12';
/** Seeded in the bank, never played: the "no result for that date" case. */
const UNPLAYED = '2026-09-09';
const DATES = [D1, D2, D3, UNPLAYED];

const gen = generateLevel(5, 5, 0.85, 0, { seed: 1234 });
const SOLUTION: Direction[] = gen.solution.directions;
const SOLVED = replay(gen.level, SOLUTION);

/** Legal prefix that leaves the board unmowed. */
const INCOMPLETE: Direction[] = SOLUTION.slice(0, -1);
const PARTIAL = replay(gen.level, INCOMPLETE);

/** Long enough to walk off a 5x5 board, so the referee refuses it outright. */
const ILLEGAL: Direction[] = Array.from({ length: 30 }, () => 'U' as Direction);

/* Fixture guards. Each of the three offers below is supposed to fail the
 * acceptance condition for ONE stated reason; if the generator ever produces a
 * level where that is not so, the tests would still pass while proving
 * something else. See docs/solutions/best-practices/falsifiable-verification-guards.md. */
if (!SOLVED.legal || !SOLVED.complete) throw new Error('fixture: SOLUTION does not solve the level');
if (!PARTIAL.legal || PARTIAL.complete) throw new Error('fixture: INCOMPLETE is not a legal, unfinished prefix');
if (replay(gen.level, ILLEGAL).legal) throw new Error('fixture: ILLEGAL replays legally');

const USER = 'sub-alice';
const CREDENTIAL = 'ok:sub-alice:Alice';

interface Fixture {
  h: Harness;
  cookie: string;
  logs: Record<string, unknown>[];
  ops: FakeOp[];
}

/** Signed-in identity, four bank days, and recorders for logs and DDB ops. */
async function fixture(): Promise<Fixture> {
  const logs: Record<string, unknown>[] = [];
  const h = makeHarness({ log: createLogger({ write: (line) => logs.push(line) }) });
  for (const date of DATES) seedBankDay(h, date);
  const cookie = await signIn(h, CREDENTIAL);
  const ops: FakeOp[] = [];
  h.ddb.onOp((op) => ops.push(op));
  return { h, cookie, logs, ops };
}

/** A bank day for `date` — the level every offer in this file replays against. */
function seedBankDay(h: Harness, date: string): void {
  h.ddb.seed('bank', {
    date,
    kind: 'day',
    level: gen.level,
    solution: { cells: gen.solution.cells, directions: SOLUTION },
    moves: gen.optimalMoves,
    optimalMoves: gen.optimalMoves,
  });
}

/** `count` consecutive dates ending 2026-08-10 — deliberately clear of DATES,
 * so a caller can seed its own span without colliding with the fixture's. */
function spanOfDates(count: number): string[] {
  const end = Date.parse('2026-08-10T00:00:00Z');
  return Array.from({ length: count }, (_, i) =>
    new Date(end - (count - 1 - i) * 86_400_000).toISOString().slice(0, 10),
  );
}

/** Seed the identity's result row so SOLUTION is the route that produced it. */
function seedMatching(h: Harness, date: string, overrides: Record<string, unknown> = {}): void {
  seedResult(h.ddb, USER, date, {
    moves: SOLVED.moves,
    wasted: SOLVED.wasted,
    optimalMoves: gen.optimalMoves,
    ...overrides,
  });
}

function rowFor(h: Harness, date: string): Record<string, unknown> | undefined {
  return h.ddb.items('results').find((r) => r.identityId === USER && r.date === date);
}

function upload(h: Harness, cookie: string | undefined, routes: unknown, headers?: Record<string, string>) {
  return call(h.app, 'POST', '/routes', {
    ...(cookie ? { cookie } : {}),
    ...(headers ? { headers } : {}),
    body: { routes },
  });
}

/** The single `routes-uploaded` tally line, or undefined when none was emitted. */
function tally(logs: Record<string, unknown>[]): Record<string, unknown> | undefined {
  return logs.find((l) => l.event === 'routes-uploaded');
}

describe('POST /routes: acceptance', () => {
  it('attaches an offered route that replays to the recorded moves and wasted', async () => {
    const { h, cookie, logs } = await fixture();
    seedMatching(h, D1);
    const before = rowFor(h, D1)!;

    const res = await upload(h, cookie, [{ date: D1, directions: SOLUTION }]);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ attached: 1 });
    // R8: the write adds `route` and changes nothing else about the result.
    expect(rowFor(h, D1)).toEqual({ ...before, route: SOLUTION });
    expect(tally(logs)).toMatchObject({
      offered: 1,
      accepted: 1,
      skipped: 0,
      rejected: 0,
      over_cap: 0,
    });
    // Log hygiene: counts and an identity hash, never a date or a route.
    expect(JSON.stringify(tally(logs))).not.toContain(D1);
    expect(JSON.stringify(tally(logs))).not.toContain('"U"');
  });

  it('attaches exactly the valid dates from a mixed payload', async () => {
    const { h, cookie, logs } = await fixture();
    seedMatching(h, D1); // valid
    seedMatching(h, D2, { wasted: SOLVED.wasted + 1 }); // wasted disagrees
    seedMatching(h, D3); // valid
    const d2Before = rowFor(h, D2)!;

    const res = await upload(h, cookie, [
      { date: D1, directions: SOLUTION },
      { date: D2, directions: SOLUTION },
      { date: D3, directions: SOLUTION },
      { date: UNPLAYED, directions: SOLUTION },
    ]);

    expect(res.body).toEqual({ attached: 2 });
    expect(rowFor(h, D1)!.route).toEqual(SOLUTION);
    expect(rowFor(h, D3)!.route).toEqual(SOLUTION);
    expect(rowFor(h, D2)).toEqual(d2Before);
    expect(rowFor(h, UNPLAYED)).toBeUndefined();
    expect(tally(logs)).toMatchObject({ offered: 4, accepted: 2, skipped: 1, rejected: 1 });
  });

  it('collapses a repeated date, and still tallies the dates that ARRIVED', async () => {
    const { h, cookie, logs, ops } = await fixture();
    seedMatching(h, D1);
    seedMatching(h, D2);

    // D1 twice, the second occurrence carrying a route that would REJECT if it
    // ever reached the referee. First occurrence wins, so it never does.
    const res = await upload(h, cookie, [
      { date: D1, directions: SOLUTION },
      { date: D1, directions: INCOMPLETE },
      { date: D2, directions: SOLUTION },
    ]);

    expect(res.body).toEqual({ attached: 2 });
    expect(rowFor(h, D1)!.route).toEqual(SOLUTION);
    expect(rowFor(h, D2)!.route).toEqual(SOLUTION);
    // Two dates, two writes: the duplicate costs no round trip either.
    expect(ops.filter((op) => op.type === 'update' && op.table === 'results')).toHaveLength(2);

    /* `offered` means dates that ARRIVED — three — which is the same thing the
     * over-cap branch logs, so the field sums uniformly across both. The
     * post-dedup figure needs no field of its own: it is what the three outcome
     * buckets sum to, and the gap up to `offered` is the duplicates collapsed.
     * A regression to `offers.size` here would make that gap always zero. */
    const line = tally(logs)!;
    expect(line).toMatchObject({ offered: 3, accepted: 2, skipped: 0, rejected: 0, over_cap: 0 });
    expect(
      (line.accepted as number) + (line.skipped as number) + (line.rejected as number),
    ).toBe(2);
  });

  it('is a no-op with the same response when an identical payload is re-sent', async () => {
    const { h, cookie } = await fixture();
    seedMatching(h, D1);

    const payload = [{ date: D1, directions: SOLUTION }];
    const first = await upload(h, cookie, payload);
    const afterFirst = rowFor(h, D1);
    const second = await upload(h, cookie, payload);

    expect(first.body).toEqual({ attached: 1 });
    expect(second.body).toEqual(first.body);
    expect(rowFor(h, D1)).toEqual(afterFirst);
  });
});

describe('POST /routes: the referee refuses, and leaves the row alone', () => {
  /* Every case here asserts the WHOLE row, not a status. A rejection that
   * quietly rewrote `wasted`, dropped `flagged`, or bumped `createdAt` would
   * satisfy "returned 200 and attached nothing" while breaking R7/R8. */
  const cases: { name: string; seed: Record<string, unknown>; offer: Direction[] }[] = [
    {
      // AE4: the offer solves the board at the recorded length, but by a
      // different path. Authorship is not proven by replay; this is the
      // comparison that narrows the shared-browser collision.
      name: 'the replayed wasted count differs from the recorded result',
      seed: { wasted: SOLVED.wasted + 1 },
      offer: SOLUTION,
    },
    {
      name: 'the replayed move count differs from the recorded result',
      seed: { moves: SOLVED.moves + 1 },
      offer: SOLUTION,
    },
    {
      name: 'the offered route is illegal',
      seed: {},
      offer: ILLEGAL,
    },
    {
      // Seeded to the PREFIX's own numbers, so completeness is the only
      // condition left for the offer to fail.
      name: 'the offered route is legal but incomplete',
      seed: { moves: PARTIAL.moves, wasted: PARTIAL.wasted },
      offer: INCOMPLETE,
    },
  ];

  for (const c of cases) {
    it(`rejects when ${c.name}`, async () => {
      const { h, cookie, logs } = await fixture();
      seedMatching(h, D1, c.seed);
      const before = rowFor(h, D1)!;

      const res = await upload(h, cookie, [{ date: D1, directions: c.offer }]);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ attached: 0 });
      expect(rowFor(h, D1)).toEqual(before);
      expect(before.route).toBeUndefined(); // the fixture really did start bare
      expect(tally(logs)).toMatchObject({ offered: 1, accepted: 0, rejected: 1 });
    });
  }

  it('leaves an existing stored route in place', async () => {
    const { h, cookie } = await fixture();
    seedMatching(h, D1, { route: INCOMPLETE });
    const before = rowFor(h, D1)!;

    const res = await upload(h, cookie, [{ date: D1, directions: SOLUTION }]);

    expect(res.body).toEqual({ attached: 0 });
    expect(rowFor(h, D1)).toEqual(before);
  });

  /* KTD4's race, which the non-race branch above already has an answer for: a
   * route that lands between this handler's read and its write is a SKIP, and
   * the route already there stands.
   *
   * The conditional write is the only thing that can enforce that, and it can
   * only enforce it by asserting BOTH halves of the state the read saw — the
   * row exists AND carries no route. With `attribute_exists(identityId)` alone
   * the Update SUCCEEDS against a row that gained a route (the `if_not_exists`
   * silently no-ops the SET), so the handler counts an `accepted` for a write
   * that did not happen and `attached` claims a date now carrying somebody
   * else's route. That is the exact failure this test is here to catch.
   */
  it('records a skip, not an attach, when a route lands between the read and the write', async () => {
    const { h, cookie, logs } = await fixture();
    seedMatching(h, D1);
    const before = rowFor(h, D1)!;

    /* Hooked on the BANK read, not the results read: `onOp` fires BEFORE its op
     * runs, so mutating on the results get would simply be what that get
     * returns — the handler would take the already-has-a-route branch and the
     * conditional write would never be reached. The bank read sits strictly
     * between the results read and the write, which is the window a concurrent
     * writer actually occupies. */
    let raced = false;
    h.ddb.onOp((op) => {
      if (raced || op.type !== 'get' || op.table !== 'bank') return;
      if ((op.input.Key as { date?: string }).date !== D1) return;
      raced = true;
      h.ddb.seed('results', { ...before, route: INCOMPLETE });
    });

    const res = await upload(h, cookie, [{ date: D1, directions: SOLUTION }]);

    // Guard: a test that never triggered the race would pass for free.
    expect(raced).toBe(true);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ attached: 0 });
    // R7: the route that got there first survives, untouched.
    expect(rowFor(h, D1)).toEqual({ ...before, route: INCOMPLETE });
    expect(tally(logs)).toMatchObject({ offered: 1, accepted: 0, skipped: 1, rejected: 0 });
  });

  /* The other side of that race, and the one the skip answer gets wrong.
   *
   * `attached` is defined (RouteUploadResponse) as the number of offered dates
   * that CARRY the offered route once the request finishes — an END STATE, not
   * a record of which request did the writing. The non-racing branch already
   * honours that: an offer identical to what is stored counts as attached, so
   * re-sending an accepted payload returns the same number. A conditional
   * failure caused by an IDENTICAL concurrent route reaches the same end state
   * by a different road, so it has to answer the same way — otherwise the
   * documented per-date idempotency quietly holds only when nothing raced,
   * which is exactly the condition nobody tests under.
   *
   * The sibling test above (a DIFFERENT route lands) must stay a skip. Both
   * are here because one number cannot distinguish them without the re-read. */
  it('counts an attach when the route that won the race is the one offered', async () => {
    const { h, cookie, logs, ops } = await fixture();
    seedMatching(h, D1);
    const before = rowFor(h, D1)!;

    // Same hook point as the sibling: the bank read is the window between the
    // handler's results read and its conditional write.
    let raced = false;
    h.ddb.onOp((op) => {
      if (raced || op.type !== 'get' || op.table !== 'bank') return;
      if ((op.input.Key as { date?: string }).date !== D1) return;
      raced = true;
      h.ddb.seed('results', { ...before, route: SOLUTION });
    });

    const res = await upload(h, cookie, [{ date: D1, directions: SOLUTION }]);

    expect(raced).toBe(true);
    expect(res.body).toEqual({ attached: 1 });
    // R7: the winner's route stands; this request wrote nothing.
    expect(rowFor(h, D1)).toEqual({ ...before, route: SOLUTION });
    expect(tally(logs)).toMatchObject({ offered: 1, accepted: 1, skipped: 0, rejected: 0 });
    // The verdict comes from a CONSISTENT re-read, not from the stale first
    // one — a replica still showing the pre-race absence would answer the
    // opposite of the truth here.
    expect(
      ops.some(
        (op) =>
          op.type === 'get' &&
          op.table === 'results' &&
          op.input.ConsistentRead === true &&
          (op.input.Key as { date?: string }).date === D1,
      ),
    ).toBe(true);
  });

  it('skips a date the identity holds no result for, indistinguishably from a rejection', async () => {
    const { h, cookie, logs } = await fixture();
    seedMatching(h, D1, { wasted: SOLVED.wasted + 1 });

    const skipped = await upload(h, cookie, [{ date: UNPLAYED, directions: SOLUTION }]);
    const rejected = await upload(h, cookie, [{ date: D1, directions: SOLUTION }]);

    // The response cannot be used to learn which dates the identity holds.
    expect(skipped.body).toEqual({ attached: 0 });
    expect(skipped.rawBody).toEqual(rejected.rawBody);
    expect(skipped.status).toBe(rejected.status);
    // No row is conjured for a date that was never played.
    expect(rowFor(h, UNPLAYED)).toBeUndefined();
    // The tally CAN tell them apart — it is server-side, and separating
    // accept-rate from arrival-rate is the whole point of it (plan Risks).
    expect(tally(logs)).toMatchObject({ skipped: 1, rejected: 0 });
  });
});

describe('POST /routes: bounds (R20)', () => {
  it('rejects a payload over the entry cap before reading any result row', async () => {
    const { h, cookie, logs, ops } = await fixture();
    seedMatching(h, D1);

    const entries = Array.from({ length: MAX_ROUTE_UPLOAD_ENTRIES + 1 }, () => ({
      date: D1,
      directions: SOLUTION,
    }));
    const res = await upload(h, cookie, entries);

    // The shared 400 envelope, not a bespoke shape.
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'BAD_REQUEST', retryable: false });
    expect(Object.keys(res.body).sort()).toEqual(['code', 'message', 'retryable']);
    // AE15: nothing stored was read. The session lookup is the only DDB work.
    expect(ops.filter((op) => op.table === 'results')).toEqual([]);
    expect(rowFor(h, D1)!.route).toBeUndefined();
    // The rejection is visible in the tally, or a client truncating wrongly is
    // invisible to the operator.
    expect(tally(logs)).toMatchObject({
      offered: MAX_ROUTE_UPLOAD_ENTRIES + 1,
      accepted: 0,
      over_cap: 1,
    });
  });

  it('accepts a payload exactly at the entry cap', async () => {
    const { h, cookie, ops } = await fixture();
    seedMatching(h, D1);

    // Same date repeated: the cap is on entries, and the endpoint collapses
    // duplicates so the tally counts dates rather than array slots.
    const entries = Array.from({ length: MAX_ROUTE_UPLOAD_ENTRIES }, () => ({
      date: D1,
      directions: SOLUTION,
    }));
    const res = await upload(h, cookie, entries);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ attached: 1 });
    expect(ops.filter((op) => op.type === 'update' && op.table === 'results')).toHaveLength(1);
  });

  /* The chunk loop, which is the only part of this handler that is not
   * straight-line.
   *
   * ROUTE_UPLOAD_CHUNK is 20 and offers run in slices of that size, with the
   * counts accumulated across slices. Every other test here offers a handful
   * of dates, and the cap test directly above offers 150 copies of ONE date,
   * which the dedupe collapses to a single offer — so before this test the
   * loop never reached a second iteration anywhere in the suite, and replacing
   * the whole thing with a bare `await Promise.all(queue.map(attach))` left
   * every assertion in the file green. A loop added to bound a Lambda's
   * round-trip depth deserves better than a guard that cannot fail.
   *
   * 25 is the smallest payload that crosses the boundary AND leaves a partial
   * second slice, which is where an off-by-one in the slice arithmetic drops
   * or double-counts a date. */
  it('attaches every date across more than one chunk', async () => {
    const { h, cookie, logs, ops } = await fixture();
    const dates = spanOfDates(25);
    for (const date of dates) {
      seedBankDay(h, date);
      seedMatching(h, date);
    }

    const res = await upload(h, cookie, dates.map((date) => ({ date, directions: SOLUTION })));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ attached: dates.length });
    // Per-date, not just the total: a slice silently skipped would still leave
    // a plausible-looking count if another slice double-counted.
    for (const date of dates) expect(rowFor(h, date)!.route).toEqual(SOLUTION);
    expect(ops.filter((op) => op.type === 'update' && op.table === 'results')).toHaveLength(
      dates.length,
    );
    expect(tally(logs)).toMatchObject({
      offered: dates.length,
      accepted: dates.length,
      skipped: 0,
      rejected: 0,
      over_cap: 0,
    });

    /* And the work was actually CHUNKED, not merely correct.
     *
     * Every assertion above would also pass against a bare
     * `await Promise.all(queue.map(attach))` — same count, same rows, same
     * tally — so on its own this test would still not defend the bound the
     * loop exists to enforce. Each attach runs results-get -> bank-get ->
     * update in sequence, so a slice of N issues N results-gets before its
     * first bank-get. Unchunked, all 25 would go out before any bank read;
     * chunked, the first slice closes at the chunk size and its bank reads
     * begin while the remaining dates have not been touched.
     *
     * ROUTE_UPLOAD_CHUNK is module-private, so this asserts the property
     * rather than the number: some results read happens AFTER a bank read,
     * which is only possible if the queue was cut. */
    const firstBankGet = ops.findIndex((op) => op.type === 'get' && op.table === 'bank');
    const resultsGetsBefore = ops
      .slice(0, firstBankGet)
      .filter((op) => op.type === 'get' && op.table === 'results').length;
    expect(firstBankGet).toBeGreaterThan(0);
    expect(
      resultsGetsBefore,
      'every date was read before any replay: the queue was not chunked',
    ).toBeLessThan(dates.length);
  });

  it('rejects an entry whose directions exceed the per-route bound', async () => {
    const { h, cookie } = await fixture();
    seedMatching(h, D1);

    // MAX_DIRECTIONS is 10_000 and module-private; one past it is the point.
    const tooLong = Array.from({ length: 10_001 }, () => 'U');
    const res = await upload(h, cookie, [{ date: D1, directions: tooLong }]);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_REQUEST');
    expect(rowFor(h, D1)!.route).toBeUndefined();
  });

  it('rejects a malformed entry and a non-array payload', async () => {
    const { h, cookie } = await fixture();
    seedMatching(h, D1);

    expect((await upload(h, cookie, 'nope')).status).toBe(400);
    expect((await upload(h, cookie, [{ date: 'not-a-date', directions: SOLUTION }])).status).toBe(400);
    expect((await upload(h, cookie, [{ date: D1, directions: ['X'] }])).status).toBe(400);
    expect(rowFor(h, D1)!.route).toBeUndefined();
  });
});

describe('POST /routes: the gates', () => {
  it('rejects a session-less caller before any body processing', async () => {
    const { h, ops } = await fixture();
    seedMatching(h, D1);

    // An over-cap payload: a 400 here would mean the body was inspected first.
    const entries = Array.from({ length: MAX_ROUTE_UPLOAD_ENTRIES + 1 }, () => ({
      date: D1,
      directions: SOLUTION,
    }));
    const res = await upload(h, undefined, entries);

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHENTICATED');
    expect(ops.filter((op) => op.table === 'results')).toEqual([]);
    expect(rowFor(h, D1)!.route).toBeUndefined();
  });

  it('rejects an x-anon-id-only caller and stores nothing against the anon identity', async () => {
    const { h, ops } = await fixture();
    const anonId = 'a'.repeat(32);
    seedResult(h.ddb, anonId, D1, {
      moves: SOLVED.moves,
      wasted: SOLVED.wasted,
      expiresAt: Math.floor(NOW / 1000) + 86_400,
    });

    const res = await upload(h, undefined, [{ date: D1, directions: SOLUTION }], {
      'x-anon-id': anonId,
    });

    // KTD9/R18: the header is forgeable, so it buys nothing here.
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHENTICATED');
    expect(ops.filter((op) => op.table === 'results')).toEqual([]);
    expect(h.ddb.items('results').find((r) => r.identityId === anonId)!.route).toBeUndefined();
  });

  it('attaches nothing once the recovery window has closed (AE11)', async () => {
    const { h, ops } = await fixture();
    seedMatching(h, D1);
    const before = rowFor(h, D1)!;
    // Noon UTC on the closing date: past that day's release instant, so
    // currentPuzzleDate is ROUTE_RECOVERY_END_DATE itself — the first date the
    // window is shut.
    h.clock.now = Date.parse(`${ROUTE_RECOVERY_END_DATE}T12:00:00Z`);
    // Re-signed AT the new clock: a session minted three months earlier has
    // expired by now, and a 401 would prove nothing about the window.
    const cookie = await signIn(h, CREDENTIAL);
    ops.length = 0;

    const res = await upload(h, cookie, [{ date: D1, directions: SOLUTION }]);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('recovery-closed');
    expect(rowFor(h, D1)).toEqual(before);
    expect(ops.filter((op) => op.table === 'results')).toEqual([]);
  });

  it('is still open the day before the window closes', async () => {
    const { h } = await fixture();
    seedMatching(h, D1);
    // 05:00Z on the closing date is BEFORE that date's midnight-Central
    // release, so the current puzzle is still its predecessor and the window
    // is open. This is the boundary the closed-window test above brackets.
    h.clock.now = Date.parse(`${ROUTE_RECOVERY_END_DATE}T05:00:00Z`);
    const cookie = await signIn(h, CREDENTIAL); // see above: session lifetime

    const res = await upload(h, cookie, [{ date: D1, directions: SOLUTION }]);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ attached: 1 });
  });

  it('is registered at POST /routes under the API prefix', async () => {
    const { h, cookie } = await fixture();
    const res = await call(h.app, 'POST', '/routes', { cookie, body: { routes: [] } });
    expect(res.status).toBe(200);
    expect(`${API_PREFIX}/routes`).toBe('/api/v1/routes');
  });
});
