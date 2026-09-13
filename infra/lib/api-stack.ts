import { CfnOutput, Duration, Stack, type StackProps } from "aws-cdk-lib";
import * as apigwv2 from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import type * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as ssm from "aws-cdk-lib/aws-ssm";
import type { Construct } from "constructs";
import path from "node:path";
import * as logs from "aws-cdk-lib/aws-logs";
import { makeNodejsFunction, packageDir } from "./stub-fn";

export interface ApiTables {
  readonly users: dynamodb.ITable;
  readonly sessions: dynamodb.ITable;
  readonly results: dynamodb.ITable;
  readonly attempts: dynamodb.ITable;
  readonly friends: dynamodb.ITable;
  readonly bank: dynamodb.ITable;
  readonly counters: dynamodb.ITable;
}

export interface ApiStackProps extends StackProps {
  /** DataStack tables the API reads/writes (bank is read-only). */
  readonly tables: ApiTables;
}

/**
 * API Gateway HTTP API fronting the real services/api Lambda (bundled from
 * the workspace TS entry at synth time via esbuild — stack code must never
 * import source-only workspace TS itself, see
 * docs/solutions/developer-experience/vite-config-cannot-import-source-only-workspace-ts.md).
 * U6 wires the route, the stage throttling (which the default execute-api
 * endpoint cannot bypass), and the 30-day log retention (log-hygiene risk
 * entry).
 */
export class ApiStack extends Stack {
  readonly httpApi: apigwv2.HttpApi;
  /** The API Lambda's log group, exposed so the jobs stack can put a metric
   * filter on it. The alarm lives there because that is where the confirmed
   * SNS action chain is; this stack only owns the logs. */
  readonly apiLogGroup: logs.ILogGroup;

  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);

    const { tables } = props;

    // Secrets and the owner gate come from SSM Parameter Store, never from
    // code (no-secrets risk entry; runbook section 1 step 2). Resolved as
    // CloudFormation SSM parameters at deploy time — both parameters must
    // exist before the first deploy.
    const originVerifySecret = ssm.StringParameter.valueForStringParameter(
      this,
      "/mowkoban/origin-verify",
    );
    const ownerSub = ssm.StringParameter.valueForStringParameter(
      this,
      "/mowkoban/owner-sub",
    );

    // Deploy-time knobs from CDK context (runbook section 1 step 2):
    //   -c googleClientId=<prod OAuth client id>
    //   -c siteOrigin=<comma-separated Origin allowlist; first is canonical>
    // Defaults keep offline synth working; a real deploy must pass
    // googleClientId or Google sign-in verification fails at runtime.
    const googleClientId =
      (this.node.tryGetContext("googleClientId") as string | undefined) ??
      "unset.apps.googleusercontent.com";
    const siteOrigin =
      (this.node.tryGetContext("siteOrigin") as string | undefined) ??
      "https://mowkoban.com";
    // -c allPlayersAverageStartDate=<YYYY-MM-DD>
    //
    // The last puzzle date that was CURRENT BEFORE THIS DEPLOY. Only the
    // deploy knows it, which is why it is not a source constant: as one it
    // went stale within a single review cycle, and no test could catch it
    // (every test fed it in as its own oracle).
    //
    // DELIBERATELY NO DEFAULT. Unset means the API suppresses the all-player
    // average on every date, so forgetting this parameter shows nothing rather
    // than publishing a partial day's mean as the whole day's — which cannot
    // be undone, since the counters are ADD-only with no backfill. Fail closed.
    const allPlayersAverageStartDate = this.node.tryGetContext(
      "allPlayersAverageStartDate",
    ) as string | undefined;

    const apiFn = makeNodejsFunction(this, "ApiFn", {
      entry: path.join(
        packageDir(import.meta.url),
        "..",
        "..",
        "services",
        "api",
        "src",
        "index.ts",
      ),
      memorySize: 256,
      timeout: Duration.seconds(10),
      environment: {
        GOOGLE_CLIENT_ID: googleClientId,
        SITE_ORIGIN: siteOrigin,
        // Omitted entirely when the context value is absent, so the API's
        // "unset suppresses everything" path is what runs.
        ...(allPlayersAverageStartDate
          ? { ALL_PLAYERS_AVERAGE_START_DATE: allPlayersAverageStartDate }
          : {}),
        ORIGIN_VERIFY_SECRET: originVerifySecret,
        OWNER_SUB: ownerSub,
        TABLE_USERS: tables.users.tableName,
        TABLE_SESSIONS: tables.sessions.tableName,
        TABLE_RESULTS: tables.results.tableName,
        TABLE_ATTEMPTS: tables.attempts.tableName,
        TABLE_FRIENDS: tables.friends.tableName,
        TABLE_BANK: tables.bank.tableName,
        TABLE_COUNTERS: tables.counters.tableName,
      },
    });
    this.apiLogGroup = apiFn.logGroup;

    // Least privilege: the API mutates six tables (grantReadWriteData also
    // covers the sessions byUserId GSI queries) but only ever GETs from the
    // bank (solution reveal + score validation).
    tables.users.grantReadWriteData(apiFn);
    tables.sessions.grantReadWriteData(apiFn);
    tables.results.grantReadWriteData(apiFn);
    tables.attempts.grantReadWriteData(apiFn);
    tables.friends.grantReadWriteData(apiFn);
    tables.counters.grantReadWriteData(apiFn);
    tables.bank.grantReadData(apiFn);

    this.httpApi = new apigwv2.HttpApi(this, "HttpApi", {
      apiName: "mowkoban-api",
    });

    this.httpApi.addRoutes({
      path: "/api/{proxy+}",
      methods: [apigwv2.HttpMethod.ANY],
      integration: new HttpLambdaIntegration("ApiIntegration", apiFn),
    });

    // Gateway-stage throttling so per-IP/global limits hold even against the
    // raw execute-api endpoint (direct-origin-bypass risk entry). The L2
    // default stage does not expose route settings; escape-hatch to the L1.
    const defaultStage = this.httpApi.defaultStage?.node
      .defaultChild as apigwv2.CfnStage;
    defaultStage.defaultRouteSettings = {
      throttlingRateLimit: 50,
      throttlingBurstLimit: 100,
    };

    new CfnOutput(this, "ApiEndpoint", {
      value: this.httpApi.apiEndpoint,
      description: "Raw execute-api endpoint (D4 direct-origin check)",
    });
  }
}
