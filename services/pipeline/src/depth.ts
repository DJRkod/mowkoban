/**
 * `depth-report`: remaining future assigned days (contiguous from today,
 * UTC) plus per-bucket unscheduled pool counts. Callers exit nonzero when
 * future days fall below the threshold (KTD13 alarm semantics).
 */
import { GENERATOR_VERSION } from '@mowkoban/game-core/generate';

import { getDayItem, getPoolIndex, getPoolItem } from './bankIo.js';
import type { PipelineDeps } from './deps.js';
import { addDaysISO, poolKey } from './layout.js';
import type { SizeBucket } from '@mowkoban/game-core/difficulty';

export interface DepthOpts {
  today: string;
  thresholdDays: number;
}

export interface DepthReport {
  /** Assigned days from today forward, stopping at the first gap. */
  futureDays: number;
  /**
   * Assignable spare puzzles per bucket, 0..10 (6x6..16x16): unscheduled
   * AND built by the current generator. This is the number that becomes
   * the PoolSpareLevels metric, its alarm, and the low-reservoir email, so
   * it has to mean "boards a date could actually be given". An unscheduled
   * board from a superseded generator is inventory on paper only —
   * `assign-calendar` will not hand it out.
   */
  poolCounts: number[];
  /**
   * Unscheduled puzzles per bucket that a superseded generator built.
   * Reported alongside `poolCounts` so a drop in spares reads as retired
   * inventory rather than lost inventory; the two sum to every
   * unscheduled item in the bucket.
   */
  stalePoolCounts: number[];
  /** futureDays >= thresholdDays. */
  ok: boolean;
}

const MAX_LOOKAHEAD_DAYS = 4000;

export async function runDepthReport(deps: PipelineDeps, opts: DepthOpts): Promise<DepthReport> {
  let futureDays = 0;
  while (futureDays < MAX_LOOKAHEAD_DAYS) {
    const date = addDaysISO(opts.today, futureDays);
    if ((await getDayItem(deps, date)) === undefined) break;
    futureDays++;
  }

  const index = await getPoolIndex(deps);
  const poolCounts = Array.from({ length: 11 }, () => 0);
  const stalePoolCounts = Array.from({ length: 11 }, () => 0);
  for (let b = 0; b < 11; b++) {
    const bucket = b as SizeBucket;
    for (const signature of index.buckets[String(bucket)] ?? []) {
      const item = await getPoolItem(deps, poolKey(bucket, signature));
      if (item === undefined || item.scheduled !== undefined) continue;
      // Same filter assign-calendar applies when picking a candidate; if
      // the two ever disagree, this report starts promising inventory
      // that cannot be handed out.
      if (item.generatorVersion === GENERATOR_VERSION) {
        poolCounts[bucket] = (poolCounts[bucket] ?? 0) + 1;
      } else {
        stalePoolCounts[bucket] = (stalePoolCounts[bucket] ?? 0) + 1;
      }
    }
  }

  const ok = futureDays >= opts.thresholdDays;
  const staleTotal = stalePoolCounts.reduce((a, b) => a + b, 0);
  deps.log(
    `depth-report: futureDays=${futureDays} threshold=${opts.thresholdDays} ` +
      `${ok ? 'OK' : 'BELOW THRESHOLD'} poolCounts(6x6..16x16)=[${poolCounts.join(', ')}]` +
      (staleTotal > 0
        ? ` superseded(not assignable)=[${stalePoolCounts.join(', ')}] total=${staleTotal}`
        : ''),
  );
  return { futureDays, poolCounts, stalePoolCounts, ok };
}
