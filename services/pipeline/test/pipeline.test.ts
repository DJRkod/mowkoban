import { describe, expect, it } from 'vitest';

import { generateLevel, GENERATOR_VERSION } from '@mowkoban/game-core/generate';
import { bucketForSize, sizeForDate } from '@mowkoban/game-core/difficulty';

import { runGenerate, type GenerateDeps } from '../src/generate.js';
import { runAssignCalendar } from '../src/assign.js';
import { runPublish, runVerify } from '../src/publish.js';
import { runDepthReport } from '../src/depth.js';
import {
  addDaysISO,
  isPoolItem,
  pickBankRecordFields,
  type BankRecordFields,
  type PoolItem,
} from '../src/layout.js';
import { dayItems, makeDeps } from './helpers.js';

const TODAY = '2026-09-07';

async function seedBank(deps: GenerateDeps, count = 140) {
  return runGenerate(deps, { count, baseSeed: 12345 });
}

describe('generate', () => {
  it('banks only validated, deduplicated levels bucketed into 11 pools', async () => {
    const { deps, bank } = makeDeps();
    const report = await seedBank(deps, 140);
    expect(report.banked).toBeGreaterThan(0);
    expect(report.banked + report.rejected.length + report.duplicates).toBe(140);
    expect(report.rejected).toHaveLength(0);
    // Every banked pool item is stored under its pool keyspace with a full record.
    const pools = [...bank.items.values()].filter(isPoolItem) as unknown as PoolItem[];
    expect(pools).toHaveLength(report.banked);
    for (const item of pools) {
      expect(item.date).toBe(`pool#${item.bucket}#${item.signature}`);
      expect(item.level).toBeDefined();
      // KTD5 size ramp: every banked board is square, 6x6..16x16, and its
      // pool bucket is its size (size - 6).
      expect(item.level.size.rows).toBe(item.level.size.cols);
      expect(item.level.size.rows).toBeGreaterThanOrEqual(6);
      expect(item.level.size.rows).toBeLessThanOrEqual(16);
      expect(item.bucket).toBe(item.level.size.rows - 6);
      expect(item.solution.cells.length).toBe(item.moves + 1);
      expect(item.solution.directions.length).toBe(item.moves);
      expect(item.moves).toBe(item.optimalMoves);
      expect(item.metrics).toBeDefined();
      expect(item.score).toBeGreaterThanOrEqual(0);
      expect(item.weightsVersion).toBe('v1');
    }
    // All 11 size pools are populated.
    const buckets = new Set(pools.map((p) => p.bucket));
    expect(buckets.size).toBe(11);
    // No duplicate signatures banked.
    const signatures = pools.map((p) => p.signature);
    expect(new Set(signatures).size).toBe(signatures.length);
  });

  it('--size restricts a batch to one square size and rejects out-of-range sizes', async () => {
    const { deps, bank } = makeDeps();
    const report = await runGenerate(deps, { count: 12, baseSeed: 555, onlySize: 14 });
    expect(report.banked).toBeGreaterThan(0);
    const pools = [...bank.items.values()].filter(isPoolItem) as unknown as PoolItem[];
    for (const item of pools) {
      expect(item.level.size).toEqual({ rows: 14, cols: 14 });
      expect(item.bucket).toBe(8);
    }
    await expect(runGenerate(deps, { count: 1, baseSeed: 1, onlySize: 5 })).rejects.toThrow(
      'no profiles',
    );
    await expect(runGenerate(deps, { count: 1, baseSeed: 1, onlySize: 17 })).rejects.toThrow(
      'no profiles',
    );
  });

  it('rejects and reports a corrupted level, never banking it', async () => {
    const { deps, bank } = makeDeps();
    let corruptedSignature = '';
    let calls = 0;
    const generator: NonNullable<GenerateDeps['generator']> = (rows, cols, d, t, options) => {
      const generated = generateLevel(rows, cols, d, t, options);
      if (calls++ === 3) {
        // Corrupt the level: overgrow a mowed-path tile so the stored
        // solution no longer mows the board within the stored move count.
        const cell = generated.solution.cells[1]!;
        generated.level.grid[cell.row]![cell.col] = 'TallGrass';
        corruptedSignature = generated.signature;
      }
      return generated;
    };
    const report = await runGenerate({ ...deps, generator }, { count: 20, baseSeed: 777 });
    expect(corruptedSignature).not.toBe('');
    expect(report.rejected).toHaveLength(1);
    expect(report.rejected[0]!.issues.length).toBeGreaterThan(0);
    expect(report.banked).toBe(19);
    for (const item of bank.items.values()) {
      expect(item['signature']).not.toBe(corruptedSignature);
    }
  });
});

describe('generator version stamp', () => {
  it('the version constant is a real value, so the assertions below cannot pass vacuously', () => {
    // Without this, an unexported or renamed GENERATOR_VERSION imports as
    // undefined and every `toBe(GENERATOR_VERSION)` below compares
    // undefined to undefined and goes green against a field that was never
    // written. Observed while building this block.
    expect(typeof GENERATOR_VERSION).toBe('string');
    expect(GENERATOR_VERSION.length).toBeGreaterThan(0);
  });

  it('every banked pool item records the generator that built it', async () => {
    const { deps, bank } = makeDeps();
    await runGenerate(deps, { count: 12, baseSeed: 4242 });
    const pools = [...bank.items.values()].filter(isPoolItem) as unknown as PoolItem[];
    expect(pools.length).toBeGreaterThan(0);
    for (const item of pools) {
      expect(item.generatorVersion).toBeDefined();
      expect(item.generatorVersion).toBe(GENERATOR_VERSION);
    }
  });

  it('the stamp survives the pool-to-day copy on assignment', async () => {
    const { deps, bank } = makeDeps();
    await seedBank(deps);
    await runAssignCalendar(deps, { startDate: TODAY, days: 7 });
    const days = dayItems(bank);
    expect(days).toHaveLength(7);
    for (const day of days) {
      expect(day.generatorVersion, `${day.date} lost the stamp on assignment`).toBeDefined();
      expect(day.generatorVersion).toBe(GENERATOR_VERSION);
    }
  });

  it('copies exactly the shared bank record fields, no more and no less', () => {
    // Pinned as a key set rather than spot-checked: this function is the
    // single copy point from pool item to day item, so a field added to
    // BankRecordFields and forgotten here vanishes silently at assignment.
    const record: BankRecordFields = {
      signature: 'sig',
      bucket: 0,
      seed: 1,
      level: { size: { rows: 6, cols: 6 }, grid: [], start: { row: 0, col: 0 }, fences: [] },
      solution: { cells: [], directions: [] },
      moves: 1,
      optimalMoves: 1,
      metrics: {
        tallGrassCount: 0,
        fenceCount: 0,
        routeSelfCrossings: 0,
        decisionPointDensity: 0,
      },
      score: 0,
      weightsVersion: 'v1',
      generatorVersion: GENERATOR_VERSION,
    };
    expect(Object.keys(pickBankRecordFields(record)).sort()).toEqual([
      'bucket',
      'generatorVersion',
      'level',
      'metrics',
      'moves',
      'optimalMoves',
      'score',
      'seed',
      'signature',
      'solution',
      'weightsVersion',
    ]);

    // An unstamped record must omit the key entirely rather than carry an
    // explicit undefined: the pipeline's DocumentClient does not set
    // removeUndefinedValues, so an undefined value throws at marshalling
    // and every pre-stamp item would fail to assign. The in-memory fake
    // does not marshal, so this key-absence assertion is the only thing
    // standing in for that failure.
    const unstamped: BankRecordFields = { ...record };
    delete unstamped.generatorVersion;
    expect('generatorVersion' in pickBankRecordFields(unstamped)).toBe(false);
  });

  it('a pre-stamp pool item reads without throwing, and its absence is detectable', async () => {
    // The bank holds ~1,410 items written before this field existed.
    // Absence is the pre-fix signal the refresh command reads, not a gap
    // to backfill, so nothing may throw on it. Whether such a board is
    // *assignable* is a separate question, answered by the
    // stale-generator block below — it is not.
    const { deps, bank } = makeDeps();
    await seedBank(deps);
    for (const [key, item] of bank.items) {
      if (key.startsWith('pool#')) delete (item as Record<string, unknown>)['generatorVersion'];
    }
    const pools = [...bank.items.values()].filter(isPoolItem) as unknown as PoolItem[];
    expect(pools.length).toBeGreaterThan(0);
    for (const item of pools) {
      expect(item.generatorVersion).toBeUndefined();
      expect(item.generatorVersion === GENERATOR_VERSION).toBe(false);
    }
    // Reads that do not care about the stamp keep working over it.
    await expect(runDepthReport(deps, { today: TODAY, thresholdDays: 1 })).resolves.toBeDefined();
  });
});

/** Strip the stamp from banked pool items, making them read as pre-fix. */
function makeStale(bank: { items: Map<string, Record<string, unknown>> }, predicate: (signature: string) => boolean = () => true): number {
  let staled = 0;
  for (const [key, item] of bank.items) {
    if (!key.startsWith('pool#')) continue;
    const signature = String(item['signature']);
    if (!predicate(signature)) continue;
    delete item['generatorVersion'];
    staled++;
  }
  return staled;
}

describe('stale-generator boards are never assigned to a fresh date', () => {
  it('a pool of only pre-fix boards produces a shortage, not an assignment', async () => {
    const { deps, bank, logs } = makeDeps();
    await seedBank(deps);
    expect(makeStale(bank)).toBeGreaterThan(0);

    const report = await runAssignCalendar(deps, { startDate: TODAY, days: 5 });
    expect(report.assigned).toBe(0);
    expect(report.shortages).toHaveLength(5);
    expect(dayItems(bank)).toHaveLength(0);
    expect(logs.some((l) => l.includes('SHORTAGE'))).toBe(true);
  });

  it('picks a current board over a pre-fix one that comes first in candidate order', async () => {
    const { deps, bank } = makeDeps();
    await seedBank(deps);

    // Bucket 0 (6x6) serves TODAY, a Monday. Stale every candidate in that
    // bucket except the last one in index order, so the only assignable
    // board is the one the walk reaches last.
    const size = sizeForDate(TODAY);
    const bucket = bucketForSize(size, size);
    const index = bank.get('pool-index') as unknown as { buckets: Record<string, string[]> };
    const candidates = index.buckets[String(bucket)]!;
    expect(candidates.length).toBeGreaterThan(1);
    const survivor = candidates[candidates.length - 1]!;
    makeStale(bank, (signature) => signature !== survivor);

    const report = await runAssignCalendar(deps, { startDate: TODAY, days: 1 });
    expect(report.assigned).toBe(1);
    const days = dayItems(bank);
    expect(days).toHaveLength(1);
    expect(days[0]!.signature).toBe(survivor);
    expect(days[0]!.generatorVersion).toBe(GENERATOR_VERSION);
  });

  it('an already-filled date is still skipped rather than re-examined', async () => {
    const { deps, bank } = makeDeps();
    await seedBank(deps);
    const first = await runAssignCalendar(deps, { startDate: TODAY, days: 2 });
    expect(first.assigned).toBe(2);

    // Everything left in the pool goes stale; the two filled dates must be
    // untouched rather than re-evaluated against the new filter.
    makeStale(bank);
    const second = await runAssignCalendar(deps, { startDate: TODAY, days: 2 });
    expect(second.skippedExisting).toBe(2);
    expect(second.assigned).toBe(0);
    expect(second.shortages).toHaveLength(0);
    expect(dayItems(bank)).toHaveLength(2);
  });
});

describe('assign-calendar', () => {
  it('end to end: 30-day calendar has unique puzzles matching weekday buckets, published files are stripped', async () => {
    const { deps, bank, s3 } = makeDeps();
    await seedBank(deps);
    const report = await runAssignCalendar(deps, { startDate: TODAY, days: 30 });
    expect(report.assigned).toBe(30);
    expect(report.shortages).toHaveLength(0);

    const days = dayItems(bank);
    expect(days).toHaveLength(30);
    // No puzzle on two dates.
    const signatures = days.map((d) => d.signature);
    expect(new Set(signatures).size).toBe(30);
    // Each date's puzzle bucket matches its date's size rule, the served
    // board is that size (KTD5 + monthly Sunday ramp), and the pool item
    // is flagged.
    for (const day of days) {
      const size = sizeForDate(day.date);
      expect(day.bucket).toBe(bucketForSize(size, size));
      expect(day.level.size.rows).toBe(day.bucket + 6);
      expect(day.level.size.cols).toBe(day.bucket + 6);
      const pool = bank.get(`pool#${day.bucket}#${day.signature}`)!;
      expect(pool['scheduled']).toBe(day.date);
    }

    const published = await runPublish(deps, { today: TODAY });
    expect(published.published).toHaveLength(7);
    expect(published.missing).toHaveLength(0);
    for (let i = 0; i < 7; i++) {
      const date = addDaysISO(TODAY, i);
      const object = s3.objects.get(`puzzles/${date}.json`)!;
      expect(object).toBeDefined();
      expect(object.contentType).toBe('application/json');
      expect(object.cacheControl).toBe('public, max-age=31536000, immutable');
      const payload = JSON.parse(object.body) as Record<string, unknown>;
      expect(Object.keys(payload).sort()).toEqual(['fences', 'grid', 'size', 'start']);
      for (const forbidden of ['solution', 'optimalMoves', 'moves', 'metrics', 'score']) {
        expect(object.body.includes(`"${forbidden}"`)).toBe(false);
      }
      // The bank item is stamped publishedAt.
      expect(bank.get(date)!['publishedAt']).toBeDefined();
    }

    const verify = await runVerify(deps, { today: TODAY });
    expect(verify.gaps).toHaveLength(0);
  });

  it('beta weekend: Sat 2026-08-15 gets 11x11, Sun 2026-08-16 gets 12x12, Mon 2026-08-17 gets 6x6', async () => {
    const { deps, bank } = makeDeps();
    await seedBank(deps);
    const report = await runAssignCalendar(deps, { startDate: '2026-08-15', days: 3 });
    expect(report.assigned).toBe(3);
    const byDate = new Map(dayItems(bank).map((d) => [d.date, d]));
    expect(byDate.get('2026-08-15')!.level.size).toEqual({ rows: 11, cols: 11 });
    expect(byDate.get('2026-08-16')!.level.size).toEqual({ rows: 12, cols: 12 });
    expect(byDate.get('2026-08-17')!.level.size).toEqual({ rows: 6, cols: 6 });
  });

  it('re-running assignment is a byte-identical no-op for assigned dates', async () => {
    const { deps, bank } = makeDeps();
    await seedBank(deps);
    await runAssignCalendar(deps, { startDate: TODAY, days: 30 });
    const before = bank.snapshot();
    const rerun = await runAssignCalendar(deps, { startDate: TODAY, days: 30 });
    expect(rerun.assigned).toBe(0);
    expect(rerun.skippedExisting).toBe(30);
    expect(bank.snapshot()).toBe(before);
  });

  it('a crash mid-assignment followed by a rerun never puts a puzzle on two dates', async () => {
    const { deps, bank } = makeDeps();
    await seedBank(deps);
    bank.failBeforeTransact = 11; // crash after 11 committed assignments
    await expect(runAssignCalendar(deps, { startDate: TODAY, days: 30 })).rejects.toThrow(
      'Injected crash',
    );
    expect(dayItems(bank).length).toBe(11);
    bank.failBeforeTransact = -1;
    const rerun = await runAssignCalendar(deps, { startDate: TODAY, days: 30 });
    expect(rerun.assigned).toBe(19);
    expect(rerun.skippedExisting).toBe(11);
    const days = dayItems(bank);
    expect(days).toHaveLength(30);
    const signatures = days.map((d) => d.signature);
    expect(new Set(signatures).size).toBe(30);
    for (const day of days) {
      const size = sizeForDate(day.date);
      expect(day.bucket).toBe(bucketForSize(size, size));
    }
  });

  it('monthly Sunday ramp: September 2026 Sundays serve 12x12..15x15 by ordinal', async () => {
    const { deps, bank } = makeDeps();
    await seedBank(deps);
    // The whole month: four Sundays at 12, 13, 14, 15 (AE1).
    const report = await runAssignCalendar(deps, { startDate: '2026-09-01', days: 30 });
    expect(report.shortages).toHaveLength(0);
    const byDate = new Map(dayItems(bank).map((d) => [d.date, d]));
    expect(byDate.get('2026-09-06')!.level.size).toEqual({ rows: 12, cols: 12 });
    expect(byDate.get('2026-09-13')!.level.size).toEqual({ rows: 13, cols: 13 });
    expect(byDate.get('2026-09-20')!.level.size).toEqual({ rows: 14, cols: 14 });
    expect(byDate.get('2026-09-27')!.level.size).toEqual({ rows: 15, cols: 15 });
  });

  it('August 2026 transition: the 23rd serves 12x12 and the 30th 13x13 (AE3)', async () => {
    const { deps, bank } = makeDeps();
    await seedBank(deps);
    const report = await runAssignCalendar(deps, { startDate: '2026-08-23', days: 9 });
    expect(report.shortages).toHaveLength(0);
    const byDate = new Map(dayItems(bank).map((d) => [d.date, d]));
    expect(byDate.get('2026-08-23')!.level.size).toEqual({ rows: 12, cols: 12 });
    expect(byDate.get('2026-08-30')!.level.size).toEqual({ rows: 13, cols: 13 });
    expect(byDate.get('2026-08-31')!.level.size).toEqual({ rows: 6, cols: 6 }); // AE4
  });

  it('shortage: an empty 14x14 pool reports the third Sunday by date', async () => {
    const { deps, bank } = makeDeps();
    await seedBank(deps);
    // Drain bucket 8 (14x14): mark every 14x14 pool item as scheduled.
    for (const [key, item] of bank.items) {
      if (key.startsWith('pool#8#')) item['scheduled'] = '2000-01-01';
    }
    const report = await runAssignCalendar(deps, { startDate: '2026-09-14', days: 7 });
    expect(report.shortages).toEqual(['2026-09-20']);
  });
});

describe('publish', () => {
  it('is idempotent: a second run uploads nothing and never mutates publishedAt', async () => {
    const { deps, bank, s3 } = makeDeps();
    await seedBank(deps);
    await runAssignCalendar(deps, { startDate: TODAY, days: 30 });
    const first = await runPublish(deps, { today: TODAY });
    expect(first.published).toHaveLength(7);
    const puts = s3.putCount;
    const before = bank.snapshot();
    const second = await runPublish(deps, { today: TODAY });
    expect(second.published).toHaveLength(0);
    expect(second.skipped).toHaveLength(7);
    expect(s3.putCount).toBe(puts);
    expect(bank.snapshot()).toBe(before);
  });

  it('verify reports gaps and publish reports missing assignments', async () => {
    const { deps } = makeDeps();
    await seedBank(deps);
    await runAssignCalendar(deps, { startDate: TODAY, days: 3 });
    const published = await runPublish(deps, { today: TODAY });
    expect(published.published).toHaveLength(3);
    expect(published.missing).toHaveLength(4);
    const verify = await runVerify(deps, { today: TODAY });
    expect(verify.gaps).toEqual([3, 4, 5, 6].map((i) => addDaysISO(TODAY, i)));
  });

  it('verify checks the horizon per key: >1000 accumulated objects cause no false gaps', async () => {
    const { deps, s3 } = makeDeps();
    await seedBank(deps);
    await runAssignCalendar(deps, { startDate: TODAY, days: 7 });
    const published = await runPublish(deps, { today: TODAY });
    expect(published.published).toHaveLength(7);
    // Simulate ~3 years of already-published history: with over 1000 older
    // keys under puzzles/, a single (capped, truncated) list page cannot
    // contain the horizon keys — per-key checks must still see them.
    for (let i = 1; i <= 1100; i++) {
      s3.objects.set(`puzzles/${addDaysISO(TODAY, -i)}.json`, {
        body: '{}',
        contentType: 'application/json',
        cacheControl: undefined,
      });
    }
    const verify = await runVerify(deps, { today: TODAY });
    expect(verify.gaps).toHaveLength(0);
    expect(verify.present).toHaveLength(7);
    // A genuinely missing horizon object is still reported as a gap.
    const missing = addDaysISO(TODAY, 3);
    s3.objects.delete(`puzzles/${missing}.json`);
    const again = await runVerify(deps, { today: TODAY });
    expect(again.gaps).toEqual([missing]);
  });
});

describe('depth-report', () => {
  it('reports future days and pool counts with threshold exit semantics', async () => {
    const { deps } = makeDeps();
    const generated = await seedBank(deps);
    await runAssignCalendar(deps, { startDate: TODAY, days: 30 });

    const below = await runDepthReport(deps, { today: TODAY, thresholdDays: 31 });
    expect(below.futureDays).toBe(30);
    expect(below.ok).toBe(false);

    const at = await runDepthReport(deps, { today: TODAY, thresholdDays: 30 });
    expect(at.ok).toBe(true);

    const above = await runDepthReport(deps, { today: TODAY, thresholdDays: 29 });
    expect(above.ok).toBe(true);

    // Pool counts: unscheduled puzzles per bucket sum to banked - assigned.
    const totalRemaining = at.poolCounts.reduce((a, b) => a + b, 0);
    expect(totalRemaining).toBe(generated.banked - 30);
  });
});

describe('spare inventory counts only assignable boards', () => {
  it('excludes superseded-generator boards from poolCounts and tallies them separately', async () => {
    const { deps, bank } = makeDeps();
    const generated = await seedBank(deps);
    const staled = makeStale(bank, (signature) => signature.startsWith('0') || signature.startsWith('1'));
    expect(staled).toBeGreaterThan(0);
    expect(staled).toBeLessThan(generated.banked);

    const report = await runDepthReport(deps, { today: TODAY, thresholdDays: 1 });
    const assignable = report.poolCounts.reduce((a, b) => a + b, 0);
    const stale = report.stalePoolCounts.reduce((a, b) => a + b, 0);

    expect(assignable).toBe(generated.banked - staled);
    expect(stale).toBe(staled);
    // The two together account for every unscheduled item, so an operator
    // seeing spares drop can tell retired inventory from lost inventory.
    expect(assignable + stale).toBe(generated.banked);
  });

  it('a bucket whose only spares are superseded reports zero and trips the low-reservoir notice', async () => {
    const { deps, bank } = makeDeps();
    await seedBank(deps);
    makeStale(bank);

    const report = await runDepthReport(deps, { today: TODAY, thresholdDays: 1 });
    expect(report.poolCounts.every((c) => c === 0)).toBe(true);
    expect(report.stalePoolCounts.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);

    const { composeReservoirNotice } = await import('../src/metrics.js');
    const notice = composeReservoirNotice(report);
    expect(notice, 'an all-superseded pool must not read as healthy').toBeDefined();
    expect(notice).toContain('Only 0 new 6x6');
  });

  it('the emitted PoolSpareLevels metric carries the narrowed count, not the raw unscheduled count', async () => {
    // The report is not the thing that pages anyone — the metric is.
    const { publishAndVerify } = await import('../src/handler.js');
    const { deps, bank } = makeDeps();
    await seedBank(deps, 90);
    await runAssignCalendar(deps, { startDate: TODAY, days: 30 });
    makeStale(bank);

    const putInputs: Array<Record<string, unknown>> = [];
    const cw = {
      send: (command: { input: Record<string, unknown> }) => {
        putInputs.push(command.input);
        return Promise.resolve({});
      },
    };
    await publishAndVerify(deps, TODAY, cw as never);
    const input = putInputs[0]! as {
      MetricData: Array<{ MetricName: string; Value: number }>;
    };
    const poolMetrics = input.MetricData.filter((m) => m.MetricName === 'PoolSpareLevels');
    expect(poolMetrics).toHaveLength(11);
    for (const metric of poolMetrics) {
      expect(metric.Value, 'a superseded board must not be reported as a spare').toBe(0);
    }
  });

  it('leaves futureDays and the threshold semantics alone', async () => {
    const { deps, bank } = makeDeps();
    await seedBank(deps);
    await runAssignCalendar(deps, { startDate: TODAY, days: 30 });
    makeStale(bank);

    const below = await runDepthReport(deps, { today: TODAY, thresholdDays: 31 });
    expect(below.futureDays).toBe(30);
    expect(below.ok).toBe(false);
    const at = await runDepthReport(deps, { today: TODAY, thresholdDays: 30 });
    expect(at.futureDays).toBe(30);
    expect(at.ok).toBe(true);
  });
});

describe('depth metrics (daily Lambda)', () => {
  it('publishAndVerify publishes BankFutureDays and 11 PoolSpareLevels series', async () => {
    const { publishAndVerify } = await import('../src/handler.js');
    const { deps, bank } = makeDeps();
    const generated = await seedBank(deps, 90);
    await runAssignCalendar(deps, { startDate: TODAY, days: 30 });
    void bank;

    const putInputs: Array<Record<string, unknown>> = [];
    const cw = {
      send: (command: { input: Record<string, unknown> }) => {
        putInputs.push(command.input);
        return Promise.resolve({});
      },
    };
    const { depth } = await publishAndVerify(deps, TODAY, cw as never);

    expect(putInputs).toHaveLength(1);
    const input = putInputs[0]! as {
      Namespace: string;
      MetricData: Array<{ MetricName: string; Value: number; Dimensions?: Array<{ Name: string; Value: string }> }>;
    };
    expect(input.Namespace).toBe('Mowkoban');

    const bankMetric = input.MetricData.find((m) => m.MetricName === 'BankFutureDays')!;
    expect(bankMetric.Value).toBe(depth.futureDays);
    expect(bankMetric.Value).toBeGreaterThan(0);

    const poolMetrics = input.MetricData.filter((m) => m.MetricName === 'PoolSpareLevels');
    expect(poolMetrics).toHaveLength(11);
    // The dimension key stays `Weekday` for metric-history continuity;
    // values 7..10 are size buckets (13x13..16x16 Sundays), not weekdays.
    for (let bucket = 0; bucket < 11; bucket++) {
      const metric = poolMetrics.find((m) => m.Dimensions?.[0]?.Value === String(bucket))!;
      expect(metric.Dimensions).toEqual([{ Name: 'Weekday', Value: String(bucket) }]);
      expect(metric.Value).toBe(depth.poolCounts[bucket]);
    }
    const totalSpare = poolMetrics.reduce((a, m) => a + m.Value, 0);
    expect(totalSpare).toBe(generated.banked - depth.futureDays);
  });

  it('publishAndVerify without a CloudWatch sender publishes nothing and still reports depth', async () => {
    const { publishAndVerify } = await import('../src/handler.js');
    const { deps } = makeDeps();
    await seedBank(deps, 90);
    await runAssignCalendar(deps, { startDate: TODAY, days: 30 });
    const { depth } = await publishAndVerify(deps, TODAY);
    expect(depth.poolCounts).toHaveLength(11);
  });
});

describe('human-readable reservoir notices', () => {
  it('says nothing when every pool and the calendar are healthy', async () => {
    const { composeReservoirNotice } = await import('../src/metrics.js');
    expect(
      composeReservoirNotice({
        futureDays: 1095,
        poolCounts: [15, 15, 16, 15, 15, 14, 14, 12, 13, 12, 11],
        stalePoolCounts: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        ok: true,
      }),
    ).toBeUndefined();
  });

  it('names each low size in plain English with exact counts and the refill command', async () => {
    const { composeReservoirNotice } = await import('../src/metrics.js');
    const notice = composeReservoirNotice({
      futureDays: 1095,
      poolCounts: [8, 15, 16, 15, 15, 14, 1, 12, 2, 13, 12],
      stalePoolCounts: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      ok: true,
    })!;
    expect(notice).toContain('Only 8 new 6x6 (Monday) puzzles remain');
    expect(notice).toContain('Only 1 new 12x12 (first Sundays) puzzle remains');
    // Bucket 8 is the 14x14 pool (third Sundays) — a size label, never a
    // weekday+6 derivation of a bogus weekday.
    expect(notice).toContain('Only 2 new 14x14 (third Sundays) puzzles remain');
    expect(notice).not.toContain('7x7');
    expect(notice).toContain('pnpm --filter @mowkoban/pipeline run generate');
    expect(notice).toContain('[8, 15, 16, 15, 15, 14, 1, 12, 2, 13, 12]');
  });

  it('warns on a short assigned calendar too', async () => {
    const { composeReservoirNotice } = await import('../src/metrics.js');
    const notice = composeReservoirNotice({
      futureDays: 90,
      poolCounts: [15, 15, 16, 15, 15, 14, 14, 12, 13, 12, 11],
      stalePoolCounts: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      ok: false,
    })!;
    expect(notice).toContain('Only 90 future days of the puzzle calendar remain assigned');
  });

  it('notifyIfLow publishes to the topic only when something is low', async () => {
    const { notifyIfLow } = await import('../src/handler.js');
    const published: Array<Record<string, unknown>> = [];
    const sns = {
      send: (command: { input: Record<string, unknown> }) => {
        published.push(command.input);
        return Promise.resolve({});
      },
    };
    const logs: string[] = [];
    const log = (line: string) => logs.push(line);

    await notifyIfLow(sns as never, 'arn:topic', { futureDays: 1095, poolCounts: [15, 15, 16, 15, 15, 14, 14, 12, 13, 12, 11], stalePoolCounts: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], ok: true }, log);
    expect(published).toHaveLength(0);

    await notifyIfLow(sns as never, 'arn:topic', { futureDays: 1095, poolCounts: [9, 15, 16, 15, 15, 14, 14, 12, 13, 12, 11], stalePoolCounts: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], ok: true }, log);
    expect(published).toHaveLength(1);
    expect(published[0]!['TopicArn']).toBe('arn:topic');
    expect(published[0]!['Subject']).toBe('Mowkoban: level reservoir low');
    expect(published[0]!['Message']).toContain('Only 9 new 6x6 (Monday) puzzles remain');

    await notifyIfLow(sns as never, undefined, { futureDays: 1095, poolCounts: [9, 15, 16, 15, 15, 14, 14, 12, 13, 12, 11], stalePoolCounts: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], ok: true }, log);
    expect(published).toHaveLength(1);
    expect(logs.some((l) => l.includes('ALARM_TOPIC_ARN unset'))).toBe(true);
  });
});
