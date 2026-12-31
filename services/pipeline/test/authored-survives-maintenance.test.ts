/* An authored day survives every maintenance command (U5, U6 — AE6).
 *
 * WHY THIS FILE EXISTS SEPARATELY. "No command ever rewrites an authored
 * day" is a relationship across three guards, not a property of any one of
 * them. Each command can have a correct, falsifiable skip test and the
 * requirement still be unprotected — the composition axis in
 * `docs/solutions/best-practices/falsifiable-verification-guards.md`. So one
 * fixture, one authored day, every command run over it, and a byte-identical
 * comparison at the end.
 *
 * THE FIXTURE IS DIVERGENT ON PURPOSE. It carries an authored day AND a
 * genuinely wrong generated day. With authored days only, a command that
 * no-ops everything passes; with generated days only, "skipped because
 * authored" is indistinguishable from "already correct". Both have to be
 * present for the run to mean anything.
 *
 * MUTATION RESULT, RECORDED. Removing the ownership term from
 * `rewriteCalendar` reddens the skip-report test here. It does NOT redden
 * the byte-identical test, and that is not a gap in the assertion — the
 * transaction's `#sig = :oldSig` leg pins the Put to the signature read at
 * the top of the turn, and an authored day has no signature, so the write
 * is refused a second time on a second ground. Two mechanisms defend one
 * outcome. The skip counter is the only assertion ownership uniquely
 * protects, which is exactly why it is asserted separately.
 *
 * THE AUTHORED DAY SITS OUTSIDE THE PUBLISH HORIZON. Inside it, the
 * engine's horizon fence would also produce a skip and mask whether the
 * ownership check fired at all — two mechanisms defending one outcome is
 * how a guard passes for the wrong reason.
 */
import { describe, expect, it } from 'vitest';
import { sizeForDate } from '@mowkoban/game-core/difficulty';
import { runGenerate } from '../src/generate.js';
import { runAssignCalendar } from '../src/assign.js';
import { runReassignCalendar } from '../src/reassign.js';
import { runRefreshCalendar } from '../src/refresh.js';
import { HOLLOW } from '../src/authored/index.js';
import { addDaysISO, type AuthoredDayItem } from '../src/layout.js';
import { dayItems, makeDeps, raw } from './helpers.js';

const TODAY = '2026-09-01';
const CALENDAR_DAYS = 40;
/**
 * Well beyond the 7-day publish horizon, so ownership is the only thing that
 * can produce a skip here — inside it, the engine's horizon fence would also
 * skip and mask whether the ownership check fired.
 *
 * ALSO CHOSEN SO THE BOARD CONFLICTS WITH IT. A 6x6 board on a date whose
 * ramp size is 6x6 is a date `reassign-calendar` does not want to touch in
 * the first place, so the skip would hold for the wrong reason. This date's
 * ramp size is 11x11, which makes the authored board genuinely wrong-size
 * and leaves ownership as the only thing protecting it. The assertion in
 * `seed()` pins that divergence rather than trusting this comment.
 */
const AUTHORED_DATE = addDaysISO(TODAY, 18);

function authoredDay(date: string): AuthoredDayItem {
  return {
    date,
    kind: 'day',
    assignedAt: '2026-09-01T00:00:00.000Z',
    provenance: 'authored',
    authoredName: HOLLOW.name,
    level: HOLLOW.level,
    solution: { cells: [], directions: [...HOLLOW.directions] },
    moves: HOLLOW.moves,
    optimalMoves: HOLLOW.moves,
  };
}

async function seed() {
  const made = makeDeps();
  await runGenerate(made.deps, { count: 400, baseSeed: 4242 });
  const assigned = await runAssignCalendar(made.deps, {
    startDate: TODAY,
    days: CALENDAR_DAYS,
  });
  expect(assigned.shortages).toHaveLength(0);

  // Strip every generated day's stamp so refresh-calendar has real work.
  let aged = 0;
  for (const day of dayItems(made.bank)) {
    const item = raw(made.bank, day.date);
    if (item['generatorVersion'] !== undefined) {
      delete item['generatorVersion'];
      aged++;
    }
  }
  expect(aged).toBeGreaterThan(0);

  /* Give reassign-calendar real work too. Stripping generator stamps above
   * only creates work for refresh-calendar; without this, reassign would
   * scan the whole calendar, find every size already correct, and rewrite
   * nothing — so "it left the authored day alone" would be true of a
   * command that left everything alone. Demoting a date's stored size is
   * the same fixture move `reassign.test.ts` makes. */
  const demoted = addDaysISO(TODAY, 15);
  const demotedItem = raw(made.bank, demoted);
  (demotedItem['level'] as { size: { rows: number; cols: number } }).size = { rows: 6, cols: 6 };
  expect(sizeForDate(demoted)).not.toBe(6);

  /* Non-vacuity: the authored board must be a size this date would never
   * serve, or reassign-calendar has no reason to rewrite it and its guard
   * goes untested. A mutation removing the ownership check found exactly
   * this hole in an earlier version of this fixture. */
  expect(sizeForDate(AUTHORED_DATE)).not.toBe(HOLLOW.level.size.rows);

  // The authored board takes its date, replacing whatever the pool assigned.
  made.bank.items.set(AUTHORED_DATE, authoredDay(AUTHORED_DATE) as unknown as Record<string, unknown>);

  return made;
}

/** A stable, order-independent snapshot of one stored item. */
function snapshot(bank: ReturnType<typeof makeDeps>['bank'], key: string): string {
  return JSON.stringify(raw(bank, key), Object.keys(raw(bank, key)).sort());
}

describe('an authored day and the maintenance commands', () => {
  it('is left byte-identical by reassign, refresh, and both of them in sequence', async () => {
    const { deps, bank } = await seed();
    const before = snapshot(bank, AUTHORED_DATE);

    const reassign = await runReassignCalendar(deps, { today: TODAY });
    expect(snapshot(bank, AUTHORED_DATE)).toBe(before);

    const refresh = await runRefreshCalendar(deps, { today: TODAY });
    expect(snapshot(bank, AUTHORED_DATE)).toBe(before);

    /* The fixture must be non-vacuous: each command had to have done real
     * work on the generated days, or "the authored day is untouched" is
     * equally true of a command that did nothing at all. */
    expect(Object.keys(refresh.refreshedBySize).length).toBeGreaterThan(0);
    expect(Object.keys(reassign.reassignedBySize).length).toBeGreaterThan(0);
    expect(refresh.scanned).toBeGreaterThan(0);
    // Two maintenance walks: runs past the 5s default on a busy machine.
  }, 20_000);

  it('is reported as seen and skipped, not merely absent from the work', async () => {
    const { deps } = await seed();

    const reassign = await runReassignCalendar(deps, { today: TODAY });
    const refresh = await runRefreshCalendar(deps, { today: TODAY });

    /* The counter is the difference between "the walk skipped it" and "the
     * walk never got there". Without this, a walk that stopped early would
     * satisfy every byte-identical assertion above. */
    expect(reassign.skippedNotOurs).toContain(AUTHORED_DATE);
    expect(refresh.skippedNotOurs).toContain(AUTHORED_DATE);
  });

  it('does not stop the walk: dates beyond it are still corrected', async () => {
    const { deps, bank } = await seed();
    await runReassignCalendar(deps, { today: TODAY });

    /* The engine breaks on a MISSING day item, not a skipped one. If an
     * authored board mid-calendar terminated the walk, every date behind it
     * would silently stop being maintained — which is the failure this
     * assertion exists to catch, and the one a byte-identical check on the
     * authored day alone cannot see. */
    const beyond = [...bank.items.values()].filter(
      (i) => i['kind'] === 'day' && (i['date'] as string) > AUTHORED_DATE,
    );
    expect(beyond.length).toBeGreaterThan(0);
    for (const item of beyond) {
      const level = item['level'] as { size: { rows: number } };
      expect(level.size.rows).toBe(sizeForDate(item['date'] as string));
    }
  });

  it('keeps its provenance marker through a maintenance pass', async () => {
    const { deps, bank } = await seed();
    await runReassignCalendar(deps, { today: TODAY });
    await runRefreshCalendar(deps, { today: TODAY });

    // R32: a write helper that dropped the marker would make the board
    // maintainable again on the NEXT run, long after this one looked clean.
    expect(raw(bank, AUTHORED_DATE)['provenance']).toBe('authored');
    expect(raw(bank, AUTHORED_DATE)['authoredName']).toBe(HOLLOW.name);
  });
});
