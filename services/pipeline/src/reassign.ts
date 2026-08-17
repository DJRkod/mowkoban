/**
 * `reassign-calendar` (KTD4): bring every unpublished assigned future
 * date to its correct board size and free the replaced boards. Walks the
 * contiguous assigned calendar from tomorrow (depth-report's walk shape)
 * and, for each day item whose stored size differs from `sizeForDate`,
 * issues ONE TransactWriteItems with three condition-checked legs:
 *
 *   1. Put the rewritten day item   — condition `attribute_not_exists(publishedAt)`
 *   2. Update the new pool item     — SET scheduled = :date,
 *                                     condition `attribute_not_exists(scheduled)`
 *   3. Update the OLD pool item     — REMOVE scheduled (back to spare inventory)
 *
 * so a published date is never touched (AE5), a board never lands on two
 * dates, and each date flips all-or-nothing; reruns are no-ops. With
 * `dryRun` the same walk and classification run READ-ONLY over the same
 * injected clients — zero writes — so the pre-flight gate inspects the
 * real table, not a fake.
 */
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { bucketForSize, sizeForDate } from '@mowkoban/game-core/difficulty';

import { getDayItem, getPoolIndex, getPoolItem, isConditionFailure } from './bankIo.js';
import { send, type PipelineDeps } from './deps.js';
import { addDaysISO, pickBankRecordFields, poolKey, type DayItem } from './layout.js';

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
    shortages: [],
  };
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

      if (dryRun) {
        consumed.add(signature);
        report.reassignedBySize[String(size)] = (report.reassignedBySize[String(size)] ?? 0) + 1;
        reassigned = true;
        break;
      }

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
                  ConditionExpression: 'attribute_not_exists(publishedAt)',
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
                Update: {
                  TableName: deps.tableName,
                  Key: { date: poolKey(day.bucket, day.signature) },
                  UpdateExpression: 'REMOVE #s',
                  ExpressionAttributeNames: { '#s': 'scheduled' },
                },
              },
            ],
          }),
        );
      } catch (err) {
        if (isConditionFailure(err)) {
          // Raced: the date published, or this board got taken.
          // Re-check the date; if it is now off-limits, move on.
          const now = await getDayItem(deps, date);
          if (now?.publishedAt !== undefined) {
            report.skippedPublished.push(date);
            abandoned = true;
            break;
          }
          continue;
        }
        throw err;
      }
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
      `shortages=${report.shortages.length}`,
  );
  return report;
}
