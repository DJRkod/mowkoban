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

import { send, type CommandSender } from './deps.js';
import type { DepthReport } from './depth.js';

export const METRIC_NAMESPACE = 'Mowkoban';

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
