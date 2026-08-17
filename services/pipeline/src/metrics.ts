/**
 * CloudWatch depth metrics, published by the daily Lambda after
 * publish-then-verify. Two series in the `Mowkoban` namespace:
 *   - BankFutureDays (no dimensions): contiguous assigned days from today —
 *     the series BankDepthAlarm (KTD13) watches. Until this existed the
 *     alarm's metric never arrived and missing-data=BREACHING would have
 *     false-fired.
 *   - PoolSpareLevels, dimension Weekday '0'..'10' (Monday=0): unscheduled
 *     pool puzzles per size bucket — the per-size reservoir the PoolSpare
 *     alarms watch. Buckets 0..6 are the weekday sizes 6x6..12x12; buckets
 *     7..10 are the extra monthly-Sunday sizes 13x13..16x16.
 */
import { PutMetricDataCommand } from '@aws-sdk/client-cloudwatch';
import { PublishCommand } from '@aws-sdk/client-sns';

import { send, type CommandSender } from './deps.js';
import type { DepthReport } from './depth.js';

export const METRIC_NAMESPACE = 'Mowkoban';

/** Mirrored by the PoolSpareAlarm threshold in infra/lib/jobs-stack.ts
 * (config-time CDK cannot import this source-only workspace module). */
export const POOL_SPARE_THRESHOLD = 10;

/** Mirrored by BankDepthAlarm (KTD13). */
export const FUTURE_DAYS_THRESHOLD = 180;

/** Per-bucket labels for notice text: buckets 0..5 are the fixed weekdays;
 * buckets 6..10 are the Sunday sizes, drawn by month ordinal (KTD5), so the
 * label names the size and which Sundays consume it — never a bogus weekday
 * derivation. */
const BUCKET_CONTEXT = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'first Sundays',
  'second Sundays',
  'third Sundays',
  'fourth Sundays',
  'fifth Sundays',
];

/** Human-readable low-reservoir notice, or undefined when nothing is low.
 * Reads like a status email, not a metrics dump: which sizes are short, the
 * exact counts, and the one command that refills every pool. */
export function composeReservoirNotice(report: DepthReport): string | undefined {
  const lines: string[] = [];
  for (let bucket = 0; bucket < BUCKET_CONTEXT.length; bucket++) {
    const count = report.poolCounts[bucket] ?? 0;
    // KTD6: the threshold stays 10 for every bucket — Sunday sizes are
    // consumed ~12x/year each, so 10 spares is over a year of headroom.
    if (count <= POOL_SPARE_THRESHOLD) {
      const size = bucket + 6;
      lines.push(
        `- Only ${count} new ${size}x${size} (${BUCKET_CONTEXT[bucket]}) ` +
          `puzzle${count === 1 ? '' : 's'} remain${count === 1 ? 's' : ''} in the pool.`,
      );
    }
  }
  if (report.futureDays < FUTURE_DAYS_THRESHOLD) {
    lines.push(
      `- Only ${report.futureDays} future day${report.futureDays === 1 ? '' : 's'} ` +
        `of the puzzle calendar remain assigned (threshold ${FUTURE_DAYS_THRESHOLD}).`,
    );
  }
  if (lines.length === 0) return undefined;
  return (
    'Mowkoban level reservoir is running low:\n\n' +
    lines.join('\n') +
    '\n\nTo refill every pool, run from the repo:\n' +
    '  pnpm --filter @mowkoban/pipeline run generate\n' +
    'then, if the calendar also needs extending:\n' +
    '  pnpm --filter @mowkoban/pipeline exec tsx src/cli.ts assign-calendar --years 1\n\n' +
    `Current spares (6x6..16x16): [${report.poolCounts.join(', ')}]; ` +
    `assigned future days: ${report.futureDays}.`
  );
}

/** Email the notice through the operations SNS topic. */
export async function publishReservoirNotice(
  sns: CommandSender,
  topicArn: string,
  message: string,
): Promise<void> {
  await send(
    sns,
    new PublishCommand({
      TopicArn: topicArn,
      Subject: 'Mowkoban: level reservoir low',
      Message: message,
    }),
  );
}

export async function publishDepthMetrics(
  cw: CommandSender,
  report: DepthReport,
): Promise<void> {
  await send(
    cw,
    new PutMetricDataCommand({
      Namespace: METRIC_NAMESPACE,
      MetricData: [
        { MetricName: 'BankFutureDays', Value: report.futureDays, Unit: 'Count' },
        // The dimension key deliberately stays `Weekday` for metric-history
        // continuity — renaming it (e.g. to `Bucket`) would orphan the
        // recorded history for buckets 0..6. Values 7..10 are size buckets
        // (Sunday sizes 13x13..16x16), not weekdays.
        ...report.poolCounts.map((count, bucket) => ({
          MetricName: 'PoolSpareLevels',
          Dimensions: [{ Name: 'Weekday', Value: String(bucket) }],
          Value: count,
          Unit: 'Count' as const,
        })),
      ],
    }),
  );
}
