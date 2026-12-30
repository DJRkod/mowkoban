---
title: Lambda Node 24 Switchover - Plan
type: chore
date: 2026-12-30
topic: lambda-node-24
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Lambda Node 24 Switchover - Plan

## Goal Capsule

- **Objective.** Players keep signing in, scoring and getting a new puzzle every day on servers that AWS still patches after 2027-05-30.
- **Means.** Move the three Lambda functions from Node.js 22 to Node.js 24, background jobs before the live API (KTD1, KTD2).
- **Authority.** The Product Contract governs what must stay true. `docs/runbook.md` section 1 governs deploy procedure. The owner authorizes every push, merge and deploy.
- **Execution profile.** Two pull requests: the code change, then the runbook record once production has proved it. Two production deploys happen between them.
- **Who acts.** The agent runs every command. The owner runs `aws login` in their own terminal, and signs in and submits a score during U3.
- **Stop conditions.** Stop and ask the owner if a preview shows anything R4 does not allow, if any check in U2 or U3 fails, or if the Node 22 preview in U2 is not clean.

## Product Contract

### Summary

All three functions move to Node.js 24 in one code change. The background jobs deploy first and must complete a scheduled overnight publish. The API deploys after that. The runbook then records what happened.

### Problem Frame

AWS stops patching the Node.js 22 Lambda runtime on 2027-05-30. It blocks creating functions on it from 2027-07-29 and updating them from 2027-08-31. The functions would keep running after those dates, but unpatched, and after the last one Mowkoban could not ship a server fix without changing runtime at the same moment.

Mowkoban has three functions on Node.js 22:

- `ApiFn` in `MowkobanApi` serves sign-in, scores and every other API request.
- `PublishFn` in `MowkobanJobs` publishes puzzles daily at 03:00 UTC.
- `RecalibrateFn` in `MowkobanJobs` is a placeholder that returns 501 and does no work.

### Requirements

**Runtime**

- R1. Every deployed Mowkoban function, including any published version, runs on `nodejs24.x`.

**Service continuity**

- R2. Sign-in, score submission and the daily puzzle behave the same before and after the switch.
- R3. The API deploys only after a scheduled 03:00 UTC publish has succeeded on Node.js 24.

**Deploy safety**

- R4. Each deploy preview shows only runtime changes, function code changes caused by the runtime change, and a `Lambda::Permission` replacement the owner has seen and accepted. Environment changes and destroyed resources are never acceptable.
- R5. No unreleased work ships with this change, including the waste-arc server code on `feat/imperfect-level-ramp`.
- R6. No deploy value (client ID, origin list, alarm email addresses, start date) is written to the repo or shown in output, and the Lambda environment is never read whole.

### Scope Boundaries

- Finishing `RecalibrateFn` is not part of this work. It moves to Node.js 24 as the placeholder it is.
- Edge and Data are not deployed. Neither contains a Lambda function.
- Considered and not built: gradual traffic shifting for the API with Lambda aliases. Redeploying the previous commit is a sufficient way back for one function. Repeated failed API deploys would change this.

#### Deferred to Follow-Up Work

- The GitHub Actions still targeting Node.js 20 (`actions/checkout@v4`, `actions/setup-node@v4`, `pnpm/action-setup@v4`) need their own change.

## Planning Contract

### Key Technical Decisions

- KTD1. **One code change, staged by deploy.** Both runtime settings live in `infra/lib/stub-fn.ts`, and both stacks use its helpers. Changing them together and deploying one stack at a time gives the staging without a temporary per-stack setting.
- KTD2. **Background jobs go first** (session-settled: user-approved — chosen over deploying the API first: an API fault reaches players at once, while the publisher keeps seven days of puzzles ahead). Governed by R3.
- KTD3. **The scheduled run is the proof; the manual run is an early warning.** `runPublish` skips dates that already carry `publishedAt`. A manual run on a full horizon therefore checks startup, reads, file checks and metrics, but not the puzzle upload or the `publishedAt` write. The next scheduled run adds a new date and exercises both.
- KTD4. **Preview Node.js 22 before previewing Node.js 24.** The CDK bundler compiles for the runtime's Node version, so function code hashes can change along with the runtime. A preview from the commit before U1 shows whether `main` already differs from what is live, which the Node.js 24 preview alone cannot separate.
- KTD5. **Deploy each stack by name with `--exclusively`.** `MowkobanJobs` depends on the API and Edge stacks, so an unscoped deploy would update them too (`docs/runbook.md`, 2026-09-15 entry).
- KTD6. **Roll back by redeploying the pre-U1 commit to the affected stack.** A clean Node.js 22 preview (KTD4) is what makes that commit equal to the live code. AWS accepts updates to Node.js 22 functions until 2027-08-31.

### Rollout

```mermaid
flowchart TB
  A[U1: code change merged] --> B{Node 22 preview clean?}
  B -- no --> X[Stop and ask the owner]
  B -- yes --> C[U2: deploy MowkobanJobs]
  C --> D[Run publisher by hand]
  D --> E{03:00 UTC run succeeds?}
  E -- no --> R[Roll back that stack and stop]
  E -- yes --> F[U3: deploy MowkobanApi]
  F --> G{Site, sign-in and score work?}
  G -- no --> R
  G -- yes --> H[U4: confirm and record]
```

### Risks

- **The AWS SDK version changes with the runtime.** The bundler leaves `@aws-sdk/*` out of the package, so the functions use the copy Lambda supplies. The unit tests do not run against that copy. The manual run, the scheduled run and the U3 checks do.
- **Missing deploy values break production without an error.** An omitted client ID breaks sign-in, and omitted alarm emails delete the alarm subscriptions. Both have shown up in a preview before, and R4 makes either one a stop.
- **Node.js 24 drops callback-style handlers.** `services/api/src/index.ts`, `services/pipeline/src/handler.ts` and `infra/lambda-stub/` all export async handlers, so no handler needs rewriting.

### Sources

- `docs/solutions/best-practices/recover-cdk-context-from-live-stack-before-ssm-redeploy.md`: how to recover each deploy value and what each looks like when missing.
- `docs/runbook.md` section 1, and the 2026-08-24, 2026-09-04 and 2026-09-15 entries: scoped deploys and the known permission replacement.
- [Lambda runtimes](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html): the Node.js 22 dates above. Node.js 24 is supported on arm64 until 2028-04-30.

## Implementation Units

### PR 1: Code change

Waits on: nothing.

### U1. Move the runtime setting to Node.js 24

- **Goal:** Every function the infra package defines synthesizes with `nodejs24.x`.
- **Requirements:** R1, R5, KTD1
- **Dependencies:** none
- **Files:** `infra/lib/stub-fn.ts`, `infra/test/synth.test.ts`
- **Approach:**
  1. Branch from `origin/main`.
  2. Change both runtime settings in `infra/lib/stub-fn.ts`, and the two comments that say Node.js 22.
  3. Update the API stack's runtime test and its title.
  4. Add the same runtime check for the jobs stack, which no current test covers.
- **Patterns to follow:** the `findResources("AWS::Lambda::Function")` checks already in the jobs section of `infra/test/synth.test.ts`.
- **Test scenarios:**
  - The synthesized API stack has one Lambda function, with runtime `nodejs24.x` and architecture `arm64`.
  - The synthesized jobs stack has two Lambda functions, and both have runtime `nodejs24.x`.
- **Verification:** All four gates pass, and no Node.js 22 reference remains under `infra/lib` or `infra/test`.

### PR 2: Production record

Waits on: PR 1 merged, needed before this group can start because the deploys run from the merged commit.

This is a separate PR because the record depends on the change having run in production overnight.

### U2. Deploy and prove the background jobs

- **Goal:** `PublishFn` completes a scheduled publish on Node.js 24.
- **Requirements:** R2, R3, R4, R5, R6, KTD2, KTD3, KTD4, KTD5, KTD6
- **Dependencies:** U1, and an active AWS login
- **Files:** none
- **Approach:**
  1. List the deploy values from the `tryGetContext` calls in `infra/lib`, and recover each from live infrastructure by name.
  2. Preview `MowkobanJobs` and `MowkobanApi` from the commit before U1. Any difference other than the known permission replacement is a stop.
  3. Preview `MowkobanJobs` from the merged commit and hold it to R4.
  4. Show the owner the preview, and deploy on their approval.
  5. Run `PublishFn` once by hand.
  6. Check the next 03:00 UTC run.
- **Execution note:** This is an operations unit; the evidence is live logs, metrics and stored puzzles.
- **Test expectation:** none -- no code changes in this unit.
- **Verification:**
  - Both jobs functions report `nodejs24.x`.
  - The manual run returns without an error and lists all seven horizon dates as verified.
  - The scheduled run's log names a newly published date and reports all seven dates present.
  - The alarm email subscriptions match the count before the deploy.
  - No Mowkoban alarm is newly firing.

### U3. Deploy and check the API

- **Goal:** Players use the site normally with `ApiFn` on Node.js 24.
- **Requirements:** R2, R3, R4, R5, R6, KTD5, KTD6
- **Dependencies:** U2, including its scheduled run
- **Files:** none
- **Approach:**
  1. Preview `MowkobanApi` and hold it to R4.
  2. Show the owner the preview, naming the permission replacement if it appears, and deploy on their approval.
  3. Check the API, then ask the owner to sign in and submit a score.
- **Execution note:** This is an operations unit; check the live site rather than the deploy log.
- **Test expectation:** none -- no code changes in this unit.
- **Verification:**
  - `ApiFn` reports `nodejs24.x`, and its client ID, origin list and start date match the values from before the deploy. Compare them without printing them.
  - The site loads the current puzzle.
  - A signed-out request to a protected endpoint returns 401, and a made-up endpoint returns 404.
  - The owner signs in, submits a score and sees it recorded.
  - The API log shows no new errors after the deploy.

### U4. Confirm and record the switch

- **Goal:** Nothing is left on Node.js 22, and the runbook says how the switch went.
- **Requirements:** R1, R6
- **Dependencies:** U3
- **Files:** `docs/runbook.md`
- **Approach:**
  1. List functions on `nodejs22.x` in `us-east-1`, including published versions, using the command from the AWS notice.
  2. If the list names a function Mowkoban does not define, report it to the owner and leave it alone.
  3. Add a dated entry to the runbook's log in section 2: deploy times, what the previews showed, and the scheduled run's result.
- **Test expectation:** none -- documentation only.
- **Verification:** The list contains no Mowkoban function, and the runbook entry contains no deploy values.

## Verification Contract

| Gate | Applies to | Passes when |
|---|---|---|
| `pnpm typecheck` | U1, U4 | Exits clean |
| `pnpm lint` | U1, U4 | Exits clean |
| `pnpm test` | U1, U4 | All tests pass, including the runtime checks for both stacks |
| `pnpm --filter @mowkoban/web e2e` | U1, U4 | All tests pass |
| Deploy previews | U2, U3 | Meet R4 |
| Scheduled 03:00 UTC publish | U2, before U3 | Publishes a new date and verifies all seven |
| Owner sign-in and score | U3 | Score is recorded |

Run the four `pnpm` gates as written. A filtered subset is not the gate (`AGENTS.md`).

## Definition of Done

- U1 is merged with all four gates passing.
- U2 and U3 each meet their verification list in production.
- No Mowkoban function, including published versions, runs on `nodejs22.x`.
- The runbook entry is merged.
- If a stack was rolled back, the work is not done: `main` and production disagree until the fault is fixed and redeployed or U1 is reverted.
- No temporary checkout, preview output or abandoned code remains in the repo.
