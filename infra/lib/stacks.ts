import type { App } from "aws-cdk-lib";
import type * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import type * as s3 from "aws-cdk-lib/aws-s3";
import { ApiStack } from "./api-stack";
import { DataStack } from "./data-stack";
import { EdgeStack } from "./edge-stack";
import { JobsStack } from "./jobs-stack";

/**
 * Builds the four Mowkoban stacks on the given app.
 *
 * Context flag `domainEnabled` (default false): when true, the edge stack also
 * performs the Route 53 hosted-zone lookup, creates the DNS-validated ACM
 * certificate, attaches mowkoban.com to the distribution, and creates alias
 * records. This requires AWS credentials and env-bound stacks in us-east-1
 * (ACM for CloudFront must live there); the default keeps `cdk synth` fully
 * offline. Enable with:
 *   cdk synth --context domainEnabled=true
 */
export function buildStacks(app: App) {
  const rawFlag = app.node.tryGetContext("domainEnabled");
  const domainEnabled = rawFlag === true || rawFlag === "true";
  const account = process.env.CDK_DEFAULT_ACCOUNT;
  const envProps =
    domainEnabled && account
      ? { env: { account, region: "us-east-1" } }
      : {};

  const data = new DataStack(app, "MowkobanData", { ...envProps });
  const api = new ApiStack(app, "MowkobanApi", {
    ...envProps,
    // The `as ITable`/`as IBucket` assertions below work around an
    // aws-cdk-lib typing quirk under exactOptionalPropertyTypes (see the
    // same pattern in edge-stack.ts).
    tables: {
      users: data.users as dynamodb.ITable,
      sessions: data.sessions as dynamodb.ITable,
      results: data.results as dynamodb.ITable,
      attempts: data.attempts as dynamodb.ITable,
      friends: data.friends as dynamodb.ITable,
      bank: data.bank as dynamodb.ITable,
      counters: data.counters as dynamodb.ITable,
    },
  });
  const edge = new EdgeStack(app, "MowkobanEdge", {
    ...envProps,
    apiEndpoint: api.httpApi.apiEndpoint,
    domainEnabled,
  });
  const jobs = new JobsStack(app, "MowkobanJobs", {
    ...envProps,
    bankTable: data.bank as dynamodb.ITable,
    puzzlesBucket: edge.puzzlesBucket as s3.IBucket,
    apiLogGroup: api.apiLogGroup,
  });

  return { data, api, edge, jobs };
}
