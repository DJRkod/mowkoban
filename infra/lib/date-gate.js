// CloudFront Function (cloudfront-js 2.0 runtime), associated on viewer-request
// for the puzzles/* behavior (KTD6).
//
// Blocks pre-published FUTURE puzzle files: /puzzles/YYYY-MM-DD.json returns 404
// only while "now" is strictly before that date's earliest valid instant anywhere
// on Earth — 00:00 at UTC+14, i.e. D 00:00:00 UTC minus 14 hours — minus a 1-hour
// grace margin. Past dates always pass: the archive (R17/U14) reads them.
//
// The window math is pinned by shared test vectors in
// packages/game-core/src/window-vectors.json, which the server-side date-window
// check (KTD7, U10) consumes too, so the two runtimes cannot drift.

var HOUR_MS = 3600000;
var EARLIEST_TZ_OFFSET_MS = 14 * HOUR_MS; // UTC+14 (Line Islands)
var GRACE_MS = HOUR_MS; // 1-hour clock-skew grace

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- cloudfront-js entry point; the runtime calls handler() by name
function handler(event) {
  var request = event.request;
  var match = /^\/puzzles\/(\d{4})-(\d{2})-(\d{2})\.json$/.exec(request.uri);
  if (!match) {
    // Not a dated puzzle file; let it through untouched.
    return request;
  }
  var year = parseInt(match[1], 10);
  var month = parseInt(match[2], 10);
  var day = parseInt(match[3], 10);
  var dayStartUtcMs = Date.UTC(year, month - 1, day);
  var gateOpensAtMs = dayStartUtcMs - EARLIEST_TZ_OFFSET_MS - GRACE_MS;
  if (Date.now() < gateOpensAtMs) {
    return {
      statusCode: 404,
      statusDescription: "Not Found",
      headers: {
        "cache-control": { value: "no-store" }
      }
    };
  }
  return request;
}
