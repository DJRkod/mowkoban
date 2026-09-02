// CloudFront Function (cloudfront-js 2.0 runtime), associated on viewer-request
// for the /test/* behavior.
//
// The admin bench is served from its own bucket, whose objects sit at the
// bucket root. Viewers reach it under /test, so the prefix has to come off
// before the request reaches S3:
//
//   /test/                    -> /bench.html
//   /test/app.html            -> /app.html
//   /test/assets/bench-x.js   -> /assets/bench-x.js
//
// The empty-remainder case is here because CloudFront applies
// defaultRootObject only at the distribution root, never to a behavior's own
// sub-path. Without this, /test/ would ask S3 for the key "" and 404.
//
// It maps to bench.html and NOT index.html: the bench build emits bench.html
// (the shell) and app.html (the framed app), and no index.html at all, because
// index.html at the package root belongs to the live app. Pointing this at
// index.html would have 404'd every visit to /test/ -- caught by the bench e2e
// harness before it reached a deploy.
//
// A bare /test never reaches this function -- the behavior pattern is /test/*
// -- so the redirect that adds the trailing slash lives on the default
// behavior instead (test-redirect.js).

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- cloudfront-js entry point; the runtime calls handler() by name
function handler(event) {
  var request = event.request;
  var uri = request.uri;

  if (uri === "/test" || uri === "/test/") {
    request.uri = "/bench.html";
    return request;
  }

  if (uri.indexOf("/test/") === 0) {
    var stripped = uri.substring(5);
    // A directory-style path has no S3 key of its own; serve its index.
    request.uri = stripped.charAt(stripped.length - 1) === "/" ? stripped + "index.html" : stripped;
  }

  return request;
}
