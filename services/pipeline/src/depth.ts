/**
 * `depth-report`: remaining future assigned days (contiguous from today,
 * UTC) plus per-bucket unscheduled pool counts. Callers exit nonzero when
 * future days fall below the threshold (KTD13 alarm semantics).
 */
import { getDayItem, getPoolIndex, getPoolItem } from './bankIo.js';
import type { PipelineDeps } from './deps.js';
import { addDaysISO, poolKey } from './layout.js';
import type { Weekday } from '@mowkoban/game-core/difficulty';

export interface DepthOpts {
  today: string;
  thresholdDays: number;
}

export interface DepthReport {
  /** Assigned days from today forward, stopping at the first gap. */
  futureDays: number;
  /** Unscheduled pool puzzles per bucket, Monday..Sunday. */
  poolCounts: number[];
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
  const poolCounts = [0, 0, 0, 0, 0, 0, 0];
  for (let b = 0; b < 7; b++) {
    const bucket = b as Weekday;
    for (const signature of index.buckets[String(bucket)] ?? []) {
      const item = await getPoolItem(deps, poolKey(bucket, signature));
      if (item !== undefined && item.scheduled === undefined) {
        poolCounts[bucket] = (poolCounts[bucket] ?? 0) + 1;
      }
    }
  }

  const ok = futureDays >= opts.thresholdDays;
  deps.log(
    `depth-report: futureDays=${futureDays} threshold=${opts.thresholdDays} ` +
      `${ok ? 'OK' : 'BELOW THRESHOLD'} poolCounts(Mon..Sun)=[${poolCounts.join(', ')}]`,
  );
  return { futureDays, poolCounts, ok };
}
