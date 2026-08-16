import { Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import type * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as events from "aws-cdk-lib/aws-events";
import * as eventTargets from "aws-cdk-lib/aws-events-targets";
import * as lambda from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import * as logs from "aws-cdk-lib/aws-logs";
import type * as s3 from "aws-cdk-lib/aws-s3";
import type { Construct } from "constructs";
import path from "node:path";
import { makeStubFunction, packageDir } from "./stub-fn";

export interface JobsStackProps extends StackProps {
  /** Bank table the publish job reads and stamps `publishedAt` on. */
  readonly bankTable: dynamodb.ITable;
  /** Puzzles bucket the publish job uploads puzzles/YYYY-MM-DD.json into. */
  readonly puzzlesBucket: s3.IBucket;
}

/**
 * EventBridge-scheduled pipeline jobs — the real daily publish-then-verify
 * Lambda (services/pipeline handler, bundled at synth) plus the deliberately
 * still-stubbed weekly recalibrate (U16) — and the operational alarms: bank
 * depth (KTD13), publish failure, and estimated-charges billing anomaly.
 */
export class JobsStack extends Stack {
  constructor(scope: Construct, id: string, props: JobsStackProps) {
    super(scope, id, props);

    const makeJobFn = (name: string) =>
      makeStubFunction(this, `${name}Fn`, {
        memorySize: 512,
        timeout: Duration.minutes(5),
        logsId: `${name}Logs`,
      });

    // Daily publish-then-verify (KTD6): runs well before the next date's gate
    // opens (a date D becomes fetchable at D-1 09:00 UTC), keeping the rolling
    // 7-day horizon of puzzles/YYYY-MM-DD.json files topped up. Bundled from
    // the pipeline's Lambda handler entry (stack code never imports workspace
    // TS — esbuild bundles it at synth).
    const publishLogs = new logs.LogGroup(this, "PublishLogs", {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const publishFn = new NodejsFunction(this, "PublishFn", {
      entry: path.join(
        packageDir(import.meta.url),
        "..",
        "..",
        "services",
        "pipeline",
        "src",
        "handler.ts",
      ),
      handler: "handler",
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 512,
      timeout: Duration.minutes(5),
      logGroup: publishLogs,
      bundling: {
        forceDockerBundling: false,
        minify: true,
        sourceMap: true,
      },
      environment: {
        BANK_TABLE: props.bankTable.tableName,
        PUZZLES_BUCKET: props.puzzlesBucket.bucketName,
      },
    });
    // publish reads the horizon's day items and conditionally stamps
    // publishedAt; verify HeadObjects the uploaded keys (s3:GetObject).
    props.bankTable.grantReadWriteData(publishFn);
    props.puzzlesBucket.grantReadWrite(publishFn);
    new events.Rule(this, "DailyPublish", {
      schedule: events.Schedule.cron({ minute: "0", hour: "3" }),
      targets: [new eventTargets.LambdaFunction(publishFn)],
      description: "Daily publish-then-verify of the puzzle horizon",
    });

    // Weekly recalibration (KTD9) — placeholder until U16.
    const recalibrateFn = makeJobFn("Recalibrate");
    new events.Rule(this, "WeeklyRecalibrate", {
      schedule: events.Schedule.cron({
        minute: "0",
        hour: "4",
        weekDay: "MON",
      }),
      targets: [new eventTargets.LambdaFunction(recalibrateFn)],
      description: "Weekly difficulty recalibration",
    });

    // KTD13: alarm when fewer than 180 validated future days remain. The
    // pipeline publishes this custom metric daily; a missed publish means
    // missing data, which must also alarm.
    new cloudwatch.Alarm(this, "BankDepthAlarm", {
      metric: new cloudwatch.Metric({
        namespace: "Mowkoban",
        metricName: "BankFutureDays",
        statistic: "Minimum",
        period: Duration.hours(24),
      }),
      threshold: 180,
      comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.BREACHING,
      alarmDescription: "Fewer than 180 future puzzle days remain (KTD13)",
    });

    // Publish-failure alarm on the publish Lambda's errors metric.
    new cloudwatch.Alarm(this, "PublishFailureAlarm", {
      metric: publishFn.metricErrors({ period: Duration.hours(24) }),
      threshold: 1,
      comparisonOperator:
        cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: "Daily puzzle publish job failed",
    });

    // Billing anomaly alarm on estimated charges (free-identity-abuse /
    // cost-DoS risk entry). AWS/Billing metrics live in us-east-1 and require
    // "Receive Billing Alerts" enabled on the account.
    new cloudwatch.Alarm(this, "BillingAlarm", {
      metric: new cloudwatch.Metric({
        namespace: "AWS/Billing",
        metricName: "EstimatedCharges",
        dimensionsMap: { Currency: "USD" },
        statistic: "Maximum",
        period: Duration.hours(6),
        region: "us-east-1",
      }),
      threshold: 25,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: "Estimated AWS charges exceeded the expected ceiling",
    });
  }
}
