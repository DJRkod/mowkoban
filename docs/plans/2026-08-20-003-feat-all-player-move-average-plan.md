---
title: All-Player Move Average on the Result Screen - Plan
type: feat
date: 2026-08-20
topic: all-player-move-average
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# All-Player Move Average on the Result Screen - Plan

## Goal Capsule

- **Objective:** After finishing a puzzle, show how everyone else did on it: the mean over-optimal across all players who finished that puzzle on the day, for every player, anonymous or signed in.
- **Product authority:** This plan owns the new on-time aggregate, the k-anonymity floor that gates it, and its presentation on the result and recap screens. It does not own the leaderboard ([2026-08-20-002](2026-08-20-002-feat-leaderboard-replaces-friends-plan.md)) or the owner stats page, which keeps reading the existing all-inclusive aggregate unchanged.
- **Authority hierarchy:** Product Contract > Planning Contract > Implementation Units. If implementation contradicts a KTD, stop and surface rather than improvise.
- **Stop conditions:** Stop and surface if the on-time aggregate cannot be made to exclude late submissions without a second write path on the scoring hot path, or if the k-anonymity floor turns out to hide the number on most real puzzle dates.
- **Rollback:** API + web redeploy. The new counter fields are additive and inert if unread; nothing existing changes shape.
- **Tracking:** [#31](https://github.com/DJRkod/mowkoban/issues/31). Independent of #28-#30 — no shared files, deployable in either order.
- **Open blockers:** None. One decision is flagged for implementation time: whether solver-flagged results count toward the mean (see Flagged Ambiguities and KTD11).

**Product Contract preservation:** unchanged. Planning added the Planning Contract, Implementation Units, Verification Contract, and Definition of Done below; no requirement, flow, acceptance example, or product KTD was altered. Both product Outstanding Questions remain open and are resolved in the Planning Contract as implementation defaults, not as product changes.

---

## Product Contract

### Summary

A player finishing a puzzle sees their moves, the optimal, and their time. What they cannot see is whether `+2` was good. The comparison group they actually want is everyone, and the site already counts enough to answer it.

`services/api/src/score/routes.ts:209` maintains a per-date aggregate item — `agg#<date>` in the counters table — carrying `resultCount`, `deviationSum`, `anonCount`, `signedInCount`, and `flaggedCount`. `deviationSum` is the sum of `moves - optimalMoves` across the date's results, which is exactly the numerator needed. It is currently read only by the owner stats page.

It cannot be used as it stands, for one reason: `bumpAggregate` is called unconditionally on every recorded result (`routes.ts:400-406`), so it counts late archive submissions alongside day-of play. The number to show is the day-of number, so this plan adds on-time-only counterparts to the same item.

The figure is a **mean over-optimal**, not a mean absolute move count. On a 75-move puzzle where two players finish at optimal and two finish one over, the number is `+0.5`, not `75.5`. This also matches the vocabulary already in use: `averageOverOptimal` in `StatsResponse`, `avgOverOptimal` in `OwnerStatsDay`.

### Requirements

- **R1.** The result screen and the recap screen show the mean over-optimal across all players who recorded an **on-time** result for that puzzle date.
- **R2.** Late and archive submissions never contribute. A result recorded after its date stopped being the current puzzle changes nothing about the average.
- **R3.** Every on-time finisher counts, anonymous and signed-in alike. This is not scoped to friends.
- **R4.** The average is shown only when the date has **at least 3** on-time finishers. Below that it is absent — not zero, not a placeholder.
- **R5.** The average includes the viewer's own result once it is recorded.
- **R6.** The figure is presented as a signed over-optimal value to one decimal place, in the same idiom the result screen already uses for the player's own score (`+{moves - optimal}`, `AttemptFlow.tsx:556`).
- **R7.** A date with no average available renders the result screen exactly as it does today. No layout shift, no empty slot.
- **R8.** The existing all-inclusive aggregate fields keep their current meaning, and the owner stats page keeps reading them unchanged.

### Flows

**F1 — finish a puzzle that has enough finishers.** Player completes the lawn; the result screen shows their score, their time, and the all-player average for that date including their own just-recorded result.

**F2 — finish a puzzle that does not.** Player is among the first three of the day. The result screen renders as it does today, with no average and no explanation of its absence.

**F3 — revisit a recap.** Opening a settled date shows the average as of that date. Because only on-time results contribute and no date can accrue on-time results after it stops being current, the number is final once the day ends.

**F4 — a date from before this ships.** No on-time aggregate exists, so the count is zero, so R4 hides the figure. Historical dates render exactly as they do today.

### Acceptance Examples

- **AE1.** Date `D` has four on-time results at over-optimal 0, 0, 1, 1. The average shows `+0.5`.
- **AE2.** Date `D` has two on-time results. No average appears. A third on-time result is recorded; it appears.
- **AE3.** Date `D` has three on-time results and later accrues two late archive submissions at `+9` each. The displayed average is unchanged.
- **AE4.** An anonymous player and a signed-in player both finish `D` on time. Both count toward the average, and both see it.
- **AE5.** A player submitting the third on-time result for `D` sees an average that includes their own score.
- **AE6.** A puzzle date predating the deploy shows no average, and its result screen is byte-identical to the pre-change rendering.
- **AE7.** `GET /api/v1/owner/stats` returns the same `plays` and `avgOverOptimal` values before and after this change for a date with mixed on-time and late results.

### Key Technical Decisions

- **KTD1. Add on-time fields to the existing `agg#<date>` item rather than creating a second item.** One `ADD` update already fires per recorded result; extending its expression with two more attributes keeps the scoring hot path at exactly one aggregate write. A separate item would double it.
- **KTD2. The on-time increment is a value, not a branch.** The increment contributed is zero when the result is late and one otherwise, so the same single update statement runs on every path — there is no second code path that can be reached in one case and skipped in another.
- **KTD3. Historical dates are not backfilled.** `results` is keyed by `identityId` with `date` as the sort key and carries no date index (`infra/lib/data-stack.ts:47-56`), so recomputing per-date on-time totals means a full table scan. R4's floor already hides an empty aggregate, so the degradation is graceful and needs no special-casing: dates before the deploy simply never show the figure.
- **KTD4. Three is a privacy floor, not a UX threshold.** With one finisher the "average" *is* that person's score. With two, anyone who played can subtract their own and recover the other's exactly. Three is the smallest number at which the figure stops being a readout of an identifiable individual. This matters because the population is unbounded strangers, not a friend list.
- **KTD5. Absent means absent.** Below the floor the figure is omitted from the payload entirely rather than sent as null or zero. A zero here would read as "everyone is finishing at optimal", which is both wrong and discouraging.
- **KTD6. The aggregate stays best-effort.** The existing bump is deliberately non-fatal — the result row is already committed, so a failed increment is logged and swallowed (`routes.ts:400-411`). The new fields inherit that: an average may under-count by the occasional lost increment, which is the correct trade against 500-ing a recorded score.
- **KTD7. The submit response can carry the post-increment totals without a second read.** The increment already happens inside the submit request, so the same update can return the updated values. `GET /result` needs its own read of the counter item.

### Scope Boundaries

- No change to what is recorded per result, to lateness, or to any streak or stats derivation.
- No per-player distribution, percentile, or histogram against the field — the mean only.
- No leaderboard of strangers; this is an aggregate figure, never a list of people.
- The owner stats page and its existing aggregate fields are untouched.

### Outstanding Questions

- **Product-Q1.** Should the number carry a label that makes the comparison group explicit ("everyone today: +0.5") versus sitting bare next to the player's own score? Bare is cleaner; explicit is less likely to be misread as a personal statistic. **Resolved for implementation as: labelled** (see KTD10) — the misreading risk outweighs the tidiness.
- **Product-Q2.** Should the recap for a settled date state that the average is final, or is that detail nobody needs? **Resolved for implementation as: no** (see KTD10).

### Flagged Ambiguities

- **Flagged (implausible) results count toward the average.** `flaggedCount` is tracked separately but `deviationSum` includes them, and the new on-time sum would inherit that. A single flagged result at a physically impossible move count drags the mean for everyone. Excluding them is a small change to the same update expression, but it was not requested and is not assumed here — worth a decision before implementation. See KTD11 for how implementation should proceed while it is open.
- **Beta dates are moot rather than decided.** Beta results are excluded from streaks, stats, and history by rule, but the only two beta dates (2026-08-15 and 16) predate this deploy, so their on-time aggregate will be empty regardless and R4 hides the figure. No rule is needed unless a beta period recurs.

---

## Planning Contract

### Approach

Two attributes join the existing aggregate item: an on-time result count and an on-time deviation sum. `bumpAggregate` already builds one `ADD` expression; it gains two more terms whose values are computed from `row.late` rather than guarded by a branch. Nothing about the existing five attributes changes, which is what keeps the owner stats page (AE7) untouched.

Reading splits by path. `POST /score/submit` already performs the increment inside the request, so asking that same update to return the updated item yields the post-increment totals for free — including the submitter's own result, which is what R5 requires. `GET /result` performs no increment, so it reads the counter item directly. The idempotent-resubmission path never re-bumps (`routes.ts:403`), so it takes the read path too rather than the return-values path.

The gate and the arithmetic live in one place so the two paths cannot disagree: a single helper takes the counts and returns either the rounded mean or nothing. Below three on-time finishers it returns nothing and the field is omitted from the response entirely.

On the client the figure is one line in `ResultSummary`, rendered only when the field is present.

### Key Technical Decisions

- **KTD8. The wire field is `allPlayersAverage`, not `averageOverOptimal`.** `StatsResponse.averageOverOptimal` already exists and means *this player's own* mean over their own games. Reusing that name on a different type for a different population is precisely the kind of collision that produces a confident misreading later. The new name says whose average it is.
- **KTD9. One helper owns both the floor and the rounding.** The submit path and the result path compute the same figure from the same two numbers; duplicating `count >= 3` and the rounding in two places is a two-implementation invariant of exactly the kind `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md` warns about. One function, called twice.
- **KTD10. Product-Q1 resolves to a labelled figure; Product-Q2 resolves to no finality note.** A bare `+0.5` sitting beside the player's own `+2` reads as a second personal statistic, which is the one misreading that makes the feature worse than absent. A short label naming the group fixes it. The finality of a settled date's average is true but is not something a player is asking.
- **KTD11. Flagged results are included for now, and the inclusion is made visible in the code.** The Flagged Ambiguity is unresolved and was not part of the request, so implementation does not change behavior — but the aggregate helper carries a comment naming the decision and its consequence, so whoever revisits it finds the question at the site rather than only in this plan. Do not silently exclude flagged results; that would be a product change this plan has no authority to make.
- **KTD12. Rounding is to one decimal, applied at the edge, and the raw counts stay on the wire nowhere.** The response carries the computed figure only. Sending the count and sum would let a client recompute — and would hand any caller the exact tools to attack the k-anonymity floor by differencing across two requests.

### High-Level Technical Design

Where the two numbers come from and how the two read paths converge. Directional.

```
WRITE (unchanged shape, two new terms)
  POST /score/submit -> bumpAggregate(row)
     ADD resultCount +1 , deviationSum +dev,
         anonCount, signedInCount, flaggedCount        <- existing, untouched
         onTimeCount        + (row.late ? 0 : 1)       <- NEW (KTD2)
         onTimeDeviationSum + (row.late ? 0 : dev)     <- NEW

READ
  POST /score/submit  (fresh)   --> update returns post-bump item  ┐
  POST /score/submit  (resubmit)--> GetItem agg#<date>             ├-> allPlayersAverage()
  GET  /result                  --> GetItem agg#<date>             ┘
                                                                       |
                          onTimeCount < 3  -> omit the field  (R4, KTD5)
                          otherwise        -> round(onTimeDeviationSum / onTimeCount, 1)
```

The single funnel through `allPlayersAverage()` is the point (KTD9): three call sites, one floor, one rounding rule.

```mermaid
flowchart TD
    A[result recorded] --> B{late?}
    B -->|yes| C["existing counters only<br/>average unchanged (R2/AE3)"]
    B -->|no| D["existing counters<br/>+ onTimeCount, onTimeDeviationSum"]
    D --> E{"onTimeCount >= 3?"}
    C --> E
    E -->|no| F["field omitted<br/>screen unchanged (R7/AE6)"]
    E -->|yes| G["+X.X shown, labelled (KTD10)"]

    style D fill:#d9d9d9,stroke:#333,color:#000
    style E fill:#d9d9d9,stroke:#333,color:#000
```

---

## Implementation Units

### U1. On-time aggregate counters

- **Goal:** Every recorded result contributes to on-time-only totals when, and only when, it was on time.
- **Requirements:** R2, R3, R8; AE3, AE4, AE7; KTD1, KTD2, KTD6, KTD11.
- **Dependencies:** none.
- **Files:**
  - `services/api/src/score/routes.ts` — extend `bumpAggregate`'s update expression and its documenting comment (`:198-225`).
  - `services/api/test/score.test.ts` — aggregate coverage.
- **Approach:** Add the two attributes to the existing single `ADD` expression, with values derived from `row.late` rather than a conditional statement. Update the shape comment at `:198-208` so the item's documented contract stays accurate — it is the only description of this item's fields and the owner stats route reads it on trust. Leave the five existing attributes and their meanings alone.
- **Execution note:** Assert the late case first. The whole value of this unit is what it does *not* count, and a test that only covers the on-time path would pass against an unconditional increment — the exact bug this unit exists to avoid.
- **Patterns to follow:** `services/api/src/score/routes.ts:209-225` is the function being extended; keep the one-`ADD`-expression shape rather than adding a second update. `services/api/src/counters/routes.ts:160-191` shows how aggregate attributes are read defensively (`num()` defaulting a missing attribute to 0) — the new fields must be readable that way on items written before this change.
- **Test scenarios:**
  - An on-time result increments `onTimeCount` by 1 and `onTimeDeviationSum` by its over-optimal.
  - Covers R2 / AE3. A late result increments `resultCount` and `deviationSum` but leaves both on-time attributes unchanged.
  - Covers AE7 / R8. For a date with one on-time and one late result, `resultCount`, `deviationSum`, `anonCount`, `signedInCount`, and `flaggedCount` hold exactly the values they held before this change.
  - Covers AE4. An anonymous and a signed-in on-time result both increment the on-time attributes.
  - An aggregate item written before this change (no on-time attributes present) reads as 0 for both rather than throwing.
  - Covers KTD6. A failing aggregate write still returns a successful submit response.
  - The idempotent resubmission path does not double-increment the on-time attributes.
- **Verification:** `pnpm --filter @mowkoban/api test` passes; the late-result assertion fails if the on-time increment is made unconditional.

### U2. Expose the average on the result and submit responses

- **Goal:** Both post-result responses carry the figure when it is available, and omit it when it is not.
- **Requirements:** R1, R4, R5; AE1, AE2, AE5, AE6; KTD5, KTD7, KTD8, KTD9, KTD12.
- **Dependencies:** U1.
- **Files:**
  - `packages/api-contract/src/score.ts` — add optional `allPlayersAverage` to `ScoreSubmitResponse` and `ResultResponse`; document the floor in the field comment.
  - `services/api/src/score/routes.ts` — the shared helper; wire into `toSubmitResponse` (`:168`) and `GET /result` (`:474-483`).
  - `services/api/test/score.test.ts` — response coverage.
- **Approach:** One helper takes the two on-time numbers and returns the rounded mean or `undefined`. On a fresh submit, take the totals from the aggregate update's returned values so no extra read is needed and the submitter's own result is included. On idempotent resubmission and on `GET /result`, read the counter item. Omit the field entirely when the helper returns nothing, using the same conditional-spread idiom the response objects already use for `streak`.
- **Execution note:** The `count >= 3` boundary is the security-relevant edge. Test 2, 3, and 4 finishers explicitly rather than testing "some" and "enough" — an off-by-one here publishes a two-person average, which is the deanonymization KTD4 exists to prevent.
- **Patterns to follow:** The conditional-spread pattern for optional response fields at `services/api/src/score/routes.ts:482` (`...(streak !== undefined ? { streak } : {})`). Contract field documentation style: `packages/api-contract/src/score.ts:72-75`, where `streak`'s omission rule is stated on the field itself.
- **Test scenarios:**
  - Covers AE1. Four on-time results at 0, 0, 1, 1 yield `allPlayersAverage` of 0.5.
  - Covers AE2 / KTD4. Two on-time finishers: the field is absent from both responses. A third is recorded: the field is present.
  - The exact boundary: 2 finishers absent, 3 present, 4 present.
  - Covers AE5 / KTD7. The player recording the third on-time result receives an average that includes their own score in the submit response.
  - An idempotent resubmission returns the same figure as `GET /result` for the same date.
  - Covers AE6. A date with no on-time aggregate attributes returns a response with no `allPlayersAverage` key at all — not null, not 0.
  - Covers KTD12. The response contains the computed figure and neither the on-time count nor the sum.
  - Rounding: a sum and count producing 0.6666… renders as 0.7; one producing exactly 0 renders as 0.
  - Covers KTD6. When the aggregate update fails on a fresh submit, the response omits the field rather than failing the request.
  - A beta-date result returns the same shape as any other; nothing about the field is beta-specific.
- **Verification:** `pnpm --filter @mowkoban/api test` passes, including all three boundary counts.

### U3. Render the average on the result and recap screens

- **Goal:** The player sees the figure, labelled, without disturbing the existing layout when it is absent.
- **Requirements:** R6, R7; F1, F2, F3, F4; AE6; KTD10.
- **Dependencies:** U2.
- **Files:**
  - `apps/web/src/attempt/AttemptFlow.tsx` — `ResultSummary` (`:550-599`); the result type held in local state (`:103-104`) gains the field.
  - `apps/web/src/attempt/attempt.css` (or the existing result styles) — the line's styling.
  - `apps/web/test/attempt.test.tsx` — present and absent states.
- **Approach:** One line inside `ResultSummary`, below the player's own score and time, rendered under a `Show` on the field's presence. Signed to one decimal, matching the `+{moves - optimal}` idiom already directly above it, with a short label naming the group (KTD10). Both the fresh-result and recap phases render it, since both build `displayResult` from the same shape.
- **Patterns to follow:** The score line at `AttemptFlow.tsx:555-558` for the signed-value idiom, and the beta/late `Show` blocks at `:563-572` for the conditional-line pattern. The `data-slot` convention used for the streak at `:574` if the test needs a stable hook.
- **Test scenarios:**
  - Covers F1 / R6. Result carrying `allPlayersAverage: 0.5` renders a signed one-decimal figure with its label.
  - Covers F2 / R7 / AE6. Result without the field renders no average line, and the container's other content is unchanged from the no-field baseline.
  - Covers F3. The recap phase renders the figure the same way the fresh-result phase does.
  - A value of exactly 0 renders as `+0.0` rather than being treated as absent — this is the falsy-zero trap, and 0 is a legitimate value meaning everyone hit optimal.
  - A whole-number value renders with its decimal place (`+1.0`, not `+1`) so the figure never reads as an individual's score.
  - The label is present and distinguishes the figure from the player's own score.
  - Covers R7. Adding and removing the field does not change the position of the share and replay controls.
- **Verification:** `pnpm --filter @mowkoban/web test` passes; the zero-value scenario fails if presence is tested with a truthiness check.

---

## Verification Contract

| Gate | Command | Expectation |
|---|---|---|
| API unit tests | `pnpm --filter @mowkoban/api test` | All pass, including the 2/3/4-finisher boundary |
| Web unit tests | `pnpm --filter @mowkoban/web test` | All pass, including the zero-value case |
| Typecheck | `pnpm typecheck` | Clean — the contract change touches both consumers |
| Lint | `pnpm lint` | Clean |
| Full suite | `pnpm test` | Clean |

**Owner-stats regression check.** AE7 is the guard that this plan did not disturb the existing aggregate. Confirm the owner stats route's numbers for a date with both on-time and late results are identical before and after — the two features read the same item, and the existing one is already deployed.

**Post-deploy observation.** The figure cannot appear until a live date accumulates three on-time finishers, so the first deploy will show nothing on every date. That is correct behavior (F4), not a failed deploy. Confirm on the first date that reaches three finishers rather than treating day-one absence as a bug.

---

## Definition of Done

- On-time counters increment for on-time results only, and the five existing aggregate attributes are unchanged in meaning and value.
- Both `POST /score/submit` and `GET /result` carry `allPlayersAverage` when the date has at least 3 on-time finishers, and omit the key entirely otherwise.
- The floor and the rounding exist in exactly one function, called from every path.
- The submitter's own result is included in the figure they receive.
- The response never carries the underlying count or sum.
- The result and recap screens render the figure signed, to one decimal, labelled as the group's, with a value of 0 rendering rather than vanishing.
- A date with no on-time aggregate renders the result screen unchanged from today.
- The owner stats page returns identical numbers before and after.
- Every gate in the Verification Contract passes.
- The flagged-results question is still visibly open — recorded here and named at the aggregate site, with behavior unchanged.
