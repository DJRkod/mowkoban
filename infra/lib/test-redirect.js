// CloudFront Function (cloudfront-js 2.0 runtime), associated on viewer-request
// for the DEFAULT behavior — every live request runs through it.
//
// It exists to do one thing: send the bare /test to /test/, so the address a
// person actually types reaches the bench.
//
// Why it cannot be solved by the behavior pattern instead: CloudFront path
// patterns support only `*`, so the natural-looking `test*` would also capture
// /testing, /tests, and any future live path beginning with those letters, and
// route real traffic to the bench bucket. `/test/*` matches exactly the right
// set but never matches /test itself, and defaultRootObject applies only at
// the distribution root. Hence this: the narrowest possible exception.
//
// Everything that is not exactly "/test" is returned untouched. That
// passthrough is the load-bearing property here, not the redirect -- this runs
// on every request to the live site.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- cloudfront-js entry point; the runtime calls handler() by name
function handler(event) {
  var request = event.request;

  if (request.uri === "/test") {
    return {
      statusCode: 301,
      statusDescription: "Moved Permanently",
      headers: {
        location: { value: "/test/" },
        "cache-control": { value: "no-store" }
      }
    };
  }

  return request;
}
