/**
 * The shared engine behind every command that rewrites already-assigned
 * future dates. Extracted from `reassign-calendar` (KTD4), which remains
 * its first caller; `refresh-calendar` is the second.
 *
 * Two commands, one walk. They differ only in what makes a date wrong and
 * what makes a replacement board eligible — everything that makes the
 * rewrite *safe* is here and shared:
 *
 *   - a bounded contiguous walk from tomorrow, stopping at the first gap
 *   - the publish-horizon fence, checked BEFORE and independently of
 *     `publishedAt` (publish uploads the immutable S3 object first and
 *     stamps second, so a crash in that gap leaves a date effectively
 *     frozen with no stamp)
 *   - ONE TransactWriteItems per date carrying three condition-checked
 *     legs, so each date flips all-or-nothing
 *   - cancellation handling that re-reads and re-classifies rather than
 *     retrying blindly
 *   - a single bookkeeping path shared by dry-run and real writes, so the
 *     counts an operator reviews cannot drift from what a real run does
 *
 * Extracted rather than copied on purpose. Two of the guards below were
 * not found by reassign's own thirteen passing tests — they came from an
 * adversarial review afterwards (see
 * docs/solutions/design-patterns/rerunnable-production-data-resize-pipeline-command.md).
 * A second copy would be free to drift and lose one silently.
 */
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { SizeBucket } from '@mowkoban/game-core/difficulty';

import { getDayItem, getPoolIndex, getPoolItem, isConditionFailure } from './bankIo.js';
import { send, type PipelineDeps } from './deps.js';
import {
  addDaysISO,
  pickBankRecordFields,
  poolKey,
  type DayItem,
  type GeneratedDayItem,
  type PoolItem,
} from './layout.js';
import { ownedByPool } from './ownership.js';
import { HORIZON_DAYS } from './publish.js';

const MAX_LOOKAHEAD_DAYS = 4000;

/** `{ '13': 37, '14': 35 }` -> `13x13=37 14x14=35`, for a command's summary line. */
export function formatBySize(counts: Record<string, number>): string {
  return Object.entries(counts)
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([size, count]) => `${size}x${size}=${count}`)
    .join(' ');
}

/** `[a, b]` -> ` [a, b]` for a summary line, or nothing when empty. */
export function formatDates(dates: string[]): string {
  return dates.length > 0 ? ` [${dates.join(', ')}]` : '';
}

/** What the walk decided about one date. Exactly one per scanned date. */
export type RewriteOutcome =
  | 'alreadyCorrect'
  | 'skippedNotOurs'
  | 'skippedHorizon'
  | 'skippedPublished'
  | 'rewritten'
  | 'shortage';

/**
 * What the walk decided, with the fields that decision can carry.
 *
 * A union rather than one shape with an optional bucket: a board this
 * command did not place has no bucket, and that is not an absence a caller
 * should have to guard against case by case. Switching on `outcome` gives
 * every other arm a `SizeBucket` outright.
 */
export type RewriteEvent =
  | {
      date: string;
      outcome: 'skippedNotOurs';
      /** The day item as read at the start of this date's turn. */
      day: DayItem;
    }
  | {
      date: string;
      outcome: Exclude<RewriteOutcome, 'skippedNotOurs'>;
      /** The day item as read at the start of this date's turn. */
      day: DayItem;
      /** The pool bucket the replacement was drawn from. */
      bucket: SizeBucket;
      /** The board that replaced it; present only when `rewritten`. */
      replacement?: PoolItem;
    };

export interface RewriteSpec {
  /** The walk starts the day AFTER this date (YYYY-MM-DD, UTC calendar). */
  today: string;
  /** Read-only mode: classify and count, write nothing. */
  dryRun?: boolean;
  /** True when this date is serving the wrong board and should be swapped.
   * Only ever called with a day this command placed. */
  needsRewrite(day: GeneratedDayItem, date: string): boolean;
  /** Which pool the replacement must come from. */
  targetBucket(day: GeneratedDayItem, date: string): SizeBucket;
  /** Extra condition on a candidate board, beyond being unscheduled. */
  isEligible?(pool: PoolItem): boolean;
  /**
   * How this date is wrong, as a phrase completing
   * "<date> is published <phrase> - left untouched". Keep it short.
   */
  describeMismatch(day: GeneratedDayItem, date: string): string;
  /** Adjective for the shortage line, e.g. "unscheduled". */
  candidateNoun: string;
  /** Called exactly once per scanned date, on the path shared by dry-run and real runs. */
  onEvent(event: RewriteEvent): void;
}

/**
 * Walk the assigned calendar and rewrite the dates `spec.needsRewrite`
 * selects. Returns the number of dates scanned; everything else is
 * reported through `spec.onEvent`, so each caller owns its own report
 * shape without the engine having to know about it.
 */
export async function rewriteCalendar(deps: PipelineDeps, spec: RewriteSpec): Promise<number> {
  const dryRun = spec.dryRun === true;
  const tag = dryRun ? '[dry-run] ' : '';
  const index = await getPoolIndex(deps);
  // First date safely beyond the publish horizon.
  const horizonEnd = addDaysISO(spec.today, HORIZON_DAYS);
  const assignedAt = new Date().toISOString();
  // Signatures consumed in this run (in dry-run: would-be consumed, so the
  // simulated picks match what a real run would take).
  const consumed = new Set<string>();
  let scanned = 0;

  for (let i = 1; i <= MAX_LOOKAHEAD_DAYS; i++) {
    const date = addDaysISO(spec.today, i);
    const day = await getDayItem(deps, date);
    if (day === undefined) break; // end of the contiguous calendar
    scanned++;

    /* Ownership is asked FIRST, above everything else this loop does.
     *
     * It has to be: `targetBucket` used to run before `needsRewrite`, and an
     * authored day has no bucket to return — so a spec hook could not have
     * carried this question without the engine resolving a bucket for a
     * board that has none. Asking here also means the two commands sharing
     * this engine cannot each forget it separately.
     *
     * The walk CONTINUES past a day it does not own. It breaks on a missing
     * day item (the end of the contiguous calendar), not on a skipped one,
     * so an authored board mid-calendar does not strand every date behind
     * it. */
    if (!ownedByPool(day)) {
      spec.onEvent({ date, outcome: 'skippedNotOurs', day });
      deps.log(`${tag}${date} was placed by hand — left untouched`);
      continue;
    }

    const bucket = spec.targetBucket(day, date);
    if (!spec.needsRewrite(day, date)) {
      spec.onEvent({ date, outcome: 'alreadyCorrect', day, bucket });
      continue;
    }
    if (date < horizonEnd) {
      // Inside the publish horizon the S3 file may already exist even
      // when publishedAt is absent (publish crashed between upload and
      // stamp) - never rewrite what the CDN may already serve.
      spec.onEvent({ date, outcome: 'skippedHorizon', day, bucket });
      deps.log(
        `${tag}VIOLATION: ${date} is inside the publish horizon ${spec.describeMismatch(day, date)} — left untouched`,
      );
      continue;
    }
    if (day.publishedAt !== undefined) {
      spec.onEvent({ date, outcome: 'skippedPublished', day, bucket });
      deps.log(
        `${tag}VIOLATION: ${date} is published ${spec.describeMismatch(day, date)} — left untouched`,
      );
      continue;
    }

    // Pick the easiest eligible unscheduled board in the target pool (the
    // pool index's insertion order, same as assign-calendar).
    const candidates = index.buckets[String(bucket)] ?? [];
    let rewritten = false;
    // Set when a mid-run race put the date off-limits: not a rewrite, but
    // not a shortage either.
    let abandoned = false;
    for (const signature of candidates) {
      if (consumed.has(signature)) continue;
      const key = poolKey(bucket, signature);
      const pool = await getPoolItem(deps, key);
      if (pool === undefined || pool.scheduled !== undefined) continue;
      if (spec.isEligible !== undefined && !spec.isEligible(pool)) continue;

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
                  // this run read: a concurrent writer (a second run of this
                  // command, reassign, or recalibrate via the CLI) that
                  // swapped the board in between cancels the transaction
                  // instead of being silently clobbered.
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
              spec.onEvent({ date, outcome: 'skippedPublished', day, bucket });
              abandoned = true;
              break;
            }
            /* The date may have been claimed by a hand-placed board while
             * this run was mid-flight. Re-asking ownership here rather than
             * only at the top of the turn is what keeps that board safe from
             * a transaction already in progress. */
            if (now !== undefined && !ownedByPool(now)) {
              spec.onEvent({ date, outcome: 'skippedNotOurs', day: now });
              abandoned = true;
              break;
            }
            if (now !== undefined && !spec.needsRewrite(now, date)) {
              spec.onEvent({ date, outcome: 'alreadyCorrect', day: now, bucket });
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
      spec.onEvent({ date, outcome: 'rewritten', day, bucket, replacement: pool });
      rewritten = true;
      break;
    }
    if (!rewritten && !abandoned) {
      const size = bucket + 6;
      spec.onEvent({ date, outcome: 'shortage', day, bucket });
      deps.log(
        `${tag}SHORTAGE: no ${spec.candidateNoun} ${size}x${size} puzzle left (bucket ${bucket}) for ${date}`,
      );
    }
  }

  return scanned;
}
