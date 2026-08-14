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
import { ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { PutCommand } from '@aws-sdk/lib-dynamodb';

import { getDayItem } from './bankIo.js';
import { send, type PipelineDeps } from './deps.js';
import { addDaysISO, puzzleObjectKey, type DayItem } from './layout.js';

export const HORIZON_DAYS = 7;
const CACHE_CONTROL = 'public, max-age=31536000, immutable';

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
    // Stamp publishedAt only if still absent — a published item is frozen.
    await send(
      deps.bank,
      new PutCommand({
        TableName: deps.tableName,
        Item: { ...day, publishedAt: new Date().toISOString() },
        ConditionExpression: 'attribute_not_exists(publishedAt)',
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

export async function runVerify(deps: PipelineDeps, opts: PublishOpts): Promise<VerifyReport> {
  const out = await send<{ Contents?: { Key?: string }[] }>(
    deps.s3,
    new ListObjectsV2Command({ Bucket: deps.bucketName, Prefix: 'puzzles/' }),
  );
  const keys = new Set((out.Contents ?? []).map((o) => o.Key));
  const report: VerifyReport = { present: [], gaps: [] };
  for (let i = 0; i < HORIZON_DAYS; i++) {
    const date = addDaysISO(opts.today, i);
    (keys.has(puzzleObjectKey(date)) ? report.present : report.gaps).push(date);
  }
  if (report.gaps.length > 0) deps.log(`verify: GAPS in horizon: ${report.gaps.join(', ')}`);
  else deps.log(`verify: all ${HORIZON_DAYS} horizon dates present in S3`);
  return report;
}
