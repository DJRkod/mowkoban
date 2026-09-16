/**
 * `reassign-calendar` (U3): the transactional resize of banked future
 * dates. Fixtures simulate the pre-ramp world by demoting every ramped
 * Sunday (ordinal >= 2) back to a 12x12 board straight in the fake table,
 * so the command must fix sizes 13..16 across a month boundary — every
 * ramp step, per the falsifiability note in the plan's execution note.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { bucketForSize, sizeForDate, weekdayOfDate } from '@mowkoban/game-core/difficulty';

import { runGenerate } from '../src/generate.js';
import { runAssignCalendar } from '../src/assign.js';
import { runReassignCalendar } from '../src/reassign.js';
import {
  addDaysISO,
  pickBankRecordFields,
  poolKey,
  type GeneratedDayItem,
  type PoolIndexItem,
  type PoolItem,
} from '../src/layout.js';
import { FakeBankTable } from './fakes/dynamo.js';
import { dayItems, makeDeps, poolItems, raw } from './helpers.js';

/**
 * Tuesday; the walk starts tomorrow (2026-09-02). Chosen so the first
 * ramped Sunday (2026-09-13) sits beyond the publish horizon
 * (today..today+6), which the command skips regardless of publishedAt.
 */
const TODAY = '2026-09-01';
/**
 * 2026-09-01 .. 2026-11-30: Sundays at ordinals 1..4 in September/October
 * and 1..5 in November (Nov 29 is a fifth Sunday, 16x16), so the demoted
 * fixture spans every ramp step 13..16 and two month boundaries.
 */
const CALENDAR_DAYS = 91;

/**
 * Rewrite every ramped Sunday (correct size 13..16) in the assigned
 * calendar back to a 12x12 board, the way the pre-ramp assigner left
 * them: day item copies a bucket-6 pool record, that pool item becomes
 * `scheduled`, and the ramped board it displaces is freed. Returns the
 * demoted dates, ascending.
 */
function demoteRampedSundays(bank: FakeBankTable): string[] {
  const index = raw(bank, 'pool-index') as unknown as PoolIndexItem;
  const twelves = index.buckets['6'] ?? [];
  const demoted: string[] = [];
  const days = dayItems(bank)
    .map((d) => d.date)
    .sort();
  for (const date of days) {
    if (weekdayOfDate(date) !== 6 || sizeForDate(date) === 12) continue;
    const day = raw(bank, date) as unknown as GeneratedDayItem;
    const signature = twelves.find((s) => {
      const pool = raw(bank, poolKey(6, s)) as unknown as PoolItem;
      return pool.scheduled === undefined;
    });
    if (signature === undefined) throw new Error(`Fixture ran out of 12x12 spares at ${date}`);
    // Free the ramped board, schedule the 12x12, rewrite the day item.
    delete raw(bank, poolKey(day.bucket, day.signature))['scheduled'];
    const pool = raw(bank, poolKey(6, signature)) as unknown as PoolItem;
    pool.scheduled = date;
    bank.items.set(date, {
      date,
      kind: 'day',
      ...pickBankRecordFields(pool),
      assignedAt: day.assignedAt,
    } as unknown as Record<string, unknown>);
    demoted.push(date);
  }
  return demoted;
}

/** Bank + calendar + demoted Sundays, ready for reassignment. */
async function seedFixture() {
  const made = makeDeps();
  await runGenerate(made.deps, { count: 220, baseSeed: 12345 });
  // Extra 12x12 spares: the demotion fixture consumes one per ramped Sunday.
  await runGenerate(made.deps, { count: 24, baseSeed: 999, onlySize: 12 });
  const assignReport = await runAssignCalendar(made.deps, {
    startDate: TODAY,
    days: CALENDAR_DAYS,
  });
  expect(assignReport.shortages).toHaveLength(0);
  const demoted = demoteRampedSundays(made.bank);
  // Every ramp step must be represented or the fixture proves nothing.
  const steps = new Set(demoted.map((d) => sizeForDate(d)));
  expect([...steps].sort()).toEqual([13, 14, 15, 16]);
  return { ...made, demoted };
}

type Fixture = Awaited<ReturnType<typeof seedFixture>>;

describe('reassign-calendar', () => {
  let fx: Fixture;
  beforeEach(async () => {
    fx = await seedFixture();
  });

  it('resizes every unpublished wrong-size Sunday and frees the 12x12 boards', async () => {
    const { deps, bank, demoted } = fx;
    const freedSignatures = demoted.map(
      (date) => (raw(bank, date) as unknown as GeneratedDayItem).signature,
    );
    const report = await runReassignCalendar(deps, { today: TODAY });

    expect(report.skippedPublished).toHaveLength(0);
    expect(report.skippedHorizon).toHaveLength(0);
    expect(report.shortages).toHaveLength(0);
    const totalReassigned = Object.values(report.reassignedBySize).reduce((a, b) => a + b, 0);
    expect(totalReassigned).toBe(demoted.length);
    for (const date of demoted) {
      const size = sizeForDate(date);
      const day = raw(bank, date) as unknown as GeneratedDayItem;
      // e.g. an unpublished 12x12 third Sunday now serves a 14x14 board.
      expect(day.level.size.rows).toBe(size);
      expect(day.level.size.cols).toBe(size);
      expect(day.bucket).toBe(bucketForSize(size, size));
      // The new board is off the market...
      const pool = raw(bank, poolKey(day.bucket, day.signature)) as unknown as PoolItem;
      expect(pool.scheduled).toBe(date);
    }
    // ...and every displaced 12x12 is spare inventory again.
    for (const signature of freedSignatures) {
      const pool = raw(bank, poolKey(6, signature)) as unknown as PoolItem;
      expect(pool.scheduled).toBeUndefined();
    }
  });

  it('freed 12x12 boards are assignable again (a later first Sunday takes one)', async () => {
    const { deps, bank, demoted } = fx;
    const freedSignatures = new Set(
      demoted.map((date) => (raw(bank, date) as unknown as GeneratedDayItem).signature),
    );
    await runReassignCalendar(deps, { today: TODAY });
    // Corner the assigner: retire every OTHER unscheduled 12x12 so a freed
    // board is the only possible fill for the next first Sunday (Dec 6).
    for (const pool of poolItems(bank)) {
      if (pool.bucket === 6 && pool.scheduled === undefined && !freedSignatures.has(pool.signature)) {
        raw(bank, pool.date)['scheduled'] = 'retired';
      }
    }
    const report = await runAssignCalendar(deps, { startDate: '2026-12-01', days: 6 });
    expect(report.shortages).toHaveLength(0);
    const firstSunday = raw(bank, '2026-12-06') as unknown as GeneratedDayItem;
    expect(firstSunday.level.size.rows).toBe(12);
    expect(freedSignatures.has(firstSunday.signature)).toBe(true);
  });

  it('AE5: a published wrong-size Sunday is skipped and reported, never written', async () => {
    const { deps, bank, demoted } = fx;
    const published = demoted[1]!;
    raw(bank, published)['publishedAt'] = '2026-09-01T03:00:00.000Z';
    const before = JSON.stringify(bank.items.get(published));

    const report = await runReassignCalendar(deps, { today: TODAY });
    expect(report.skippedPublished).toEqual([published]);
    expect(JSON.stringify(bank.items.get(published))).toBe(before);
    // Every other demoted Sunday was still fixed.
    for (const date of demoted) {
      if (date === published) continue;
      expect((raw(bank, date) as unknown as GeneratedDayItem).level.size.rows).toBe(sizeForDate(date));
    }
  });

  it('is idempotent: a second run is a byte-identical no-op', async () => {
    const { deps, bank } = fx;
    await runReassignCalendar(deps, { today: TODAY });
    const snapshot = bank.snapshot();
    const second = await runReassignCalendar(deps, { today: TODAY });
    expect(bank.snapshot()).toBe(snapshot);
    expect(Object.values(second.reassignedBySize).reduce((a, b) => a + b, 0)).toBe(0);
    expect(second.alreadyCorrect).toBeGreaterThan(0);
  });

  it('leaves non-Sundays and correct-size Sundays untouched', async () => {
    const { deps, bank, demoted } = fx;
    const demotedSet = new Set(demoted);
    const untouched = new Map(
      dayItems(bank)
        .filter((d) => !demotedSet.has(d.date))
        .map((d) => [d.date, JSON.stringify(bank.items.get(d.date))]),
    );
    expect(untouched.size).toBeGreaterThan(0);
    await runReassignCalendar(deps, { today: TODAY });
    for (const [date, before] of untouched) {
      expect(JSON.stringify(bank.items.get(date))).toBe(before);
    }
  });

  it('reports a shortage date and keeps fixing the rest', async () => {
    const { deps, bank, demoted } = fx;
    // Drain the 16x16 pool: Nov 29 (fifth Sunday) has nowhere to go.
    for (const pool of poolItems(bank)) {
      if (pool.bucket === 10 && pool.scheduled === undefined) {
        raw(bank, pool.date)['scheduled'] = 'retired';
      }
    }
    const report = await runReassignCalendar(deps, { today: TODAY });
    expect(report.shortages).toEqual(['2026-11-29']);
    for (const date of demoted) {
      if (date === '2026-11-29') continue;
      expect((raw(bank, date) as unknown as GeneratedDayItem).level.size.rows).toBe(sizeForDate(date));
    }
    // The shorted Sunday still holds its old (consistent) 12x12 assignment.
    const day = raw(bank, '2026-11-29') as unknown as GeneratedDayItem;
    expect(day.level.size.rows).toBe(12);
    expect((raw(bank, poolKey(6, day.signature)) as unknown as PoolItem).scheduled).toBe(
      '2026-11-29',
    );
  });

  it('dry run writes nothing and reports the counts a real run produces', async () => {
    const { deps, bank } = fx;
    const before = bank.snapshot();
    const dry = await runReassignCalendar(deps, { today: TODAY, dryRun: true });
    expect(bank.snapshot()).toBe(before);
    const real = await runReassignCalendar(deps, { today: TODAY });
    expect(dry.reassignedBySize).toEqual(real.reassignedBySize);
    expect(dry.alreadyCorrect).toBe(real.alreadyCorrect);
    expect(dry.skippedPublished).toEqual(real.skippedPublished);
    expect(dry.skippedHorizon).toEqual(real.skippedHorizon);
    expect(dry.shortages).toEqual(real.shortages);
  });

  it('dry-run and real reports match on every field, walk length included', async () => {
    // The parity test above compares the five classification fields and
    // omits `scanned`, so a divergence in walk length alone would not trip
    // it. Comparing the whole object closes that hole: a gate that can
    // drift from the run it authorizes is worse than no gate.
    const { deps, bank } = fx;

    /* A hand-placed board, so the ownership skip is compared with a real
     * value rather than [] against []. A whole-object comparison covers
     * every field structurally, but a field that is empty on both sides in
     * every fixture is compared vacuously — the parity claim would survive
     * dry-run and real disagreeing about ownership entirely. */
    const authoredDate = '2026-11-14';
    const displaced = raw(bank, authoredDate) as unknown as GeneratedDayItem;
    delete raw(bank, poolKey(displaced.bucket, displaced.signature))['scheduled'];
    bank.items.set(authoredDate, {
      date: authoredDate,
      kind: 'day',
      assignedAt: displaced.assignedAt,
      provenance: 'authored',
      authoredName: 'hollow',
      level: displaced.level,
      solution: displaced.solution,
      moves: displaced.moves,
      optimalMoves: displaced.optimalMoves,
    });

    const before = bank.snapshot();
    const dry = await runReassignCalendar(deps, { today: TODAY, dryRun: true });
    expect(bank.snapshot()).toBe(before);
    const real = await runReassignCalendar(deps, { today: TODAY });
    expect(dry).toEqual(real);
    expect(dry.scanned).toBeGreaterThan(0);
    // Non-vacuity: the field this test exists to cover carries a value.
    expect(dry.skippedNotOurs).toContain(authoredDate);
  });

  it('never rewrites a wrong-size date inside the publish horizon, even unpublished', async () => {
    // Simulates the crashed-publish window: the S3 file may exist with no
    // publishedAt stamp, so horizon dates are off-limits regardless.
    const { deps, bank } = fx;
    const horizonDate = '2026-09-06'; // first Sunday, inside today+7
    const day = raw(bank, horizonDate) as unknown as GeneratedDayItem;
    expect(day.level.size.rows).toBe(12);
    const elevens = (raw(bank, 'pool-index') as unknown as PoolIndexItem).buckets['5'] ?? [];
    const spare = elevens.find(
      (s) => (raw(bank, poolKey(5, s)) as unknown as PoolItem).scheduled === undefined,
    )!;
    // Wrong-size the horizon date (11x11 where 12x12 belongs), unpublished.
    delete raw(bank, poolKey(day.bucket, day.signature))['scheduled'];
    const pool = raw(bank, poolKey(5, spare)) as unknown as PoolItem;
    pool.scheduled = horizonDate;
    bank.items.set(horizonDate, {
      date: horizonDate,
      kind: 'day',
      ...pickBankRecordFields(pool),
      assignedAt: day.assignedAt,
    } as unknown as Record<string, unknown>);
    const before = JSON.stringify(bank.items.get(horizonDate));

    const report = await runReassignCalendar(deps, { today: TODAY });
    expect(report.skippedHorizon).toEqual([horizonDate]);
    expect(JSON.stringify(bank.items.get(horizonDate))).toBe(before);
  });

  it('race: a date published mid-run is abandoned and reported, not rewritten', async () => {
    const { deps, bank, demoted } = fx;
    const target = demoted[0]!;
    let stamped = false;
    const racingBank = {
      send: async (command: unknown): Promise<unknown> => {
        if (!stamped && command instanceof TransactWriteCommand) {
          const touches = (command.input.TransactItems ?? []).some(
            (a) => (a.Put?.Item as Record<string, unknown> | undefined)?.['date'] === target,
          );
          if (touches) {
            stamped = true;
            raw(bank, target)['publishedAt'] = '2026-09-10T03:00:00.000Z';
          }
        }
        return bank.send(command);
      },
    };
    const before = JSON.stringify(bank.items.get(target));
    const report = await runReassignCalendar({ ...deps, bank: racingBank }, { today: TODAY });
    expect(stamped).toBe(true);
    expect(report.skippedPublished).toEqual([target]);
    // The published stamp is the only change; the board was never rewritten.
    expect(JSON.stringify({ ...bank.items.get(target), publishedAt: undefined })).toBe(
      JSON.stringify({ ...JSON.parse(before), publishedAt: undefined }),
    );
    for (const date of demoted) {
      if (date === target) continue;
      expect((raw(bank, date) as unknown as GeneratedDayItem).level.size.rows).toBe(sizeForDate(date));
    }
  });

  it('race: a board taken mid-run falls through to the next candidate', async () => {
    const { deps, bank, demoted } = fx;
    const target = demoted[0]!;
    let racedSignature: string | undefined;
    const racingBank = {
      send: async (command: unknown): Promise<unknown> => {
        if (racedSignature === undefined && command instanceof TransactWriteCommand) {
          const actions = command.input.TransactItems ?? [];
          const put = actions[0]?.Put?.Item as Record<string, unknown> | undefined;
          if (put?.['date'] === target) {
            // Steal the chosen replacement board just before the transact.
            const poolKeyRaced = actions[1]!.Update!.Key!['date'] as string;
            racedSignature = (raw(bank, poolKeyRaced) as unknown as PoolItem).signature;
            raw(bank, poolKeyRaced)['scheduled'] = '2099-01-01';
          }
        }
        return bank.send(command);
      },
    };
    const report = await runReassignCalendar({ ...deps, bank: racingBank }, { today: TODAY });
    expect(racedSignature).toBeDefined();
    expect(report.shortages).toHaveLength(0);
    const day = raw(bank, target) as unknown as GeneratedDayItem;
    expect(day.level.size.rows).toBe(sizeForDate(target));
    expect(day.signature).not.toBe(racedSignature);
  });

  it('race: a date corrected by a concurrent run counts as already correct', async () => {
    const { deps, bank, demoted } = fx;
    const target = demoted[0]!;
    const size = sizeForDate(target);
    const bucket = bucketForSize(size, size);
    let corrected: string | undefined;
    const racingBank = {
      send: async (command: unknown): Promise<unknown> => {
        if (corrected === undefined && command instanceof TransactWriteCommand) {
          const put = (command.input.TransactItems ?? [])[0]?.Put?.Item as
            | Record<string, unknown>
            | undefined;
          if (put?.['date'] === target) {
            // A "concurrent run" installs a different correct-size board.
            const index = raw(bank, 'pool-index') as unknown as PoolIndexItem;
            const chosen = put['signature'] as string;
            const other = (index.buckets[String(bucket)] ?? []).find(
              (s) =>
                s !== chosen &&
                (raw(bank, poolKey(bucket, s)) as unknown as PoolItem).scheduled === undefined,
            )!;
            const old = raw(bank, target) as unknown as GeneratedDayItem;
            delete raw(bank, poolKey(old.bucket, old.signature))['scheduled'];
            const pool = raw(bank, poolKey(bucket, other)) as unknown as PoolItem;
            pool.scheduled = target;
            bank.items.set(target, {
              date: target,
              kind: 'day',
              ...pickBankRecordFields(pool),
              assignedAt: old.assignedAt,
            } as unknown as Record<string, unknown>);
            corrected = other;
          }
        }
        return bank.send(command);
      },
    };
    const report = await runReassignCalendar({ ...deps, bank: racingBank }, { today: TODAY });
    expect(corrected).toBeDefined();
    // The concurrent writer's board survives; this run counted the date as
    // already correct rather than clobbering it.
    const day = raw(bank, target) as unknown as GeneratedDayItem;
    expect(day.signature).toBe(corrected);
    expect(report.reassignedBySize[String(size)] ?? 0).toBe(
      fx.demoted.filter((d) => sizeForDate(d) === size).length - 1,
    );
  });

  it('crash mid-run leaves every date all-or-nothing; a re-run completes', async () => {
    const { deps, bank, demoted } = fx;
    bank.failBeforeTransact = 3; // crash before the 4th reassignment
    await expect(runReassignCalendar(deps, { today: TODAY })).rejects.toThrow('Injected crash');
    bank.failBeforeTransact = -1;

    // Consistency: every date is either fully old (12x12 scheduled to it)
    // or fully new (correct size scheduled to it, old board freed) — never
    // a half-written mix.
    for (const date of demoted) {
      const day = raw(bank, date) as unknown as GeneratedDayItem;
      const pool = raw(bank, poolKey(day.bucket, day.signature)) as unknown as PoolItem;
      expect(pool.scheduled).toBe(date);
      expect([12, sizeForDate(date)]).toContain(day.level.size.rows);
    }
    // Exactly one pool item is scheduled per calendar date.
    const byDate = poolItems(bank).filter((p) => /^\d{4}-/.test(p.scheduled ?? ''));
    expect(new Set(byDate.map((p) => p.scheduled)).size).toBe(byDate.length);

    const report = await runReassignCalendar(deps, { today: TODAY });
    expect(report.shortages).toHaveLength(0);
    for (const date of demoted) {
      expect((raw(bank, date) as unknown as GeneratedDayItem).level.size.rows).toBe(sizeForDate(date));
    }
  });

  it('walks only the contiguous calendar from tomorrow', async () => {
    const { deps, bank, demoted } = fx;
    // Punch a gap after the first demoted Sunday: everything beyond the
    // gap is out of reach (matches depth-report's contiguity semantics).
    const gap = addDaysISO(demoted[0]!, 1);
    bank.items.delete(gap);
    const report = await runReassignCalendar(deps, { today: TODAY });
    const total = Object.values(report.reassignedBySize).reduce((a, b) => a + b, 0);
    expect(total).toBe(1);
    expect((raw(bank, demoted[1]!) as unknown as GeneratedDayItem).level.size.rows).toBe(12);
  });
});
