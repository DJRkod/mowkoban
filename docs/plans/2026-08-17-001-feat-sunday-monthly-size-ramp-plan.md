---
title: Sunday Monthly Size Ramp - Plan
type: feat
date: 2026-08-17
topic: sunday-monthly-size-ramp
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Sunday Monthly Size Ramp - Plan

## Goal Capsule

- **Objective:** Sunday puzzles grow in board size through each calendar month — first Sunday 12x12 up to fifth Sunday 16x16 — while Monday–Saturday keep the existing weekly ramp (6x6–11x11). August 2026 transitions with 12x12 on the 23rd and 13x13 on the 30th; September 2026 onward follows the formal pattern.
- **Product authority:** This plan owns the Sunday sizing rule, its rollout into the puzzle bank, and the ops-side truthfulness updates. Player-facing messaging, zoom/pan affordances, and any UI labeling of the Sunday arc are not active scope.
- **Authority hierarchy:** Product Contract > Planning Contract > Implementation Units. If implementation contradicts a KTD, stop and surface rather than improvise.
- **Stop conditions:** Stop and surface if (a) generation at any new size fails to produce solver-verified boards, (b) the reassignment dry run reports any published date would be touched, or (c) the rollout cannot complete before 2026-08-24 03:00 UTC (the publish run that freezes 2026-08-30).
- **Open blockers:** None.

---

## Product Contract

Product Contract preservation: unchanged, except the Outstanding Questions entry (pool keying and freed-board handling, previously "Deferred to Planning") is now resolved by KTD3 and KTD6 in the Planning Contract.

### Summary

Replace the fixed Sunday 12x12 with a monthly ramp: the nth Sunday of a month serves an (11+n)x(11+n) board, so first Sundays are 12x12 (one step above Saturday's 11x11) and fifth Sundays reach 16x16. The rest of the week is unchanged, and the site says nothing about it — players discover the arc by playing.

### Key Decisions

- **Sunday size is derived from the date's ordinal-Sunday-of-month, not stored per date as policy.** The date→size rule is the single source of truth: non-Sundays remain size = weekday + 6; a Sunday's size is 11 + n for the nth Sunday of its month, capped at 16. (session-settled: user-directed — chosen over keeping Sundays at 12x12: the user wants Sundays to carry a monthly difficulty arc the way weekdays carry a weekly one.)
- **August 2026 is an explicit transition, then the formal pattern applies.** Aug 23 serves 12x12 and Aug 30 serves 13x13 — deliberately below their formal ordinals (they are the 4th and 5th Sundays) because the month is already half over. From September 2026 every month follows the formal rule. (session-settled: user-directed — chosen over applying the formal pattern immediately: jumping straight to 15x15/16x16 mid-month would skip the intended gradual introduction.)
- **No player-facing messaging.** The site currently has no copy describing any difficulty ramp, and this change adds none; ops-facing labels (alarms, shortage notices, runbook) are updated so operational surfaces stay truthful. (session-settled: user-directed — chosen over adding About copy or an in-game indicator: silence is the status quo and the arc is discoverable by playing.)
- **16x16 ships on phones as-is.** At ~375px viewport width, 16 columns yield roughly 22px tiles. Movement is swipe/arrow-driven rather than tap-per-tile, so this is a legibility trade-off, not a usability blocker. GitHub issue #23 tracks reviewing 16x16 legibility and playability on phones before the first one airs (2026-11-29). (session-settled: user-approved — chosen over capping at 15x15 or blocking on a zoom affordance: accepted with a tracked follow-up check.)

### Requirements

**The sizing rule**

- R1. Monday through Saturday continue to serve their existing square sizes: Monday 6x6 through Saturday 11x11 (size = weekday + 6).
- R2. A Sunday serves an (11+n)x(11+n) square board, where n is which Sunday of the calendar month the date is (1st through 5th), evaluated in UTC like all existing date logic.
- R3. Fifth Sundays serve 16x16; no Sunday ever exceeds 16x16. Four-Sunday months therefore top out at 15x15.
- R4. Transition: 2026-08-23 serves 12x12 and 2026-08-30 serves 13x13, overriding their formal ordinals. Every Sunday from 2026-09-06 onward follows the formal rule (R2–R3).

**Supply and rollout**

- R5. The puzzle bank supplies solver-verified boards at the new sizes (13x13 through 16x16), and every future Sunday in the assigned calendar (~3 years ahead) carries a board of its correct new size.
- R6. The reassignment of already-banked future Sundays completes before 2026-08-24, so that 2026-08-30 enters the immutable 7-day publish horizon as a 13x13. Already-published dates (within the current horizon) are never mutated.
- R7. Bank-depth monitoring, spare-pool alarms, and shortage notices reflect the new size set truthfully — a drained 14x14 pool must be visible as such, and no alarm may claim "Sun 12x12" once Sundays vary.

**Player experience**

- R8. Scoring, streaks, stats, and sharing behave identically for the new sizes — no size-conditional rules anywhere in results handling. (Par is already a size-agnostic closed form.)
- R9. No player-facing copy about the ramp is added or changed.

### Acceptance Examples

- AE1. **Covers R2, R3.** Given September 2026 (Sundays on the 6th, 13th, 20th, 27th), the served sizes are 12x12, 13x13, 14x14, 15x15 — no 16x16, because the month has four Sundays.
- AE2. **Covers R2, R3.** Given November 2026 (Sundays on the 1st, 8th, 15th, 22nd, 29th), the served sizes are 12x12 through 16x16, with 16x16 on the 29th.
- AE3. **Covers R4.** Given 2026-08-23 and 2026-08-30, the served sizes are 12x12 and 13x13 respectively, even though they are the month's 4th and 5th Sundays.
- AE4. **Covers R1.** Given 2026-08-31 (a Monday), the served size is 6x6 — the monthly Sunday arc resets nothing about weekdays.
- AE5. **Covers R6.** Given a Sunday already published inside the 7-day horizon at 12x12 when the change deploys, that date's puzzle is left untouched; only unpublished future Sundays are reassigned.

### Scope Boundaries

- No zoom/pan or other board-fit affordance for large boards (tracked as a follow-up check via GitHub issue #23, not scoped here).
- No About-page copy, in-game labels, or any other player-facing explanation of either ramp.
- No change to weekday sizing, puzzle mechanics, scoring rules, or the hidden-par rule.

### Dependencies / Assumptions

- **Deadline dependency:** the publish Lambda freezes each date 7 days ahead. Deploying and reassigning after ~2026-08-24 would lock 2026-08-30 at 12x12; the rollout order is generate new sizes → reassign future Sundays → verify, all before that date.
- **Assumption — generation at 13x13–16x16 is tractable.** Par is a closed-form lower bound (no search), so there is no solver blowup; generation and property-test runtime grow with board area (11x11/12x12 already pushed test suites near default timeouts), which the Verification Contract budgets for but is not expected to block.
- **Assumption — the client renders 13–16 column boards acceptably without changes.** Board geometry is fully fluid (CSS variables, no column cap); the 16x16 phone-legibility check is tracked separately.

### Sources / Research

- `packages/game-core/src/difficulty/bucket.ts` — the current weekday = size − 6 mapping and its hard 6..12 gate; `weekdayOfDate` is UTC-based with no month/ordinal notion.
- `services/pipeline/src/generate.ts`, `assign.ts`, `publish.ts` — sizes are fixed at generation via static profiles; a date's size binds at assign time from weekday alone; publish freezes a rolling 7-day horizon (`HORIZON_DAYS = 7`, `attribute_not_exists(publishedAt)`).
- `services/pipeline/src/cli.ts` — the calendar is assigned ~3 years ahead (`--years 3`, ~1096 days), so future Sundays are already bound to 12x12 boards.
- `infra/lib/jobs-stack.ts`, `services/pipeline/src/metrics.ts`, `docs/runbook.md` — the ops-facing surfaces that name "Sun 12x12" and need updating under R7.
- `apps/web/src/board/board.css`, `Board.tsx` — fluid `--rows`/`--cols` geometry with no size cap, supporting the client-rendering assumption.
- `docs/solutions/integration-issues/cloudwatch-alarms-no-actions-and-unemitted-metric.md` — the three-leg alarm rule (wired action, real emitter, deliberate missing-data semantics) and the settling-burst warning that shape U5.
- `docs/solutions/best-practices/falsifiable-verification-guards.md` — mutation-check discipline for the reassignment guard and the wrong-size-Sunday fixture requirement in U4's tests.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Size rule lives in game-core as `sizeForDate(isoDate)`.** One pure function replaces the implicit weekday→size identity: non-Sunday → weekday + 6; Sunday → 11 + min(ordinal-of-Sunday-in-month, 5); explicit overrides for 2026-08-23 (12) and 2026-08-30 (13). It joins `weekdayOfDate` in `packages/game-core/src/difficulty/bucket.ts`, the only place that already parses ISO dates with UTC month/day access. Instantiates the session-settled Product Contract decisions on the ordinal rule and the August transition.
- KTD2. **The pool bucket becomes a size bucket, 0..10, keeping bucket = size − 6.** Today `bucket = weekday = size − 6` over 0..6; the identity that survives is *size − 6*, extended to 0..10 (sizes 6..16). Every existing pool item key (`pool#<bucket>#<signature>`), day item, and index entry stays valid untouched — buckets 7..10 are additive. Assignment binds a date to `sizeForDate(date) − 6` instead of its weekday. (session-settled: user-approved — chosen over per-ordinal Sunday buckets or rekeying by literal size: zero data migration, and the existing size-keyed structure pin from the open-beta plan carries forward.)
- KTD3. **The `Weekday` bucket type is renamed to reflect its true meaning (size bucket), with weekday semantics kept only where a date's day-of-week genuinely matters.** `weekdayOfDate` remains for Sunday detection; `weekdayForSize` is superseded by `bucketForSize` over 6..16. Callers that iterate "7 buckets" (index default, depth loop, metrics, generate counts, and recalibrate's pool re-scoring loop at `services/pipeline/src/recalibrate/run.ts:391`) iterate 11.
- KTD4. **Reassignment is a new transactional pipeline command, not an ad-hoc script.** `reassign-calendar` walks assigned future dates, and for each unpublished day item whose stored board size differs from `sizeForDate(date)`, atomically: rewrites the day item with a correct-size pool level (guarded `attribute_not_exists(publishedAt)`), marks the new pool item `scheduled` (guarded `attribute_not_exists(scheduled)`), and clears `scheduled` from the freed pool item so the 12x12 returns to spare inventory. `--dry-run` is a read-only mode over the real injected clients — it walks and classifies dates, prints per-size counts and any would-touch-published violations, and issues zero writes — so the pre-flight gate runs against the production table, not the test fake (the fake-backed snapshot-equality check remains a test-suite concern). (session-settled: user-approved — chosen over regenerating the whole calendar: preserves all non-Sunday assignments and published history, and the freed boards serve future first Sundays.)
- KTD5. **Sunday monitoring is per-size: four new spare-pool alarms (14 total), one per new bucket.** `PoolSpareLevels` gains datapoints for buckets 7..10 (11 total), and `infra/lib/jobs-stack.ts` creates one alarm per bucket with size-labeled descriptions. Aggregating Sunday into one number would let a drained 16x16 pool hide behind healthy 13x13 spares — the exact vacuous-monitor shape the CloudWatch learning warns against. Metrics emission, alarm creation, and the synth-test count pin (10 → 14) change in the same unit, per the three-leg rule. (session-settled: user-approved — chosen over one aggregated Sunday alarm: per-size visibility is the point of pool monitoring.)
- KTD6. **Spare-pool thresholds stay at 10 for all buckets.** Sunday sizes are consumed ~12x/year each, so 10 spares is over a year of headroom; changing thresholds per bucket adds config surface with no operational need.
- KTD7. **The recalibrate invariant moves from `bucket === weekdayOfDate(date)` to `bucket === bucketForSize(sizeForDate(date))`.** Recalibrate already groups swaps by bucket, so once buckets are size-keyed it can never swap boards across Sunday sizes; only the invariant assertion and its tests change. The recalibrate Lambda itself stays a stub (structure pin from the open-beta plan).

### High-Level Technical Design

The date→size rule (KTD1):

| Date | Rule | Size |
|---|---|---|
| Mon–Sat | weekday + 6 | 6x6–11x11 |
| nth Sunday of month (n = 1..4) | 11 + n | 12x12–15x15 |
| 5th Sunday of month | capped | 16x16 |
| 2026-08-23 / 2026-08-30 | explicit override | 12x12 / 13x13 |

Reassignment flow (KTD4), per assigned future date:

```mermaid
flowchart TB
  A[Day item for date D] --> B{published?}
  B -->|publishedAt set| C[Skip - frozen]
  B -->|no| D{stored size == sizeForDate D?}
  D -->|yes| E[Skip - already correct]
  D -->|no| F[Pick easiest unscheduled level from bucket sizeForDate D - 6]
  F --> G[Transaction: rewrite day item guarded not-published / set scheduled=D on new pool item guarded unscheduled / clear scheduled on freed pool item]
  G --> H[Freed 12x12 returns to spare pool]
```

The transaction guard set makes the command idempotent and safe to re-run: a published date, an already-correct date, and an already-taken pool item all no-op or fail atomically.

### Assumptions

- The DynamoDB test fake (`services/pipeline/test/fakes/dynamo.ts`) supports only `attribute_not_exists` conditions and `SET` updates; U3 extends it (REMOVE clause, and any new condition form) rather than working around it.
- Bank generation for the new sizes runs from the operator's machine with the user's AWS session, like the original bank build (per `docs/runbook.md` bank operations).

### Sequencing

U1 → U2 → {U3, U4, U5 in parallel} → U6 (U5 depends only on U2). U6 (rollout) requires everything merged, and must complete before 2026-08-24 03:00 UTC. Within U6, the operator-CLI supply steps (generate, reassign, publish, verify) run before the CDK deploy: the deployed publish Lambda is size-agnostic, so nothing on the deadline-critical path needs a deploy, and deploying metrics/alarms after the pools are filled avoids alarming on still-empty buckets.

---

## Implementation Units

### U1. Date→size rule in game-core

- **Goal:** `sizeForDate(isoDate)` implements R1–R4; the 6..12 size gate becomes 6..16; buckets become size-keyed 0..10.
- **Requirements:** R1, R2, R3, R4; KTD1, KTD2, KTD3.
- **Dependencies:** None.
- **Files:** `packages/game-core/src/difficulty/bucket.ts`, `packages/game-core/src/difficulty/index.ts`, `packages/game-core/test/difficulty.test.ts`.
- **Approach:** Add `sizeForDate` beside `weekdayOfDate` (reusing its ISO parsing/validation); ordinal = ⌈dayOfMonth / 7⌉ for a Sunday. Rename the bucket type per KTD3 and widen `bucketForSize` to 6..16 (`bucket = size − 6`), throwing outside that range. Keep the transition overrides as a small explicit map of the two dates, with a comment that it is dead code after 2026-08-30 and removable.
- **Patterns to follow:** `weekdayOfDate`'s existing UTC parse-and-validate shape at `bucket.ts:75-89`; existing test style in `difficulty.test.ts`.
- **Test scenarios:**
  - Covers AE1. September 2026's four Sundays map to 12, 13, 14, 15.
  - Covers AE2. November 2026's five Sundays map to 12..16, the 29th = 16.
  - Covers AE3. 2026-08-23 → 12 and 2026-08-30 → 13 despite being the 4th/5th Sundays.
  - Covers AE4. 2026-08-31 (Monday) → 6; a mid-week date in a five-Sunday month is unaffected.
  - Month boundary: last Sunday of one month and first Sunday of the next differ correctly (e.g., 2026-09-27 → 15, 2026-10-04 → 12).
  - `bucketForSize` maps 6..16 → 0..10 and throws for 5, 17, and non-square/non-integer input (replacing the existing must-throw-at-13 pin, which inverts).
  - Every existing weekday test for sizes 6..12 still passes unchanged.
- **Verification:** game-core test suite green; the old `weekdayForSize(13,13)`-throws pin is consciously inverted, not deleted.

### U2. Pipeline supply at the new sizes

- **Goal:** Generation produces 13x13–16x16 profiles, assignment binds dates via `sizeForDate`, and every 7-bucket iteration becomes 11.
- **Requirements:** R2, R4, R5; KTD1, KTD2, KTD3.
- **Dependencies:** U1.
- **Files:** `services/pipeline/src/generate.ts`, `assign.ts`, `bankIo.ts`, `depth.ts`, `layout.ts`, `services/pipeline/test/pipeline.test.ts`.
- **Approach:** Extend `PROFILES` from 7 sizes × 4 variants to 11 × 4 = 44; `bucketCounts` and the pool-index default become 11 buckets (`'0'..'10'`); `assign.ts` computes `bucket = bucketForSize(sizeForDate(date))` instead of `weekdayOfDate(date)`; `depth.ts` `poolCounts` loops 11 buckets. The existing round-robin `PROFILES[i % length]` distribution is kept, and `generate` gains a new `--size N` CLI option that filters `PROFILES` to that square size's variants before the round-robin, for targeted top-ups. The name must not collide with the existing `--bucket` flag, which is the S3 bucket-name override — no per-pool-bucket generation capability exists today.
- **Test scenarios:**
  - Banked boards span 6x6–16x16 with `bucket === rows − 6` (updating the ≤12 pin at `pipeline.test.ts:54-59`).
  - Covers AE1/AE3. Assigning a September 2026 week yields Sunday sizes by ordinal; assigning 2026-08-23 and 2026-08-30 yields 12x12/13x13 (extending the beta-weekend test at `pipeline.test.ts:147-156`).
  - `day.level.size.rows === day.bucket + 6` still holds for every assigned date.
  - Shortage path: an empty 14x14 bucket reports a shortage for the third Sunday of a month, naming the date.
  - Depth report counts spares across all 11 buckets; an empty new bucket reports 0, not undefined.
- **Verification:** pipeline test suite green, including a dry-run `all` pass over a date range containing a five-Sunday month.

### U3. `reassign-calendar` command

- **Goal:** A transactional, idempotent, dry-runnable command brings every unpublished assigned future date to its correct size and frees the replaced boards (R5, R6).
- **Requirements:** R5, R6; KTD4. Covers AE5.
- **Dependencies:** U1, U2.
- **Files:** `services/pipeline/src/reassign.ts` (new), `services/pipeline/src/cli.ts`, `services/pipeline/test/reassign.test.ts` (new), `services/pipeline/test/fakes/dynamo.ts`.
- **Approach:** Walk assigned dates from tomorrow (UTC) to the end of the contiguous calendar (reusing `depth.ts`'s walk shape). For each day item with `publishedAt` absent and stored size ≠ `sizeForDate(date)`: one `TransactWriteCommand` per KTD4's three legs. Preserve all `BankRecordFields` semantics on the rewritten day item (`assignedAt` refreshed). Report per-size counts and skipped-published dates. `--dry-run` is the read-only mode from KTD4: same walk and classification over the real injected clients, zero writes — not the fake-swap path. Extend the DynamoDB fake to support the REMOVE update clause and any added condition form, per the Assumptions note.
- **Execution note:** Start with a failing test that seeds a bank + assigned calendar with wrong-size Sundays across every ramp step and a month boundary — a fixture with only one ramp step is the duplicate-signature vacuous-guard shape the falsifiability learning warns against. Mutation-check the guard once: point the command at a published date in the fake and watch the condition failure surface.
- **Test scenarios:**
  - Covers AE5. A published wrong-size Sunday is skipped and reported, never written.
  - An unpublished 12x12 Sunday whose correct size is 14x14 gets a 14x14 board; the freed 12x12 pool item's `scheduled` is cleared and it is assignable again.
  - Idempotence: a second run over the same calendar is a byte-identical no-op (use the fake's `snapshot()`).
  - Non-Sundays and correct-size Sundays are untouched.
  - Shortage mid-run: an empty target bucket reports the date and continues (or aborts cleanly) without leaving a date unassigned.
  - Dry run writes nothing (snapshot equality) and prints the same per-size counts as a real run would.
  - Crash safety: `failBeforeTransact` injection leaves the calendar fully consistent (each date is all-or-nothing).
- **Verification:** new test file green; `--dry-run` output over a seeded 3-year fake calendar shows ~120 Sundays (ordinals 2..5) reassigned across sizes 13..16, ~36 first Sundays untouched at 12x12, and zero published-date touches.

### U4. Recalibrate invariant follows the size rule

- **Goal:** Recalibration can never violate the date→size rule (KTD7).
- **Requirements:** R2, R5; KTD7.
- **Dependencies:** U1, U2.
- **Files:** `services/pipeline/src/recalibrate/run.ts`, `services/pipeline/test/recalibrate.test.ts`.
- **Approach:** Replace the `bucket === weekdayOfDate(date)` invariant with `bucket === bucketForSize(sizeForDate(date))` wherever asserted or assumed; swap grouping already keys by bucket, so no structural change there. Also widen the pool re-scoring loop at `recalibrate/run.ts:391` from 7 to 11 buckets so a weight refit refreshes scores and `weightsVersion` for pool items in buckets 7..10.
- **Test scenarios:**
  - The invariant test at `recalibrate.test.ts:282` passes with a calendar containing Sundays of three different sizes.
  - A proposed swap between two Sundays of different sizes is impossible by construction (they occupy different buckets) — assert bucket-grouping keeps them separate.
  - After a refit, a bucket-8 pool item's score and `weightsVersion` are refreshed (pinning the widened re-scoring loop).
- **Verification:** recalibrate test suite green.

### U5. Truthful metrics, notices, and alarms

- **Goal:** Monitoring reflects 11 size buckets (R7): emission, human notice text, alarms, and the synth pin all change together.
- **Requirements:** R7; KTD5, KTD6.
- **Dependencies:** U2.
- **Files:** `services/pipeline/src/metrics.ts`, `services/pipeline/src/handler.ts`, `infra/lib/jobs-stack.ts`, `infra/test/synth.test.ts`, `services/pipeline/test/pipeline.test.ts`.
- **Approach:** `publishDepthMetrics` emits 11 `PoolSpareLevels` datapoints (buckets `'0'..'10'`). The dimension key deliberately stays `Weekday` — renaming to `Bucket` would orphan the metric history for buckets 0..6 — with a code comment at the emission site stating that values 7..10 are size buckets (Sunday sizes 13x13–16x16), not weekdays. `composeReservoirNotice` derives its text from bucket size (`size = bucket + 6`) and drops weekday names for buckets 7..10 (label by size, e.g. "14x14 (Sundays)"); `jobs-stack.ts` loops 11 buckets with size-labeled alarm descriptions, keeping threshold 10, Minimum/24h, `LESS_THAN_OR_EQUAL_TO_THRESHOLD`, `treatMissingData: BREACHING` — the missing-data choice is re-affirmed in a comment (a dead job must breach). Update the synth pin from 10 to 14 alarms deliberately, with per-alarm dimension assertions extended to buckets 7..10.
- **Execution note:** Three-leg discipline from the CloudWatch learning — emitter and alarm land in the same change; the emission test must go red if a bucket's datapoint is dropped (mutation-check once). Deploy order in U6 puts first emission before or immediately after alarm creation and pre-announces the possible ALARM→OK settling burst to both alarm emails.
- **Test scenarios:**
  - Metrics test asserts exactly 11 `PoolSpareLevels` datapoints (updating the exactly-7 pin at `pipeline.test.ts:265-302`), each with the right `Weekday` dimension value.
  - Notice text for a drained bucket 8 names "14x14", not a weekday+6 derivation of a bogus weekday.
  - Synth test asserts exactly 14 alarms; each pool alarm's dimension, threshold, comparison, and `TreatMissingData` pinned; `BankDepthAlarm`/`PublishFailureAlarm`/`BillingAlarm` unchanged.
- **Verification:** infra synth test and pipeline metrics tests green.

### U6. Rollout, runbook, and vocabulary

- **Goal:** The change is live in production with every future Sunday correctly sized, before 2026-08-24 03:00 UTC (R5, R6, R7).
- **Requirements:** R5, R6, R7.
- **Dependencies:** U1–U5 merged.
- **Files:** `docs/runbook.md`, `CONCEPTS.md`.
- **Approach:** Supply first, deploy second — nothing on the deadline-critical path needs a deploy (the deployed publish Lambda is size-agnostic and passes `day.level.size` through unchanged). From the operator machine with the merged code: `generate` sized to demand (~36 each of 13x13/14x14/15x15, ~12 of 16x16, plus ≥10 spares each — use `--size N` top-ups if round-robin under-fills), `reassign-calendar --dry-run` against the production table, review counts, `reassign-calendar`, `publish`, `verify`, `depth-report`. Never run `reassign-calendar` in a window overlapping the 03:00 UTC DailyPublish run — publish stamps `publishedAt` with a whole-item Put from a pre-transaction read and would silently overwrite a concurrent reassignment; run well clear of 03:00, or disable the DailyPublish EventBridge rule for the duration and re-enable after `verify`. Then `cdk deploy` the jobs stack (new metrics emission + 14 alarms) — after the pools are filled, so the new alarms never evaluate empty buckets. Update `docs/runbook.md`'s bank-operations section and weekday-size references, and revise `CONCEPTS.md`'s Pool entry (a Pool is a per-size inventory; Sundays draw from five size pools by month ordinal). Pre-announce the alarm settling burst to the alarm emails before deploying the new alarms.
- **Execution note:** After the jobs-stack deploy, the new alarms' first datapoints for buckets 7..10 arrive at the next 03:00 nightly run; a manual invocation of the publish Lambda right after deploying shortens the BREACHING settling window to minutes.
- **Test expectation: none** — operational unit; correctness is proven by U3's tests and the live checks below.
- **Verification:** `verify` passes; `depth-report` shows ≥10 spares in every bucket and `BankFutureDays` unchanged (~1090+); spot-check day items for 2026-08-23 (12x12), 2026-08-30 (13x13), 2026-09-27 (15x15), 2026-11-29 (16x16); all 14 alarms reach OK; the live site still serves the correct puzzle the next UTC morning.

---

## Verification Contract

| Gate | Command | Applies to |
|---|---|---|
| game-core tests | `pnpm --filter @mowkoban/game-core test` | U1 |
| pipeline tests | `pnpm --filter @mowkoban/pipeline test` | U2, U3, U4, U5 |
| infra synth tests | `pnpm --filter @mowkoban/infra test` | U5 |
| workspace typecheck | `pnpm -r typecheck` | all units |
| lint | `pnpm -r lint` | all units |
| live rollout checks | U6's verification list (verify, depth-report, day-item spot checks, alarm states) | U6 |

Property-test budget: generation tests at 13..16 grow with board area; raise per-test timeouts as needed (the suite already uses `PROPERTY_TIMEOUT_MS = 30_000`) rather than shrinking coverage.

## Definition of Done

- All Verification Contract gates green; no loosened assertions (the 10→14 alarm pin and 7→11 datapoint pin are deliberate updates with per-item assertions intact).
- Every unpublished future Sunday in the production bank matches `sizeForDate`; published dates untouched (AE5).
- The rollout completed before 2026-08-24 03:00 UTC, verified by the 2026-08-24 nightly run publishing 2026-08-30 as 13x13.
- `docs/runbook.md` and `CONCEPTS.md` reflect the new size set; no ops surface still claims "Sun 12x12".
- No abandoned experimental code remains in the diff.
