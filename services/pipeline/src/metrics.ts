/**
 * CloudWatch depth metrics, published by the daily Lambda after
 * publish-then-verify. Two series in the `Mowkoban` namespace:
 *   - BankFutureDays (no dimensions): contiguous assigned days from today —
 *     the series BankDepthAlarm (KTD13) watches. Until this existed the
 *     alarm's metric never arrived and missing-data=BREACHING would have
 *     false-fired.
 *   - PoolSpareLevels, dimension Weekday '0'..'6' (Monday=0): unscheduled
 *     pool puzzles per weekday — the per-size reservoir the PoolSpare
 *     alarms watch (each weekday serves one fixed board size).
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

const WEEKDAY_NAMES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

/** Human-readable low-reservoir notice, or undefined when nothing is low.
 * Reads like a status email, not a metrics dump: which sizes are short, the
 * exact counts, and the one command that refills every pool. */
export function composeReservoirNotice(report: DepthReport): string | undefined {
  const lines: string[] = [];
  for (let weekday = 0; weekday < 7; weekday++) {
    const count = report.poolCounts[weekday] ?? 0;
    if (count <= POOL_SPARE_THRESHOLD) {
      const size = weekday + 6;
      lines.push(
        `- Only ${count} new ${size}x${size} (${WEEKDAY_NAMES[weekday]}) ` +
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
    `Current spares (Mon..Sun): [${report.poolCounts.join(', ')}]; ` +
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
        ...report.poolCounts.map((count, weekday) => ({
          MetricName: 'PoolSpareLevels',
          Dimensions: [{ Name: 'Weekday', Value: String(weekday) }],
          Value: count,
          Unit: 'Count' as const,
        })),
      ],
    }),
  );
}
