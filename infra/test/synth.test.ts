import { App } from "aws-cdk-lib";
/* eslint-disable @typescript-eslint/no-explicit-any -- CFN template JSON is untyped */
import { Match, Template } from "aws-cdk-lib/assertions";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
  it("every bucket blocks all public access", () => {
    // Site, puzzles, and the admin bench. The bench holds nothing secret, but
    // it is reached the same way as everything else here: OAC only.
    templates.edge.resourceCountIs("AWS::S3::Bucket", 3);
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
    templates.edge.resourceCountIs("AWS::CloudFront::OriginAccessControl", 3);
    const dist = templates.edge.findResources(
      "AWS::CloudFront::Distribution",
    );
    const config = (Object.values(dist)[0] as any).Properties
      .DistributionConfig;
    const s3Origins = config.Origins.filter((o: any) => o.S3OriginConfig);
    expect(s3Origins).toHaveLength(3);
    for (const origin of s3Origins) {
      expect(origin.OriginAccessControlId).toBeDefined();
    }
  });

  it("distribution has default + puzzles/* + /api/* + /test/* behaviors, with the date-gate function on puzzles/*", () => {
    const dist = templates.edge.findResources(
      "AWS::CloudFront::Distribution",
    );
    expect(Object.keys(dist)).toHaveLength(1);
    const config = (Object.values(dist)[0] as any).Properties
      .DistributionConfig;
    expect(config.DefaultCacheBehavior).toBeDefined();
    const behaviors = config.CacheBehaviors;
    expect(behaviors).toHaveLength(3);
    const patterns = behaviors.map((b: any) => b.PathPattern);
    expect(patterns).toContain("puzzles/*");
    expect(patterns).toContain("/api/*");
    expect(patterns).toContain("/test/*");
    /* NOT `test*`. CloudFront path patterns support only `*`, so `test*` would
     * also capture /testing and /tests and route live traffic to the bench
     * bucket. The bare /test is handled by a redirect on the default behavior
     * instead. */
    expect(patterns).not.toContain("test*");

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

  it("serves the bench from its own bucket, uncached", () => {
    const config = (
      Object.values(
        templates.edge.findResources("AWS::CloudFront::Distribution"),
      )[0] as any
    ).Properties.DistributionConfig;
    const bench = config.CacheBehaviors.find(
      (b: any) => b.PathPattern === "/test/*",
    );
    // CachingDisabled: the bench is read by one person a few times a day, so
    // caching buys nothing, while an edge holding a previous bench build is
    // exactly the stale-artifact failure the bench exists to avoid.
    expect(bench.CachePolicyId).toBe("4135ea2d-6df8-44a3-9df3-4b5a84be39ad");
    expect(bench.FunctionAssociations).toHaveLength(1);
    expect(bench.FunctionAssociations[0].EventType).toBe("viewer-request");

    // Its own origin, not the site bucket's.
    const siteOrigin = config.Origins.find(
      (o: any) => o.Id === config.DefaultCacheBehavior.TargetOriginId,
    );
    const benchOrigin = config.Origins.find(
      (o: any) => o.Id === bench.TargetOriginId,
    );
    expect(benchOrigin).toBeDefined();
    expect(benchOrigin.Id).not.toBe(siteOrigin.Id);
  });

  it("redirects the bare /test from the default behavior", () => {
    const config = (
      Object.values(
        templates.edge.findResources("AWS::CloudFront::Distribution"),
      )[0] as any
    ).Properties.DistributionConfig;
    expect(config.DefaultCacheBehavior.FunctionAssociations).toHaveLength(1);
    expect(config.DefaultCacheBehavior.FunctionAssociations[0].EventType).toBe(
      "viewer-request",
    );
  });

  /** A CSP string as a directive -> value map, so assertions name directives
   * rather than pinning the whole serialized string. */
  const directives = (csp: string): Record<string, string> =>
    Object.fromEntries(
      csp.split(";").map((part) => {
        const [name, ...rest] = part.trim().split(/\s+/);
        return [name, rest.join(" ")];
      }),
    );

  it("permits same-origin framing on the bench, in both directions", () => {
    const policies = Object.values(
      templates.edge.findResources("AWS::CloudFront::ResponseHeadersPolicy"),
    ).map(
      (p: any) =>
        p.Properties.ResponseHeadersPolicyConfig.SecurityHeadersConfig
          .ContentSecurityPolicy.ContentSecurityPolicy as string,
    );
    expect(policies).toHaveLength(2);

    const live = directives(
      policies.find((p) => p.includes("frame-ancestors 'none'"))!,
    );
    const bench = directives(
      policies.find((p) => p.includes("frame-ancestors 'self'"))!,
    );

    /* TWO directives have to be relaxed, and getting only the first is the
     * failure this test exists for: frame-ancestors lets the frame HOLD the
     * app, frame-src lets the shell LOAD it. frame-src is present rather than
     * absent, so it does not fall back to default-src — without 'self' the
     * browser refuses the iframe and the bench renders an empty frame. */
    expect(bench["frame-ancestors"]).toBe("'self'");
    expect(bench["frame-src"]).toContain("'self'");

    // The live site stays un-embeddable and may not load same-origin frames.
    expect(live["frame-ancestors"]).toBe("'none'");
    expect(live["frame-src"]).not.toContain("'self'");

    /* Everything else must agree. Asserted per directive rather than by
     * comparing the two serialized strings: a whole-string comparison pins
     * the CURRENT set of differences, so adding a legitimate one turns this
     * red and the honest fix looks like a regression. */
    for (const name of Object.keys(live)) {
      if (name === "frame-ancestors" || name === "frame-src") continue;
      expect(bench[name], `directive ${name} must not drift`).toBe(live[name]);
    }
    expect(Object.keys(bench).sort()).toEqual(Object.keys(live).sort());
  });

  it("keeps the live site un-embeddable", () => {
    const config = (
      Object.values(
        templates.edge.findResources("AWS::CloudFront::Distribution"),
      )[0] as any
    ).Properties.DistributionConfig;
    const policies = templates.edge.findResources(
      "AWS::CloudFront::ResponseHeadersPolicy",
    );
    const liveRef = config.DefaultCacheBehavior.ResponseHeadersPolicyId.Ref;
    const livePolicy = (policies as any)[liveRef].Properties
      .ResponseHeadersPolicyConfig.SecurityHeadersConfig.ContentSecurityPolicy
      .ContentSecurityPolicy as string;
    expect(livePolicy).toContain("frame-ancestors 'none'");
    expect(livePolicy).not.toContain("frame-ancestors 'self'");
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
              ReferrerPolicy: "strict-origin-when-cross-origin",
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
    expect(csp).toContain(
      "style-src 'self' https://accounts.google.com/gsi/style",
    );
  });

  it("tells the browser not to store the bench, and leaves the live site cacheable", () => {
    /* Disabling CloudFront's cache for /test/* is not the same as the bench
     * being uncacheable. With no Cache-Control header at all a browser falls
     * back to HEURISTIC caching and may reuse a response it was never told it
     * could -- which is how the bench came to serve a shell from the publish
     * you just ran around a framed app document from the previous one. A
     * vetting surface that silently shows stale code is worse than no vetting
     * surface.
     *
     * The live site is deliberately NOT given this header: it is cached at the
     * edge on purpose, and the service worker owns how a client updates.
     */
    const policies = Object.values(
      templates.edge.findResources("AWS::CloudFront::ResponseHeadersPolicy"),
    ) as any[];
    expect(policies.length).toBeGreaterThanOrEqual(2);

    const cacheControlOf = (p: any): string | undefined =>
      (p.Properties.ResponseHeadersPolicyConfig.CustomHeadersConfig?.Items ?? []).find(
        (h: any) => String(h.Header).toLowerCase() === "cache-control",
      )?.Value;

    // The bench policy is the one carrying the relaxed frame-ancestors.
    const isBench = (p: any): boolean =>
      String(
        p.Properties.ResponseHeadersPolicyConfig.SecurityHeadersConfig
          .ContentSecurityPolicy.ContentSecurityPolicy,
      ).includes("frame-ancestors 'self'");

    const bench = policies.filter(isBench);
    const live = policies.filter((p) => !isBench(p));
    // Non-vacuity: if the split ever finds nothing, the assertions below would
    // pass over an empty list and guard neither policy.
    expect(bench.length, "no bench response-headers policy found").toBe(1);
    expect(live.length, "no live response-headers policy found").toBeGreaterThanOrEqual(1);

    expect(cacheControlOf(bench[0])).toBe("no-store");
    for (const p of live) {
      expect(cacheControlOf(p), "the live site must stay cacheable").toBeUndefined();
    }
  });

  it("exports the identifiers the deploy steps need", () => {
    templates.edge.hasOutput("SiteBucketName", {});
    templates.edge.hasOutput("PuzzlesBucketName", {});
    templates.edge.hasOutput("DistributionId", {});
    templates.edge.hasOutput("DistributionDomain", {});
    // NameServers/HostedZoneId only exist when domainEnabled=true; this app
    // synthesizes with the default (offline) gate, so they must be absent.
    const outputs = templates.edge.toJSON().Outputs ?? {};
    expect(outputs).not.toHaveProperty("HostedZoneId");
  });
});

describe("api stack", () => {
  it("has an HTTP API with a Node.js 24 arm64 Lambda integration", () => {
    templates.api.hasResourceProperties("AWS::ApiGatewayV2::Api", {
      ProtocolType: "HTTP",
    });
    templates.api.hasResourceProperties("AWS::Lambda::Function", {
      Runtime: "nodejs24.x",
      Architectures: ["arm64"],
    });
    templates.api.resourceCountIs("AWS::ApiGatewayV2::Route", 1);
  });

  it("the API Lambda runs the real services/api handler with the full env contract", () => {
    const fns = templates.api.findResources("AWS::Lambda::Function");
    expect(Object.keys(fns)).toHaveLength(1);
    const fn = Object.values(fns)[0] as any;
    // Real bundled asset, not the stub: the config contract's env is present.
    const env = fn.Properties.Environment?.Variables ?? {};
    for (const key of [
      "GOOGLE_CLIENT_ID",
      "SITE_ORIGIN",
      "ORIGIN_VERIFY_SECRET",
      "OWNER_SUB",
      "TABLE_USERS",
      "TABLE_SESSIONS",
      "TABLE_RESULTS",
      "TABLE_ATTEMPTS",
      "TABLE_FRIENDS",
      "TABLE_BANK",
      "TABLE_COUNTERS",
    ]) {
      expect(env, `missing env var ${key}`).toHaveProperty(key);
    }
    expect(fn.Properties.Handler).toMatch(/handler$/);
  });

  it("origin-verify and owner-sub come from SSM, never from code", () => {
    const params = templates.api.toJSON().Parameters ?? {};
    const ssmNames = Object.values(params)
      .filter((p: any) => String(p.Type).startsWith("AWS::SSM::Parameter::Value"))
      .map((p: any) => p.Default);
    expect(ssmNames).toContain("/mowkoban/origin-verify");
    expect(ssmNames).toContain("/mowkoban/owner-sub");
  });

  it("grants read/write on six tables and read-only on the bank", () => {
    const policies = templates.api.findResources("AWS::IAM::Policy");
    const statements = Object.values(policies).flatMap(
      (p: any) => p.Properties.PolicyDocument.Statement as any[],
    );
    // Each grant emits a table-actions statement plus a stream-actions
    // statement (GetRecords/GetShardIterator); assert on the table ones.
    const ddbStatements = statements.filter((s) =>
      [s.Action].flat().includes("dynamodb:GetItem"),
    );
    expect(ddbStatements).toHaveLength(7);
    const writable = ddbStatements.filter((s) =>
      [s.Action].flat().includes("dynamodb:PutItem"),
    );
    const readOnly = ddbStatements.filter(
      (s) => ![s.Action].flat().includes("dynamodb:PutItem"),
    );
    expect(writable).toHaveLength(6);
    expect(readOnly).toHaveLength(1); // the bank table
    for (const s of ddbStatements) {
      expect([s.Action].flat()).not.toContain("dynamodb:*");
    }
  });

  it("exports the API endpoint", () => {
    templates.api.hasOutput("ApiEndpoint", {});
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

  it("has bank-depth, publish-failure, billing, route-upload, below-optimal, and 11 pool-spare alarms", () => {
    templates.jobs.resourceCountIs("AWS::CloudWatch::Alarm", 16);
    // One spare-pool alarm per size bucket (0..6 weekdays, 7..10 the extra
    // Sunday sizes 13x13..16x16), <=10 threshold, missing data breaches.
    for (let bucket = 0; bucket < 11; bucket++) {
      templates.jobs.hasResourceProperties("AWS::CloudWatch::Alarm", {
        Namespace: "Mowkoban",
        MetricName: "PoolSpareLevels",
        Dimensions: [{ Name: "Weekday", Value: String(bucket) }],
        Threshold: 10,
        ComparisonOperator: "LessThanOrEqualToThreshold",
        TreatMissingData: "breaching",
      });
    }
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
    /* Route-upload volume. NOT_BREACHING is the assertion that matters and is
       the opposite of the depth alarms': POST /routes is a bounded one-off
       that every device is meant to stop calling, so silence is the healthy
       state and BREACHING here would page about the feature working. */
    templates.jobs.hasResourceProperties("AWS::CloudWatch::Alarm", {
      Namespace: "Mowkoban",
      MetricName: "RouteUploadRequests",
      Threshold: 300,
      ComparisonOperator: "GreaterThanThreshold",
      TreatMissingData: "notBreaching",
    });
    /* Below-optimal runs. The only correctness alarm here rather than a volume
       one: a puzzle's stored optimum being beatable is wrong, not busy, so a
       SINGLE datapoint is the event. Threshold 0 with GreaterThanThreshold is
       what encodes that, and pinning it is the point -- raising the threshold
       to "a few" would be reasonable-looking for a volume metric and silently
       wrong for this one. NOT_BREACHING because the expected rate is zero
       forever: a generated board's optimum is its floor and cannot be beaten,
       so absence of data is the healthy state, not a dead emitter. */
    templates.jobs.hasResourceProperties("AWS::CloudWatch::Alarm", {
      Namespace: "Mowkoban",
      MetricName: "BelowOptimalRuns",
      Threshold: 0,
      ComparisonOperator: "GreaterThanThreshold",
      TreatMissingData: "notBreaching",
    });
  });

  /* Leg (b) of the three an alarm needs: something must actually emit the
     metric. Here that is a log metric filter rather than a PutMetricData call,
     so the proof is that the filter exists, reads the API's log group, and
     matches the event name the API really logs -- `routes-uploaded`, asserted
     end-to-end in services/api/test/route-recovery.test.ts. A filter whose
     pattern no line matches yields no datapoints and an alarm that can never
     fire, which is the failure this pins. */
  it("derives the route-upload metric from the API log group", () => {
    templates.jobs.resourceCountIs("AWS::Logs::MetricFilter", 2);
    templates.jobs.hasResourceProperties("AWS::Logs::MetricFilter", {
      /* A TERM pattern, and the assertion says so on purpose.
       *
       * Not because the JSON form `{ $.event = "routes-uploaded" }` cannot
       * match -- that was the stated reason here for three weeks and it is
       * false, as `aws logs test-metric-filter` against a real prefixed line
       * eventually showed. The term form is pinned because it is correct under
       * both readings of that question, survives any prefix the runtime adds,
       * and is the form proven live. Pinning the literal string means a
       * well-meaning "improvement" to a JSON selector fails here instead of
       * silently changing what the alarm watches on an argument nobody has
       * tested. See the comment on the filter itself in jobs-stack.ts. */
      FilterPattern: '"routes-uploaded"',
      /* WHICH log group, not just that a filter exists. Without this the
       * filter could be attached to either of the jobs stack's OWN log groups
       * -- the publish and recalibrate functions both have one -- and every
       * other assertion here would still pass while the alarm watched a
       * stream that never carries a route upload.
       *
       * An Fn::ImportValue naming both the API stack and ApiFn's log group is
       * the shape a cross-stack reference to the right group takes; a
       * same-stack mistake would render as a plain Ref and fail here. */
      LogGroupName: Match.objectLike({
        "Fn::ImportValue": Match.stringLikeRegexp("MowkobanApi.*ApiFnLogs"),
      }),
      MetricTransformations: [
        Match.objectLike({
          MetricNamespace: "Mowkoban",
          MetricName: "RouteUploadRequests",
          MetricValue: "1",
        }),
      ],
    });
  });

  /* Same leg (b) for the below-optimal alarm, and it matters more here than for
     route uploads: that metric carried real datapoints during the 2026-09-15
     incident, so its filter is proven live. This one's expected rate is zero
     forever, which means production will never demonstrate that the pattern
     works -- a filter watching the wrong log group, or matching a term the API
     never logs, would look exactly like the healthy state it is supposed to
     represent. The synth assertion is the only routine evidence there is.
     `below-optimal-run` is asserted as the event the API really logs in
     services/api/test/score.test.ts. */
  /* The filter pattern and the emitter live in different packages with no
     compiler relationship, so a rename on either side leaves both suites green
     while the alarm goes permanently dead -- and because the expected rate is
     zero forever, production never reveals it. This ties them: the event name
     the API actually logs must appear in the filter this stack declares. */
  it("matches the event name the API actually emits", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const apiSource = readFileSync(
      path.join(here, "..", "..", "services", "api", "src", "score", "routes.ts"),
      "utf8",
    );
    expect(apiSource).toContain("'below-optimal-run'");
    const stackSource = readFileSync(
      path.join(here, "..", "lib", "jobs-stack.ts"),
      "utf8",
    );
    expect(stackSource).toContain("below-optimal-run");
  });

  it("derives the below-optimal metric from the API log group", () => {
    templates.jobs.hasResourceProperties("AWS::Logs::MetricFilter", {
      /* The STRUCTURED FIELD, not the bare event name, and the assertion says so
         because the bare form was forgeable: services/api/src/lib/http.ts logs
         every request's path verbatim including on a 404, so a public
         `GET /api/v1/below-optimal-run` would put that term into this same log
         group and fire a threshold-0 alarm. Pinning the field form means a
         well-meaning simplification back to the short term fails here. */
      FilterPattern: '"\\"event\\":\\"below-optimal-run\\""',
      LogGroupName: Match.objectLike({
        "Fn::ImportValue": Match.stringLikeRegexp("MowkobanApi.*ApiFnLogs"),
      }),
      MetricTransformations: [
        Match.objectLike({
          MetricNamespace: "Mowkoban",
          MetricName: "BelowOptimalRuns",
          MetricValue: "1",
        }),
      ],
    });
  });

  it("runs both scheduled Lambdas on Node.js 24", () => {
    const fns = templates.jobs.findResources("AWS::Lambda::Function");
    expect(Object.values(fns).map((f: any) => f.Properties.Runtime)).toEqual([
      "nodejs24.x",
      "nodejs24.x",
    ]);
  });

  it("the publish Lambda runs the real pipeline handler; recalibrate stays a stub", () => {
    const fns = templates.jobs.findResources("AWS::Lambda::Function");
    expect(Object.keys(fns)).toHaveLength(2);
    const envs = Object.values(fns).map(
      (f: any) => f.Properties.Environment?.Variables,
    );
    // Publish: real bundled handler with the pipeline env contract.
    const publishEnv = envs.find((e) => e !== undefined);
    expect(publishEnv).toHaveProperty("BANK_TABLE");
    expect(publishEnv).toHaveProperty("PUZZLES_BUCKET");
    // Recalibrate: deliberately still the stub (U16) — no env at all.
    expect(envs.filter((e) => e === undefined)).toHaveLength(1);
  });

  it("the publish Lambda can write puzzle objects and stamp the bank", () => {
    const policies = templates.jobs.findResources("AWS::IAM::Policy");
    const statements = Object.values(policies).flatMap(
      (p: any) => p.Properties.PolicyDocument.Statement as any[],
    );
    const actions = statements.flatMap((s) => [s.Action].flat());
    expect(actions).toContain("s3:PutObject");
    expect(actions).toContain("s3:GetObject*"); // HeadObject for verify
    expect(actions).toContain("dynamodb:PutItem");
    expect(actions).toContain("dynamodb:GetItem");
    expect(actions).not.toContain("dynamodb:*");
    expect(actions).not.toContain("s3:*");
    // Depth metrics: PutMetricData, condition-scoped to the Mowkoban namespace.
    const metricStatement = statements.find(
      (s) => [s.Action].flat().includes("cloudwatch:PutMetricData"),
    );
    expect(metricStatement).toBeDefined();
    expect(metricStatement.Condition).toEqual({
      StringEquals: { "cloudwatch:namespace": "Mowkoban" },
    });
    // Human-readable reservoir notices: the job publishes to the alarm topic.
    expect(actions).toContain("sns:Publish");
  });

  it("the publish Lambda knows the alarm topic for readable notices", () => {
    const fns = templates.jobs.findResources("AWS::Lambda::Function");
    const publishEnv = Object.values(fns)
      .map((f: any) => f.Properties.Environment?.Variables)
      .find((e) => e !== undefined);
    expect(publishEnv).toHaveProperty("ALARM_TOPIC_ARN");
  });

  it("the publish-failure alarm watches the real publish function", () => {
    const fns = templates.jobs.findResources("AWS::Lambda::Function");
    const publishLogicalId = Object.entries(fns).find(
      ([, f]) => (f as any).Properties.Environment !== undefined,
    )?.[0];
    templates.jobs.hasResourceProperties("AWS::CloudWatch::Alarm", {
      Namespace: "AWS/Lambda",
      MetricName: "Errors",
      Dimensions: Match.arrayWith([
        Match.objectLike({
          Name: "FunctionName",
          Value: { Ref: publishLogicalId },
        }),
      ]),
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
