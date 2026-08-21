---
title: All-Player Move Average on the Result Screen - Plan
type: feat
date: 2026-08-20
topic: all-player-move-average
artifact_contract: ce-unified-plan/v1
artifact_readiness: requirements-only
product_contract_source: ce-brainstorm
execution: code
---

# All-Player Move Average on the Result Screen - Plan

## Goal Capsule

- **Objective:** After finishing a puzzle, show how everyone else did on it: the mean over-optimal across all players who finished that puzzle on the day, for every player, anonymous or signed in.
- **Product authority:** This plan owns the new on-time aggregate, the k-anonymity floor that gates it, and its presentation on the result and recap screens. It does not own the leaderboard ([2026-08-20-002](2026-08-20-002-feat-leaderboard-replaces-friends-plan.md)) or the owner stats page, which keeps reading the existing all-inclusive aggregate unchanged.
- **Authority hierarchy:** Product Contract > Planning Contract > Implementation Units.
- **Stop conditions:** Stop and surface if the on-time aggregate cannot be made to exclude late submissions without a second write path on the scoring hot path, or if the k-anonymity floor turns out to hide the number on most real puzzle dates.
- **Rollback:** API + web redeploy. The new counter fields are additive and inert if unread; nothing existing changes shape.
- **Tracking:** [#31](https://github.com/DJRkod/mowkoban/issues/31). Independent of #28-#30 — no shared files, deployable in either order.
- **Open blockers:** None. One decision is flagged for implementation time: whether solver-flagged results count toward the mean (see Flagged Ambiguities).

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

- **Q1.** Should the number carry a label that makes the comparison group explicit ("everyone today: +0.5") versus sitting bare next to the player's own score? Bare is cleaner; explicit is less likely to be misread as a personal statistic.
- **Q2.** Should the recap for a settled date state that the average is final, or is that detail nobody needs?

### Flagged Ambiguities

- **Flagged (implausible) results count toward the average.** `flaggedCount` is tracked separately but `deviationSum` includes them, and the new on-time sum would inherit that. A single flagged result at a physically impossible move count drags the mean for everyone. Excluding them is a small change to the same update expression, but it was not requested and is not assumed here — worth a decision before implementation.
- **Beta dates are moot rather than decided.** Beta results are excluded from streaks, stats, and history by rule, but the only two beta dates (2026-08-15 and 16) predate this deploy, so their on-time aggregate will be empty regardless and R4 hides the figure. No rule is needed unless a beta period recurs.
