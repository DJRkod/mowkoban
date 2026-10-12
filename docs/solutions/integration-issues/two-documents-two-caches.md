---
title: "Two documents, two caches: a framed preview can show a current shell around a stale app"
date: 2026-10-11
category: integration-issues
module: apps/web/src/bench, infra/lib/edge-stack.ts
problem_type: bug
component: admin-bench
severity: high
applies_when:
  - "A page embeds another document of the same app in an iframe"
  - "A preview, bench, or staging surface must show the build that was just published"
  - "Reasoning about whether disabling CDN caching makes something uncacheable"
  - "A published change appears not to have shipped, intermittently or on one screen only"
tags: [caching, cache-control, iframe, cloudfront, bench, staleness, compounding]
---

## The problem

A reader opened the admin bench and reported that the theme picker was missing
at the default 6x6 board, but appeared at any larger size. That report
survived **four** explanations — frame-load timing, viewport clipping, a
service worker, and board size — before the actual cause came out, and three
of those were mine.

It was never about the board size. The bench was showing **a current shell
wrapped around a previous build of the framed app**, and every control that
appeared to fix it worked by changing the frame's URL.

## The two mechanisms, both needed

**1. The CDN cache is not the browser cache.** The `/test/*` behavior had
CloudFront caching disabled, and the runbook recorded that as the whole of
staleness:

> No invalidation step: the `/test/*` behavior has caching disabled, so an
> invalidation would be a no-op and printing one would imply a staleness risk
> the design removed.

CloudFront really did refetch every time — `X-Cache: Miss` on every request.
But the responses carried **no `Cache-Control` header at all**, so the browser
was told nothing and fell back to heuristic caching, reusing documents it was
never given permission to reuse. The edge was fresh and the client was not.

**2. The shell and the frame cache independently.** They are separate
documents. `bench.html` was refetched — which is why the header showed the
build id of the publish that had just run — while `app.html` inside the iframe
came from cache. The displayed build id was *accurate about the shell* and said
nothing about the app underneath it, which is the most misleading possible
failure for a surface whose job is naming the build you are looking at.

And the frame's URL is otherwise stable per scenario:
`app.html?size=6&played=0&signedIn=1&archive=0`. The default scenario is one
fixed URL forever. Touching **any** control changes the query string, misses
the cache, and loads the current app — so whichever control the reader happened
to touch looked like the cause.

## Why a hard reload did not settle it

`Cache-Control: no-store` stops *new* responses being stored. It cannot evict
what a browser already holds, and a cached entry with a heuristic lifetime is
served without revalidating, so the server is never asked.

Worse, the frame is created by script rather than by the shell's markup, so a
hard reload of the shell does not reliably bypass the cache for the frame's own
document. The obvious manual remedy did not work either, which kept the report
alive after the header fix shipped.

## The fix: both halves

**Tell the browser.** `Cache-Control: no-store` on the `/test/*` behavior
(`infra/lib/edge-stack.ts`), asserted in `infra/test/synth.test.ts` — with the
live site deliberately excluded, since it is cached at the edge on purpose and
its service worker owns client updates.

**Make a new build a new URL.** The frame's `src` carries the build id:

```ts
const frameSrc = () =>
  `${props.appPath ?? 'app.html'}${scenarioToSearch(scenario())}` +
  `&build=${encodeURIComponent(props.buildId)}`;
```

The header fixes it going forward; the URL fixes it for everyone who already
has a stale copy, without anyone needing to know to clear anything. Neither
alone was enough — the header shipped first and the report stayed open.

## Generalising

- **"Caching is disabled" always needs "which cache?"** CDN, browser,
  service worker and any proxy between them are four independent answers.
- **Absent is not the same as negative.** No `Cache-Control` is not
  "don't cache"; it licenses the browser to guess.
- **A composed preview is only as fresh as its least-fresh document.** If a
  surface's purpose is "show me what I just published", every document it
  loads needs a per-build identity, not just the outer one.
- **A build id that names only the outer document is worse than none** — it
  converts "I'm not sure what I'm looking at" into false confidence.

## Related

- [[a-harness-without-the-production-policy-proves-nothing]] — found in the
  same investigation; the bench is the surface that exposed both.
- [[assert-the-effect-not-the-signal]] — the bench tests asserted the picker
  existed in a locally-built artifact, which was true and said nothing about
  what a reader's browser was being served.
