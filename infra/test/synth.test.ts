import { App } from "aws-cdk-lib";
/* eslint-disable @typescript-eslint/no-explicit-any -- CFN template JSON is untyped */
import { Match, Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, expect, it } from "vitest";
import { buildStacks } from "../lib/stacks";

let templates: {
  data: Template;
  api: Template;
  edge: Template;
  jobs: Template;
};

beforeAll(() => {
  const app = new App({ context: { domainEnabled: false } });
  const stacks = buildStacks(app);
  templates = {
    data: Template.fromStack(stacks.data),
    api: Template.fromStack(stacks.api),
    edge: Template.fromStack(stacks.edge),
    jobs: Template.fromStack(stacks.jobs),
  };
});

describe("data stack", () => {
  it("has exactly the seven on-demand tables", () => {
    templates.data.resourceCountIs("AWS::DynamoDB::Table", 7);
    const tables = templates.data.findResources("AWS::DynamoDB::Table");
    const names = Object.values(tables).map(
      (t) => (t as any).Properties.TableName,
    );
    for (const expected of [
      "mowkoban-users",
      "mowkoban-sessions",
      "mowkoban-results",
      "mowkoban-friends",
      "mowkoban-attempts",
      "mowkoban-bank",
      "mowkoban-counters",
    ]) {
      expect(names).toContain(expected);
    }
    for (const t of Object.values(tables)) {
      expect((t as any).Properties.BillingMode).toBe("PAY_PER_REQUEST");
    }
  });

  it.each([
    ["mowkoban-sessions"],
    ["mowkoban-results"],
    ["mowkoban-attempts"],
  ])("%s has TTL on expiresAt", (tableName) => {
    templates.data.hasResourceProperties("AWS::DynamoDB::Table", {
      TableName: tableName,
      TimeToLiveSpecification: {
        AttributeName: "expiresAt",
        Enabled: true,
      },
    });
  });

  it("sessions table has a GSI on userId", () => {
    templates.data.hasResourceProperties("AWS::DynamoDB::Table", {
      TableName: "mowkoban-sessions",
      GlobalSecondaryIndexes: Match.arrayWith([
        Match.objectLike({
          KeySchema: Match.arrayWith([
            { AttributeName: "userId", KeyType: "HASH" },
          ]),
        }),
      ]),
    });
  });

  it.each([
    ["mowkoban-users"],
    ["mowkoban-results"],
    ["mowkoban-friends"],
    ["mowkoban-bank"],
  ])("%s has point-in-time recovery", (tableName) => {
    templates.data.hasResourceProperties("AWS::DynamoDB::Table", {
      TableName: tableName,
      PointInTimeRecoverySpecification: {
        PointInTimeRecoveryEnabled: true,
      },
    });
  });

  it("results table is keyed identityId/date and bank by date", () => {
    templates.data.hasResourceProperties("AWS::DynamoDB::Table", {
      TableName: "mowkoban-results",
      KeySchema: [
        { AttributeName: "identityId", KeyType: "HASH" },
        { AttributeName: "date", KeyType: "RANGE" },
      ],
    });
    templates.data.hasResourceProperties("AWS::DynamoDB::Table", {
      TableName: "mowkoban-bank",
      KeySchema: [{ AttributeName: "date", KeyType: "HASH" }],
    });
  });
});

describe("edge stack", () => {
  it("both buckets block all public access", () => {
    templates.edge.resourceCountIs("AWS::S3::Bucket", 2);
    const buckets = templates.edge.findResources("AWS::S3::Bucket");
    for (const b of Object.values(buckets)) {
      expect((b as any).Properties.PublicAccessBlockConfiguration).toEqual({
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      });
    }
  });

  it("buckets are reachable only via Origin Access Control", () => {
    templates.edge.resourceCountIs("AWS::CloudFront::OriginAccessControl", 2);
    const dist = templates.edge.findResources(
      "AWS::CloudFront::Distribution",
    );
    const config = (Object.values(dist)[0] as any).Properties
      .DistributionConfig;
    const s3Origins = config.Origins.filter((o: any) => o.S3OriginConfig);
    expect(s3Origins).toHaveLength(2);
    for (const origin of s3Origins) {
      expect(origin.OriginAccessControlId).toBeDefined();
    }
  });

  it("distribution has default + puzzles/* + /api/* behaviors, with the date-gate function on puzzles/*", () => {
    const dist = templates.edge.findResources(
      "AWS::CloudFront::Distribution",
    );
    expect(Object.keys(dist)).toHaveLength(1);
    const config = (Object.values(dist)[0] as any).Properties
      .DistributionConfig;
    expect(config.DefaultCacheBehavior).toBeDefined();
    const behaviors = config.CacheBehaviors;
    expect(behaviors).toHaveLength(2);
    const patterns = behaviors.map((b: any) => b.PathPattern);
    expect(patterns).toContain("puzzles/*");
    expect(patterns).toContain("/api/*");

    const puzzles = behaviors.find((b: any) => b.PathPattern === "puzzles/*");
    expect(puzzles.FunctionAssociations).toHaveLength(1);
    expect(puzzles.FunctionAssociations[0].EventType).toBe("viewer-request");
  });

  it("/api/* uses CachingDisabled and AllViewerExceptHostHeader managed policies", () => {
    const dist = templates.edge.findResources(
      "AWS::CloudFront::Distribution",
    );
    const config = (Object.values(dist)[0] as any).Properties
      .DistributionConfig;
    const api = config.CacheBehaviors.find(
      (b: any) => b.PathPattern === "/api/*",
    );
    // Managed policy IDs are stable AWS constants.
    expect(api.CachePolicyId).toBe("4135ea2d-6df8-44a3-9df3-4b5a84be39ad"); // CachingDisabled
    expect(api.OriginRequestPolicyId).toBe(
      "b689b0a8-53d0-40ab-baf2-68738e2966ac", // AllViewerExceptHostHeader
    );
  });

  it("the API origin carries the x-origin-verify secret header", () => {
    const dist = templates.edge.findResources(
      "AWS::CloudFront::Distribution",
    );
    const config = (Object.values(dist)[0] as any).Properties
      .DistributionConfig;
    const apiOrigin = config.Origins.find((o: any) => o.CustomOriginConfig);
    expect(apiOrigin).toBeDefined();
    const headerNames = apiOrigin.OriginCustomHeaders.map(
      (h: any) => h.HeaderName,
    );
    expect(headerNames).toContain("x-origin-verify");
  });

  it("response headers policy sets HSTS preload, nosniff, referrer policy, and the game CSP", () => {
    templates.edge.hasResourceProperties(
      "AWS::CloudFront::ResponseHeadersPolicy",
      {
        ResponseHeadersPolicyConfig: Match.objectLike({
          SecurityHeadersConfig: Match.objectLike({
            StrictTransportSecurity: Match.objectLike({
              Preload: true,
              IncludeSubdomains: true,
            }),
            ContentTypeOptions: { Override: true },
            ReferrerPolicy: Match.objectLike({
              ReferrerPolicy: "same-origin",
            }),
            ContentSecurityPolicy: Match.objectLike({
              ContentSecurityPolicy: Match.stringLikeRegexp(
                "frame-ancestors 'none'",
              ),
            }),
          }),
        }),
      },
    );
    const policies = templates.edge.findResources(
      "AWS::CloudFront::ResponseHeadersPolicy",
    );
    const csp = (Object.values(policies)[0] as any).Properties
      .ResponseHeadersPolicyConfig.SecurityHeadersConfig.ContentSecurityPolicy
      .ContentSecurityPolicy;
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain(
      "script-src 'self' https://accounts.google.com/gsi/client",
    );
    expect(csp).toContain("frame-src https://accounts.google.com/gsi/");
    expect(csp).toContain("connect-src 'self' https://accounts.google.com/gsi/");
  });
});

describe("api stack", () => {
  it("has an HTTP API with a Node.js 22 arm64 Lambda integration", () => {
    templates.api.hasResourceProperties("AWS::ApiGatewayV2::Api", {
      ProtocolType: "HTTP",
    });
    templates.api.hasResourceProperties("AWS::Lambda::Function", {
      Runtime: "nodejs22.x",
      Architectures: ["arm64"],
    });
    templates.api.resourceCountIs("AWS::ApiGatewayV2::Route", 1);
  });

  it("default stage has throttling configured", () => {
    templates.api.hasResourceProperties("AWS::ApiGatewayV2::Stage", {
      DefaultRouteSettings: Match.objectLike({
        ThrottlingRateLimit: Match.anyValue(),
        ThrottlingBurstLimit: Match.anyValue(),
      }),
    });
  });

  it("the Lambda log group retains 30 days", () => {
    templates.api.hasResourceProperties("AWS::Logs::LogGroup", {
      RetentionInDays: 30,
    });
  });
});

describe("jobs stack", () => {
  it("has the daily publish-then-verify and weekly recalibration schedules", () => {
    templates.jobs.resourceCountIs("AWS::Events::Rule", 2);
    const rules = templates.jobs.findResources("AWS::Events::Rule");
    const expressions = Object.values(rules).map(
      (r) => (r as any).Properties.ScheduleExpression as string,
    );
    expect(expressions.every((e) => e.startsWith("cron("))).toBe(true);
  });

  it("has bank-depth, publish-failure, and billing alarms", () => {
    templates.jobs.resourceCountIs("AWS::CloudWatch::Alarm", 3);
    templates.jobs.hasResourceProperties("AWS::CloudWatch::Alarm", {
      Namespace: "Mowkoban",
      MetricName: "BankFutureDays",
      Threshold: 180,
      ComparisonOperator: "LessThanThreshold",
    });
    templates.jobs.hasResourceProperties("AWS::CloudWatch::Alarm", {
      Namespace: "AWS/Lambda",
      MetricName: "Errors",
    });
    templates.jobs.hasResourceProperties("AWS::CloudWatch::Alarm", {
      Namespace: "AWS/Billing",
      MetricName: "EstimatedCharges",
    });
  });

  it("pipeline Lambda log groups retain 30 days", () => {
    const groups = templates.jobs.findResources("AWS::Logs::LogGroup");
    expect(Object.keys(groups).length).toBeGreaterThan(0);
    for (const g of Object.values(groups)) {
      expect((g as any).Properties.RetentionInDays).toBe(30);
    }
  });
});
