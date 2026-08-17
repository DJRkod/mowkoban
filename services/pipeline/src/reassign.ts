/**
 * `reassign-calendar` (KTD4): bring every unpublished assigned future
 * date to its correct board size and free the replaced boards. Walks the
 * contiguous assigned calendar from tomorrow (depth-report's walk shape)
 * and, for each day item whose stored size differs from `sizeForDate`,
 * issues ONE TransactWriteItems with three condition-checked legs:
 *
 *   1. Put the rewritten day item   — condition `attribute_not_exists(publishedAt)
 *                                     AND signature = :oldSig` (concurrent-writer fence)
 *   2. Update the new pool item     — SET scheduled = :date,
 *                                     condition `attribute_not_exists(scheduled)`
 *   3. Update the OLD pool item     — REMOVE scheduled, condition `scheduled = :date`
 *                                     (back to spare inventory)
 *
 * so a published date is never touched (AE5), a board never lands on two
 * dates, and each date flips all-or-nothing; reruns are no-ops, and a
 * concurrent writer (second reassign run, recalibrate via the CLI) cancels
 * the transaction rather than being clobbered. Dates inside the publish
 * horizon are skipped regardless of publishedAt (see skippedHorizon). With
 * `dryRun` the same walk and classification run READ-ONLY over the same
 * injected clients — zero writes — so the pre-flight gate inspects the
 * real table, not a fake.
 */
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { bucketForSize, sizeForDate } from '@mowkoban/game-core/difficulty';

import { getDayItem, getPoolIndex, getPoolItem, isConditionFailure } from './bankIo.js';
import { send, type PipelineDeps } from './deps.js';
import { addDaysISO, pickBankRecordFields, poolKey, type DayItem } from './layout.js';
import { HORIZON_DAYS } from './publish.js';

export interface ReassignOpts {
  /** The walk starts the day AFTER this date (YYYY-MM-DD, UTC calendar). */
  today: string;
  /** Read-only mode: classify and count, write nothing. */
  dryRun?: boolean;
}

export interface ReassignReport {
  /** Assigned dates walked (contiguous from tomorrow). */
  scanned: number;
  /** Dates whose stored size already matches `sizeForDate`. */
  alreadyCorrect: number;
  /** Reassignments by target size, e.g. { '14': 12 }. */
  reassignedBySize: Record<string, number>;
  /** Wrong-size dates left alone because they are published (AE5). */
  skippedPublished: string[];
  /**
   * Wrong-size dates inside the publish horizon (today..today+6), left
   * alone regardless of publishedAt: publish uploads the S3 file BEFORE
   * stamping publishedAt, so a crashed publish run can leave a date
   * effectively published (immutable file at the CDN) with no stamp.
   */
  skippedHorizon: string[];
  /** Wrong-size dates whose target size's pool is exhausted. */
  shortages: string[];
}

const MAX_LOOKAHEAD_DAYS = 4000;

export async function runReassignCalendar(
  deps: PipelineDeps,
  opts: ReassignOpts,
): Promise<ReassignReport> {
  const dryRun = opts.dryRun === true;
  const tag = dryRun ? '[dry-run] ' : '';
  const index = await getPoolIndex(deps);
  const report: ReassignReport = {
    scanned: 0,
    alreadyCorrect: 0,
    reassignedBySize: {},
    skippedPublished: [],
    skippedHorizon: [],
    shortages: [],
  };
  // First date safely beyond the publish horizon (see skippedHorizon).
  const horizonEnd = addDaysISO(opts.today, HORIZON_DAYS);
  const assignedAt = new Date().toISOString();
  // Signatures consumed in this run (in dry-run: would-be consumed, so the
  // simulated picks match what a real run would take).
  const consumed = new Set<string>();

  for (let i = 1; i <= MAX_LOOKAHEAD_DAYS; i++) {
    const date = addDaysISO(opts.today, i);
    const day = await getDayItem(deps, date);
    if (day === undefined) break; // end of the contiguous calendar
    report.scanned++;

    const size = sizeForDate(date);
    if (day.level.size.rows === size) {
      report.alreadyCorrect++;
      continue;
    }
    if (date < horizonEnd) {
      // Inside the publish horizon the S3 file may already exist even
      // when publishedAt is absent (publish crashed between upload and
      // stamp) — never rewrite what the CDN may already serve.
      report.skippedHorizon.push(date);
      deps.log(
        `${tag}VIOLATION: ${date} is inside the publish horizon at ${day.level.size.rows}x` +
          `${day.level.size.cols} but should be ${size}x${size} — left untouched`,
      );
      continue;
    }
    if (day.publishedAt !== undefined) {
      report.skippedPublished.push(date);
      deps.log(
        `${tag}VIOLATION: ${date} is published at ${day.level.size.rows}x` +
          `${day.level.size.cols} but should be ${size}x${size} — left untouched`,
      );
      continue;
    }

    // Pick the easiest unscheduled board in the target size's pool
    // (the pool index's insertion order, same as assign-calendar).
    const bucket = bucketForSize(size, size);
    const candidates = index.buckets[String(bucket)] ?? [];
    let reassigned = false;
    // Set when a mid-run race put the date off-limits (published): not a
    // reassignment, but not a shortage either.
    let abandoned = false;
    for (const signature of candidates) {
      if (consumed.has(signature)) continue;
      const key = poolKey(bucket, signature);
      const pool = await getPoolItem(deps, key);
      if (pool === undefined || pool.scheduled !== undefined) continue;

      if (!dryRun) {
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
                  // The signature guard pins the day item to the exact board
                  // this run read: a concurrent writer (a second reassign
                  // run, or recalibrate via the CLI) that swapped the board
                  // in between cancels the transaction instead of being
                  // silently clobbered.
                  Put: {
                    TableName: deps.tableName,
                    Item: dayItem as unknown as Record<string, unknown>,
                    ConditionExpression: 'attribute_not_exists(publishedAt) AND #sig = :oldSig',
                    ExpressionAttributeNames: { '#sig': 'signature' },
                    ExpressionAttributeValues: { ':oldSig': day.signature },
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
                {
                  // Freeing the displaced board is guarded on it still being
                  // scheduled to THIS date, so a raced REMOVE can never
                  // unschedule a board another date now legitimately holds.
                  Update: {
                    TableName: deps.tableName,
                    Key: { date: poolKey(day.bucket, day.signature) },
                    UpdateExpression: 'REMOVE #s',
                    ConditionExpression: '#s = :d',
                    ExpressionAttributeNames: { '#s': 'scheduled' },
                    ExpressionAttributeValues: { ':d': date },
                  },
                },
              ],
            }),
          );
        } catch (err) {
          if (isConditionFailure(err)) {
            // Raced: the date published, was corrected by a concurrent
            // run, or this board got taken. Re-check the date.
            const now = await getDayItem(deps, date);
            if (now?.publishedAt !== undefined) {
              report.skippedPublished.push(date);
              abandoned = true;
              break;
            }
            if (now !== undefined && now.level.size.rows === size) {
              report.alreadyCorrect++;
              abandoned = true;
              break;
            }
            continue;
          }
          throw err;
        }
      }
      // Shared bookkeeping for dry-run and real writes — one path, so the
      // dry-run counts can never drift from what a real run reports.
      consumed.add(signature);
      report.reassignedBySize[String(size)] = (report.reassignedBySize[String(size)] ?? 0) + 1;
      reassigned = true;
      break;
    }
    if (!reassigned && !abandoned) {
      report.shortages.push(date);
      deps.log(
        `${tag}SHORTAGE: no unscheduled ${size}x${size} puzzle left (bucket ${bucket}) for ${date}`,
      );
    }
  }

  const bySize = Object.entries(report.reassignedBySize)
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([size, count]) => `${size}x${size}=${count}`)
    .join(' ');
  deps.log(
    `${tag}reassign-calendar: scanned=${report.scanned} alreadyCorrect=${report.alreadyCorrect} ` +
      `reassigned{${bySize}} skippedPublished=${report.skippedPublished.length}` +
      `${report.skippedPublished.length > 0 ? ` [${report.skippedPublished.join(', ')}]` : ''} ` +
      `skippedHorizon=${report.skippedHorizon.length}` +
      `${report.skippedHorizon.length > 0 ? ` [${report.skippedHorizon.join(', ')}]` : ''} ` +
      `shortages=${report.shortages.length}`,
  );
  return report;
}
