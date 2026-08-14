import type { App } from "aws-cdk-lib";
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
  const api = new ApiStack(app, "MowkobanApi", { ...envProps });
  const edge = new EdgeStack(app, "MowkobanEdge", {
    ...envProps,
    apiEndpoint: api.httpApi.apiEndpoint,
    domainEnabled,
  });
  const jobs = new JobsStack(app, "MowkobanJobs", { ...envProps });

  return { data, api, edge, jobs };
}
