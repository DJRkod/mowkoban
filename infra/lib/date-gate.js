// CloudFront Function (cloudfront-js 2.0 runtime), associated on viewer-request
// for the puzzles/* behavior (KTD6).
//
// Blocks a puzzle file until its date is released: /puzzles/YYYY-MM-DD.json
// returns 404 only while "now" is strictly before that date's release instant,
// which is midnight US Central. Past dates always pass: the archive (R17/U14)
// reads them.
//
// This duplicates packages/api-contract/src/release.ts on purpose. The
// cloudfront-js runtime has no module system and no Intl timezone database, so
// the Central offset cannot be imported or looked up — it has to be derived
// here from integer arithmetic. The two implementations are held together by
// the shared vectors in packages/game-core/src/window-vectors.json, which both
// this function's test and the API's window test enumerate. Change one side of
// the rule and you must change the other; adding a vector is what makes a
// drift bug fail in two suites at once.

var HOUR_MS = 3600000;
var CST_OFFSET_HOURS = 6; // US Central standard time, west of UTC
var CDT_OFFSET_HOURS = 5; // US Central daylight time

// The nth Sunday of a month, as a UTC epoch-ms day start. `month` is 0-based.
function nthSundayMs(year, month, n) {
  var firstDow = new Date(Date.UTC(year, month, 1)).getUTCDay();
  var day = 1 + ((7 - firstDow) % 7) + (n - 1) * 7;
  return Date.UTC(year, month, day);
}

// Whether US Central is on daylight time at MIDNIGHT LOCAL on this date.
// Both transitions land at 02:00 local, after the release instant, so the
// transition date itself still carries the outgoing offset: midnight on the
// March date is still CST and midnight on the November date is still CDT.
// That asymmetry is what makes those two puzzle days 23 and 25 hours long.
function isDaylightAtMidnight(year, dayStartUtcMs) {
  var startsOn = nthSundayMs(year, 2, 2); // second Sunday of March
  var endsOn = nthSundayMs(year, 10, 1); // first Sunday of November
  return dayStartUtcMs > startsOn && dayStartUtcMs <= endsOn;
}

function releaseInstantMs(year, month, day) {
  var dayStartUtcMs = Date.UTC(year, month - 1, day);
  var offsetHours = isDaylightAtMidnight(year, dayStartUtcMs)
    ? CDT_OFFSET_HOURS
    : CST_OFFSET_HOURS;
  return dayStartUtcMs + offsetHours * HOUR_MS;
}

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

  // The regex admits shapes the calendar does not (2026-13-45). Date.UTC would
  // roll those over into a real instant, so a nonsense date would silently gate
  // on some other day. Reject them outright instead.
  var dayStartUtcMs = Date.UTC(year, month - 1, day);
  var roundTrip = new Date(dayStartUtcMs);
  if (
    roundTrip.getUTCFullYear() !== year ||
    roundTrip.getUTCMonth() !== month - 1 ||
    roundTrip.getUTCDate() !== day
  ) {
    return {
      statusCode: 404,
      statusDescription: "Not Found",
      headers: {
        "cache-control": { value: "no-store" }
      }
    };
  }

  if (Date.now() < releaseInstantMs(year, month, day)) {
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
