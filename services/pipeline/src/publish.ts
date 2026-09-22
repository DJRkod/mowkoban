/**
 * `publish`: maintain the rolling 7-day horizon (KTD6). For each of the
 * next 7 UTC dates, read the assigned bank record, strip it to the client
 * payload { size, grid, start, fences } — structurally asserted to carry
 * NO solution, optimal count, metrics, or score — upload it to
 * `puzzles/YYYY-MM-DD.json` (immutable Cache-Control), and stamp
 * `publishedAt` on the bank item with `attribute_not_exists(publishedAt)`
 * so a published item is never re-published or mutated.
 *
 * `verify`: confirm all 7 dates exist in S3; callers exit nonzero on gaps.
 */
import { HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';

import { getDayItem } from './bankIo.js';
import { send, type PipelineDeps } from './deps.js';
import { addDaysISO, puzzleObjectKey, type DayItem } from './layout.js';

export const HORIZON_DAYS = 7;
/** Exported so a replacement upload cannot restate the header and drift
 * from the one publish actually sets. */
export const CACHE_CONTROL = 'public, max-age=31536000, immutable';

const FORBIDDEN_KEYS = ['solution', 'optimalMoves', 'moves', 'metrics', 'score'] as const;
const CLIENT_KEYS = ['size', 'grid', 'start', 'fences'] as const;

/** Strip a bank record to the client payload; throws if anything leaks. */
export function clientPayload(day: DayItem): string {
  const payload = {
    size: day.level.size,
    grid: day.level.grid,
    start: day.level.start,
    fences: day.level.fences,
  };
  // Structural assertion (R29): exactly the four client keys, none of the
  // server-only keys anywhere in the serialized bytes.
  const keys = Object.keys(payload);
  if (keys.length !== CLIENT_KEYS.length || CLIENT_KEYS.some((k) => !keys.includes(k))) {
    throw new Error(`client payload for ${day.date} has unexpected keys: ${keys.join(', ')}`);
  }
  const body = JSON.stringify(payload);
  for (const forbidden of FORBIDDEN_KEYS) {
    if (body.includes(`"${forbidden}"`)) {
      throw new Error(`client payload for ${day.date} leaks "${forbidden}"`);
    }
  }
  return body;
}

export interface PublishOpts {
  /** The first date of the horizon (YYYY-MM-DD, UTC). */
  today: string;
}

export interface PublishReport {
  published: string[];
  /** Dates already carrying publishedAt: not uploaded, not touched. */
  skipped: string[];
  /** Horizon dates with no assigned bank record. */
  missing: string[];
}

export async function runPublish(deps: PipelineDeps, opts: PublishOpts): Promise<PublishReport> {
  const report: PublishReport = { published: [], skipped: [], missing: [] };
  for (let i = 0; i < HORIZON_DAYS; i++) {
    const date = addDaysISO(opts.today, i);
    const day = await getDayItem(deps, date);
    if (day === undefined) {
      report.missing.push(date);
      deps.log(`MISSING: no bank record assigned for ${date}`);
      continue;
    }
    if (day.publishedAt !== undefined) {
      report.skipped.push(date);
      continue;
    }
    const body = clientPayload(day);
    await send(
      deps.s3,
      new PutObjectCommand({
        Bucket: deps.bucketName,
        Key: puzzleObjectKey(date),
        Body: body,
        ContentType: 'application/json',
        CacheControl: CACHE_CONTROL,
      }),
    );
    /* Stamp publishedAt only if still absent — a published item is frozen.
     *
     * An UPDATE, not a Put of `{ ...day, publishedAt }`. The Put wrote back
     * the whole snapshot read at the top of this iteration, so anything that
     * changed the row in between — between the read and this write — was
     * silently reverted, and because the condition only asks about
     * `publishedAt` it still held, so there was no failure to react to.
     *
     * Nothing had ever MUTATED a day item inside the publish horizon, which
     * is why this never lost anything. The rewrite engine fences the horizon
     * off deliberately; `assign` writes in there but only ever creates.
     * `recalibrate` is the exception that proves the rule — it walks
     * unpublished days from today+1 and Puts whole items under this same
     * condition, and is held out only by never having run (issue #51). So
     * this had to change in the same unit that introduced the first writer
     * which can actually race it. */
    await send(
      deps.bank,
      new UpdateCommand({
        TableName: deps.tableName,
        Key: { date },
        UpdateExpression: 'SET #p = :at',
        ConditionExpression: 'attribute_not_exists(#p)',
        ExpressionAttributeNames: { '#p': 'publishedAt' },
        ExpressionAttributeValues: { ':at': new Date().toISOString() },
      }),
    );
    report.published.push(date);
  }
  deps.log(
    `publish: published=[${report.published.join(', ')}] skipped=${report.skipped.length} ` +
      `missing=${report.missing.length}`,
  );
  return report;
}

export interface VerifyReport {
  present: string[];
  gaps: string[];
}

/** True when `err` is S3's HeadObject miss (NotFound / 404). */
function isNoSuchKey(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } } | null;
  return e?.name === 'NotFound' || e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404;
}

export async function runVerify(deps: PipelineDeps, opts: PublishOpts): Promise<VerifyReport> {
  const report: VerifyReport = { present: [], gaps: [] };
  // O(7) per-key existence checks. Listing the whole puzzles/ prefix would
  // be capped at 1000 keys per page — after ~3 years of daily objects the
  // horizon keys fall past the first page and would read as false gaps.
  for (let i = 0; i < HORIZON_DAYS; i++) {
    const date = addDaysISO(opts.today, i);
    let present = true;
    try {
      await send(
        deps.s3,
        new HeadObjectCommand({ Bucket: deps.bucketName, Key: puzzleObjectKey(date) }),
      );
    } catch (err) {
      if (!isNoSuchKey(err)) throw err;
      present = false;
    }
    (present ? report.present : report.gaps).push(date);
  }
  if (report.gaps.length > 0) deps.log(`verify: GAPS in horizon: ${report.gaps.join(', ')}`);
  else deps.log(`verify: all ${HORIZON_DAYS} horizon dates present in S3`);
  return report;
}
