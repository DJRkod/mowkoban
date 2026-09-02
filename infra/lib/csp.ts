/* The site's Content-Security-Policy, as a pure function.
 *
 * Lives in its own module with no CDK imports because three places need the
 * same string and a copy in any of them is a silent divergence:
 *
 *   - infra/lib/edge-stack.ts   the header CloudFront actually serves
 *   - apps/web/vite.config.ts   the header `vite preview` serves the bench
 *                               e2e harness, so that harness can see a CSP
 *                               problem instead of passing blind
 *   - apps/web/test/            a check that the two agree
 *
 * The bench e2e suite previously ran against a preview server with no CSP at
 * all, which is why a policy that blocked the bench's own iframe passed every
 * gate.
 */

/** Where the Google Identity Services iframe is served from. */
export const GSI_FRAME_SRC = "https://accounts.google.com/gsi/";

/**
 * KTD15 CSP. Two directives vary between the live site and the bench, and they
 * are separate parameters on purpose:
 *
 *   frameAncestors — who may embed THIS page.
 *   frameSrc       — what THIS page may embed.
 *
 * Conflating them is the bug this signature exists to prevent. The bench needs
 * both relaxed to `'self'`: one so the frame is allowed to hold the app, the
 * other so the shell is allowed to load it. `frame-src` is present rather than
 * absent, so it does NOT fall back to `default-src 'self'` — a same-origin
 * iframe is refused unless `'self'` is listed explicitly, and the page sees no
 * error it can report.
 */
export function contentSecurityPolicy(
  frameAncestors: string,
  frameSrc: string = GSI_FRAME_SRC,
): string {
  return [
    "default-src 'self'",
    "script-src 'self' https://accounts.google.com/gsi/client",
    `frame-src ${frameSrc}`,
    "connect-src 'self' https://accounts.google.com/gsi/",
    // Without style-src, default-src 'self' blocks the GIS button stylesheet
    // and the button renders as unstyled fallback markup (giant G, raw text).
    "style-src 'self' https://accounts.google.com/gsi/style",
    `frame-ancestors ${frameAncestors}`,
  ].join("; ");
}

/** The live site: un-embeddable, and it embeds nothing but the GIS iframe. */
export const CONTENT_SECURITY_POLICY = contentSecurityPolicy("'none'");

/**
 * The admin bench: the live policy with same-origin framing permitted in both
 * directions, so its viewport frame can hold and load the app.
 *
 * Scoped to the /test/* behavior, which serves a separate bucket. The live site
 * keeps `'none'` and stays un-embeddable by anyone, including itself.
 */
export const BENCH_CONTENT_SECURITY_POLICY = contentSecurityPolicy(
  "'self'",
  `'self' ${GSI_FRAME_SRC}`,
);
