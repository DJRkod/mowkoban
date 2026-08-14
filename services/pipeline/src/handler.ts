/**
 * Lambda entry point for U6's daily schedule: publish the rolling 7-day
 * horizon, then verify it — throwing (so the invocation fails and the
 * publish-failure alarm fires) when any horizon date is missing from S3.
 *
 * Environment: BANK_TABLE (default mowkoban-bank), PUZZLES_BUCKET
 * (default mowkoban-puzzles).
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';

import type { PipelineDeps } from './deps.js';
import { isoDateUTC } from './layout.js';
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

/** Publish-then-verify, as one schedulable unit. */
export async function publishAndVerify(
  deps: PipelineDeps,
  today: string,
): Promise<{ publish: PublishReport; verify: VerifyReport }> {
  const publish = await runPublish(deps, { today });
  const verify = await runVerify(deps, { today });
  if (verify.gaps.length > 0) {
    throw new Error(`publish horizon has gaps: ${verify.gaps.join(', ')}`);
  }
  return { publish, verify };
}

export async function handler(_event: unknown): Promise<{ published: string[]; verified: string[] }> {
  const deps = realDeps();
  const { publish, verify } = await publishAndVerify(deps, isoDateUTC(new Date()));
  return { published: publish.published, verified: verify.present };
}
