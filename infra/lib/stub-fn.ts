import { Duration, RemovalPolicy } from "aws-cdk-lib";
import * as lambda from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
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
  return new lambda.Function(scope, id, {
    runtime: lambda.Runtime.NODEJS_22_X,
    architecture: lambda.Architecture.ARM_64,
    handler: "index.handler",
    code: lambda.Code.fromAsset(
      path.join(packageDir(import.meta.url), "..", "lambda-stub"),
    ),
    memorySize: props.memorySize,
    timeout: props.timeout,
    logGroup: makeLogGroup(scope, props.logsId ?? `${id}Logs`),
  });
}

/** 30-day-retention DESTROY log group — the shape every function here uses. */
function makeLogGroup(scope: Construct, id: string): logs.LogGroup {
  return new logs.LogGroup(scope, id, {
    retention: logs.RetentionDays.ONE_MONTH,
    removalPolicy: RemovalPolicy.DESTROY,
  });
}

export interface RealFunctionProps {
  /** Absolute path to the TS entry file esbuild bundles at synth. */
  entry: string;
  memorySize: number;
  timeout: Duration;
  environment: Record<string, string>;
}

/**
 * Real Node.js 22 arm64 Lambda bundled from workspace TS at synth time
 * (esbuild locally, no Docker — it resolves source-only workspace packages
 * straight from their TS entry files), with the same 30-day-retention log
 * group as the stubs.
 */
export function makeNodejsFunction(
  scope: Construct,
  id: string,
  props: RealFunctionProps,
): NodejsFunction {
  return new NodejsFunction(scope, id, {
    entry: props.entry,
    handler: "handler",
    runtime: lambda.Runtime.NODEJS_22_X,
    architecture: lambda.Architecture.ARM_64,
    memorySize: props.memorySize,
    timeout: props.timeout,
    logGroup: makeLogGroup(scope, `${id}Logs`),
    bundling: {
      forceDockerBundling: false,
      minify: true,
      sourceMap: true,
    },
    environment: props.environment,
  });
}
