---
title: "Gating a static-site deploy: recover build-time env from the served bundle, and construct the diff s3 sync never gives you"
date: 2026-08-18
category: best-practices
module: apps/web (static site upload to S3 + CloudFront)
problem_type: best_practice
component: development_workflow
severity: high
applies_when:
  - "Shipping a client bundle whose build reads environment variables that are not committed, where an unset variable falls back to a placeholder instead of failing"
  - "Uploading built assets with `aws s3 sync --delete`, where the flag can remove files the new build did not happen to produce"
  - "Needing to prove a deploy changed only what was intended, on a pipeline that has no `cdk diff` equivalent"
  - "Deciding whether a service worker will let a deploy reach players who already have the site cached"
tags: [static-site, s3-sync, cloudfront, vite, build-time-env, deploy-safety, placeholder-default, service-worker, bundle-guard]
related_components: [apps/web, s3, cloudfront, service-worker, runbook]
---

# The served bundle is both the record of the last deploy and the diff for the next one

## Context

Shipping the tutorial (commit `f4f1965` on `main`) meant a web-client deploy: build `apps/web`, `aws s3 sync` the output to the site bucket, invalidate CloudFront. Three commands, no infrastructure change, nothing that touches the API.

Two facts made that riskier than it looks.

**The build reads an uncommitted environment variable and silently substitutes a placeholder when it is missing.** `apps/web/src/config.ts:17-19`:

```ts
export const googleClientId: string =
  (import.meta.env?.VITE_GOOGLE_CLIENT_ID as string | undefined) ??
  'mowkoban-dev.apps.googleusercontent.com';
```

A build with `VITE_GOOGLE_CLIENT_ID` unset does not fail, warn, or look different. It emits a bundle of near-identical size in which every Google sign-in is broken, because the API verifies the GIS credential against its own copy of the client ID as the audience and then re-checks it (`services/api/src/auth/google.ts:33,39` — `if (payload.aud !== clientId) throw new InvalidCredentialError('audience mismatch')`). `docs/runbook.md:43` already records that this one value feeds two places — CDK context *and* `VITE_GOOGLE_CLIENT_ID` at web build time — and that "the GIS credential audience must match on both sides."

During this session a verification build was produced first, without that variable set, purely to run tests and the bundle guard. That artifact was one `s3 sync` away from being the thing that shipped.

**`s3 sync --delete` deletes.** The runbook's upload step uses `--delete`, which is correct — it reaps superseded hashed assets — but it is also the one command in the sequence that can remove something the new build did not reproduce.

And unlike the CDK path, **there is no diff engine here.** `cdk diff` will synthesize your inputs and mechanically compare them against what is deployed; `aws s3 sync` has no equivalent. The gate has to be built by hand.

## Guidance

### The recovery: the served bundle is the record

The build-time value is not in the repo, so the deployed artifact is the record — the same principle as recovering CDK context from a running stack, applied one layer out. For a client bundle there are two independent sources, and using both is what makes it a check rather than a guess:

**1. The system that must agree with it.** The API validates the credential audience, so its copy of the client ID is authoritative for what a working sign-in requires:

```sh
aws lambda get-function-configuration --function-name <ApiFn> \
  --query "Environment.Variables.GOOGLE_CLIENT_ID" --output text
```

(Query the single key. The same environment block holds `ORIGIN_VERIFY_SECRET` — never dump the whole map.)

**2. The bundle currently being served.** This is the stronger check, and it needs no credentials at all, because a client bundle is public by construction:

```sh
curl -s https://<site>/ -o live-index.html
ASSET=$(grep -o 'assets/main-[A-Za-z0-9_-]*\.js' live-index.html | head -1)
curl -s "https://<site>/$ASSET" -o live-main.js

grep -c "<recovered-client-id>" live-main.js        # want 1
grep -c "mowkoban-dev.apps.googleusercontent.com" live-main.js   # want 0
```

The second grep is the one that carries weight. Confirming the real value is present says the recovered string is *plausible*; confirming the **placeholder is absent** says the currently-working deploy was not itself built with the fallback. Without it you can recover a value, match it, and still be matching against a bundle that was already broken.

### The gate: construct the diff, in two halves

`s3 sync` gives you nothing to compare, so build both halves yourself before uploading.

**Content — does the new artifact carry the recovered inputs?** Re-run the same greps against `dist/` after building, and add whatever else must never ship. Here that is the dev-only inverted test theme, which `apps/web/src/styles/theme-inverted.dev.ts:1-6` says is dead-code-eliminated from production builds:

```sh
grep -c "<recovered-client-id>" apps/web/dist/assets/main-*.js   # want 1
grep -c "mowkoban-dev.apps"     apps/web/dist/assets/main-*.js   # want 0
grep -c "Inverted (test)"       apps/web/dist/assets/main-*.js   # want 0
```

**Inventory — what would `--delete` actually remove?** List both sides and diff them *before* the sync, not after:

```sh
(cd apps/web/dist && find . -type f | sed 's|^\./||' | sort) > dist-files.txt
aws s3 ls s3://<bucket>/ --recursive | awk '{print $4}' | sort > bucket-files.txt

comm -23 bucket-files.txt dist-files.txt   # would be DELETED
comm -13 bucket-files.txt dist-files.txt   # would be ADDED
```

A healthy build-only deploy shows a symmetric swap of hashed assets and nothing else. This run deleted three (`main-CBFUpbQ9.js`, its `.map`, `main-CQ4QmyrI.css`) and added three, with all sixteen sprites, `index.html`, `sw.js`, the manifest and the icon present on both sides — 25 files before, 25 after. Any *asset* appearing on the delete side that is not a superseded hashed build output means the build did not produce something the bucket is serving, and `--delete` is about to take it away.

### Then verify against the live site, not the build

After `aws s3 sync` and `aws cloudfront create-invalidation --paths "/*"`, wait for the invalidation to report `Completed` and re-run the content greps against the **served** bundle. A local `dist/` that is correct proves the build; only the served bytes prove the deploy. Re-check the static assets the app depends on but the bundle does not contain, too — here, that the sprite PNGs still return 200 after a `--delete` sync.

### The service-worker question, and why it did not need an answer here

A PWA can cache a shell so effectively that a correct deploy never reaches returning players. Whether it does is a property of the fetch strategy, so read it rather than reflexively bumping the cache version. `apps/web/src/sw.ts`'s fetch handler treats navigations network-first with the cached shell only as an offline fallback, and `SHELL_URLS` lists no hashed assets. A returning player therefore fetches the new `index.html`, which names new hashed filenames, which miss the cache and are fetched fresh. No `CACHE_VERSION` bump was needed, because caching *behavior* did not change and no new sprite was added — the condition the runbook attaches that bump to (the runbook's art-swap step, which pairs the bump with adding a new theme's sprite URLs to `SHELL_URLS`).

## Why This Matters

**The generalizable insight: on a pipeline with no diff engine, the deployed artifact is both halves of the gate — the record of what the last deploy was built from, and the baseline the next deploy is diffed against.** A static bundle is unusually good at this job because it is public: verifying it costs a `curl` and a `grep`, needs no credentials, and reads the exact bytes a user receives.

Three things underneath that travel further than this repo.

**A placeholder default is a wrong answer wearing the shape of a right one.** `?? 'mowkoban-dev.apps.googleusercontent.com'` exists so `pnpm dev` works without secrets, which is genuinely useful. The same expression converts a missing production input from a loud build failure into a silent runtime outage. This is the identical idiom, in a different language and layer, to the CDK `tryGetContext(...) ?? <plausible value>` trap already documented in this repo — which is itself the point: the pattern is a property of "optional input with a friendly fallback," not of any one tool.

**Absence is the assertion worth making.** Checking that the right value is present is the intuitive check and the weaker one. Checking that the *wrong* value is absent is what actually discriminates, because a bundle built with the placeholder also contains a syntactically valid client ID. The same asymmetry appears in the negative greps for the dev-only theme: "the production build is clean" is a claim about what is missing.

**Green local gates say nothing about deploy inputs.** Typecheck, lint, 164 unit tests, 28 e2e specs and `bundle-guard` all passed against the build that had no client ID set, because not one of them exercises `VITE_GOOGLE_CLIENT_ID` — the e2e suite mocks the network and never completes a real Google sign-in. `bundle-guard` enforces a 50 KB gzip budget and asserts no generator or signature code ships (`apps/web/scripts/bundle-guard.mjs:25-36`); it is a strong gate on the *shape* of the bundle and a silent one on its *configuration*. A test suite that cannot fail on a wrong deploy input is not evidence about deploy inputs.

The cost asymmetry justifies the ceremony: four extra commands and roughly a minute, against a total sign-in outage that leaves a clean deploy log, passing CI, and a correctly-rendering site.

## When to Apply

**Apply this when any two of these hold:**

- The client build reads environment variables that are not committed, and unset means fallback rather than failure.
- The upload step can delete (`--delete`, `--prune`, a mirroring publisher).
- The publish pipeline has no built-in plan/diff step to compare intent against deployed reality.
- The artifact is fetchable, so the currently-served copy can be read back without credentials.

**Where it applies with less force:**

- If every build input is committed or derived, recovery has no work to do and the inventory diff is the only half worth keeping.
- On a first deploy to an empty bucket there is no served artifact to recover from — the artifact-as-record step needs a *re*-deploy.
- If the build fails hard on missing required env, the content half collapses into a build error, which is where it belongs.

**The honest weakness, and what would fix it.** What ran here was a procedure, not an enforcement — it depends on the operator performing it. Two designs would enforce it instead, neither implemented:

1. **Fail the production build on a placeholder.** Keep the fallback for `import.meta.env.DEV`, and throw when `import.meta.env.PROD` sees the dev client ID. This converts the whole class of mistake into a build error. The cost is that `pnpm build` stops working as a smoke test without secrets — which is exactly what it was used for earlier in this session, so the ergonomic loss is real rather than hypothetical.
2. **Move the greps into a script beside `bundle-guard`.** `bundle-guard` already reads `dist/` and already asserts absence (forbidden identifiers). A `deploy-guard` that takes the expected client ID and refuses to pass on the placeholder would make the content half mechanical and CI-visible. The inventory half would still need the live bucket, so it stays operator-side.

## Examples

**The two-sided recovery, and why the negative grep is the one that matters.** Recovering the client ID from the Lambda gives a candidate; confirming it against the served bundle turns the candidate into a fact. This run: the recovered value appeared exactly once in the live bundle, and the placeholder appeared zero times — so the currently-working deploy was itself correctly built, which is what makes it a valid baseline.

**The build that must not ship.** Both builds in this session succeeded, produced a single ~69.5 KB chunk, and passed `bundle-guard` with essentially identical gzip totals (23,960 B vs 23,970 B — a ten-byte difference, entirely within noise). Nothing in the build output distinguishes them. Only a grep for the placeholder does.

**Verifying the deploy against production rather than against `dist/`:**

```sh
ASSET=$(curl -s https://mowkoban.com/ | grep -o 'assets/main-[A-Za-z0-9_-]*\.js' | head -1)
curl -s "https://mowkoban.com/$ASSET" -o new-main.js
grep -c "<recovered-client-id>" new-main.js                  # 1
grep -c "mowkoban-dev.apps.googleusercontent.com" new-main.js # 0
curl -s -o /dev/null -w "%{http_code}\n" https://mowkoban.com/tiles/tallgrass1.png  # 200
```

The sprite check is there because `--delete` ran: the PNGs are shipped from `apps/web/public/`, so they are only in the bucket for as long as each build keeps reproducing them.

**Where the runbook already helps, and where it stops.** The runbook's config table names the dual role of `googleClientId`, and its upload step puts `VITE_GOOGLE_CLIENT_ID=...` in the build command. Both are correct. Neither said what happens when it is omitted, where to recover the value, or that `--delete` deserves a look before it runs — which was the gap this document filled. **The runbook has since closed it**, and cites this doc by name in two places: the recover-from-Lambda, bundle-guard, pre-sync-diff, verify-against-served sequence now appears in the deploy procedure itself, several times over. What remains uniquely here is the reasoning — why the artifact rather than the source is the thing to check — which is the part a checklist cannot carry.

## Related

- `docs/solutions/best-practices/recover-cdk-context-from-live-stack-before-ssm-redeploy.md` — the same principle one layer in: uncommitted deploy-time inputs with placeholder defaults, recovered from the running system and gated on a diff. Read that one for the CloudFormation path, where `cdk diff` supplies the gate; read this one for the static-asset path, where no diff engine exists and the gate has to be constructed. The shared root cause — `?? <plausible value>` on an optional deploy input — is why both exist.
- `docs/solutions/best-practices/falsifiable-verification-guards.md` — why the placeholder-absent grep is the load-bearing assertion. A check that only confirms the value you expect cannot fail in the direction the risk lies.
- `docs/solutions/integration-issues/google-gis-signin-button-strict-csp-embed.md` — the sign-in flow that a wrong client ID breaks, and the surface where the breakage would first be visible.
- `docs/solutions/developer-experience/playwright-e2e-prod-build-cannot-exercise-dev-only-features.md` — the same blind spot from the testing side: what the production-build e2e harness structurally cannot exercise, which is part of why green gates said nothing about the deploy input here.
- `docs/runbook.md`, step 4 of the deploy sequence — the operational commands. This doc explains what to check around them.
