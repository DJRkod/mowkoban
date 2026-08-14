import { Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import * as apigwv2 from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import type { Construct } from "constructs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * API Gateway HTTP API fronting a placeholder Node.js 22 arm64 Lambda.
 * services/api (U10+) replaces the asset; U6 wires the route, the stage
 * throttling (which the default execute-api endpoint cannot bypass), and the
 * 30-day log retention (log-hygiene risk entry).
 */
export class ApiStack extends Stack {
  readonly httpApi: apigwv2.HttpApi;

  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const logGroup = new logs.LogGroup(this, "ApiFnLogs", {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const apiFn = new lambda.Function(this, "ApiFn", {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      handler: "index.handler",
      code: lambda.Code.fromAsset(path.join(here, "..", "lambda-stub")),
      memorySize: 256,
      timeout: Duration.seconds(10),
      logGroup,
    });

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
  }
}
