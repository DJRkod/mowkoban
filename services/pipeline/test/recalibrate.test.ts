import { describe, expect, it } from 'vitest';

import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { bucketForSize, sizeForDate } from '@mowkoban/game-core/difficulty';

import { runGenerate } from '../src/generate.js';
import { runAssignCalendar } from '../src/assign.js';
import { runPublish } from '../src/publish.js';
import {
  addDaysISO,
  isDayItem,
  type GeneratedDayItem,
} from '../src/layout.js';
import {
  runRecalibrate,
  WEIGHTS_KEY,
  type RecalibrateDeps,
  type RecalibrateReport,
} from '../src/recalibrate/index.js';
import { FakeBankTable } from './fakes/dynamo.js';
import { FakePuzzleBucket } from './fakes/s3.js';
import { FakeCountersTable } from './fakes/counters.js';

const TABLE = 'mowkoban-bank';
const BUCKET = 'mowkoban-puzzles';
const COUNTERS = 'mowkoban-counters';
// START is a Monday; the calendar runs 84 days, TODAY sits 42 days in, so
// 42 dates are "played" (START..TODAY) and 42 are future.
const START = '2026-09-07';
const TODAY = addDaysISO(START, 41);
const RUN_AT = new Date('2026-10-19T06:00:00Z');

interface Setup {
  deps: RecalibrateDeps;
  bank: FakeBankTable;
  counters: FakeCountersTable;
  logs: string[];
}

/** Generate a bank, assign an 84-day calendar, publish today's horizon. */
async function setup(): Promise<Setup> {
  const bank = new FakeBankTable();
  const counters = new FakeCountersTable();
  const logs: string[] = [];
  const deps: RecalibrateDeps = {
    bank,
    tableName: TABLE,
    s3: new FakePuzzleBucket(),
    bucketName: BUCKET,
    counters,
    countersTableName: COUNTERS,
    log: (line) => logs.push(line),
    now: () => RUN_AT,
  };
  await runGenerate(deps, { count: 220, baseSeed: 12345 });
  const report = await runAssignCalendar(deps, { startDate: START, days: 84 });
  expect(report.shortages).toHaveLength(0);
  await runPublish(deps, { today: TODAY });
  return { deps, bank, counters, logs };
}

function dayItem(bank: FakeBankTable, date: string): GeneratedDayItem {
  return bank.get(date) as unknown as GeneratedDayItem;
}

function playedDates(): string[] {
  const dates: string[] = [];
  for (let i = 0; i <= 41; i++) dates.push(addDaysISO(START, i));
  return dates;
}

/**
 * Seed aggregates where observed difficulty tracks fence count: mean
 * deviation = fenceCount (deviationSum = resultCount * fenceCount),
 * ratio anon/(anon+signed) = 0.3 everywhere. Fence count is the signal
 * because under the KTD5 size ramp the initial pool order is already
 * sorted by the v1 score (tall-grass dominated), so a tall-grass skew is
 * a signal the "before" ordering has largely priced in; a fence skew is
 * genuinely new information for the fit to move toward.
 */
function seedFenceAggregates(bank: FakeBankTable, counters: FakeCountersTable): void {
  for (const date of playedDates()) {
    const day = dayItem(bank, date);
    counters.setAggregate(date, {
      resultCount: 300,
      deviationSum: 300 * day.metrics.fenceCount,
      anonCount: 90,
      signedInCount: 210,
      flaggedCount: 0,
    });
  }
}

/** Future dates carrying no publishedAt, grouped by size bucket. */
function bucketOfDate(date: string): number {
  const size = sizeForDate(date);
  return bucketForSize(size, size);
}

function futureUnpublishedByBucket(bank: FakeBankTable): Map<number, string[]> {
  const byBucket = new Map<number, string[]>();
  const dates = [...bank.items.values()]
    .filter(isDayItem)
    .map((d) => d['date'] as string)
    .filter((d) => d > TODAY)
    .sort();
  for (const date of dates) {
    if ((bank.get(date) as Record<string, unknown>)['publishedAt'] !== undefined) continue;
    const bucket = bucketOfDate(date);
    if (!byBucket.has(bucket)) byBucket.set(bucket, []);
    byBucket.get(bucket)!.push(date);
  }
  return byBucket;
}

/** Snapshot of the table without recal audit records and the weights item. */
function calendarSnapshot(bank: FakeBankTable): string {
  return JSON.stringify(
    [...bank.items.entries()]
      .filter(([key]) => !key.startsWith('recal#') && key !== WEIGHTS_KEY)
      .sort((a, b) => (a[0] < b[0] ? -1 : 1)),
  );
}

function auditRecords(bank: FakeBankTable): Record<string, unknown>[] {
  return [...bank.items.entries()]
    .filter(([key]) => key.startsWith('recal#'))
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([, item]) => item);
}

/** Mean Pearson correlation of (position in date order, fenceCount) per bucket. */
function orderFenceCorrelation(bank: FakeBankTable): number {
  const correlations: number[] = [];
  for (const dates of futureUnpublishedByBucket(bank).values()) {
    const grass = dates.map((d) => dayItem(bank, d).metrics.fenceCount);
    const n = grass.length;
    if (n < 2) continue;
    const xs = grass.map((_, i) => i);
    const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
    const mx = mean(xs);
    const my = mean(grass);
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    for (let i = 0; i < n; i++) {
      sxy += (xs[i]! - mx) * (grass[i]! - my);
      sxx += (xs[i]! - mx) ** 2;
      syy += (grass[i]! - my) ** 2;
    }
    if (sxx === 0 || syy === 0) continue;
    correlations.push(sxy / Math.sqrt(sxx * syy));
  }
  expect(correlations.length).toBeGreaterThan(0);
  return correlations.reduce((a, b) => a + b, 0) / correlations.length;
}

describe('recalibrate', () => {
  it('happy: a fence-heavy skew shifts future same-bucket ordering toward fence count', async () => {
    const { deps, bank, counters } = await setup();
    seedFenceAggregates(bank, counters);

    const before = orderFenceCorrelation(bank);
    const report: RecalibrateReport = await runRecalibrate(deps, { today: TODAY });

    expect(report.audit.datesEligible).toBe(42);
    expect(report.audit.datesExcludedByAnomaly).toBe(0);
    expect(report.audit.oldWeightsVersion).toBe('v1');
    expect(report.audit.newWeightsVersion).toBe('v2');
    // At least one expected swap happened.
    expect(report.audit.swapsApplied).toBeGreaterThan(0);
    expect(report.swaps.length).toBe(report.audit.swapsApplied);

    // Orderings correlate with fence count more afterward.
    const after = orderFenceCorrelation(bank);
    expect(after).toBeGreaterThan(before);

    // New weights are stored and every bucket's future unpublished dates
    // are sorted ascending by the new score.
    const weightsItem = bank.get(WEIGHTS_KEY)!;
    expect((weightsItem['weights'] as { version: string }).version).toBe('v2');
    for (const dates of futureUnpublishedByBucket(bank).values()) {
      const scores = dates.map((d) => dayItem(bank, d).score);
      for (let i = 1; i < scores.length; i++) {
        expect(scores[i]!).toBeGreaterThanOrEqual(scores[i - 1]!);
      }
    }

    // Swapped day items keep coherent pool bookkeeping: the puzzle's pool
    // item points at its new date.
    for (const swap of report.swaps) {
      const day = dayItem(bank, swap.date);
      expect(day.signature).toBe(swap.newSignature);
      const pool = bank.get(`pool#${day.bucket}#${day.signature}`)!;
      expect(pool['scheduled']).toBe(swap.date);
    }
  });

  it('edge: dates under min-results leave the calendar bit-identical', async () => {
    const { deps, bank, counters } = await setup();
    for (const date of playedDates()) {
      const day = dayItem(bank, date);
      counters.setAggregate(date, {
        resultCount: 199, // one under the gate
        deviationSum: 199 * day.metrics.tallGrassCount,
        anonCount: 60,
        signedInCount: 139,
        flaggedCount: 0,
      });
    }
    const before = calendarSnapshot(bank);
    const report = await runRecalibrate(deps, { today: TODAY });
    expect(report.audit.datesConsidered).toBe(42);
    expect(report.audit.datesEligible).toBe(0);
    expect(report.audit.swapsApplied).toBe(0);
    expect(calendarSnapshot(bank)).toBe(before);
    expect(bank.get(WEIGHTS_KEY)).toBeUndefined();
    // A custom --min-results below the sample size makes the same dates eligible.
    const lenient = await runRecalibrate(deps, { today: TODAY, minResults: 100 });
    expect(lenient.audit.datesEligible).toBe(42);
  });

  it('edge: a future date with publishedAt is bit-identical even when its bucket re-sorts', async () => {
    const { deps, bank, counters } = await setup();
    seedFenceAggregates(bank, counters);
    // Pick the fence target from a dry-run preview: a future date that is
    // NOT itself swapped but whose size bucket does swap — so fencing it
    // cancels nothing, and the bucket demonstrably re-sorts around it.
    const preview = await runRecalibrate(deps, { today: TODAY, dryRun: true });
    expect(preview.swaps.length).toBeGreaterThan(0);
    const swapDates = new Set(preview.swaps.map((s) => s.date));
    const swappingBuckets = new Set(preview.swaps.map((s) => bucketOfDate(s.date)));
    const fenced = [...futureUnpublishedByBucket(bank).entries()]
      .filter(([bucket]) => swappingBuckets.has(bucket))
      .flatMap(([, dates]) => dates)
      .find((d) => !swapDates.has(d))!;
    expect(fenced).toBeDefined();
    const fencedItem = bank.items.get(fenced)!;
    fencedItem['publishedAt'] = '2026-10-18T00:00:00.000Z';
    const fencedBefore = JSON.stringify(bank.get(fenced));
    const fencedBucket = bucketOfDate(fenced);

    const report = await runRecalibrate(deps, { today: TODAY });
    expect(JSON.stringify(bank.get(fenced))).toBe(fencedBefore);
    expect(report.swaps.some((s) => s.date === fenced)).toBe(false);
    // The fenced date's bucket still re-sorted around it.
    expect(report.swaps.some((s) => bucketOfDate(s.date) === fencedBucket)).toBe(true);
  });

  it('edge: an anomalous outlier cohort does not shift the ordering', async () => {
    // Baseline: the outlier date simply has too few results (ineligible).
    const base = await setup();
    seedFenceAggregates(base.bank, base.counters);
    const outlierDate = addDaysISO(START, 20);
    base.counters.setAggregate(outlierDate, {
      resultCount: 10,
      deviationSum: 10,
      anonCount: 3,
      signedInCount: 7,
      flaggedCount: 0,
    });
    await runRecalibrate(base.deps, { today: TODAY });

    // Same world, but the outlier date carries a bot cohort: massive
    // sample, wildly anomalous anon ratio, extreme deviations.
    const poisoned = await setup();
    seedFenceAggregates(poisoned.bank, poisoned.counters);
    poisoned.counters.setAggregate(outlierDate, {
      resultCount: 50_000,
      deviationSum: 50_000 * 500,
      anonCount: 47_500,
      signedInCount: 2_500,
      flaggedCount: 0,
    });
    const report = await runRecalibrate(poisoned.deps, { today: TODAY });
    expect(report.audit.datesExcludedByAnomaly).toBe(1);

    // The final future calendar is identical to the baseline's.
    const mapping = (bank: FakeBankTable) =>
      [...bank.items.values()]
        .filter(isDayItem)
        .filter((d) => (d['date'] as string) > TODAY)
        .map((d) => `${d['date'] as string}:${d['signature'] as string}`)
        .sort();
    expect(mapping(poisoned.bank)).toEqual(mapping(base.bank));
    // Two full worlds: 5.2s and 7.0s on loaded CI runners, past the 5s default.
  }, 20_000);

  it('edge: swaps only ever exchange dates sharing a size bucket', async () => {
    const { deps, bank, counters } = await setup();
    seedFenceAggregates(bank, counters);
    const beforeByBucket = new Map<number, string[]>();
    for (const [bucket, dates] of futureUnpublishedByBucket(bank)) {
      beforeByBucket.set(bucket, dates.map((d) => dayItem(bank, d).signature).sort());
    }
    const report = await runRecalibrate(deps, { today: TODAY });
    expect(report.audit.swapsApplied).toBeGreaterThan(0);
    // Every date's puzzle still matches the date's size rule — a swap can
    // never move a board across Sunday sizes...
    for (const item of bank.items.values()) {
      if (!isDayItem(item)) continue;
      expect(item['bucket']).toBe(bucketOfDate(item['date'] as string));
    }
    // ...and each bucket holds exactly the same multiset of puzzles.
    for (const [bucket, dates] of futureUnpublishedByBucket(bank)) {
      const signatures = dates.map((d) => dayItem(bank, d).signature).sort();
      expect(signatures).toEqual(beforeByBucket.get(bucket));
    }
  });

  it('a refit refreshes unscheduled pool scores in the new Sunday buckets (7..10)', async () => {
    const { deps, bank, counters } = await setup();
    seedFenceAggregates(bank, counters);
    const report = await runRecalibrate(deps, { today: TODAY });
    expect(report.audit.newWeightsVersion).toBe('v2');
    // Every unscheduled bucket-8 (14x14) pool item ranks under the new fit —
    // the widened pool re-scoring loop covers buckets 7..10, not just 0..6.
    const bucket8 = [...bank.items.entries()].filter(
      ([key, item]) => key.startsWith('pool#8#') && item['scheduled'] === undefined,
    );
    expect(bucket8.length).toBeGreaterThan(0);
    for (const [, item] of bucket8) {
      expect(item['weightsVersion']).toBe('v2');
    }
  });

  it('edge: running twice on identical inputs is idempotent', async () => {
    const { deps, bank, counters } = await setup();
    seedFenceAggregates(bank, counters);
    const first = await runRecalibrate(deps, { today: TODAY });
    expect(first.audit.swapsApplied).toBeGreaterThan(0);
    const afterFirst = calendarSnapshot(bank);
    const weightsAfterFirst = JSON.stringify(bank.get(WEIGHTS_KEY));

    const second = await runRecalibrate(
      { ...deps, now: () => new Date('2026-10-19T07:00:00Z') },
      { today: TODAY },
    );
    expect(second.audit.swapsApplied).toBe(0);
    expect(second.audit.oldWeightsVersion).toBe('v2');
    expect(second.audit.newWeightsVersion).toBe('v2');
    expect(calendarSnapshot(bank)).toBe(afterFirst);
    expect(JSON.stringify(bank.get(WEIGHTS_KEY))).toBe(weightsAfterFirst);
    expect(auditRecords(bank)).toHaveLength(2);
  });

  it('edge: zero eligible dates writes an audit record and touches nothing else', async () => {
    const { deps, bank } = await setup();
    // No aggregates seeded at all.
    const before = calendarSnapshot(bank);
    const report = await runRecalibrate(deps, { today: TODAY });
    expect(report.audit.datesConsidered).toBe(42);
    expect(report.audit.datesEligible).toBe(0);
    expect(report.audit.swapsApplied).toBe(0);
    expect(report.audit.oldWeightsVersion).toBe('v1');
    expect(report.audit.newWeightsVersion).toBe('v1');
    expect(calendarSnapshot(bank)).toBe(before);
    const audits = auditRecords(bank);
    expect(audits).toHaveLength(1);
    expect(audits[0]!['date']).toBe(`recal#${RUN_AT.toISOString()}`);
    expect(audits[0]!['dryRun']).toBe(false);
  });

  it('edge: a fence inside one cycle cancels that whole cycle; other cycles still apply', async () => {
    const { deps, bank, counters, logs } = await setup();
    seedFenceAggregates(bank, counters);

    // Predict the permutation with a dry run (writes only the audit).
    const preview = await runRecalibrate(deps, { today: TODAY, dryRun: true });
    expect(preview.swaps.length).toBeGreaterThan(0);

    // Rebuild the permutation's cycles over dates from the swap records.
    const swapByDate = new Map(preview.swaps.map((s) => [s.date, s]));
    const newSigToDate = new Map(preview.swaps.map((s) => [s.newSignature, s.date]));
    const cycles: string[][] = [];
    const seen = new Set<string>();
    for (const s of preview.swaps) {
      if (seen.has(s.date)) continue;
      const cycle: string[] = [];
      let d = s.date;
      while (!seen.has(d)) {
        seen.add(d);
        cycle.push(d);
        // The puzzle leaving `d` lands on the date whose newSignature is it.
        d = newSigToDate.get(swapByDate.get(d)!.oldSignature)!;
      }
      cycles.push(cycle);
    }
    expect(cycles.length).toBeGreaterThanOrEqual(2);

    const targetCycle = cycles[0]!;
    const target = targetCycle[0]!;
    const sigBefore = new Map(targetCycle.map((d) => [d, dayItem(bank, d).signature]));

    // Race a publish onto `target` right before the transaction touching it.
    let stamped = false;
    const racingBank = {
      send: async (command: unknown): Promise<unknown> => {
        if (!stamped && command instanceof TransactWriteCommand) {
          const touchesTarget = (command.input.TransactItems ?? []).some(
            (a) => (a.Put?.Item as Record<string, unknown> | undefined)?.['date'] === target,
          );
          if (touchesTarget) {
            stamped = true;
            bank.items.get(target)!['publishedAt'] = '2026-10-19T05:59:59.000Z';
          }
        }
        return bank.send(command);
      },
    };

    const report = await runRecalibrate({ ...deps, bank: racingBank }, { today: TODAY });
    expect(stamped).toBe(true);
    expect(logs.some((l) => l.startsWith('FENCE: cycle'))).toBe(true);

    // The whole fenced cycle is untouched: every one of its dates still
    // carries its old puzzle, and none of them appears in the applied swaps.
    for (const d of targetCycle) {
      expect(dayItem(bank, d).signature).toBe(sigBefore.get(d));
      expect(report.swaps.some((s) => s.date === d)).toBe(false);
    }
    // Every other cycle applied in full.
    expect(report.audit.swapsApplied).toBe(preview.audit.swapsApplied - targetCycle.length);
    for (const cycle of cycles.slice(1)) {
      for (const d of cycle) {
        expect(dayItem(bank, d).signature).toBe(swapByDate.get(d)!.newSignature);
      }
    }
    // The bijection holds: per bucket, the same multiset of puzzles, each
    // signature on exactly one date.
    const allSigs: string[] = [];
    for (const dates of futureUnpublishedByBucket(bank).values()) {
      for (const d of dates) allSigs.push(dayItem(bank, d).signature);
    }
    expect(new Set(allSigs).size).toBe(allSigs.length);
  });

  it('edge: a crash between cycle transactions preserves the puzzle<->date bijection', async () => {
    const { deps, bank, counters } = await setup();
    seedFenceAggregates(bank, counters);

    const before = futureUnpublishedByBucket(bank);
    const sigsBefore = new Map(
      [...before.entries()].map(([bucket, dates]) => [
        bucket,
        dates.map((d) => dayItem(bank, d).signature).sort(),
      ]),
    );

    // Let exactly one recalibration cycle transaction apply, then crash.
    const base = bank.transactCount;
    bank.failBeforeTransact = base + 1;
    await expect(runRecalibrate(deps, { today: TODAY })).rejects.toThrow(
      'Injected crash before transaction',
    );
    expect(bank.transactCount).toBe(base + 1);
    bank.failBeforeTransact = -1;

    // Every signature appears on exactly one date; each bucket still holds
    // exactly its original multiset of puzzles.
    const allSigs: string[] = [];
    for (const [bucket, dates] of futureUnpublishedByBucket(bank)) {
      const sigs = dates.map((d) => dayItem(bank, d).signature);
      allSigs.push(...sigs);
      expect([...sigs].sort()).toEqual(sigsBefore.get(bucket));
    }
    expect(new Set(allSigs).size).toBe(allSigs.length);
    // Pool bookkeeping stayed transactionally coherent: every future
    // unpublished day's puzzle points back at that exact date.
    for (const dates of futureUnpublishedByBucket(bank).values()) {
      for (const d of dates) {
        const day = dayItem(bank, d);
        const pool = bank.get(`pool#${day.bucket}#${day.signature}`)!;
        expect(pool['scheduled']).toBe(d);
      }
    }
  });

  it('dry-run reports the would-be swaps without writing anything but the audit', async () => {
    const { deps, bank, counters, logs } = await setup();
    seedFenceAggregates(bank, counters);
    const before = calendarSnapshot(bank);
    const report = await runRecalibrate(deps, { today: TODAY, dryRun: true });
    expect(report.audit.dryRun).toBe(true);
    expect(report.audit.swapsApplied).toBeGreaterThan(0);
    expect(calendarSnapshot(bank)).toBe(before);
    expect(bank.get(WEIGHTS_KEY)).toBeUndefined();
    expect(auditRecords(bank)).toHaveLength(1);
    // The would-be swaps are printed.
    expect(logs.some((l) => l.includes('swap'))).toBe(true);
  });
});
