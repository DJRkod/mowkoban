---
title: "A harness without the production policy proves nothing: give every harness the headers its target serves"
date: 2026-10-11
category: developer-experience
module: apps/web (vite preview harnesses), infra/lib/csp.ts
problem_type: best_practice
component: test-harness
severity: high
applies_when:
  - "An e2e harness serves the app from a local server rather than the real edge"
  - "Production adds response headers the local server does not — CSP, COOP/COEP, Permissions-Policy, HSTS"
  - "A feature works locally and does nothing in production, with every test green"
  - "Deciding whether a passing suite is evidence about production at all"
tags: [csp, security-headers, e2e, test-harness, fidelity, production-only, compounding]
---

## The problem

The Halloween theme shipped on 2026-09-22 and was **dead in production from the
day it deployed**. It set `data-theme="halloween"` on the root element and
changed nothing: no sprites, no tints, a green board.

Nothing caught it for three weeks. Unit tests passed, e2e passed, CI was green,
the feature had been reviewed.

The theme delivered its generated rules by appending a `<style>` element at
registration. The site's CSP is `style-src 'self'` with no `'unsafe-inline'`,
so the browser left that element in the DOM and never applied it — `tag.sheet`
is `null`. The CSS was perfect and inert.

## Why the suite could not see it

`vite preview` served the production CSP to the **bench** harness and not to
the **live** one. The config said so in as many words:

> Preview only. `vite preview` is what the bench e2e harness serves from, so
> giving it the production policy is what lets that harness fail on a CSP
> mistake instead of passing blind. **The live harness is unaffected:
> CloudFront supplies the real header in production either way.**

That last sentence is true and is the whole bug. CloudFront does supply the
header in production — which is exactly why the harness needed it too. A
harness missing a production constraint cannot fail on that constraint. It is
not a weaker test; it is not a test of that property at all.

The asymmetry is what made it invisible. One harness had the policy, one did
not, and the feature happened to live in the half that did not. The bug
surfaced only when the theme was exposed on the bench for an unrelated reason
and someone said "the picker appears, but barely changes anything."

## The rule

**Every harness carries the headers its target serves.** If production sends a
policy, the server the tests run against sends it too. The cost is that a
blocked resource fails a test; the alternative is that it fails a user.

This is the mirror of a trap already recorded here:
[[playwright-e2e-prod-build-cannot-exercise-dev-only-features]] — a *prod*
harness cannot exercise a *dev-only* branch. Together they are one rule with
two faces: **a harness proves something about its target only where the two
agree.** Check both directions:

| Direction | Failure |
| --- | --- |
| Harness has something production lacks | dev-only code "works" and is compiled out of the shipped artifact |
| Harness lacks something production has | production-only constraint never fires, so nothing is tested against it |

Headers are the easy half to forget, because nothing in the app references
them. Grep for what the edge adds — security headers, redirects, rewrites,
compression, auth at the CDN — and ask which harness sees each one.

## Applying it

Put the policy in one module and give every consumer the same value. In this
repo `infra/lib/csp.ts` is imported by the CDK stack *and* by
`apps/web/vite.config.ts`, so the header a test sees and the header CloudFront
sends cannot drift:

```ts
preview: {
  headers: {
    'content-security-policy': isBenchMode(mode)
      ? BENCH_CONTENT_SECURITY_POLICY
      : CONTENT_SECURITY_POLICY,
  },
},
```

Both harnesses, each with the policy its own target serves.

## What the fix was, and what it was not

The repair was **not** to relax the CSP. `'unsafe-inline'` would have fixed the
symptom in one line and weakened the policy for every page, including the
sign-in surface it was tightened around.

It was to stop needing an inline style: the theme's rules now ship as a real
stylesheet imported by its module, which `style-src 'self'` permits
unambiguously, works on every engine, and lets Vite rewrite `url()` for the
build's base.

`adoptedStyleSheets` also survives the policy and was the tempting one-line
fix. It was rejected because its exemption from `style-src` is an unspecified
gap rather than a guarantee, and because it needs Safari 16.4+ — below which
the fallback is the blocked path. That is the same shape of silent,
production-only failure as the bug itself.

## Related

- [[playwright-e2e-prod-build-cannot-exercise-dev-only-features]] — the other
  direction of the same fidelity rule.
- [[assert-the-effect-not-the-signal]] — the second reason this survived: even
  with the policy, the tests asserted things that stayed true while the feature
  was dead.
- [[two-documents-two-caches]] — found in the same investigation.
