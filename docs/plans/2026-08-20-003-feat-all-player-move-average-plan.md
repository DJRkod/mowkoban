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
- **Product authority:** This plan owns the new on-time aggregate, the 3-finisher floor that gates it, and its presentation on the result and recap screens. It does not own the leaderboard ([2026-08-20-002](2026-08-20-002-feat-leaderboard-replaces-friends-plan.md)) or the owner stats page, which keeps reading the existing all-inclusive aggregate unchanged.
- **Authority hierarchy:** Product Contract > Planning Contract > Implementation Units. If implementation contradicts a KTD, stop and surface rather than improvise.
- **Stop conditions:** Stop and surface if the on-time aggregate cannot be made to exclude late submissions without a second write path on the scoring hot path, or if the 3-finisher floor turns out to hide the number on most real puzzle dates.
- **Rollback:** API + web redeploy. The new counter fields are additive and inert if unread; nothing existing changes shape.
- **Tracking:** [#31](https://github.com/DJRkod/mowkoban/issues/31). Independent of #28 and #30. **Shares one file with #29** — [2026-08-20-002](2026-08-20-002-feat-leaderboard-replaces-friends-plan.md) U2 edits `apps/web/src/attempt/AttemptFlow.tsx:594`, inside the `ResultSummary` range U3 rewrites. Deployable in either order; whichever lands second re-derives U3's line references.
- **Open blockers:** None.
- **Known and accepted (2026-08-21):** the 3-finisher floor does **not** prevent a determined poller from recovering individual scores. See KTD4, KTD12, and Accepted Disclosures. This was weighed and accepted rather than engineered around, on the grounds that the recovered value is one stranger's move count on a puzzle game.

**Product Contract preservation:** **changed** — R5 was corrected by the 2026-08-21 document review, which found it in direct contradiction with R2 for a late submitter (R5 required the viewer's own result to be included; R2 forbids a late result from contributing). KTD4 and KTD12 were also rewritten: both asserted a privacy property the design does not deliver. No product *scope* moved — what is computed, from which population, and when it displays are unchanged.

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
- **R5.** The average includes the viewer's own result once it is recorded **on time**. A late or archive submission is recorded but never contributes (R2), so a late finisher sees the date's on-time average computed without them. The two requirements would otherwise contradict each other for exactly that viewer.
- **R6.** The figure is presented as a signed over-optimal value to one decimal place, in the same idiom the result screen already uses for the player's own score (`+{moves - optimal}`, `AttemptFlow.tsx:556`).
- **R7.** A date with no average available renders the result screen exactly as it does today. No layout shift, no empty slot.
- **R8.** The existing all-inclusive aggregate fields keep their current meaning, and the owner stats page keeps reading them unchanged.

### Flows

**F1 — finish a puzzle that has enough finishers.** Player completes the lawn; the result screen shows their score, their time, and the all-player average for that date including their own just-recorded result.

**F2 — finish a puzzle that does not.** Player is among the first three of the day. The result screen renders as it does today, with no average and no explanation of its absence.

**F3 — revisit a recap.** Opening a settled date shows the average as of that date. Because only on-time results contribute and no date can accrue on-time results after it stops being current, the number is final once the day ends. **While the date is still live it is not final** — the submit response and a later recap load of the same date can legitimately differ, by a wide margin at small n, since each new finisher moves the mean.

**F4 — a date from before this ships.** No on-time aggregate exists, so the count is zero, so R4 hides the figure. Historical dates render exactly as they do today.

**F5 — the date current at deploy.** Suppressed outright by the start-date constant (KTD3b). Only finishers recorded after the deploy would increment the counters, so this one date's figure would be a partial mean over a tail slice while presenting itself as the whole group.

**F6 — the request or the counter read fails.** The result screen renders exactly as F2: no average, no error about it. The figure is decoration on a screen whose primary content is the player's own result, and that content does not depend on the counters table.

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
- **KTD3b. The deploy date itself is suppressed.** KTD3's graceful-degradation argument covers dates that predate the deploy, where the count is zero and the floor hides the figure. It does not cover the date that is *current* when this ships: that day accrues finishers on both sides of the deploy, only the later ones increment the new counters, and once three of them accrue the screen presents a tail slice as the whole day's mean — wrong rather than absent, with nothing marking it. A pre-deploy finisher revisiting their recap would also see an average excluding themselves, contradicting R5. Introduce an `ALL_PLAYERS_AVERAGE_START_DATE` constant and have the shared helper return nothing for any date at or before it, mirroring the existing `OPEN_BETA_END_DATE` / `isBetaDate` pattern in `services/api/src/score`.
- **KTD3. Historical dates are not backfilled.** `results` is keyed by `identityId` with `date` as the sort key and carries no date index (`infra/lib/data-stack.ts:47-56`), so recomputing per-date on-time totals means a full table scan. R4's floor already hides an empty aggregate, so the degradation is graceful and needs no special-casing: dates before the deploy simply never show the figure.
- **KTD4. Three is a bound on ACCIDENTAL exposure only. It does not make individual scores unrecoverable, and it does not establish that three distinct people finished.** *(Corrected 2026-08-22 after code review; two earlier drafts overstated this and a third asserted k-anonymity outright.)* With one finisher the "average" *is* that person's score; with two, anyone who played can subtract their own and recover the other's exactly. Requiring three closes those two **arithmetic** shapes and nothing more. It does **not** close sequential differencing across time (KTD12), and it does **not** survive a motivated actor: the denominator counts recorded results, and an anonymous identity is any client-supplied 32-hex string accepted on pattern match alone, so one actor can manufacture finishers 2 and 3 and re-open the n=1 case in two requests. See Accepted Disclosures 1 and 4. The floor is kept because it is worth having against the accidental cases, not because it delivers k-anonymity.
- **KTD5. Absent means absent.** Below the floor the figure is omitted from the payload entirely rather than sent as null or zero. A zero here would read as "everyone is finishing at optimal", which is both wrong and discouraging.
- **KTD6. The aggregate stays best-effort — on the read side as well as the write.** The existing bump is deliberately non-fatal: the result row is already committed, so a failed increment is logged and swallowed (`routes.ts:400-411`). The new fields inherit that, so an average may under-count by the occasional lost increment. **The read inherits it too, and this is the load-bearing half.** `GET /result` touches only the results table today, so a counters-table problem cannot break the recap screen; adding an unguarded `GetItem` there would turn a transient aggregate failure into a 500 on an endpoint that currently always succeeds. A failed or missing counters read is caught, logged, and treated as zero on-time finishers: the field is omitted and the response is still 200 (F6).
- **KTD7. The submit response carries post-increment totals from the same update, with `ReturnValues: 'ALL_NEW'`.** The increment already happens inside the submit request, so no second read is needed. The mode matters: `services/api/test/fakes/ddb.ts:262` returns `Attributes` **only** for `ALL_NEW`, so the otherwise-natural `UPDATED_NEW` yields `{}` and every fresh-submit test fails with no hint that the harness rather than the code is at fault. The returned item is consumed by the helper and never forwarded to the wire (KTD12).
- **KTD16. Both counter read paths use `ConsistentRead: true`.** A default `GetItem` is eventually consistent (the existing counters read at `counters/routes.ts:160-165` sets no flag). Without it, the third finisher sees `+0.7` on their submit response and loses it on the very next page load, because a stale replica returns `onTimeCount: 2` and the helper omits the field. It is a single-item strongly consistent read — negligible cost, and it makes U2's "resubmission returns the same figure as `GET /result`" a real invariant rather than one that only holds against the synchronous test fake.

### Accepted Disclosures

Weighed during the 2026-08-21 document review and **accepted**, not mitigated. Recorded here so a later reader finds a decision rather than an oversight, and so nobody re-derives these as new findings.

- **Individual scores are recoverable by polling.** Any player holding a result for a date can read `GET /result` repeatedly and recover the exact over-optimal of roughly the 4th through 10th finisher, one at a time, via `x(n+1) = (n+1)·m(n+1) − n·m(n)`. The floor's absent-to-present transition supplies the starting denominator; integer deviations plus one-decimal rounding make each step exact. Neither read path is throttled. **Accepted** because the recovered value is one stranger's move count on a puzzle game, and the recovered scores are unlinked to identities in the general case.
  - *If this is ever revisited*, the fix is a snapshot — compute once at submit, persist on the result row, serve that — which removes the time series entirely and also resolves KTD3b. It is blocked only by R5's requirement that the viewer's own result be included, and R5 has already been narrowed once.
  - *Attribution risk worth knowing:* recovery becomes concrete when an attacker knows **when** a specific person finished — a co-located player, or one who announces it — which turns the figure into that named person's exact score.
- **The field's presence is a play-count oracle.** Any player learns "fewer than 3 people finished on time" for every date they hold a result on. Daily play volume is otherwise restricted to the `ownerSubs` allowlist on `GET /owner/stats`. **Accepted** as a bounded, low-value signal — but it is a genuine widening of what non-owners can learn, created by R4's display rule rather than by any endpoint.
- **The floor silently depends on the anonymous-identity TTL.** The TTL-expiry replacement path re-runs `bumpAggregate` for an identity and date whose expired row is being replaced. This is harmless today only because `ANON_TTL_SECONDS` is 90 days (`services/api/src/score/ttl.ts:6`), which forces any replacement submission to be late and contribute zero. Reduce that TTL below the ~24h puzzle window and one anonymous player could drive `onTimeCount` to 3 alone. U1 carries a test pinning the invariant.
  - *Corrected 2026-08-22:* this entry originally read as though the TTL were **the** constraint keeping a single actor off the floor. It is not, and never was — Disclosure 4 below reaches the same outcome with no TTL expiry involved. This TTL dependency is real but secondary; it becomes load-bearing again only if Disclosure 4 is ever closed.

- **The 3-finisher floor is defeatable in two requests, and the published figure is attacker-settable within a cap.** *(Added 2026-08-22 after code review. Weighed and accepted; the poisoning half was mitigated, the deanonymization half was not.)* `POST /score/submit` accepts any client-supplied 32-hex `anonId` on pattern match alone — there is no server-issued-credential registry — and the per-IP mint limiter sits in the branch that supplying an id skips. One actor can therefore replay a solved route under two invented identities, take `onTimeCount` from 1 to 3, and solve `d1 = round(3*mean) - d2 - d3` for the first genuine finisher's exact over-optimal.
  - **Not covered by Disclosure 1**, which needs the date to organically pass the floor and yields roughly the 4th-10th finisher. This needs neither.
  - **Mitigated in part:** a single result's contribution to `onTimeDeviationSum` is now capped at `MAX_COUNTED_DEVIATION` (100). Before that cap, `requireDirections` permitted 10,000 moves against an optimal near 20-75, so one result could move the published figure by over +3,000 — the same two requests could set "how everyone did" to an arbitrary value. The cap bounds one outlier at the floor to +33.3.
  - **Accepted, not fixed:** the identity half. Closing it means making an `anonId` a server-issued credential (mint registry or HMAC), or charging the mint limiter on the client-supplied branch. Both are real changes to the anonymous-play model and were judged out of scope for this plan. **Accepted** on the same grounds as Disclosure 1: the recovered value is one stranger's move count on a puzzle game.
  - *If this is ever revisited*, note that the snapshot fix named under Disclosure 1 does **not** help here — snapshotting removes the time series, not the ability to manufacture the denominator.

### Scope Boundaries

- No change to what is recorded per result, to lateness, or to any streak or stats derivation.
- No per-player distribution, percentile, or histogram against the field — the mean only.
- No leaderboard of strangers; this is an aggregate figure, never a list of people.
- The owner stats page and its existing aggregate fields are untouched.

### Outstanding Questions

- **Product-Q1.** Should the number carry a label that makes the comparison group explicit ("everyone today: +0.5") versus sitting bare next to the player's own score? Bare is cleaner; explicit is less likely to be misread as a personal statistic. **Resolved for implementation as: labelled** (see KTD10) — the misreading risk outweighs the tidiness.
- **Product-Q2.** Should the recap for a settled date state that the average is final, or is that detail nobody needs? **Resolved for implementation as: no** (see KTD10).

### Flagged Ambiguities

- **A single high-move-count result can wreck the figure, and `flagged` will not catch it.** An earlier draft of this section described `flagged` as marking "a physically impossible move count." It does not: `services/api/src/score/routes.ts:366` sets `flagged` from `timeMs / moves < flagThreshold` — a marker for implausibly *fast* play, orthogonal to how many moves were used. A player who wanders 300 moves over optimal at an ordinary pace is never flagged, and at the floor's minimum of three finishers that one result moves the displayed figure by +100, shown to everyone as "how everyone did." Excluding flagged results — the obvious-looking mitigation — defends against nothing here. The real control is capping each result's contribution to `onTimeDeviationSum` at a ceiling, computed as a value in the same `ADD` expression per KTD2. **Not adopted**: it is a new mechanism nobody asked for, and `onTimeDeviationSum` is a new attribute so it can be capped later without touching anything existing. Recorded so the next reader finds the correct mechanism rather than the wrong one.
- **Beta dates are moot rather than decided.** Beta results are excluded from streaks, stats, and history by rule, but the only two beta dates (2026-08-15 and 16) predate this deploy, so their on-time aggregate will be empty regardless and R4 hides the figure. No rule is needed unless a beta period recurs.

---

## Planning Contract

### Approach

Two attributes join the existing aggregate item: an on-time result count and an on-time deviation sum. `bumpAggregate` already builds one `ADD` expression; it gains two more terms whose values are computed from `row.late` rather than guarded by a branch. Nothing about the existing five attributes changes, which is what keeps the owner stats page (AE7) untouched.

Reading splits by path. `POST /score/submit` already performs the increment inside the request, so asking that same update to return the updated item yields the post-increment totals for free — including the submitter's own result, which is what R5 requires. `GET /result` performs no increment, so it reads the aggregate item (`agg#<date>`) directly. The idempotent-resubmission path never re-bumps (`routes.ts:403`), so it takes the read path too rather than the return-values path.

The gate and the arithmetic live in one place so the two paths cannot disagree: a single helper takes the counts and returns either the rounded mean or nothing. Below three on-time finishers it returns nothing and the field is omitted from the response entirely.

On the client the figure is one line in `ResultSummary`, rendered only when the field is present.

### Key Technical Decisions

- **KTD8. The wire field is `allPlayersAverage`, not `averageOverOptimal`.** `StatsResponse.averageOverOptimal` already exists and means *this player's own* mean over their own games. Reusing that name on a different type for a different population is precisely the kind of collision that produces a confident misreading later. The new name says whose average it is.
- **KTD9. One helper owns both the floor and the rounding.** The submit path and the result path compute the same figure from the same two numbers; duplicating `count >= 3` and the rounding in two places is a two-implementation invariant of exactly the kind `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md` warns about. One function, called twice.
- **KTD10. Product-Q1 resolves to a labelled figure; Product-Q2 resolves to no finality note.** A bare `+0.5` sitting beside the player's own `+2` reads as a second personal statistic, which is the one misreading that makes the feature worse than absent. A short label naming the group fixes it. The finality of a settled date's average is true but is not something a player is asking.
- **KTD11. Flagged results are included for now, and the inclusion is made visible in the code.** The Flagged Ambiguity is unresolved and was not part of the request, so implementation does not change behavior — but the aggregate helper carries a comment naming the decision and its consequence, so whoever revisits it finds the question at the site rather than only in this plan. Do not silently exclude flagged results; that would be a product change this plan has no authority to make.
- **KTD12. Rounding is to one decimal, applied at the edge, and the raw counts stay on the wire nowhere — but this does not prevent differencing, and an earlier draft wrongly claimed it did.** The response carries the computed figure only, which removes *single-request* recovery of the count and sum. It does not remove the time series. The field's first appearance pins the denominator at exactly 3 (R4), and each later change advances it by one, so a poller learns both terms from the mean's own transitions. Because over-optimal values are integers, `count × mean` recovers the sum exactly while `count < 10` — a one-decimal mean leaves a window narrower than the integer spacing — so successive sums subtract to one finisher's precise score. Withholding the raw numbers narrows the attack surface; it does not close the channel. Documented rather than engineered around; see Accepted Disclosures.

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
  - The TTL-expired-row replacement path (`routes.ts:396-397`) re-runs `bumpAggregate`; assert its on-time contribution is **0**. This pins the invariant the floor silently rests on — that the anonymous TTL exceeds the puzzle window, so a replacement submission is always late. Without this test, a later TTL reduction would let one anonymous identity drive `onTimeCount` to 3 alone, with nothing failing.
- **Verification:** `pnpm --filter @mowkoban/api test` passes; the late-result assertion fails if the on-time increment is made unconditional.

### U2. Expose the average on the result and submit responses

- **Goal:** Both post-result responses carry the figure when it is available, and omit it when it is not.
- **Requirements:** R1, R4, R5; AE1, AE2, AE5, AE6; KTD5, KTD7, KTD8, KTD9, KTD12.
- **Dependencies:** U1.
- **Files:**
  - `packages/api-contract/src/score.ts` — add optional `allPlayersAverage` to `ScoreSubmitResponse` and `ResultResponse`; document the floor in the field comment.
  - `services/api/src/score/routes.ts` — the shared helper; wire into `toSubmitResponse` (`:168`) and `GET /result` (`:474-483`).
  - `services/api/test/score.test.ts` — response coverage.
- **Approach:** One helper takes the two on-time numbers and the date, and returns the rounded mean or `undefined` — returning nothing below the floor (R4) and for any date at or before `ALL_PLAYERS_AVERAGE_START_DATE` (KTD3b). On a fresh submit, take the totals from the aggregate update's `ALL_NEW` return so no extra read is needed and the submitter's own result is included. On idempotent resubmission and on `GET /result`, read the aggregate item (`agg#<date>`) with `ConsistentRead: true`, wrapped so a failure is logged and treated as zero rather than thrown (KTD6). Omit the field entirely when the helper returns nothing, using the same conditional-spread idiom the response objects already use for `streak`.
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
  - Rounding: a sum and count producing 0.6666… renders as 0.7. A sum and count producing exactly 0 **returns the key with value 0** — assert key presence (`'allPlayersAverage' in body`) and the value separately, because a truthiness spread (`...(avg ? { avg } : {})`) drops the key at zero and every other scenario would still pass. A date where all on-time finishers hit optimal is entirely plausible on an easy puzzle at n=3.
  - Covers KTD6. When the aggregate update fails on a fresh submit, the response omits the field rather than failing the request.
  - Covers KTD6 / F6. When the counters **read** fails, `GET /result` returns 200 with the field omitted — not a 500. This endpoint does not touch the counters table today and must not gain a failure mode from it.
  - Covers KTD3b / F5. For a date at or before `ALL_PLAYERS_AVERAGE_START_DATE`, the field is absent even when `onTimeCount >= 3`.
  - Covers KTD7. The aggregate update is issued with `ReturnValues: 'ALL_NEW'`; a fresh submit reads its totals from that return with no second round trip.
  - A beta-date result returns the same shape as any other; nothing about the field is beta-specific.
- **Verification:** `pnpm --filter @mowkoban/api test` passes, including all three boundary counts.

### U3. Render the average on the result and recap screens

- **Goal:** The player sees the figure, labelled, without disturbing the existing layout when it is absent.
- **Requirements:** R6, R7; F1, F2, F3, F4; AE6; KTD10.
- **Dependencies:** U2.
- **Files:**
  - `apps/web/src/attempt/AttemptFlow.tsx` — `ResultSummary` (`:550-599`); the local result type (`:103-104`) gains the field; **and all three `displayResult` construction sites**.
  - `apps/web/src/attempt/attempt.css` — the line's styling.
  - `apps/web/test/attempt.test.tsx` — present and absent states.
- **Approach:** One line inside `ResultSummary`, below the player's own score and time, rendered under a `Show` on the field's presence. Signed to one decimal, matching the `+{moves - optimal}` idiom directly above it, with a short label naming the group (KTD10).

  **`displayResult` is built at three separate sites, not one.** `AttemptFlow.tsx` maps it at `:250` (recap on load), `:453` (already-played fallback), and `:477` (fresh submit), from two different wire types — and each is a literal mapping that silently drops any field not listed. Adding the field to the type and the renderer alone leaves it permanently `undefined` on the recap screen, so F3 would never show the figure. All three sites must carry it. `exactOptionalPropertyTypes` is enabled, so use a spread helper mirroring `streakOf` (`:298`) rather than a bare optional assignment.

  **Keep the line and any test hook entirely inside the `Show`.** The streak `data-slot` at `:574` renders its wrapper unconditionally — copying that shape would emit a new empty element on every pre-deploy date and break AE6's byte-identity claim.
- **Patterns to follow:** The score line at `AttemptFlow.tsx:555-558` for the signed-value idiom, and the beta/late `Show` blocks at `:563-572` for the conditional-line pattern. The `data-slot` convention used for the streak at `:574` if the test needs a stable hook.
- **Test scenarios:**
  - Covers F1 / R6. Result carrying `allPlayersAverage: 0.5` renders a signed one-decimal figure with its label.
  - Covers F2 / R7 / AE6. Capture the rendered `ResultSummary` DOM **before this unit lands**, and assert the no-field rendering matches that captured fixture exactly. Comparing against a post-change "no-field baseline" would compare the new code against itself and could not catch an added empty wrapper.
  - Covers F3. A `GET /result` payload carrying the field renders it on the **recap** phase — driven through the fetch path, not a hand-built `displayResult`, so the test exercises the mapping site rather than bypassing it. This is the scenario that fails if only one of the three construction sites is updated.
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
| API unit tests | `pnpm --filter @mowkoban/api test` | All pass, including the 2/3/4-finisher boundary **and the zero-value key-presence case** |
| Web unit tests | `pnpm --filter @mowkoban/web test` | All pass, including the zero-value case |
| Typecheck | `pnpm typecheck` | Clean — the contract change touches both consumers |
| Lint | `pnpm lint` | Clean |
| Full suite | `pnpm test` | Clean |

**Owner-stats regression check.** AE7 is the guard that this plan did not disturb the existing aggregate. Confirm the owner stats route's numbers for a date with both on-time and late results are identical before and after — the two features read the same item, and the existing one is already deployed.

**Post-deploy observation.** The figure cannot appear until a date *after* `ALL_PLAYERS_AVERAGE_START_DATE` accumulates three on-time finishers, so the deploy day and everything before it will show nothing. That is correct behavior (F4, F5), not a failed deploy. Confirm on the first full date past the start constant rather than treating day-one absence as a bug — and note that the deploy date is suppressed deliberately, so its silence is not evidence the feature works.

---

## Definition of Done

- On-time counters increment for on-time results only, and the five existing aggregate attributes are unchanged in meaning and value.
- Both `POST /score/submit` and `GET /result` carry `allPlayersAverage` when the date has at least 3 on-time finishers, and omit the key entirely otherwise.
- The floor and the rounding exist in exactly one function, called from every path.
- An **on-time** submitter's own result is included in the figure they receive; a late submitter's is not.
- The response never carries the underlying count or sum.
- The result and recap screens render the figure signed, to one decimal, labelled as the group's, with a value of 0 rendering rather than vanishing — asserted by key presence, not truthiness, on both the API and the web side.
- All three `displayResult` construction sites carry the field, verified by a recap-phase test driven through the fetch path.
- A date with no on-time aggregate, and any date at or before `ALL_PLAYERS_AVERAGE_START_DATE`, renders the result screen byte-identical to a fixture captured before the change.
- `GET /result` cannot fail because of the counters table: a failed read is logged and treated as zero finishers.
- Both counter reads use `ConsistentRead: true`, so a figure shown on submit does not vanish on the next load.
- A test pins the TTL-replacement path's on-time contribution at zero.
- The owner stats page returns identical numbers before and after.
- Every gate in the Verification Contract passes.
- The Accepted Disclosures section is present and accurate — the polling exposure, the presence oracle, and the TTL dependency are recorded as decisions, and no KTD claims a privacy property the design does not deliver.
