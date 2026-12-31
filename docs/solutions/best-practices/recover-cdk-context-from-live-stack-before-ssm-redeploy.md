---
title: "Recovering deploy-time CDK context from the running stack before any targeted redeploy"
date: 2026-08-17
last_updated: 2026-12-30
category: best-practices
module: infra/api-stack (CDK deploy)
problem_type: best_practice
component: development_workflow
severity: high
applies_when:
  - "Running ANY targeted CDK deploy — a config change, a feature deploy, a sibling stack — against an app whose deploy-time context is not in version control"
  - "Applying an out-of-band config change (e.g. an SSM Parameter Store value) that requires a CDK/CloudFormation redeploy before it takes effect"
  - "The CDK stack's deploy-time context flags (e.g. `-c googleClientId=...`, `-c siteOrigin=...`) have no source of truth committed to the repo, only offline-synth placeholder defaults"
  - "A redeploy that omits or guesses those context flags would succeed with no error while silently reverting production values to the placeholder defaults"
  - "Checking whether main already differs from production before deploying a change on top of it"
  - "Scoping a multi-stack CDK app's deploy so an unrelated sibling stack (e.g. DNS/ACM/CDN, gated on its own context flag) isn't touched by an unrelated config change"
tags: [cdk, cloudformation, deploy-context, iac-safety, cdk-diff, redeploy, stack-dependencies, runbook]
related_components: [infra, ssm, lambda, runbook]
---

# Recover deploy-time context from the deployed artifact, and let the diff prove you recovered it

## Context

Mowkoban's owner gate is an allowlist of Google `sub` values, not a code constant. The API reads it from `ctx.config.ownerSubs` (`services/api/src/counters/routes.ts:139`), which is parsed from the comma-separated `OWNER_SUB` env var at `loadConfigFromEnv`'s `OWNER_SUB` parse in `services/api/src/lib/config.ts`. Infrastructure supplies that env var from SSM Parameter Store: `infra/lib/api-stack.ts:50-53` calls `ssm.StringParameter.valueForStringParameter(this, "/mowkoban/owner-sub")`, and `infra/lib/api-stack.ts:79-83` injects the result as `OWNER_SUB` on `ApiFn`.

The authorization *design* — why an opaque provider sub instead of an email, and why the 403 quotes the caller's own sub back at them so a grant is self-service — is already documented in `docs/solutions/design-patterns/owner-access-sub-allowlist-self-service-grant.md` (shipped in PR #22). This document is the operational other half: **how a grant described there actually reaches production.**

Two facts collide to make that harder than it looks.

**First, editing SSM changes nothing on its own.** `valueForStringParameter` emits a CloudFormation SSM parameter reference, resolved *at deploy time* — the stack comment says so explicitly at `infra/lib/api-stack.ts:42-45` ("Resolved as CloudFormation SSM parameters at deploy time — both parameters must exist before the first deploy"). The running Lambda holds a literal string baked in at the last deploy. A `put-parameter` writes the new allowlist into SSM and leaves the live gate exactly as it was. The API stack must be redeployed for the value to move.

**Second, the redeploy needs inputs that exist nowhere in version control.** `infra/lib/api-stack.ts:55-65` reads two deploy-time knobs from CDK context, each with a placeholder default so that offline `cdk synth` works without credentials:

```ts
const googleClientId =
  (this.node.tryGetContext("googleClientId") as string | undefined) ??
  "unset.apps.googleusercontent.com";
const siteOrigin =
  (this.node.tryGetContext("siteOrigin") as string | undefined) ??
  "https://mowkoban.com";
```

The production values of those two flags are deliberately not committed. So a redeploy that omits `-c googleClientId=... -c siteOrigin=...` does not fail — it *succeeds*, quietly writing the placeholders into the live function's environment.

That is the trap this document exists to close.

## Guidance

### The failure mode you are avoiding

Neither placeholder announces itself. Both are structurally valid strings that the API accepts at boot, so the blast radius is entirely at runtime:

- **`GOOGLE_CLIENT_ID` → every sign-in breaks.** The verifier is constructed from `config.googleClientId` (`services/api/src/index.ts:22`), and `services/api/src/auth/google.ts:33` verifies the GIS credential against that client ID as the audience and `:39` re-checks it (`if (payload.aud !== clientId) throw new InvalidCredentialError('audience mismatch')`). Swap in `unset.apps.googleusercontent.com` and every real credential mismatches. `config.ts:82` marks it `required(...)`, which catches *absent*, not *wrong*.
- **`SITE_ORIGIN` → the Origin allowlist silently shrinks.** `services/api/src/lib/config.ts:76-80` splits the value on commas into `siteOrigins`, and `services/api/src/lib/http.ts:212` rejects any non-GET/HEAD request whose `Origin` is not a member. The runbook records that the production value carries two entries during the DNS window — `https://mowkoban.com,https://<distribution-domain>` (`docs/runbook.md:44`). Falling back to the single-origin default drops a live CloudFront origin, so every state-changing request from that origin starts failing.

CloudFormation reports `UPDATE_COMPLETE` in both cases. The deploy log is clean; the product is broken.

Two further shapes have appeared since, and neither is a placeholder swap — which matters, because "look for the `unset.` string" is not a sufficient check:

- **The variable disappears entirely.** `allPlayersAverageStartDate` has DELIBERATELY no default (`infra/lib/api-stack.ts:66-79`), and the env block omits the key rather than defaulting it (`:96-100`). Omitting the flag is fail-closed by design — the API suppresses the all-player average rather than publishing a partial day's mean — so this one degrades a feature silently instead of breaking it loudly. A diff shows it as a removed key, which is easy to skim past.
- **A resource is destroyed.** `alarmEmails` and `ownerEmail` do not reach any Lambda environment at all; they become SNS email subscriptions (`infra/lib/jobs-stack.ts:107-119`). A deploy omitting them renders a template with no subscriptions, so the diff shows `[-] ... destroy` and the alarms survive with nobody listening. The stack's own comment records this happening (`infra/lib/jobs-stack.ts:94`).

A third hazard sits one level up. `infra/lib/stacks.ts:21-25` gates the app on a separate `domainEnabled` context flag, and `infra/lib/edge-stack.ts:152-155` uses it to decide whether the hosted-zone lookup and the DNS-validated ACM certificate exist at all. An unscoped `cdk deploy --all` with incomplete context therefore does not just risk the API env — it can disturb TLS and DNS on a sibling stack you never intended to touch.

### The procedure

Five steps. Steps 2, 3 and 5 are the ones that carry the insight; the rest is hygiene.

**1. Read before you write. `put-parameter --overwrite` replaces; it does not append.**

```sh
aws ssm get-parameter --name /mowkoban/owner-sub --query Parameter.Value --output text
aws ssm put-parameter --name /mowkoban/owner-sub --type String --overwrite \
  --value "<existing-sub>,<new-sub>"
```

The new value must restate every existing entry. Writing only the new sub does not add an owner — it *replaces* the allowlist with one entry and revokes everyone already on it. Reading first also means the append lands against the live value rather than an assumed one, which matters precisely because the value is not in the repo.

**2. Recover deploy context from the running artifact — not from the repo, not from memory, not from a teammate's shell history.**

The last successful deploy baked its context into the deployed resource. That makes the deployed system the authoritative record of its own deploy-time context. Read it back:

```sh
# Find the physical function name
aws cloudformation describe-stack-resources --stack-name MowkobanApi \
  --query "StackResources[?ResourceType=='AWS::Lambda::Function'].PhysicalResourceId" --output text

# Recover the context values the last deploy used
aws lambda get-function-configuration --function-name <ApiFn> \
  --query "Environment.Variables.{GOOGLE_CLIENT_ID:GOOGLE_CLIENT_ID,SITE_ORIGIN:SITE_ORIGIN}"
```

This works because the mapping from context flag to env var is a plain pass-through in the stack (`infra/lib/api-stack.ts:60-65` → `:93-105`), so the deployed env var *is* the context value. Retyping either flag from memory is guesswork with no error path; reading it back is a lookup with a correct answer.

**The Lambda environment is not the only source, and recovering three of five flags is not recovering the context.** The app now takes five context values across three stacks, and they are readable from three different places:

| Context flag | Recovered from | Missing-value shape |
|---|---|---|
| `googleClientId` | `ApiFn` env `GOOGLE_CLIENT_ID` | placeholder — sign-in breaks |
| `siteOrigin` | `ApiFn` env `SITE_ORIGIN` | placeholder — allowlist shrinks |
| `allPlayersAverageStartDate` | `ApiFn` env `ALL_PLAYERS_AVERAGE_START_DATE` | key removed — feature suppressed |
| `alarmEmails` / `ownerEmail` | `sns list-subscriptions-by-topic` on the alarm topic | subscriptions destroyed |
| `domainEnabled` | whether the Edge stack has a hosted-zone/ACM resource | DNS and TLS resources destroyed |

Enumerate the flags from the source (`grep -rn tryGetContext infra/lib/`) rather than from this table — the set has grown twice already, and a list in a document is exactly the thing that goes stale while the code does not.

**3. Gate the deploy on a one-line diff, after a baseline diff that shows nothing.**

```sh
# Run twice: first from the commit before the change, then from the change.
pnpm --filter @mowkoban/infra exec cdk diff MowkobanApi MowkobanJobs \
  --exclusively --no-change-set \
  -c domainEnabled=true -c googleClientId=<recovered> -c siteOrigin=<recovered> \
  -c allPlayersAverageStartDate=<recovered> -c alarmEmails=<recovered>
```

Pass every flag in the table above, each time. Until 2026-12-30 this example passed only `googleClientId` and `siteOrigin`; deploying with those two alone removes `ALL_PLAYERS_AVERAGE_START_DATE` from the API.

**The baseline answers a question the second diff cannot.** An unexpected line in a single diff has two possible causes: a context value was not recovered, or `main` holds changes nobody deployed. Diffing the commit before the change separates them from the change itself. "There were no differences" proves that the context is right, that nothing undeployed will ship alongside, and that redeploying that commit is a true rollback. If the baseline does show something, stop and explain it before looking at the change.

The Node.js 24 runtime move (PR #81) ran it this way. The baseline showed no differences on either stack. The second diff showed `Runtime` on three functions and nothing else. The clean baseline also settled two expectations carried in from older notes: the `Lambda::Permission` replacement recorded in September did not appear, and the runtime change did not alter the bundled code.

Require the diff to show *exactly* the intended change and nothing else. In this run it was precisely `OWNER_SUB` on `ApiFn` going from one sub to two. Any additional line — a `GOOGLE_CLIENT_ID` delta, a `SITE_ORIGIN` delta, any other resource — means the recovered context is wrong. Stop; do not deploy.

This is the load-bearing step. It converts "did I get the context right?" from a hope into a check, using the same synthesis engine that will perform the deploy. You are not eyeballing your flags; you are asking CDK to compare *the template your flags produce* against *what is deployed*, and the answer is mechanical.

**And on 2026-09-02 it fired, correctly, and was overridden.** The diff showed all three API environment variables changing. They were read as an artifact of diffing with incomplete context — "of course it shows a client-id delta, I didn't pass the flag" — and the deploy went ahead. They were not an artifact. They were an accurate preview of the damage, and sign-in broke for about twenty minutes (`docs/runbook.md:607-625`).

So the gate has a failure mode, and it is not the gate: it is the rationalization that a scary diff is an artifact of how you invoked the tool. **A context delta in the diff is never noise.** `cdk diff` renders the template your flags actually produce; if it shows `GOOGLE_CLIENT_ID` changing, that is precisely what the deploy will do. The correct response to an unexplained line is always to stop and recover the missing value — never to reason about why the tool might be showing it spuriously.

The healthy shape to require: **zero environment changes and zero destroys.** State that as the pass condition before you read the diff, so an unexpected line has to clear a bar you set in advance rather than one you negotiate afterwards.

**4. Scope the change set.**

```sh
pnpm --filter @mowkoban/infra exec cdk deploy MowkobanApi --exclusively \
  -c domainEnabled=true -c googleClientId=<recovered> -c siteOrigin=<recovered> \
  -c allPlayersAverageStartDate=<recovered> -c alarmEmails=<recovered>
```

`--exclusively` keeps `MowkobanData`, `MowkobanEdge`, and `MowkobanJobs` out of the change set entirely, which is what keeps the `domainEnabled` hazard from `infra/lib/stacks.ts:21-25` off the table rather than merely unlikely.

**This protects one direction only, and the 2026-09-02 incident came from the other one.** Naming a stack does not deploy only that stack — CDK also deploys its dependencies. `MowkobanEdge` consumes `MowkobanApi`'s endpoint, so `cdk deploy MowkobanEdge` deploys the API too, and it did so without the API's context. Reading which stack *consumes* a value is not enough; what matters is which stacks the command *deploys*. Before any targeted deploy, check the header of every stack the diff prints — a stack you did not name appearing with differences means its context is about to be applied too (`docs/runbook.md:82-95`). Compare with the go-live commands in the runbook, which deliberately use `cdk deploy --all` with full context (`docs/runbook.md:102` and `:115`) — that is a different operation with a different blast radius.

**5. Verify the negative, not just the positive.**

```sh
aws lambda get-function-configuration --function-name <ApiFn> \
  --query "Environment.Variables.{OWNER_SUB:OWNER_SUB,GOOGLE_CLIENT_ID:GOOGLE_CLIENT_ID,SITE_ORIGIN:SITE_ORIGIN}"
```

Confirm the intended variable changed **and that the recovered ones did not**. Checking only `OWNER_SUB` would pass cleanly on exactly the deploy this whole procedure exists to prevent: a run that granted the new owner *and* replaced the client ID with a placeholder. The recovered values are the ones at risk, so they are the ones that need an after-reading.

Per this session's run, the deploy reported `UPDATE_COMPLETE` in roughly 19 seconds with one resource updated; `OWNER_SUB` held both subs afterwards; `GOOGLE_CLIENT_ID` and `SITE_ORIGIN` read back identical to their pre-deploy values; and an unauthenticated request to the owner endpoint still returned its normal 401 (`services/api/src/auth/sessions.ts:122-125`, the single shared `UNAUTHENTICATED` failure that `requireSession` throws for every session-gated route).

## Why This Matters

**The generalizable insight: when deploy-time inputs are not captured in version control, the deployed artifact is the only remaining record of them. Recover them from it, and make a diff that shows only the intended change the gate that proves you recovered them correctly.**

Two smaller observations sit underneath it, and both travel.

**A placeholder default converts a missing input into a plausible wrong value instead of an error.** The `?? "unset.apps.googleusercontent.com"` idiom at `infra/lib/api-stack.ts:60-65` is genuinely good for its stated purpose — the comment at `:58-59` says the defaults "keep offline synth working," and they do, letting `cdk synth` and CI run with no AWS credentials. But the same expression that makes an under-specified *synth* pleasant makes an under-specified *deploy* dangerous. The default is not a safe fallback in a deploy context; it is a wrong answer wearing the shape of a right one. Anywhere you see `tryGetContext(...) ?? <plausible value>`, the ergonomic win for local work is paid for by the loss of a loud failure in production.

**Partial verification is the same shape of trap.** Verifying only the change you intended reads as diligence, but it is blind in exactly the direction where the risk lives. The collateral variables — the ones you did not set on purpose, the ones that could have silently reverted to a default — are the ones worth reading back. This generalizes past CDK: after any partial config write, check what you did *not* mean to change.

The cost asymmetry is what justifies the ceremony. The correct procedure is four extra commands and under a minute. The failure it prevents is a total sign-in outage with a clean `UPDATE_COMPLETE` in the deploy log and no error anywhere pointing at the deploy — the kind of incident that gets diagnosed from user reports rather than from monitoring, because from the infrastructure's point of view nothing went wrong.

That is no longer a projection. It happened on 2026-09-02, sixteen days after this document was written, on a deploy that was not even aimed at the API. Worth being precise about which part failed: the procedure was correct, documented, and available, and the diff gate produced the right output. What failed was the reading of it. A ceremony that depends on an operator interpreting a diff under time pressure will eventually meet an operator who explains the diff away — which is the strongest argument available for the enforcement designs below, and the reason they are worth more than they looked when this was written.

## When to Apply

**Apply this when all of these hold:**

- A change is made in a resolved-at-deploy-time source (SSM parameter, Secrets Manager secret, any CloudFormation dynamic reference) and requires a stack deploy to take effect.
- The deploy command needs inputs that live outside version control — CDK context flags, `--parameter-overrides`, environment-specific variables.
- Those inputs have defaults that produce a syntactically valid but semantically wrong deployment, rather than failing.
- The stack sits in an app with siblings that carry their own gating flags.

Any two of those four are enough to make the diff gate worth running.

**Where it does not apply, or applies with less force:**

- If every deploy input is committed or derived, `cdk diff` is a nicety rather than a gate; you can reproduce the deploy from the repo alone.
- If the deploy target is a fresh environment with no previously deployed artifact, step 2 has no source to recover from. The artifact-as-record trick works only for *re*-deploys.
- If the placeholder defaults were removed in favor of hard failures, step 3's importance drops considerably — the mistake would surface at synth.

**Honest trade-offs, and what was actually done here.**

What shipped is the *procedure*: commit `84bc014` on `main` corrected the parameter's description in the runbook's config table (`docs/runbook.md:42`, now "comma-separated allowlist of Google `sub` values") and added the runbook's *Granting owner access* section (since renumbered to §9) encoding steps 1–5. That is a documented ceremony, not an enforced one — it depends on the operator following it, which is a real and acknowledged weakness.

Two designs would enforce it instead, neither implemented here:

1. **Commit the non-secret deploy context.** `googleClientId` (a public OAuth client ID) and `siteOrigin` (public URLs) are not secrets. A checked-in `cdk.context.json`-style file, or a per-environment config module, would make the repo the record and delete step 2 entirely. The cost is that the file must be kept in sync with reality by hand — during the go-live DNS window, `siteOrigin` legitimately changes twice (`docs/runbook.md:44` documents the two-entry value; `:120` retires the CloudFront entry once DNS stabilizes), and a stale committed value is its own silent-wrong-value hazard, just relocated. It also spreads environment coupling into the repo for a project that currently keeps all deploy-time knobs in one place.
2. **Fail fast on placeholder values in a non-local deploy.** Keep the defaults for offline synth, but have the stack throw if it sees `unset.apps.googleusercontent.com` while an account/region is bound. This converts the whole class of mistake from a runtime outage into a synth-time error, which is where it belongs. The cost is more branching in stack code and care not to break the offline-synth path that `infra/lib/stacks.ts:23-27` and the `domainEnabled` default are built around.

Both are worth considering; as of 2026-09-04 neither is implemented and only the runbook procedure exists. Design 2 has since earned priority: the 2026-09-02 outage is precisely the failure it converts into a synth-time error, and it is the only one of the two that does not depend on an operator reading a diff correctly.

One false lead to name, because it costs a reader time: `infra/cdk.context.json` **is** tracked in the repo, which looks like design 1 already shipped. It has not — that file is CDK's own cache for environment lookups (currently a single hosted-zone entry) and holds none of the deploy-time flags. The five flags in the table above are still passed only on the command line.

## Examples

**The pass-through that makes artifact-recovery valid.** Context flag to env var, with no transformation in between:

```ts
// infra/lib/api-stack.ts:60-65 — context in
const googleClientId =
  (this.node.tryGetContext("googleClientId") as string | undefined) ??
  "unset.apps.googleusercontent.com";

// infra/lib/api-stack.ts:93-105 — same value out, onto the Lambda
environment: {
  GOOGLE_CLIENT_ID: googleClientId,
  SITE_ORIGIN: siteOrigin,
  ORIGIN_VERIFY_SECRET: originVerifySecret,
  OWNER_SUB: ownerSub,
  // ...table names
}
```

Because the value passes through unchanged, `aws lambda get-function-configuration` returns exactly what was typed after `-c googleClientId=` on the previous deploy. Note that `ORIGIN_VERIFY_SECRET` lives in the same block and is a real secret sourced from SSM (the SSM reads at the top of `infra/lib/api-stack.ts`'s constructor) — recover only the two context-derived variables, and never print or paste that one.

**Why the SSM edit alone is a no-op.** The stack's own comment states the resolution timing (`infra/lib/api-stack.ts:42-45`), and the runbook's config table repeats it for `/mowkoban/owner-sub` (`docs/runbook.md:42`: "must exist before the first deploy — CFN resolves it at deploy time"). The allowlist the running gate consults is the string baked into the function at last deploy, parsed at `services/api/src/lib/config.ts:69-72` and checked at `services/api/src/counters/routes.ts:166`.

**The grant loop end to end.** The candidate signs in and hits the owner endpoint once; the 403 at `services/api/src/counters/routes.ts:174` quotes their own sub back to them:

```
owner only. Your Google sub is <sub> — to grant this account access, append it
(comma-separated) to the OWNER_SUB allowlist (SSM /mowkoban/owner-sub) and
redeploy the API stack.
```

That message is the design half, covered in `docs/solutions/design-patterns/owner-access-sub-allowlist-self-service-grant.md`. Its last clause — "and redeploy the API stack" — is where this document takes over, and steps 1–5 above are what that clause actually costs.

**The canonical form now lives in the runbook.** The runbook's *Granting owner access* section records the whole ceremony, including the sentence that carries the gate:

> The diff must show exactly one change — `OWNER_SUB` on `ApiFn`. Anything else means the context is wrong; stop rather than deploying. `--exclusively` keeps the edge and data stacks out of the change set.

Its closing line notes the symmetry: removing an owner is the same procedure with the sub dropped from the value (`docs/runbook.md:376`) — which means the "read before write" step of `put-parameter` protects a revocation exactly as much as a grant.

**The drift that prompted the doc change.** The allowlist became comma-separated in PR #22, but `docs/runbook.md` still described `/mowkoban/owner-sub` as a single owner sub and documented no grant procedure at all. Commit `84bc014` on `main` closed both gaps in the same pass. This is worth noting on its own: a config parameter whose *shape* changes (scalar → list) leaves behind operational documentation that is not wrong enough to notice until someone tries to use it, and the moment you first perform the procedure is the moment that drift becomes visible and cheapest to fix.

## Related

- `docs/solutions/design-patterns/owner-access-sub-allowlist-self-service-grant.md` — the authorization half of the same feature: why the gate is a Google-sub allowlist rather than an email list, and how the self-identifying 403 makes enrollment self-service. It lists "allowlist changes require a config change and redeploy" as an accepted trade-off; this doc is what that trade-off costs to pay safely.
- `docs/runbook.md`, section 8 (Granting owner access) — the same procedure in operational form, which is where an operator should actually work from. This doc explains *why* each step exists; the runbook is the checklist.
- `docs/solutions/integration-issues/cloudwatch-alarms-no-actions-and-unemitted-metric.md` — a sibling silent-misconfiguration case from the same launch: a stack that deployed cleanly while a config-shaped gap left the alarms unable to fire. Different mechanism, same lesson that "the deploy succeeded" is not evidence the thing works.
- `docs/solutions/best-practices/static-site-deploy-gate-recover-build-env-from-served-bundle.md` — the same root cause one layer out: an uncommitted deploy-time input (`VITE_GOOGLE_CLIENT_ID`) whose placeholder default builds and uploads cleanly while breaking sign-in. Read that one when the deploy is a static-asset upload rather than a CloudFormation change — there is no `cdk diff` to gate on there, so the gate has to be constructed from the served bundle and a bucket-versus-build inventory diff.
- `docs/solutions/best-practices/falsifiable-verification-guards.md` — step 5 (verify the negative) is that doc's principle applied to a deploy: a check that only reads back the value you intended to change cannot fail in the direction the risk actually lies.
