import { Duration, RemovalPolicy } from "aws-cdk-lib";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import type { Construct } from "constructs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Directory of the module at `importMetaUrl` (the ESM __dirname shim). */
export function packageDir(importMetaUrl: string): string {
  return path.dirname(fileURLToPath(importMetaUrl));
}

export interface StubFunctionProps {
  memorySize: number;
  timeout: Duration;
  /** LogGroup construct id; defaults to `${id}Logs`. */
  logsId?: string;
}

/**
 * Placeholder Node.js 22 arm64 Lambda backed by a 30-day-retention log group
 * (log-hygiene risk entry). Real service code replaces the stub asset later.
 */
export function makeStubFunction(
  scope: Construct,
  id: string,
  props: StubFunctionProps,
): lambda.Function {
  const logGroup = new logs.LogGroup(scope, props.logsId ?? `${id}Logs`, {
    retention: logs.RetentionDays.ONE_MONTH,
    removalPolicy: RemovalPolicy.DESTROY,
  });
  return new lambda.Function(scope, id, {
    runtime: lambda.Runtime.NODEJS_22_X,
    architecture: lambda.Architecture.ARM_64,
    handler: "index.handler",
    code: lambda.Code.fromAsset(
      path.join(packageDir(import.meta.url), "..", "lambda-stub"),
    ),
    memorySize: props.memorySize,
    timeout: props.timeout,
    logGroup,
  });
}
