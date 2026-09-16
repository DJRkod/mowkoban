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
import { bucketForSize, sizeForDate } from '@mowkoban/game-core/difficulty';

import { type PipelineDeps } from './deps.js';
import { formatBySize, formatDates, rewriteCalendar } from './rewriteCalendar.js';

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
  /**
   * Dates left alone because this command did not place their board.
   *
   * Reported rather than merely skipped: a non-empty list is the proof
   * the walk SAW the authored day. Without it, "the board is untouched"
   * is equally true of a walk that stopped before reaching it.
   */
  skippedNotOurs: string[];
  /** Wrong-size dates whose target size's pool is exhausted. */
  shortages: string[];
}

export async function runReassignCalendar(
  deps: PipelineDeps,
  opts: ReassignOpts,
): Promise<ReassignReport> {
  const dryRun = opts.dryRun === true;
  const tag = dryRun ? '[dry-run] ' : '';
  const report: ReassignReport = {
    scanned: 0,
    alreadyCorrect: 0,
    reassignedBySize: {},
    skippedPublished: [],
    skippedNotOurs: [],
    skippedHorizon: [],
    shortages: [],
  };

  report.scanned = await rewriteCalendar(deps, {
    today: opts.today,
    dryRun,
    // A date is wrong when the board it serves is not the size its date
    // rule calls for.
    needsRewrite: (day, date) => day.level.size.rows !== sizeForDate(date),
    targetBucket: (_day, date) => {
      const size = sizeForDate(date);
      return bucketForSize(size, size);
    },
    describeMismatch: (day, date) => {
      const size = sizeForDate(date);
      return `at ${day.level.size.rows}x${day.level.size.cols} but should be ${size}x${size}`;
    },
    candidateNoun: 'unscheduled',
    onEvent: (event) => {
      switch (event.outcome) {
        case 'alreadyCorrect':
          report.alreadyCorrect++;
          break;
        case 'skippedHorizon':
          report.skippedHorizon.push(event.date);
          break;
        case 'skippedPublished':
          report.skippedPublished.push(event.date);
          break;
        case 'skippedNotOurs':
          report.skippedNotOurs.push(event.date);
          break;
        case 'rewritten': {
          const size = event.bucket + 6;
          report.reassignedBySize[String(size)] = (report.reassignedBySize[String(size)] ?? 0) + 1;
          break;
        }
        case 'shortage':
          report.shortages.push(event.date);
          break;
      }
    },
  });

  deps.log(
    `${tag}reassign-calendar: scanned=${report.scanned} alreadyCorrect=${report.alreadyCorrect} ` +
      `reassigned{${formatBySize(report.reassignedBySize)}} ` +
      `skippedPublished=${report.skippedPublished.length}${formatDates(report.skippedPublished)} ` +
      `skippedHorizon=${report.skippedHorizon.length}${formatDates(report.skippedHorizon)} ` +
      `shortages=${report.shortages.length}`,
  );
  return report;
}
