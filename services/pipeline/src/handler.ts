/**
 * Lambda entry point for U6's daily schedule: publish the rolling 7-day
 * horizon, then verify it — throwing (so the invocation fails and the
 * publish-failure alarm fires) when any horizon date is missing from S3.
 *
 * Environment: BANK_TABLE (default mowkoban-bank), PUZZLES_BUCKET
 * (default mowkoban-puzzles).
 */
import { CloudWatchClient } from '@aws-sdk/client-cloudwatch';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { SNSClient } from '@aws-sdk/client-sns';

import type { CommandSender, PipelineDeps } from './deps.js';
import { runDepthReport, type DepthReport } from './depth.js';
import { isoDateUTC } from './layout.js';
import { composeReservoirNotice, publishDepthMetrics, publishReservoirNotice } from './metrics.js';
import { runPublish, runVerify, type PublishReport, type VerifyReport } from './publish.js';

export function realDeps(): PipelineDeps {
  return {
    bank: DynamoDBDocumentClient.from(new DynamoDBClient({})),
    tableName: process.env['BANK_TABLE'] ?? 'mowkoban-bank',
    s3: new S3Client({}),
    bucketName: process.env['PUZZLES_BUCKET'] ?? 'mowkoban-puzzles',
    log: (line) => console.log(line),
  };
}

/** Threshold mirrored from BankDepthAlarm (KTD13); report-only here. */
const DEPTH_THRESHOLD_DAYS = 180;

/** Publish-then-verify-then-measure, as one schedulable unit. Metrics feed
 * the BankDepth and PoolSpare alarms; a failed publish throws before the
 * metrics, so missing data breaches those alarms too (by design). */
export async function publishAndVerify(
  deps: PipelineDeps,
  today: string,
  cw?: CommandSender,
): Promise<{ publish: PublishReport; verify: VerifyReport; depth: DepthReport }> {
  const publish = await runPublish(deps, { today });
  const verify = await runVerify(deps, { today });
  if (verify.gaps.length > 0) {
    throw new Error(`publish horizon has gaps: ${verify.gaps.join(', ')}`);
  }
  const depth = await runDepthReport(deps, { today, thresholdDays: DEPTH_THRESHOLD_DAYS });
  if (cw) await publishDepthMetrics(cw, depth);
  return { publish, verify, depth };
}

/** Human-readable low-reservoir email (ops-only), alongside the metric-driven
 * alarms: the alarms are the can't-miss safety net (they also fire on a dead
 * job via missing data); this notice is the friendly version with exact
 * counts and the refill command. No notice when nothing is low. */
export async function notifyIfLow(
  sns: CommandSender,
  topicArn: string | undefined,
  depth: DepthReport,
  log: (line: string) => void,
): Promise<void> {
  const notice = composeReservoirNotice(depth);
  if (notice === undefined) return;
  if (!topicArn) {
    log('reservoir low but ALARM_TOPIC_ARN unset; alarms remain the only notification');
    return;
  }
  await publishReservoirNotice(sns, topicArn, notice);
}

export async function handler(_event: unknown): Promise<{ published: string[]; verified: string[]; futureDays: number; poolCounts: number[] }> {
  const deps = realDeps();
  const cw = new CloudWatchClient({});
  const { publish, verify, depth } = await publishAndVerify(deps, isoDateUTC(new Date()), cw);
  await notifyIfLow(new SNSClient({}), process.env['ALARM_TOPIC_ARN'], depth, deps.log);
  return {
    published: publish.published,
    verified: verify.present,
    futureDays: depth.futureDays,
    poolCounts: depth.poolCounts,
  };
}
