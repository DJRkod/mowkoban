import { Duration, Stack, type StackProps } from "aws-cdk-lib";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cloudwatchActions from "aws-cdk-lib/aws-cloudwatch-actions";
import type * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as events from "aws-cdk-lib/aws-events";
import * as eventTargets from "aws-cdk-lib/aws-events-targets";
import * as iam from "aws-cdk-lib/aws-iam";
import * as logs from "aws-cdk-lib/aws-logs";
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
  /** The API Lambda's log group. The route-upload alarm below reads its
   * metric out of this log group, and the alarm lives in THIS stack because
   * this is where the confirmed SNS action chain is. */
  readonly apiLogGroup: logs.ILogGroup;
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

    /* Route-upload volume, watched for COST rather than correctness.
     *
     * POST /routes lets one signed-in caller ask the server to check up to 150
     * dates, at roughly three DynamoDB operations each -- about 450 operations
     * per request -- and there is no per-identity limit in front of it. Nothing
     * is exposed (a caller can only touch their own rows), so the exposure is
     * spend and contention, and the decision taken was to watch rather than
     * throttle.
     *
     * All three legs, per the go-live lesson that produced a fully deployed,
     * fully green, fully useless alarm set
     * (docs/solutions/integration-issues/cloudwatch-alarms-no-actions-and-unemitted-metric.md):
     *
     *   (a) ACTION CHAIN -- notify() adds both alarm and OK actions to the same
     *       topic every other alarm here uses, whose subscription was confirmed
     *       by a human during go-live. Nothing new to verify.
     *   (b) AN EMITTED METRIC -- a log metric filter, deliberately, rather than
     *       a custom PutMetricData call. The `routes-uploaded` line already
     *       exists, is already asserted by services/api/test/route-recovery
     *       .test.ts, and CloudWatch derives the metric from the log data, so
     *       there is no emitter to forget to call and no IAM grant to scope. A
     *       filter on a line nothing writes yields no datapoints, which is why
     *       (c) matters.
     *   (c) MISSING DATA -- NOT_BREACHING, on purpose and in the opposite
     *       direction from the depth alarms. Silence here is the HEALTHY state:
     *       recovery is a bounded one-off, every device is meant to stop
     *       offering, and the whole mechanism is deleted when the window
     *       closes. An alarm that fired on "nobody is uploading" would page
     *       about the feature working as designed.
     *
     * The threshold is a cost ceiling, not a behavioural one. One device makes
     * at most a handful of requests per page load and stops once its dates are
     * judged, so a sustained 300 requests in five minutes is either a client
     * loop or someone leaning on the endpoint -- about 135,000 table
     * operations in that window, which is where spend starts being worth an
     * email. */
    const routeUploads = new logs.MetricFilter(this, "RouteUploadFilter", {
      logGroup: props.apiLogGroup,
      metricNamespace: "Mowkoban",
      metricName: "RouteUploadRequests",
      /* A TERM match, not a JSON one -- and the reason is not the one this
       * comment used to give.
       *
       * The first version of this filter used `{ $.event = "routes-uploaded" }`.
       * Three reviewers flagged it as unable to ever match, three cleared it,
       * and the tie was broken toward the flaggers on a mechanism that sounded
       * airtight: a JSON filter pattern applies only when the STORED log event
       * is valid JSON, and under the Node runtime's default Text format the
       * event CloudWatch stores is the runtime's own prefix wrapped around our
       * line:
       *
       *     <timestamp>	<requestId>	INFO	{"level":"info","event":"routes-uploaded",...}
       *
       * That mechanism was never observed, only reasoned about. When it finally
       * was, against a realistically prefixed line with a control line that had
       * to NOT match, the JSON pattern matched fine. The explanation this
       * comment carried for three weeks was false. See
       * docs/solutions/workflow-issues/reviewer-agreement-is-not-evidence-about-an-external-system.md.
       *
       * The term form stays, on the grounds that actually hold: it is correct
       * under BOTH readings of the question above, it survives any prefix the
       * runtime adds, and `routes-uploaded` appears nowhere else in the API's
       * output, which is what makes the cheap form precise enough. It
       * deliberately matches both emission sites -- the post-loop tally and the
       * over-cap rejection -- because both are route-upload requests and this
       * is a volume alarm. Leg (b) is also proven live now rather than by
       * inference: RouteUploadRequests carried real datapoints during the
       * 2026-09-15 incident.
       *
       * Note what leg (b) does NOT establish for a log-derived metric. The
       * emitter always exists -- it is the log line -- so "something emits it"
       * is satisfied by construction and proves nothing. The live question is
       * whether the PATTERN matches what the emitter writes, and only one thing
       * answers that:
       *
       *   aws logs test-metric-filter --filter-pattern '"routes-uploaded"' --log-event-messages '<a real prefixed line>' '<a line that must NOT match>'
       *
       * One line on purpose -- the previous version of this command wrapped with
       * backslash continuations and got flattened into something unrunnable, so
       * the instruction to verify shipped in a form that could not be pasted.
       *
       * Pull a real line from the log group first; a string you invented tests
       * your model of the input, not the filter. The control is what separates
       * "it matched" from "it matches everything". */
      filterPattern: logs.FilterPattern.literal('"routes-uploaded"'),
      metricValue: "1",
    });
    notify(new cloudwatch.Alarm(this, "RouteUploadVolumeAlarm", {
      metric: routeUploads.metric({
        statistic: "Sum",
        period: Duration.minutes(5),
      }),
      threshold: 300,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription:
        "Route-upload requests exceeded the expected ceiling; POST /routes has no per-identity limit",
    }));

    /* A player finished a puzzle in FEWER moves than its stored optimum.
     *
     * Unlike every other alarm here this is not a volume or capacity signal --
     * it is a correctness one, and a single occurrence is the whole event.
     * The stored number is wrong, so everyone who plays that date afterwards is
     * scored against a figure no route needs, and the score already recorded
     * for the early finishers is not rescored (the board's number is corrected
     * going forward, not retroactively). That makes the window between the
     * first such run and someone noticing the only thing anyone can shorten,
     * which is why this pages rather than waiting on the owner stats page.
     *
     * Reachable at all only because authored boards carry an externally proved
     * optimum rather than deriving one; a generated board's optimum is its
     * floor and cannot be beaten. So the expected rate is zero, forever, and
     * threshold 0 with NOT_BREACHING is the honest encoding: fire on the first
     * datapoint, stay silent while the metric is absent.
     *
     * A TERM match, for the same prefix-proof reasons as RouteUploadFilter
     * above -- but matching the STRUCTURED FIELD, not the bare event name.
     *
     * The bare term would be forgeable from the public internet. `http.ts`
     * logs every request's path verbatim, including on a 404
     * (`route: route ?? fullPath`), so `GET /api/v1/below-optimal-run` puts
     * that exact string into this very log group and fires a
     * threshold-0 alarm. Matching `"event":"below-optimal-run"` closes it:
     * a path only ever reaches the line as a `route` value, and JSON escaping
     * renders an attacker's embedded quotes as `\"`, which this pattern does
     * not match.
     *
     * Verify against a REAL line pulled from the log group, with a request
     * line for `/below-optimal-run` as the control that must NOT match:
     *
     *   aws logs test-metric-filter --filter-pattern '"\"event\":\"below-optimal-run\""' --log-event-messages '<a real below-optimal-run line>' '<a request line whose route is /below-optimal-run>'
     */
    const belowOptimalRuns = new logs.MetricFilter(this, "BelowOptimalRunFilter", {
      logGroup: props.apiLogGroup,
      metricNamespace: "Mowkoban",
      metricName: "BelowOptimalRuns",
      filterPattern: logs.FilterPattern.literal('"\\"event\\":\\"below-optimal-run\\""'),
      metricValue: "1",
    });
    /* NOT wrapped in notify(), and that is the point: notify() also attaches an
     * OK action, which every other alarm here wants because a drained pool or a
     * traffic spike really does recover. A wrong stored optimum does not. The
     * metric returns to zero as soon as nobody else beats the number that day,
     * so notify() would email an all-clear within minutes while the board was
     * still wrong -- the most misleading signal this mechanism could send. */
    const belowOptimalAlarm = new cloudwatch.Alarm(this, "BelowOptimalRunAlarm", {
      metric: belowOptimalRuns.metric({
        statistic: "Sum",
        period: Duration.minutes(5),
      }),
      threshold: 0,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription:
        "A player finished below a puzzle's stored optimum; that board's optimal count is wrong and needs correcting",
    });
    belowOptimalAlarm.addAlarmAction(new cloudwatchActions.SnsAction(alarmTopic));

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
