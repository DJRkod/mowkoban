/**
 * `assign-calendar`: give every future date a puzzle from its size's
 * pool (size from `sizeForDate`: weekday + 6 Monday..Saturday, 12x12..16x16
 * Sundays by month ordinal). Each assignment is ONE TransactWriteItems
 * carrying two condition-checked writes:
 *
 *   1. Put the day item        — condition `attribute_not_exists(date)`
 *   2. Update the pool item    — SET scheduled = :date,
 *                                condition `attribute_not_exists(scheduled)`
 *
 * so an existing date is never overwritten and a puzzle can never land on
 * two dates; reruns and crash-recovery are idempotent by construction
 * (the plan's single DynamoDB transaction — see the U5 risk entry).
 */
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { bucketForSize, sizeForDate } from '@mowkoban/game-core/difficulty';
import type { SizeBucket } from '@mowkoban/game-core/difficulty';
import { GENERATOR_VERSION } from '@mowkoban/game-core/generate';

import { getDayItem, getPoolIndex, getPoolItem, isConditionFailure } from './bankIo.js';
import { send, type PipelineDeps } from './deps.js';
import {
  addDaysISO,
  pickBankRecordFields,
  poolKey,
  type DayItem,
  type PoolIndexItem,
  type PoolItem,
} from './layout.js';

export interface AssignOpts {
  /** First date to assign (YYYY-MM-DD, UTC calendar). */
  startDate: string;
  /** Number of consecutive dates to cover. */
  days: number;
}

export interface AssignReport {
  assigned: number;
  skippedExisting: number;
  /** Dates that could not be filled (their size's pool is exhausted). */
  shortages: string[];
}

/**
 * The next pool board eligible to fill a date, in the pool index's insertion
 * order, or `undefined` when the bucket is exhausted.
 *
 * Extracted so `assign-calendar` and the withdrawal path in
 * `authoredCalendar` cannot drift apart on what "eligible" means. Both
 * filters below are load-bearing and neither is obvious from a call site:
 * a scheduled board is already spoken for, and a board built by a superseded
 * generator is unassignable even though it is unscheduled and otherwise
 * valid — `refresh-calendar` releases such boards back to spare when it
 * swaps a date off them, and handing one straight back to the next unfilled
 * date would reintroduce exactly what the swap removed. An all-stale bucket
 * therefore presents as a shortage, which callers already handle.
 *
 * `consumed` carries signatures already taken earlier in the same run, so a
 * caller filling several dates does not need a re-read per candidate.
 */
export async function selectPoolCandidate(
  deps: PipelineDeps,
  index: PoolIndexItem,
  bucket: SizeBucket,
  consumed: ReadonlySet<string>,
): Promise<PoolItem | undefined> {
  for (const signature of index.buckets[String(bucket)] ?? []) {
    if (consumed.has(signature)) continue;
    const pool = await getPoolItem(deps, poolKey(bucket, signature));
    if (pool === undefined || pool.scheduled !== undefined) continue;
    if (pool.generatorVersion !== GENERATOR_VERSION) continue;
    return pool;
  }
  return undefined;
}

export async function runAssignCalendar(
  deps: PipelineDeps,
  opts: AssignOpts,
): Promise<AssignReport> {
  const index = await getPoolIndex(deps);
  const report: AssignReport = { assigned: 0, skippedExisting: 0, shortages: [] };
  const assignedAt = new Date().toISOString();
  // Signatures consumed in this run (saves a re-read per candidate).
  const consumed = new Set<string>();

  for (let i = 0; i < opts.days; i++) {
    const date = addDaysISO(opts.startDate, i);
    const size = sizeForDate(date);
    const bucket = bucketForSize(size, size);

    if ((await getDayItem(deps, date)) !== undefined) {
      report.skippedExisting++;
      continue;
    }

    // Deterministic candidate order: the pool index's insertion order.
    let filled = false;
    /* Boards this DATE has already lost a race on. Distinct from `consumed`,
     * which is per-run: a board that raced away here may still be a fine
     * candidate for a later date, so it must not be retired from the run —
     * but it must not be offered to this date again either, or the retry
     * below asks for the same board forever. */
    const attempted = new Set<string>();
    /* A hard ceiling on retries for one date, independent of `attempted`.
     *
     * `attempted` is the correctness fix; this is the containment. An
     * unbounded retry against a remote table is its own hazard: any future
     * state where a candidate keeps being offered and keeps failing — a
     * condition form the selector does not model, a value that does not
     * round-trip — becomes an infinite loop against DynamoDB rather than a
     * reported shortage. A bucket cannot offer more boards than it holds, so
     * exceeding its size means the loop is not making progress. Bounding it
     * also turns that failure into a clean shortage the suite can assert on,
     * instead of a hang the test timeout does not reliably interrupt.
     */
    const maxAttempts = (index.buckets[String(bucket)] ?? []).length + 1;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const skip = attempted.size === 0 ? consumed : new Set([...consumed, ...attempted]);
      const pool = await selectPoolCandidate(deps, index, bucket, skip);
      if (pool === undefined) break;
      const signature = pool.signature;
      const key = poolKey(bucket, signature);

      const dayItem: DayItem = {
        date,
        kind: 'day',
        ...pickBankRecordFields(pool),
        assignedAt,
      };
      try {
        await send(
          deps.bank,
          new TransactWriteCommand({
            TransactItems: [
              {
                Put: {
                  TableName: deps.tableName,
                  Item: dayItem as unknown as Record<string, unknown>,
                  ConditionExpression: 'attribute_not_exists(#pk)',
                  ExpressionAttributeNames: { '#pk': 'date' },
                },
              },
              {
                Update: {
                  TableName: deps.tableName,
                  Key: { date: key },
                  UpdateExpression: 'SET #s = :d',
                  ConditionExpression: 'attribute_not_exists(#s)',
                  ExpressionAttributeNames: { '#s': 'scheduled' },
                  ExpressionAttributeValues: { ':d': date },
                },
              },
            ],
          }),
        );
      } catch (err) {
        if (isConditionFailure(err)) {
          // Raced: either the date filled or this puzzle got taken.
          // Re-check the date; if still open, try the next candidate.
          if ((await getDayItem(deps, date)) !== undefined) {
            report.skippedExisting++;
            filled = true;
          }
          if (filled) break;
          attempted.add(signature);
          continue;
        }
        throw err;
      }
      consumed.add(signature);
      report.assigned++;
      filled = true;
      break;
    }
    if (!filled) {
      report.shortages.push(date);
      deps.log(`SHORTAGE: no unscheduled ${size}x${size} puzzle left (bucket ${bucket}) for ${date}`);
    }
  }

  deps.log(
    `assign-calendar: assigned=${report.assigned} skippedExisting=${report.skippedExisting} ` +
      `shortages=${report.shortages.length}`,
  );
  return report;
}
