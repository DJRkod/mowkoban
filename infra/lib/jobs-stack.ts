import { Duration, Stack, type StackProps } from "aws-cdk-lib";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cloudwatchActions from "aws-cdk-lib/aws-cloudwatch-actions";
import type * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as events from "aws-cdk-lib/aws-events";
import * as eventTargets from "aws-cdk-lib/aws-events-targets";
import * as iam from "aws-cdk-lib/aws-iam";
import type * as s3 from "aws-cdk-lib/aws-s3";
import * as sns from "aws-cdk-lib/aws-sns";
import * as snsSubscriptions from "aws-cdk-lib/aws-sns-subscriptions";
import type { Construct } from "constructs";
import path from "node:path";
import { makeNodejsFunction, makeStubFunction, packageDir } from "./stub-fn";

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
    const publishFn = makeNodejsFunction(this, "PublishFn", {
      entry: path.join(
        packageDir(import.meta.url),
        "..",
        "..",
        "services",
        "pipeline",
        "src",
        "handler.ts",
      ),
      memorySize: 512,
      timeout: Duration.minutes(5),
      environment: {
        BANK_TABLE: props.bankTable.tableName,
        PUZZLES_BUCKET: props.puzzlesBucket.bucketName,
        // Set below once the topic exists (addEnvironment avoids a cycle).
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

    // Alarm notifications: an SNS topic with the operators' emails, supplied
    // via `-c alarmEmails=a@x,b@y` (comma-separated; legacy `-c ownerEmail=`
    // still honored) at deploy. Ops-only — nothing user-facing. Without a
    // context value no subscription is created (offline synth stays clean) —
    // but every alarm still gets the topic action, so wiring emails later is
    // a config-only redeploy. Each subscriber must click SNS's confirmation
    // email once.
    //
    // ⚠️ "No context value creates no subscription" is true of a FRESH synth
    // and dangerous on a REDEPLOY: context is not stored in the stack, so a
    // deploy that omits `-c alarmEmails=` renders a template with no
    // subscriptions and CloudFormation DESTROYS the live ones. The failure is
    // silent and self-concealing — what you lose is the notification that
    // something else broke, so the next alarm simply never arrives.
    //
    // This was caught by `cdk diff` on 2026-08-21, which showed both
    // subscriptions as `[-] ... destroy` before a `--all` deploy; the deploy
    // was narrowed to the one stack that needed it. The runbook's documented
    // command omitted the flag entirely — see docs/runbook.md section 1 step 2
    // for the recovery commands and the diff-before-deploy rule.
    const alarmTopic = new sns.Topic(this, "AlarmTopic", {
      displayName: "Mowkoban operational alarms",
    });
    const alarmEmails = [
      this.node.tryGetContext("alarmEmails") as string | undefined,
      this.node.tryGetContext("ownerEmail") as string | undefined,
    ]
      .filter((v): v is string => typeof v === "string")
      .flatMap((v) => v.split(","))
      .map((v) => v.trim())
      .filter((v) => v.length > 0);
    for (const email of new Set(alarmEmails)) {
      alarmTopic.addSubscription(
        new snsSubscriptions.EmailSubscription(email),
      );
    }
    const notify = (alarm: cloudwatch.Alarm) => {
      alarm.addAlarmAction(new cloudwatchActions.SnsAction(alarmTopic));
      alarm.addOkAction(new cloudwatchActions.SnsAction(alarmTopic));
      return alarm;
    };

    // The nightly job also sends a plain-English low-reservoir email through
    // the same topic (exact counts + refill command); the metric alarms stay
    // as the can't-miss backstop.
    publishFn.addEnvironment("ALARM_TOPIC_ARN", alarmTopic.topicArn);
    alarmTopic.grantPublish(publishFn);

    // KTD13: alarm when fewer than 180 validated future days remain. The
    // pipeline publishes this custom metric daily; a missed publish means
    // missing data, which must also alarm.
    notify(new cloudwatch.Alarm(this, "BankDepthAlarm", {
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
    }));

    // Publish-failure alarm on the publish Lambda's errors metric.
    notify(new cloudwatch.Alarm(this, "PublishFailureAlarm", {
      metric: publishFn.metricErrors({ period: Duration.hours(24) }),
      threshold: 1,
      comparisonOperator:
        cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: "Daily puzzle publish job failed",
    }));

    // Billing anomaly alarm on estimated charges (free-identity-abuse /
    // cost-DoS risk entry). AWS/Billing metrics live in us-east-1 and require
    // "Receive Billing Alerts" enabled on the account.
    notify(new cloudwatch.Alarm(this, "BillingAlarm", {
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
    }));

    // Per-bucket spare-pool alarms: Monday–Saturday each serve one fixed
    // board size (6x6..11x11), and Sundays draw from five size pools by
    // month ordinal (first Sunday 12x12 ... fifth Sunday 16x16), so a
    // drained bucket is a drained SIZE — aggregating the Sunday sizes would
    // let a drained 16x16 pool hide behind healthy 13x13 spares (KTD5). The
    // daily job publishes PoolSpareLevels per bucket after
    // publish-then-verify; the dimension key stays `Weekday` for
    // metric-history continuity, with '7'..'10' meaning the Sunday size
    // buckets 13x13..16x16. <= 10 spares (or a missed job = missing data,
    // which must BREACH: a dead job would otherwise look healthy forever)
    // emails the operators. Refill: `pipeline generate` tops up every pool.
    const BUCKET_SIZES = [
      "Mon 6x6", "Tue 7x7", "Wed 8x8", "Thu 9x9", "Fri 10x10", "Sat 11x11",
      "Sun 12x12 (1st)", "Sun 13x13 (2nd)", "Sun 14x14 (3rd)",
      "Sun 15x15 (4th)", "Sun 16x16 (5th)",
    ];
    for (let bucket = 0; bucket < BUCKET_SIZES.length; bucket++) {
      notify(new cloudwatch.Alarm(this, `PoolSpareAlarm${bucket}`, {
        metric: new cloudwatch.Metric({
          namespace: "Mowkoban",
          metricName: "PoolSpareLevels",
          dimensionsMap: { Weekday: String(bucket) },
          statistic: "Minimum",
          period: Duration.hours(24),
        }),
        threshold: 10,
        comparisonOperator:
          cloudwatch.ComparisonOperator.LESS_THAN_OR_EQUAL_TO_THRESHOLD,
        evaluationPeriods: 1,
        treatMissingData: cloudwatch.TreatMissingData.BREACHING,
        alarmDescription: `10 or fewer spare ${BUCKET_SIZES[bucket]} levels remain in the pool`,
      }));
    }

    // The daily job publishes the depth metrics itself.
    publishFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["cloudwatch:PutMetricData"],
        resources: ["*"],
        conditions: {
          StringEquals: { "cloudwatch:namespace": "Mowkoban" },
        },
      }),
    );
  }
}
