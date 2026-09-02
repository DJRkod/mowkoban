import { CfnOutput, Duration, Fn, Stack, type StackProps } from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as targets from "aws-cdk-lib/aws-route53-targets";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as ssm from "aws-cdk-lib/aws-ssm";
import type { Construct } from "constructs";
import path from "node:path";
import { packageDir } from "./stub-fn";

const here = packageDir(import.meta.url);

const DOMAIN_NAME = "mowkoban.com";

// KTD15 CSP + frame-ancestors delivered via the same header.
const contentSecurityPolicy = (frameAncestors: string): string =>
  [
    "default-src 'self'",
    "script-src 'self' https://accounts.google.com/gsi/client",
    "frame-src https://accounts.google.com/gsi/",
    "connect-src 'self' https://accounts.google.com/gsi/",
    // Without style-src, default-src 'self' blocks the GIS button stylesheet
    // and the button renders as unstyled fallback markup (giant G, raw text).
    "style-src 'self' https://accounts.google.com/gsi/style",
    `frame-ancestors ${frameAncestors}`,
  ].join("; ");

const CONTENT_SECURITY_POLICY = contentSecurityPolicy("'none'");

/**
 * The admin bench's policy: identical to the live one except that it permits
 * SAME-ORIGIN framing.
 *
 * The bench renders the app inside a frame so its media queries, dynamic
 * viewport units and container queries resolve against the chosen device
 * dimensions rather than the surrounding window — a CSS-scaled preview would
 * show the desktop layout at reduced size and look convincing while being
 * wrong. `frame-ancestors 'none'` blocks even same-origin framing, so the
 * bench cannot work under the live policy.
 *
 * This is scoped to the bench behavior, which serves a separate bucket. The
 * live site keeps `'none'` and is still un-embeddable by anyone, including
 * itself.
 */
const BENCH_CONTENT_SECURITY_POLICY = contentSecurityPolicy("'self'");

export interface EdgeStackProps extends StackProps {
  /** `https://{id}.execute-api.{region}.amazonaws.com` token from the ApiStack. */
  readonly apiEndpoint: string;
  /**
   * DNS/TLS gate. `cdk synth` must work with no AWS credentials, but
   * `HostedZone.fromLookup` needs account credentials and an env-bound stack.
   * Pass `--context domainEnabled=true` (with CDK env credentials, stack in
   * us-east-1 — the region ACM requires for CloudFront certificates) to create
   * the zone lookup, DNS-validated certificate, domain aliases, and alias
   * records. Default (unset/false): the distribution uses its *.cloudfront.net
   * domain and synth performs no lookups.
   */
  readonly domainEnabled: boolean;
}

/**
 * S3 site + puzzles buckets (Block Public Access ALL, OAC-only reads), the
 * single CloudFront distribution with the explicit KTD15 behavior split, the
 * KTD6 date-gate CloudFront Function, security headers, and (context-gated)
 * mowkoban.com DNS + ACM.
 */
export class EdgeStack extends Stack {
  readonly distribution: cloudfront.Distribution;
  readonly siteBucket: s3.Bucket;
  readonly puzzlesBucket: s3.Bucket;
  readonly testBucket: s3.Bucket;

  constructor(scope: Construct, id: string, props: EdgeStackProps) {
    super(scope, id, props);

    const bucketDefaults = {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
    } as const;

    this.siteBucket = new s3.Bucket(this, "SiteBucket", bucketDefaults);
    this.puzzlesBucket = new s3.Bucket(this, "PuzzlesBucket", bucketDefaults);
    /* The admin bench gets storage of its own rather than a prefix in the site
     * bucket. The live publish syncs with `--delete`, which would erase a
     * shared prefix on every deploy unless someone remembered an exclude; a
     * separate bucket removes the class of mistake instead of documenting it.
     * It is also what lets the bench carry its own response-headers policy. */
    this.testBucket = new s3.Bucket(this, "TestBucket", bucketDefaults);

    const dateGate = new cloudfront.Function(this, "DateGate", {
      code: cloudfront.FunctionCode.fromFile({
        filePath: path.join(here, "date-gate.js"),
      }),
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      comment:
        "404 for puzzles/YYYY-MM-DD.json beyond the global window's future edge (KTD6)",
    });

    // Strips the /test prefix so the bench bucket's root-level keys resolve.
    const testPrefix = new cloudfront.Function(this, "TestPrefix", {
      code: cloudfront.FunctionCode.fromFile({
        filePath: path.join(here, "test-prefix.js"),
      }),
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      comment: "Rewrite /test/* to the bench bucket's root keys",
    });

    /* Sends the bare /test to /test/. Runs on the DEFAULT behavior, so it is on
     * the path of every live request — which is why it does exactly one string
     * comparison and returns everything else untouched. The alternative, a
     * `test*` behavior pattern, would also capture /testing and /tests and
     * route real traffic to the bench bucket. */
    const testRedirect = new cloudfront.Function(this, "TestRedirect", {
      code: cloudfront.FunctionCode.fromFile({
        filePath: path.join(here, "test-redirect.js"),
      }),
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      comment: "301 the bare /test to /test/",
    });

    const responseHeaders = new cloudfront.ResponseHeadersPolicy(
      this,
      "SecurityHeaders",
      {
        securityHeadersBehavior: {
          strictTransportSecurity: {
            accessControlMaxAge: Duration.days(365 * 2),
            includeSubdomains: true,
            preload: true,
            override: true,
          },
          contentTypeOptions: { override: true }, // X-Content-Type-Options: nosniff
          referrerPolicy: {
            // Not SAME_ORIGIN: the GIS button iframe needs the embedding
            // origin in the Referer, or accounts.google.com/gsi/button
            // rejects it 400 ("origin is not allowed") and GIS falls back
            // to unstyled markup. This policy sends origin-only cross-site.
            referrerPolicy:
              cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
            override: true,
          },
          contentSecurityPolicy: {
            contentSecurityPolicy: CONTENT_SECURITY_POLICY,
            override: true,
          },
        },
      },
    );

    /* Same headers as the live site apart from frame-ancestors — see
     * BENCH_CONTENT_SECURITY_POLICY. Attached only to the /test/* behavior. */
    const benchResponseHeaders = new cloudfront.ResponseHeadersPolicy(
      this,
      "BenchSecurityHeaders",
      {
        securityHeadersBehavior: {
          strictTransportSecurity: {
            accessControlMaxAge: Duration.days(365 * 2),
            includeSubdomains: true,
            preload: true,
            override: true,
          },
          contentTypeOptions: { override: true },
          referrerPolicy: {
            referrerPolicy:
              cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
            override: true,
          },
          contentSecurityPolicy: {
            contentSecurityPolicy: BENCH_CONTENT_SECURITY_POLICY,
            override: true,
          },
        },
      },
    );

    // The shared origin-verify secret lives in SSM, never in code (no-secrets
    // risk entry). Resolved as a CloudFormation SSM parameter at deploy time;
    // the API rejects requests missing it (enforced in services/api, U10/U18).
    const originVerifySecret = ssm.StringParameter.valueForStringParameter(
      this,
      "/mowkoban/origin-verify",
    );

    // apiEndpoint is "https://{id}.execute-api...", HttpOrigin needs the bare
    // domain; split on "/" and take index 2.
    const apiDomain = Fn.select(2, Fn.split("/", props.apiEndpoint));
    const apiOrigin = new origins.HttpOrigin(apiDomain, {
      protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
      customHeaders: { "x-origin-verify": originVerifySecret },
    });

    // Context-gated DNS/TLS — see EdgeStackProps.domainEnabled.
    let certificate: acm.ICertificate | undefined;
    let zone: route53.IHostedZone | undefined;
    if (props.domainEnabled) {
      zone = route53.HostedZone.fromLookup(this, "Zone", {
        domainName: DOMAIN_NAME,
      });
      certificate = new acm.Certificate(this, "Cert", {
        domainName: DOMAIN_NAME,
        validation: acm.CertificateValidation.fromDns(zone),
      });
    }

    this.distribution = new cloudfront.Distribution(this, "Distribution", {
      comment: "mowkoban.com",
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      // Default behavior: static shell, long-cache hashed assets.
      defaultBehavior: {
        // The `as IBucket` assertions work around an aws-cdk-lib typing quirk
        // under exactOptionalPropertyTypes (Bucket.isWebsite optionality).
        origin: origins.S3BucketOrigin.withOriginAccessControl(
          this.siteBucket as s3.IBucket,
        ),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: responseHeaders,
        functionAssociations: [
          {
            function: testRedirect,
            eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
          },
        ],
      },
      defaultRootObject: "index.html",
      additionalBehaviors: {
        /* The admin bench. Its own bucket, its own headers policy, and no edge
         * caching: it is read by one person a few times a day, so caching buys
         * nothing measurable, while any window in which the edge holds a
         * previous bench build is exactly the stale-artifact failure the bench
         * exists to avoid. */
        "/test/*": {
          origin: origins.S3BucketOrigin.withOriginAccessControl(
            this.testBucket as s3.IBucket,
          ),
          viewerProtocolPolicy:
            cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          responseHeadersPolicy: benchResponseHeaders,
          functionAssociations: [
            {
              function: testPrefix,
              eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
            },
          ],
        },
        // Immutable date-keyed puzzle files behind the KTD6 date gate.
        "puzzles/*": {
          origin: origins.S3BucketOrigin.withOriginAccessControl(
            this.puzzlesBucket as s3.IBucket,
          ),
          viewerProtocolPolicy:
            cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
          responseHeadersPolicy: responseHeaders,
          functionAssociations: [
            {
              function: dateGate,
              eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
            },
          ],
        },
        // API: never cached at the edge; Host must NOT be forwarded (API
        // Gateway routes on its own Host), everything else — cookies included —
        // passes through (KTD15).
        "/api/*": {
          origin: apiOrigin,
          viewerProtocolPolicy:
            cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy:
            cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          responseHeadersPolicy: responseHeaders,
        },
      },
      ...(certificate
        ? { domainNames: [DOMAIN_NAME], certificate }
        : {}),
    });

    if (zone) {
      const target = route53.RecordTarget.fromAlias(
        new targets.CloudFrontTarget(this.distribution),
      );
      new route53.ARecord(this, "AliasA", { zone, target });
      new route53.AaaaRecord(this, "AliasAaaa", { zone, target });

      new CfnOutput(this, "HostedZoneId", {
        value: zone.hostedZoneId,
        description: "Route 53 hosted zone for mowkoban.com",
      });
      // A zone from fromLookup carries no name-server list (only zones
      // created in-stack do); emit it when available so the registrar
      // delegation step can read it straight from the stack outputs.
      if (zone.hostedZoneNameServers) {
        new CfnOutput(this, "NameServers", {
          value: Fn.join(",", zone.hostedZoneNameServers),
          description: "Delegate the registrar to these name servers",
        });
      }
    }

    // Stable identifiers the deploy steps consume (web sync + invalidation,
    // puzzle publish target, DNS checks).
    new CfnOutput(this, "SiteBucketName", { value: this.siteBucket.bucketName });
    new CfnOutput(this, "PuzzlesBucketName", {
      value: this.puzzlesBucket.bucketName,
    });
    new CfnOutput(this, "TestBucketName", {
      value: this.testBucket.bucketName,
      description: "Admin bench publish target (docs/runbook.md)",
    });
    new CfnOutput(this, "DistributionId", {
      value: this.distribution.distributionId,
    });
    new CfnOutput(this, "DistributionDomain", {
      value: this.distribution.distributionDomainName,
    });
  }
}
