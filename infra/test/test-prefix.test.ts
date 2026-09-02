import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const code = readFileSync(path.join(here, "..", "lib", "test-prefix.js"), "utf8");

// Same harness as date-gate.test.ts: the cloudfront-js runtime has no module
// system, so the file declares `handler` as a bare global. Evaluate and lift it.
const handler = new Function(`${code}; return handler;`)() as (event: {
  request: { uri: string };
}) => { uri: string };

const rewrite = (uri: string): string => handler({ request: { uri } }).uri;

describe("test-prefix CloudFront function", () => {
  it("serves the shell at the bench root", () => {
    /* defaultRootObject applies only at the distribution root, never to a
     * behavior's sub-path, so without this /test/ asks S3 for the key "".
     *
     * bench.html, not index.html: the bench build emits bench.html and
     * app.html and no index.html, because index.html at the package root is
     * the live app's. Mapping to index.html would 404 every visit to /test/ —
     * which is what this pointed at until the bench e2e harness found it. */
    expect(rewrite("/test/")).toBe("/bench.html");
    expect(rewrite("/test")).toBe("/bench.html");
  });

  it("maps the bench root to a document the build actually emits", () => {
    // Guards the specific mistake above: the target must be one of the two
    // documents the bench build produces.
    expect(["/bench.html", "/app.html"]).toContain(rewrite("/test/"));
  });

  it("strips the prefix from the bench's own documents", () => {
    expect(rewrite("/test/app.html")).toBe("/app.html");
    expect(rewrite("/test/bench.html")).toBe("/bench.html");
  });

  it("strips the prefix from hashed assets", () => {
    expect(rewrite("/test/assets/bench-DTq98wxf.js")).toBe("/assets/bench-DTq98wxf.js");
    expect(rewrite("/test/assets/app-acQT3FQf.css")).toBe("/assets/app-acQT3FQf.css");
    expect(rewrite("/test/assets/app-BWYNidCF.js.map")).toBe("/assets/app-BWYNidCF.js.map");
  });

  it("preserves the query string, which carries the scenario", () => {
    // The shell hands the frame its board size and state in the query; a
    // rewrite that dropped it would silently always show the default board.
    const result = handler({ request: { uri: "/test/app.html" } });
    expect(result.uri).toBe("/app.html");
    // The function never touches querystring, so it survives by construction —
    // this asserts the function returns the SAME request object rather than a
    // reconstructed one that would lose fields it does not know about.
    const request = { uri: "/test/app.html", querystring: "size=16" };
    expect(handler({ request } as never)).toBe(request);
  });

  it("serves an index for a directory-style path inside the bench", () => {
    expect(rewrite("/test/sub/")).toBe("/sub/index.html");
  });

  it("leaves paths outside the bench untouched", () => {
    // This function is only associated with the /test/* behavior, so these
    // should not reach it — but a pattern change must not silently start
    // rewriting live paths.
    for (const uri of ["/", "/index.html", "/puzzles/2026-09-01.json", "/api/v1/result"]) {
      expect(rewrite(uri)).toBe(uri);
    }
  });

  it("does not treat a lookalike prefix as the bench", () => {
    expect(rewrite("/testing-page")).toBe("/testing-page");
    expect(rewrite("/tests/index.html")).toBe("/tests/index.html");
  });
});
