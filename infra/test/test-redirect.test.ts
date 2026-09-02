import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const code = readFileSync(path.join(here, "..", "lib", "test-redirect.js"), "utf8");

const handler = new Function(`${code}; return handler;`)() as (event: {
  request: { uri: string };
}) => { uri?: string; statusCode?: number; headers?: Record<string, { value: string }> };

/* This function is associated with the DEFAULT behavior, so it runs on every
 * request to the live site. The passthrough cases below are the ones that
 * matter: a redirect that misfires is visible immediately, while a function
 * that quietly mangles a live request is not. */
describe("test-redirect CloudFront function", () => {
  it("passes every live path through as the same object, untouched", () => {
    for (const uri of [
      "/",
      "/index.html",
      "/sw.js",
      "/manifest.webmanifest",
      "/icon.svg",
      "/tiles/grass1.png",
      "/puzzles/2026-09-01.json",
      "/api/v1/result",
      "/assets/main-DdCWvgJi.js",
    ]) {
      const request = { uri };
      const result = handler({ request });
      // Identity, not equality: proves nothing was rebuilt and no field lost.
      expect(result).toBe(request);
      expect(result.uri).toBe(uri);
      expect(result.statusCode).toBeUndefined();
    }
  });

  it("passes lookalike paths through rather than capturing them", () => {
    // The reason this function exists rather than a `test*` behavior pattern:
    // CloudFront patterns support only `*`, so `test*` would route these to
    // the bench bucket.
    for (const uri of ["/testing-page", "/tests", "/test-drive", "/testimonials/2026"]) {
      expect(handler({ request: { uri } }).uri).toBe(uri);
    }
  });

  it("does not capture paths already under the bench", () => {
    // Those belong to the /test/* behavior, which never reaches this function.
    expect(handler({ request: { uri: "/test/" } }).uri).toBe("/test/");
    expect(handler({ request: { uri: "/test/app.html" } }).uri).toBe("/test/app.html");
  });

  it("sends the bare /test to /test/", () => {
    const result = handler({ request: { uri: "/test" } });
    expect(result.statusCode).toBe(301);
    expect(result.headers?.["location"]?.value).toBe("/test/");
  });

  it("does not let the redirect be cached", () => {
    // The redirect is cheap and the bench must never be reached through a
    // stale intermediary decision.
    expect(handler({ request: { uri: "/test" } }).headers?.["cache-control"]?.value).toBe(
      "no-store",
    );
  });
});
