---
title: CloudWatch alarms deployed with no actions and an unemitted metric
date: 2026-08-16
category: integration-issues
module: "CloudWatch monitoring (jobs-stack)"
problem_type: integration_issue
component: background_job
severity: critical
symptoms:
  - "BankDepthAlarm, PublishFailureAlarm, and BillingAlarm had no AlarmActions configured, so entering ALARM state notified nobody"
  - "BankDepthAlarm watched the custom metric Mowkoban/BankFutureDays, which no code anywhere emitted"
  - "treatMissingData: BREACHING on the never-emitted metric caused false ALARM firing on missing data"
  - "Only the runbook's deployed-stage check D14 (confirm each alarm's action reaches the owner's email) surfaced either gap"
root_cause: config_error
resolution_type: code_fix
related_components:
  - "infra/lib/jobs-stack.ts"
  - "nightly publish Lambda"
  - "SNS topic"
tags:
  - cloudwatch
  - alarms
  - sns
  - monitoring
  - cdk
  - go-live
---

# CloudWatch alarms deployed with no actions and an unemitted metric

## Problem

During the Mowkoban go-live (2026-08-16), the runbook's D14 check — "Alarms fire: force `BankDepthAlarm` (or use its missing-data path) and `PublishFailureAlarm` into ALARM in a dev stage; confirm the owner email arrives" — revealed that the deployed CloudWatch monitoring was silently inert in **two independent ways**, neither of which any synth test, deploy, or dashboard had flagged:

1. **No action chain.** All three alarms then defined in `infra/lib/jobs-stack.ts` (`BankDepthAlarm`, `PublishFailureAlarm`, `BillingAlarm`) had no `AlarmActions` at all — `aws cloudwatch describe-alarms` showed `"actions": []`. Every one of them would have transitioned to ALARM and told nobody.
2. **A metric nothing emitted.** `BankDepthAlarm` watched the custom metric `Mowkoban/BankFutureDays`, and a grep of `services/pipeline` confirmed **zero** `PutMetricData` calls anywhere in the codebase. With `treatMissingData: BREACHING`, the alarm would have false-fired within a day of deployment — and, worse, an alarm whose metric nothing emits can never carry real signal: it is permanently either false-firing or (with any other missing-data setting) permanently silent.

The two failures are independent: fixing the actions alone would have produced a *noisy* dead alarm; fixing the metric alone would have produced a *quiet* healthy alarm. Both fixes were required, and neither failure mode was visible from "the stack deployed cleanly."

## Symptoms

- `aws cloudwatch describe-alarms` returned `"actions": []` on every alarm — CloudFormation happily creates action-less alarms with no warning.
- The alarm-watched custom metric `Mowkoban/BankFutureDays` did not exist in CloudWatch and never would: no code path called `PutMetricData` (grep-confirmed).
- Console alarm state alone looked plausible pre-first-evaluation, so nothing surfaced until a human executed the D14 "send a test notification, confirm the email arrives" step.
- One-time settling burst observed live after the fix: alarms created seconds before the first datapoint evaluated their missing-data semantics first, producing a burst of ALARM emails followed immediately by OK recoveries (an expected artifact of `treatMissingData: BREACHING` plus a not-yet-emitted first datapoint, not a real incident).

## What Didn't Work

- **Trusting a clean deploy as evidence of working monitoring.** The stack synthesized, deployed, and showed green alarms — none of which proves a notification can reach a human, or that the watched metric exists.
- **Reasoning "the alarm is defined, therefore we're covered."** An alarm resource is only one leg of three; the other two legs (a wired action chain, an emitted metric) live in different files and different services and can each be missing independently.
- **Defaulting missing-data semantics without a decision.** `treatMissingData` had been set to `BREACHING` on a metric with no emitter — the right value for a metric a job *should* emit daily, and the worst possible value for a metric nothing emits.

## Solution

Fixed across PRs #8, #11, and #12 in DJRkod/mowkoban (all merged and deployed):

**Leg (a) — wire and confirm the action chain** (`infra/lib/jobs-stack.ts`):

- An SNS topic (`AlarmTopic`) with email subscriptions parsed from a comma-separated `-c alarmEmails=` context (legacy `-c ownerEmail=` still honored), trimmed, de-duplicated, and subscribed. With no context value, no subscription is created (offline synth stays clean) but every alarm still gets the topic action, so wiring emails later is a config-only redeploy.
- A `notify()` helper adds **both** an AlarmAction and an OkAction to every alarm, and every alarm in the stack is created through it.

**Leg (b) — make something actually emit the metric** (`services/pipeline`):

- The nightly publish Lambda became publish → verify → **measure**: `publishAndVerify` (`services/pipeline/src/handler.ts`) runs `runPublish`, `runVerify` (throwing on horizon gaps), then the pre-existing `runDepthReport` (`services/pipeline/src/depth.ts`), and finally `publishDepthMetrics`.
- `publishDepthMetrics` (`services/pipeline/src/metrics.ts`) emits one `PutMetricData` call in the `Mowkoban` namespace carrying `BankFutureDays` (no dimensions) plus one `PoolSpareLevels` datapoint per size bucket, dimensioned `Weekday`. **That dimension name is now a historical artifact.** It was seven weekday values when this was written; the Sunday ramp added four more size buckets, and `metrics.ts` kept the key for metric-history continuity while noting that "values 7..10 are size buckets (Sunday sizes 13x13..16x16), not weekdays". Read `Weekday` as *bucket index*.
- **Ordering is deliberate:** a failed publish or verify throws *before* the metrics call, so a dead or failing job produces missing data — which breaches the depth alarms too. A dead job must alarm; this is the missing-data semantics doing real work.
- The Lambda gets `cloudwatch:PutMetricData` scoped by an IAM condition to the `Mowkoban` namespace only, plus `ALARM_TOPIC_ARN` env and `sns:Publish` on the topic.

**Leg (c) — deliberate missing-data semantics, per alarm:**

- `BankDepthAlarm`: threshold 180, `LESS_THAN_THRESHOLD`, `treatMissingData: BREACHING` — now correct because the job emits daily and silence means the job died.
- Eleven per-bucket `PoolSpareAlarm{0..10}` alarms — each bucket serves one fixed board size (Mon 6x6 … Sat 11x11, then the five Sunday sizes 12x12–16x16), so a drained bucket is a drained *size* — threshold 10, `LESS_THAN_OR_EQUAL_TO_THRESHOLD`, `treatMissingData: BREACHING`. Seven when this was written; the Sunday ramp added four.
- `PublishFailureAlarm` (Lambda Errors ≥ 1) and `BillingAlarm` (EstimatedCharges, us-east-1) use `NOT_BREACHING`, since for those metrics absence is normal.

**The readable-notice + alarm-backstop pairing:**

- `composeReservoirNotice` (`services/pipeline/src/metrics.ts`) builds a plain-English low-reservoir email with exact counts ("Only 8 new 6x6 (Monday) puzzles remain in the pool.") and the literal refill commands; `notifyIfLow` (`services/pipeline/src/handler.ts`) sends it through the same SNS topic, only when something is actually low.
- The CloudWatch alarms deliberately remain alongside it as the can't-miss backstop, because the friendly email has a structural blind spot: **it cannot report on a dead job** — if the Lambda never runs, no notice is composed. Only the alarms' missing-data path covers that case.

**Existence proofs pinned in tests** (`infra/test/synth.test.ts` and `services/pipeline/test/pipeline.test.ts`):

- The alarm count is pinned by a `resourceCountIs` assertion in `infra/test/synth.test.ts`, currently 15: eleven per-bucket alarms plus BankDepth, publish-failure, billing, and route-upload-volume. It was 10 when this was written. Also pinned: each per-bucket alarm's namespace/metric/dimension/threshold/comparison/`TreatMissingData: "breaching"`, and the four singleton shapes.

  A fourth alarm shape arrived after this incident: `RouteUploadVolumeAlarm`, on a log-derived metric filter. Its construction comment cites this doc and walks the three legs — **and it corrects leg (b) in a way this doc did not anticipate.** For a metric derived from a log filter the emitter exists *by construction* (it is the log line), so "something emits it" is satisfied trivially and proves nothing; the live question is whether the filter *pattern* matches what the emitter actually writes. Verify that with `aws logs test-metric-filter` against a realistically prefixed line plus a control line that must not match. `docs/solutions/workflow-issues/reviewer-agreement-is-not-evidence-about-an-external-system.md` names this doc as the one most needing that extension; this is it.
- `ALARM_TOPIC_ARN` present on the publish Lambda's env, `sns:Publish` granted, and the `cloudwatch:PutMetricData` grant condition-scoped to `StringEquals: {"cloudwatch:namespace": "Mowkoban"}`.
- A pipeline test verifies the actual metric payload, and it was mutation-checked: disabling the `publishDepthMetrics` call turned the test red — proving the test really guards the emission, not just the plumbing around it.
- D14 itself closed as PASS only after a human step no test can replace: the owner confirmed the SNS subscription, and alarm+OK actions were verified on every alarm (recorded in `docs/runbook.md`'s go-live execution log).

## Why This Works

**An alarm is only real when all three legs exist, and each leg needs its own existence proof:**

- **(a) A wired, confirmed action chain** — alarm *and* OK actions to a topic with a confirmed subscription. Proof: a synth test pinning the actions/grants, **plus a checklist item that a human received a real message** (SNS email subscriptions require a manual confirmation click, so no amount of IaC testing can close this leg alone).
- **(b) A metric something actually emits** — an alarm on a metric with no emitter is unfalsifiable monitoring theater. Proof: an emission test on the producing code, mutation-checked so removing the emit call fails the test.
- **(c) Deliberately chosen missing-data semantics** — `BREACHING` where silence means a dead producer (the depth and pool alarms), `NOT_BREACHING` where absence is the healthy state (errors, billing). This choice is what turns "the job silently died" into a page rather than a gap. Proof: pinned per-alarm in the synth test.

The legs fail independently, so proving any one of them proves nothing about the others — which is exactly how a fully deployed, fully green, fully useless monitoring setup came to exist.

The **readable notice + alarm backstop** pairing works because the two channels have complementary failure modes: the notice is optimized for the human (exact counts, the refill command, sent only when actionable) but is produced *by the monitored job itself*; the alarms are crude but structurally independent of the job's health via missing-data breaching. Never let the friendly channel replace the backstop.

## Prevention

- When adding any alarm, walk the three legs explicitly and name the proof for each: synth test for actions and grants, emission test (mutation-checked) for the metric, human-received-a-real-message checklist item for delivery. If a leg has no proof, the alarm is not done.
- Grep for the emitter before alarming on any custom metric. "The pipeline will publish this" is a plan, not a metric.
- Choose `treatMissingData` on purpose, per alarm, and write the reasoning in the alarm description or a comment; defaults here are silent-failure generators in both directions.
- Scope `PutMetricData` grants with a namespace condition so the emission surface is auditable.
- Expect and pre-announce the **settling burst**: alarms with `BREACHING` missing-data created moments before their first datapoint will fire a burst of ALARM emails and then recover to OK. Either create alarms after the first emission, or simply warn subscribers that the first cycle's ALARM→OK flurry is expected.
- Keep D14-style verification ("confirm each alarm's action chain reaches the owner; send a test notification") as a permanent go-live checklist item — it is the only check that exercises all three legs end-to-end, and it is the check that caught both defects here.

## Related Issues

- PRs #8, #11, #12, `github.com/DJRkod/mowkoban` — the shipped fixes (action wiring; depth metrics + per-weekday alarms; readable notices + multi-address subscriptions).
- `docs/solutions/best-practices/falsifiable-verification-guards.md` — same family, different mechanism: this doc is the operational-monitoring instance of that doc's principle ("can this go green while the real thing is red?"), applied to CloudWatch alarms instead of test assertions.
