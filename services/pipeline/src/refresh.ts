/**
 * `refresh-calendar`: move every unplayed future date off a puzzle built
 * by a superseded generator and onto a current one.
 *
 * The sibling of `reassign-calendar`, sharing its engine
 * (`rewriteCalendar.ts`) and therefore all of its safety properties: the
 * publish-horizon fence, the `publishedAt` fence, the three-leg
 * condition-checked transaction, per-date atomicity, and a dry run whose
 * counts cannot drift from a real run. Only two things differ.
 *
 *   1. A date is wrong when its board's `generatorVersion` is not current
 *      — not when its size is wrong. Size is already correct and stays
 *      correct: the replacement is drawn from the same bucket.
 *   2. A candidate board must itself be current. Without that filter the
 *      command would happily swap one superseded board for another.
 *
 * Displaced boards go back to spare rather than being retired, exactly as
 * reassign leaves them. What stops them being handed straight back out is
 * the matching filter in `assign-calendar`, not a new item state.
 *
 * `--dry-run` is this command's own read-only mode over the REAL clients,
 * the same documented exception reassign carries: a pre-flight gate that
 * reports zeros over an empty in-memory fake manufactures confidence right
 * before a destructive step.
 */
import { GENERATOR_VERSION } from '@mowkoban/game-core/generate';

import { type PipelineDeps } from './deps.js';
import { formatBySize, formatDates, rewriteCalendar } from './rewriteCalendar.js';

export interface RefreshOpts {
  /** The walk starts the day AFTER this date (YYYY-MM-DD, UTC calendar). */
  today: string;
  /** Read-only mode: classify and count, write nothing. */
  dryRun?: boolean;
}

export interface RefreshReport {
  /** Assigned dates walked (contiguous from tomorrow). */
  scanned: number;
  /** Dates already serving a current-generator board. */
  alreadyCurrent: number;
  /** Refreshes by board size, e.g. { '11': 157 }. */
  refreshedBySize: Record<string, number>;
  /** Superseded dates left alone because they are published (AE5). */
  skippedPublished: string[];
  /**
   * Superseded dates inside the publish horizon (today..today+6), left
   * alone regardless of publishedAt: publish uploads the S3 file BEFORE
   * stamping publishedAt, so a crashed publish run can leave a date
   * effectively published (immutable file at the CDN) with no stamp.
   */
  skippedHorizon: string[];
  /** Superseded dates whose bucket has no current-generator spare left. */
  /**
   * Dates left alone because this command did not place their board.
   *
   * Reported rather than merely skipped: a non-empty list is the proof
   * the walk SAW the authored day. Without it, "the board is untouched"
   * is equally true of a walk that stopped before reaching it.
   */
  skippedNotOurs: string[];
  shortages: string[];
}

/** What a day item's stamp says, for log lines. Absent means the original. */
function versionOf(generatorVersion: string | undefined): string {
  return generatorVersion ?? 'v1 (unstamped)';
}

export async function runRefreshCalendar(
  deps: PipelineDeps,
  opts: RefreshOpts,
): Promise<RefreshReport> {
  const dryRun = opts.dryRun === true;
  const tag = dryRun ? '[dry-run] ' : '';
  const report: RefreshReport = {
    scanned: 0,
    alreadyCurrent: 0,
    refreshedBySize: {},
    skippedPublished: [],
    skippedNotOurs: [],
    skippedHorizon: [],
    shortages: [],
  };

  report.scanned = await rewriteCalendar(deps, {
    today: opts.today,
    dryRun,
    needsRewrite: (day) => day.generatorVersion !== GENERATOR_VERSION,
    // Same size, same pool: this command changes which board a date
    // serves, never what size it is.
    targetBucket: (day) => day.bucket,
    isEligible: (pool) => pool.generatorVersion === GENERATOR_VERSION,
    describeMismatch: (day) =>
      `on a ${versionOf(day.generatorVersion)} board but should be ${GENERATOR_VERSION}`,
    candidateNoun: `unscheduled ${GENERATOR_VERSION}`,
    onEvent: (event) => {
      switch (event.outcome) {
        case 'alreadyCorrect':
          report.alreadyCurrent++;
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
          report.refreshedBySize[String(size)] = (report.refreshedBySize[String(size)] ?? 0) + 1;
          break;
        }
        case 'shortage':
          report.shortages.push(event.date);
          break;
      }
    },
  });

  deps.log(
    `${tag}refresh-calendar: scanned=${report.scanned} alreadyCurrent=${report.alreadyCurrent} ` +
      `refreshed{${formatBySize(report.refreshedBySize)}} ` +
      `skippedPublished=${report.skippedPublished.length}${formatDates(report.skippedPublished)} ` +
      `skippedHorizon=${report.skippedHorizon.length}${formatDates(report.skippedHorizon)} ` +
      `shortages=${report.shortages.length}`,
  );
  return report;
}
