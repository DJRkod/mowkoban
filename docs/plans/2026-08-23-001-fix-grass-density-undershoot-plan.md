---
title: Grass Density Undershoot - Plan
type: fix
date: 2026-08-23
topic: grass-density-undershoot
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Grass Density Undershoot - Plan

## Goal Capsule

- **Objective:** Make the puzzle generator produce the grass density it is asked for, and carry the correction onto the scheduled calendar so it reaches real boards instead of waiting for the current bank to drain in 2029.
- **Product authority:** This plan owns the generator's density target, the generation of corrected replacement puzzles, and the swap of unplayed future dates onto them. It does not own the four density recipes, the 80% average they encode, the board-size ramp, or the difficulty weights — all of those stay exactly as they are.
- **Authority hierarchy:** Product Contract > Planning Contract > Implementation Units. If implementation contradicts a Key Decision, stop and surface rather than improvise.
- **Execution profile:** Code change plus a new pipeline command. The PR ships code only. Running the top-up generation and the calendar swap against the production bank is a separate operator action, documented in U6 and gated by a dry run.
- **Stop conditions:** Stop and surface if correcting the target measurably degrades the generator's convergence (levels that today land within tolerance start missing it), or if extracting the shared rewrite engine (U4) cannot keep `reassign-calendar`'s 13 existing tests green without altering their assertions.
- **Rollback:** The generator change is a code revert plus a redeploy of the pipeline. The calendar swap is not cleanly reversible once future dates point at new puzzles: displaced boards return to spare inventory (KTD5), so a manual re-swap is possible but not automatic. Treat running the swap as the point of no easy return.
- **Tracking:** No issue yet. Independent of [#23](https://github.com/DJRkod/mowkoban/issues/23).
- **Open blockers:** None.

**Product Contract preservation:** **unchanged** — no requirement, acceptance example, or scope boundary moved. The three `Deferred to Planning` questions are now answered by KTD9, KTD6, and KTD5 respectively; their entries point at the resolving decision instead of restating the fork.

---

## Product Contract

### Summary

The generator is asked for a grass density and reliably delivers about 1.4 tiles less than that, on every board, at every size. Correct the target so the number it is asked for is the number it produces, then regenerate the unplayed calendar so players actually see the corrected boards.

### Problem Frame

Daily puzzles are generated from four recipes that pair a grass density with a tall-grass count — 85/2, 70/4, 90/6, 75/8 (`services/pipeline/src/generate.ts:40-45`). Every board size gets all four, so the bank's intended average is 80% grass. The generator's own built-in default is 85% (`packages/game-core/src/generate/generate.ts:97`), but nothing in production uses it; the pipeline always passes a recipe explicitly.

Measured across all 44 size-and-recipe combinations at 60 seeds each, the generator lands a mean of **1.375 tiles below** the tile count it was asked for. Realized density averages **78.65%** against the 80.00% the recipes ask for.

The shortfall decomposes into three parts, and only the first is a defect:

- **1.0 tile is a deterministic off-by-one, present on every board.** The generator carves a route covering N tiles, then converts the tile the player starts on into already-mowed floor (`packages/game-core/src/generate/generate.ts:149`). The correction loop is aiming at N *route* tiles (`:119`, compared against the route-tile count at `:137`), while the density it reports counts *grass* tiles (`:192`). One route tile stops being grass and nothing accounts for it. This is 73% of the total miss.
- **0.375 tiles is convergence slop.** Splicing loops back into the route turns rocks into grass, so the generator aims, measures, and corrects — but it gets three attempts and accepts any result within 1% of the board area. On a 16x16 that tolerance is 3 tiles, which is why the largest boards miss worst: 16x16 at 85% lands 2.4 tiles low.
- **The remainder is a granularity floor.** On a 6x6, one tile is 2.8% of the board. The nearest representable values to 85% are 83.3% and 86.1%; 85% itself does not exist at that size.

The bank currently holds 1,096 puzzles scheduled from 2026-08-15 to 2029-08-14, all generated with the off-by-one. Their mean grass density is 78.14%. Fixing the generator alone would leave every one of those dates untouched.

### Key Decisions

- **The density argument means grass on the finished board, not tiles on the route.** The generator's own documentation already says so (`packages/game-core/src/generate/generate.ts:87-92`); the code does not deliver it. Resolving the ambiguity in the documentation's favour makes the start tile a cost the target must absorb, which is the whole fix. *(session-settled: user-approved — chosen over redefining the reported metric to match the current behaviour, which would make the number honest without changing any board a player sees.)*

- **Fix the deterministic tile; leave the convergence slop.** Recovering the remaining 0.364 tiles means more generation attempts or a tighter tolerance, for variance that already reads as ordinary board-to-board variety. Simulating the target correction across all 44 profiles moves the mean signed error from −1.375 to −0.364 tiles and realized density from 78.65% to 79.75%, which is the whole available win from the deterministic half. *(session-settled: user-approved — chosen over also tightening the convergence loop.)*

- **Correctness means unbiased, not exact.** Small boards cannot represent every requested density, so the target is a mean signed error near zero across the population, not an exact hit per board. A per-board exactness requirement would be unsatisfiable at 6x6 and 7x7.

- **The corrected puzzles reach the existing calendar, not just future generation.** The bank is scheduled three years out; a generator-only fix would be invisible until 2029. *(session-settled: user-directed — chosen over fixing new generation only, and over deferring the swap decision until corrected boards could be compared side by side.)*

- **The swap covers the whole scheduled calendar in one pass.** All 1,087 unplayed dates, out to 2029-08-14, rather than a nearer window revisited later. The operation is run once and finishes, at the cost of generating the full replacement inventory up front. *(session-settled: user-directed — chosen over swapping the next twelve months and rerunning annually, and over proving the swap on a three-month window first.)*

- **This raises the density curve; it does not flatten it.** Served density climbs over the life of the calendar because dates are filled easiest-first and density correlates with difficulty (+0.226 across the 1,096 scheduled days; mean difficulty score is 0.249 over the first nine days and 0.361 across all of them). That drift is out of scope here and survives this fix.

### Requirements

**Generator accuracy**

- R1. The density argument specifies the fraction of the finished board that is grass or tall grass, counted after the start tile becomes mowed floor.
- R2. Taken across the four recipes and all eleven board sizes together, mean signed error against the requested tile count is within half a tile. Individual size-and-recipe combinations may still miss by more, bounded by the convergence tolerance already in place.
- R3. A requested density that a board size cannot represent resolves to the nearest achievable tile count, without a systematic bias toward the lower one.
- R4. A given seed and argument set still produces one identical board every time. Boards change; reproducibility does not.

**Calendar rollout**

- R5. Every future date that has not yet been played is served by a puzzle generated under the corrected behaviour.
- R6. A date that has already been played keeps its exact puzzle.
- R7. A date inside the publish horizon keeps its exact puzzle.
- R8. Every swapped date keeps the board size its weekday-and-month rule assigns it.
- R9. No puzzle is scheduled on two dates, and no date is left without one.

**Non-regression**

- R10. Recorded results, streaks, and leaderboard standings for already-played dates are unaffected.
- R11. Every replacement puzzle passes the existing validation: solvable, and the stored solution is optimal.

### Acceptance Examples

- AE1. Small-board granularity
  - **Covers R2, R3.**
  - **Given:** a 6x6 board requested at 85% grass. 85% of 36 tiles is 30.6, so the only achievable counts either side are 30 (83.3%) and 31 (86.1%).
  - **Then:** boards centre on 31 mowable tiles, the nearer of the two — a measured mean of 30.8, or 85.6%. Today they average 29.97, which is below both.

- AE2. Largest board, where the convergence tolerance is widest
  - **Covers R2.**
  - **Given:** a 16x16 board requested at 85% grass, which asks for 218 tiles. The generator accepts any result within 1% of board area, which at this size is 3 tiles.
  - **Then:** the mean realized count improves from 215.6 to about 217. It stays roughly a tile short, and that is the accepted convergence slop rather than a failure — the population mean is what R2 is measured against.

- AE3. An already-played date during the swap
  - **Covers R6, R10.**
  - **Given:** 2026-08-20, played by real players, holding a puzzle generated with the off-by-one.
  - **When:** the calendar swap runs.
  - **Then:** the date's puzzle, signature, and every recorded result are unchanged.

- AE4. A date inside the publish horizon
  - **Covers R7.**
  - **Given:** a future date already published to players.
  - **When:** the calendar swap runs.
  - **Then:** the date is skipped, whether or not it has been played.

- AE5. Corrected inventory runs out mid-swap
  - **Covers R9.**
  - **Given:** a size whose corrected pool holds fewer puzzles than that size has unplayed future dates, so R5 cannot be met in full.
  - **Then:** the dates that cannot be filled keep their existing puzzles and are reported as a shortage. A date is never left empty, and the shortfall is visible rather than silent — the swap is rerun after topping the pool up.

### Success Criteria

- Mean signed error across the 44 profiles is within half a tile, measured the same way it was measured at 1.375 tiles today.
- Mean realized density across the four recipes sits within half a point of 80.00%, against 78.65% today.
- The refreshed calendar's mean density is about a point higher than the current 78.14%.
- Zero already-played dates differ before and after the swap.

### Scope Boundaries

- **The upward drift in served density.** Caused by easiest-first date filling, not by the off-by-one, and unaffected by this fix.
- **The four density recipes and the 80% average.** Whether 80% is the right centre is a separate question.
- **The remaining 0.364 tiles of convergence slop**, and the generation-attempt count and tolerance that produce it.
- **The board-size ramp and the difficulty weights.** Unchanged, including the fact that swapping the calendar re-derives which puzzle lands on which date.

#### Deferred to Follow-Up Work

- **Retiring the displaced pre-fix puzzles.** KTD5 leaves roughly 1,087 stale-generator pool items in the bank, filtered out of selection rather than deleted. Reclaiming that storage is cheap and nobody is waiting on it.
- **A stale citation in the design record this plan follows.** `docs/solutions/design-patterns/rerunnable-production-data-resize-pipeline-command.md` points at the runbook's `reassign-calendar` entry as `docs/runbook.md:98-108` in two places; the runbook has since grown and the entry now sits at `:134-144`. Harmless to this work — the plan cites the current lines directly — but worth correcting the next time that doc is touched.

### Dependencies and Assumptions

- The calendar swap depends on the transactional, condition-checked machinery that `services/pipeline/src/reassign.ts` already uses for the size ramp: a published date is never touched, a board never lands on two dates, and each date flips all-or-nothing.
- Spare inventory is nowhere near sufficient on its own. The bank holds 314 unscheduled puzzles against 1,087 unplayed future dates, and the shortfall is worst exactly where demand is highest — 14 to 16 spares each for the daily 6x6 through 11x11 sizes, which need roughly 157 apiece. A generation run must precede the swap.
- Assumes the documented intent of the density argument is the real one. If it was always meant to describe route length rather than grass on the board, the correct fix is to change the reported metric and leave every board alone — a different plan.

### Outstanding Questions

All questions raised during requirements are resolved; nothing blocks implementation.

**Resolved during planning**

- Q1. Sizing and size-mix of the top-up generation run — answered by KTD9: operator input through the existing `generate --count N --size N` flags, with the per-size arithmetic written into the runbook. No new code surface.
- Q2. Whether the swap reuses the reassign walk or is a separate operation — answered by KTD6: a separate command, sharing one extracted rewrite engine with `reassign-calendar`.
- Q3. What happens to a replaced puzzle — answered by KTD5: it returns to spare inventory per existing precedent, and the generator-version filter is what stops it being picked again.

### Sources and Research

- `packages/game-core/src/generate/generate.ts` — the generator. Line 97 is the unused 85% default; 119 sets the target; 137 measures route tiles against it; 149 converts the start tile; 192 reports the density.
- `services/pipeline/src/generate.ts:40-45` — the four recipes, and at `:55-66` the 44 profiles they expand into.
- `services/pipeline/src/assign.ts:56-57` — dates are filled from the pool index's insertion order, which `services/pipeline/src/generate.ts:137-140` establishes as ascending difficulty. This is the mechanism behind the drift named in Key Decisions.
- `services/pipeline/src/reassign.ts:1-22` — the existing precedent for swapping unpublished future dates safely.
- `docs/solutions/design-patterns/rerunnable-production-data-resize-pipeline-command.md` — the design record for that precedent: five elements, the two guards adversarial review found that its own passing tests did not, and the honest trade-offs. This plan follows it rather than re-deriving it.
- Measurements in this document come from two places: a 44-profile sweep of the current generator at 60 seeds per profile, and a scan of the 1,096 scheduled day items in the `mowkoban-bank` table on 2026-08-23. Per-board grass density is recoverable from a stored day item as `(optimalMoves - tallGrassCount) / area`.

---

## Planning Contract

### Approach

Three seams, in order.

**The generator.** The correction is arithmetic, not structural: the loop that aims, measures, and corrects is already the right shape — it is aiming at the wrong number. Ask it for one more route tile than the requested grass count, and the tile spent on the start square stops coming out of the player's lawn. Nothing about loop splicing, fencing, or validation changes.

**Identity.** The bank records what weights scored a puzzle (`weightsVersion`) but not what generator built it, so nothing can tell a corrected puzzle from a pre-fix one. Adding that stamp is what makes both the swap's predicate and its candidate filter expressible. Without it the swap has no way to know which dates need rewriting, and no way to avoid handing a date another pre-fix board.

**The rewrite.** `reassign-calendar` already solves "rewrite unplayed future dates safely" — bounded contiguous walk, horizon fence, three condition-checked transaction legs, read-only dry run over real clients, per-date atomicity. Its two subtlest guards were not found by its own thirteen passing tests; they came from adversarial review afterwards. That makes copying it the wrong move and re-deriving it a worse one. Extract the engine, parameterize the two things that differ (which dates need rewriting, and which boards are eligible replacements), and let both commands share it.

The PR ends there. Generating the replacement inventory and running the swap against production is an operator procedure (U6), gated by a dry run over the real table.

### Key Technical Decisions

- KTD1. **The target absorbs the start tile; the mowing step is untouched.** Aim for `round(d * area) + 1` route tiles so that after `grid[0][0]` becomes `Mowed`, the grass count is `round(d * area)`. *(session-settled: user-approved — chosen over redefining the reported metric; inherits Product Contract Key Decision 2.)* The alternative shape — leaving the start tile as grass — is not available: the player stands there from move zero, and the engine's contract is that they start on cut grass.

- KTD2. **Write the density guard before the fix, because there is no guard at all today.** `packages/game-core/test/generate.property.test.ts` runs 8 tests over 500 seeded parameter draws covering validation, connectivity, determinism, dedup, and both error paths — and asserts nothing whatsoever about density. The asymmetry is stark: the sibling `t` parameter has an exactness test (`:156`, "hits the requested tall-grass count exactly"), while `d` has none. That absence is why a deterministic, every-board, three-year-old error survived. A fix that lands without first watching a new assertion fail at −1.375 tiles has proven nothing.

- KTD3. **The guard asserts a population mean, with a per-board tolerance band.** Per-board exactness is unsatisfiable — a 6x6 cannot represent 85%. *(inherits Product Contract Key Decision 3.)* Assert mean signed error across the 44 profiles within half a tile, and separately bound any single board's miss by the convergence tolerance the generator already accepts, so a regression in convergence is still catchable.

- KTD4. **Banked puzzles carry `generatorVersion`, mirroring `weightsVersion`.** Same record (`services/pipeline/src/layout.ts:42-53`), same purpose, same shape: a tag identifying the code that produced the artifact. Absent means pre-fix — the bank's 1,410 existing pool items are not backfilled, and absence is a meaningful value the swap reads.

- KTD5. **A displaced board returns to spare, and the version filter is what stops it coming back.** `assign-calendar` skips pool candidates whose `generatorVersion` is not current, so a released pre-fix board can never be picked for a fresh date. This resolves Q3 with one mechanism instead of two: no `retired` flag, no new item state, and `reassign-calendar`'s existing release leg keeps working unchanged. The cost is roughly 1,087 inert pool items left in the table, which the Scope Boundaries defer.

- KTD10. **Inventory reporting must count assignable boards, not unscheduled ones.** KTD5's release path is what forces this. `depth-report` currently counts any pool item without a `scheduled` flag (`services/pipeline/src/depth.ts:41`), and that count is not merely a console line: it becomes the `PoolSpareLevels` CloudWatch metric behind `PoolSpareAlarm` at a threshold of 10 per bucket, and the per-size low-reservoir email operators actually act on (`services/pipeline/src/metrics.ts:8-11`, `:49-79`, `:112`). Releasing roughly 1,087 unselectable boards back to spare would lift every bucket's reported count by 100-160 while assignable inventory could be zero — silencing the alarm and the email at the exact moment they are needed. Making the count version-aware (U7) is part of this change, not a follow-up.

- KTD6. **A separate command, sharing one extracted rewrite engine — not a new predicate on `reassign-calendar`, and not a copy of it.** Overloading reassign conflates two rewrite rules whose reports and idempotency conditions differ (its "already correct" test is `size === sizeForDate`; the density command's is `generatorVersion === current`). Copying it duplicates roughly 200 lines of transactional code whose two most important guards were found by adversarial review rather than by tests — precisely the conditions under which a copy drifts and silently loses a guard. Extraction is safe to verify: reassign's 13 existing tests must stay green with their assertions untouched.

- KTD7. **`--dry-run` on the new command is read-only over the *real* clients**, the same documented exception `reassign-calendar` carries (`services/pipeline/src/cli.ts:162-167`, `:141-142`). The pre-flight gate exists so an operator can count real production rows before authorizing roughly 1,087 rewrites; over the in-memory fake it would report zeros and manufacture confidence at exactly the wrong moment.

- KTD8. **The publish-horizon window is the fence, checked before and independently of `publishedAt`.** `publish` uploads the immutable S3 object first and stamps the flag second, so a crash in that gap leaves a date effectively frozen with no stamp. Import `HORIZON_DAYS` from the publish module so the fence cannot drift from the job it fences against.

- KTD9. **Top-up sizing is operator input through existing flags, not new code.** `generate --count N --size N` already restricts generation to one square size's four profiles (`services/pipeline/src/generate.ts:95-99`). The per-size arithmetic — unplayed dates of that size, plus margin for duplicate signatures and validation rejects — belongs in the runbook, where the operator can adjust it against a live `depth-report`. This resolves Q1 without a new surface.

### High-Level Technical Design

Per-date classification in the shared rewrite engine. Both commands walk this; they differ only in the two shaded predicates.

```mermaid
flowchart TB
  A[Next date in contiguous walk] --> B{Date exists?}
  B -->|no| Z[Stop: end of calendar]
  B -->|yes| C{Inside publish horizon?}
  C -->|yes| D[skippedHorizon - log VIOLATION]
  C -->|no| E{publishedAt stamped?}
  E -->|yes| F[skippedPublished - log VIOLATION]
  E -->|no| G{needsRewrite date?}
  G -->|no| H[alreadyCorrect - idempotency path]
  G -->|yes| I[Pick first eligible candidate board]
  I --> J{Any candidate left?}
  J -->|no| K[shortage - keep existing puzzle]
  J -->|yes| L[One TransactWriteItems, three legs]
  L --> M{Cancelled?}
  M -->|no| N[Count it - shared bookkeeping]
  M -->|yes| O[Re-read and re-classify, then next candidate]
  O --> J
```

`needsRewrite` and the candidate filter are the parameters; each caller also supplies how a classified date is tallied into its own report shape. `reassign-calendar` passes size-mismatch and no filter; `refresh-calendar` passes stale-generator and current-generator-only. Everything else — the walk, both fences, all three legs, cancellation handling, and the single shared bookkeeping path that keeps dry-run counts honest — is shared.

The three transaction legs, unchanged from the precedent:

| Leg | Operation | Condition | The corruption it prevents |
|---|---|---|---|
| 1 | Put rewritten day item | `attribute_not_exists(publishedAt) AND signature = :oldSig` | A concurrent writer's board being silently clobbered, leaving a pool item flagged `scheduled` to a date that no longer serves it |
| 2 | Claim replacement board | `attribute_not_exists(scheduled)` | One board landing on two calendar dates |
| 3 | Release displaced board | `scheduled = :thisDate` | Unscheduling a board some other date now legitimately holds |

---

## Implementation Units

### U1. Make the generator hit the density it is asked for

- **Goal:** A level's grass count matches the requested fraction of the board, with the start tile accounted for.
- **Requirements:** R1, R2, R3, R4; AE1, AE2; KTD1, KTD2, KTD3.
- **Dependencies:** none.
- **Files:**
  - `packages/game-core/src/generate/generate.ts` — the target at `:119`, and the docblock at `:86-93` which describes `d` correctly and should now be true.
  - `packages/game-core/test/generate.property.test.ts` — the new density guard.
- **Approach:** `target` at `:119` is compared against `playable` at `:137`, which counts route-covered tiles including the start; `grid[0][0]` then becomes `Mowed` at `:149`, and `grassDensity` at `:192` counts only what remains. Aim one tile higher so the two ends agree. Keep the existing `clip(..., 2, area)` bounds — the added tile must not push `target` past `area` on a fully-grass board. Leave `m0`, the tall-grass reserve, the three-attempt loop, and its `max(1, round(0.01 * area))` tolerance exactly as they are.

  One consequence to know before writing the guard: at `d = 1.0` the request is unsatisfiable by exactly one tile, permanently and correctly. The player has to stand somewhere, and that tile is mowed, so a board can never be 100% grass. `clip` absorbs it without throwing, and none of the four bank recipes goes near it — but a guard that sweeps up to `d = 1.0` will see a −1 that is not this bug.
- **Execution note:** Start from a failing test. The property suite asserts nothing about density today (KTD2), so write the guard first and watch it fail at roughly −1.375 tiles before touching `generate.ts`. A fix that lands green on the first run has demonstrated nothing about what was broken.
- **Patterns to follow:** The tall-grass exactness test at `packages/game-core/test/generate.property.test.ts:156` is the closest sibling — same file, same "did the generator honour its argument" question, and like this guard it pins a named case rather than sweeping. Mirror it. Do **not** drive the mean-error assertion from the suite's `paramStream` (`:26-40`): it draws `d` across 0.4–1.0, and the top of that range is unsatisfiable (see the approach note), so a paramStream-driven guard would fail for a reason that has nothing to do with this defect. Use `paramStream` only for assertions that hold across the whole range.
- **Test scenarios:**
  - Covers R2 / AE1 / AE2. Sweep all four bank recipes across all eleven sizes (6x6 through 16x16) at a fixed seed set, and assert the mean signed error against `round(d * area)` is within half a tile. This assertion fails at roughly −1.375 before the fix.
  - Covers R3 / AE1. A 6x6 at 85% centres on 31 mowable tiles, not 30 — the nearer of the two achievable counts, since 85% of 36 is 30.6.
  - Covers R2. No single size-and-recipe combination misses by more than the generator's own convergence tolerance, `max(1, round(0.01 * area))`, plus one tile. This catches a convergence regression that the population mean would average away.
  - Covers R4. The existing byte-identical-for-same-seed test (`:116`) still passes: boards change, determinism does not.
  - The existing tall-grass exactness test (`:156`) still passes — the added tile must not be absorbed by shrinking the tall-grass reserve.
  - A fully-grass request (`d = 1.0`) does not push `target` past `area` or throw, and lands one tile short by construction — assert that shortfall explicitly so the boundary is documented rather than discovered.
  - `InvalidDensityError` and `BoardTooSmallError` still fire on the same inputs (`:142`, `:149`).
- **Verification:** `pnpm --filter @mowkoban/game-core test` passes. Reverting only the `+ 1` turns the new mean-error assertion red — record that mutation in the test's docblock, per `docs/solutions/workflow-issues/verification-claims-must-match-what-was-falsified.md`.

### U2. Stamp banked puzzles with the generator version

- **Goal:** Every puzzle written from now on records which generator built it; existing rows are left alone and read as pre-fix.
- **Requirements:** R5; KTD4.
- **Dependencies:** U1 — the version tag only means something once the generator it names is correct.
- **Files:**
  - `packages/game-core/src/generate/generate.ts` — export the current generator version constant next to the generator it describes.
  - `services/pipeline/src/layout.ts` — add the field to `BankRecordFields` (`:42-53`) as optional, carry it through `pickBankRecordFields` (`:81-94`), and document it in the item-shape header (`:9-26`) alongside `weightsVersion`.
  - `services/pipeline/src/generate.ts` — stamp it on each `PoolItem` (`:163-177`).
  - `services/pipeline/test/pipeline.test.ts` — coverage.
- **Approach:** Model it exactly on `weightsVersion`: a string on the shared record, set at write time from a constant, never inferred. Declare it optional in the type so the 1,410 existing pool items and 1,096 day items typecheck without a backfill — absence is the pre-fix signal the swap reads, not a gap to paper over. `pickBankRecordFields` is the single copy point from pool item to day item; missing it there would mean day items silently lose the stamp on assignment, which is the field's whole audience.

  Name the pairing in the constant's docblock: this version and the generator's behaviour are maintained by hand, and nothing can test that a future change remembers to bump it. A later generator fix that leaves the constant alone makes every downstream consumer — the swap's predicate, the assign filter, the spare count — believe stale boards are current, and all three fail silently. `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md` is the general case; the honest mitigation here is a comment at the definition, not a test.
- **Patterns to follow:** `weightsVersion` in `services/pipeline/src/generate.ts:175` and `services/pipeline/src/layout.ts:52` — same record, same lifecycle, same reason for existing. The version constant should live beside the generator, the way `DEFAULT_WEIGHTS_V1.version` lives beside the weights (`packages/game-core/src/difficulty/weights.ts:36`).
- **Test scenarios:**
  - A freshly generated pool item carries the current `generatorVersion`.
  - Assigning that pool item to a date produces a day item carrying the same value — the field survives `pickBankRecordFields`.
  - A pool item written without the field (the pre-fix shape) still reads, assigns, and publishes without throwing.
  - `pickBankRecordFields` copies no field the day item should not have, and drops none it should — assert the exact key set, so a future field addition cannot silently skip the copy.
- **Verification:** `pnpm --filter @mowkoban/pipeline test` passes; `pnpm typecheck` is clean across both packages.

### U3. Stop `assign-calendar` handing fresh dates a stale-generator board

- **Goal:** New calendar dates are only ever filled from corrected inventory.
- **Requirements:** R5; KTD5.
- **Dependencies:** U2.
- **Files:**
  - `services/pipeline/src/assign.ts` — the candidate loop (`:59-63`).
  - `services/pipeline/test/pipeline.test.ts` — coverage.
- **Approach:** The loop already skips candidates that are consumed or scheduled; add the version check to the same guard. Keep the skip silent per-candidate but make an all-candidates-stale outcome visible: it presents as a shortage, which the report and the nonzero exit already handle (`services/pipeline/src/cli.ts:229-236`). This is what makes KTD5's "release to spare" safe — without it, a board freed by the swap is immediately re-eligible for the next unfilled date, reintroducing exactly the density the swap removed.
- **Execution note:** Assert the exclusion before the inclusion. A test that only proves a current-version board gets picked would pass against no filter at all.
- **Patterns to follow:** The existing per-candidate skip at `services/pipeline/src/assign.ts:60-63`; extend that condition rather than adding a second pass over the candidate list.
- **Test scenarios:**
  - A pool with only stale-generator boards produces a shortage for the date, not an assignment.
  - A pool holding both stale and current boards assigns the current one, even when the stale one comes first in index order.
  - The shortage path still reports the date and drives the CLI's nonzero exit.
  - A pre-existing day item on an already-filled date is untouched by a rerun — the `skippedExisting` path is unaffected by the new filter.
- **Verification:** `pnpm --filter @mowkoban/pipeline test` passes; the exclusion test fails when the version condition is removed.

### U7. Count only assignable boards as spare inventory

- **Goal:** The spare-inventory number operators and alarms read reflects boards that can actually be assigned.
- **Requirements:** R5; AE5; KTD10.
- **Dependencies:** U2. Must land before the swap is ever run in production, since running it is what creates the misreporting.
- **Files:**
  - `services/pipeline/src/depth.ts` — the unscheduled tally (`:37-45`) and the `DepthReport` shape (`:16-23`).
  - `services/pipeline/src/metrics.ts` — the notice text (`:49-79`) if the stale tally is surfaced there.
  - `services/pipeline/test/pipeline.test.ts` — coverage alongside the existing depth tests (`:283-294`) and the metric assertion (`:334`).
- **Approach:** Narrow `poolCounts` to unscheduled **and** current-generator items, so every existing consumer — the CloudWatch metric, the alarm, the email, the CLI exit — tightens automatically without touching any of them. Add a separate stale tally to `DepthReport` so the drop is explicable rather than alarming: an operator seeing spares fall from 1,400 to near zero needs to see immediately that the difference is retired inventory, not lost inventory. Keep `futureDays` untouched; it counts assigned dates and is unaffected.
- **Execution note:** Assert the metric, not just the report. `poolCounts` reaching CloudWatch with the wrong value is the failure that matters, and the existing test at `:334` reads the metric value directly — extend that path rather than only testing `runDepthReport` in isolation.
- **Patterns to follow:** The existing per-item filter at `services/pipeline/src/depth.ts:41` — extend that condition rather than adding a second pass. `services/pipeline/test/pipeline.test.ts:334` shows how the emitted metric value is asserted against the report.
- **Test scenarios:**
  - A pool holding both stale and current unscheduled boards reports only the current ones in `poolCounts`.
  - The stale ones appear in the separate tally, so the two numbers together account for every unscheduled item.
  - The emitted `PoolSpareLevels` metric carries the narrowed count, not the old one — asserted through the metric, per the execution note.
  - A bucket whose only spares are stale reports 0 and therefore trips the low-reservoir notice, rather than reporting a healthy count.
  - Pre-fix pool items with no `generatorVersion` field at all count as stale, not as current.
  - `futureDays` and the threshold-boundary behaviour (`:283-290`) are unchanged.
- **Expect one existing assertion to move.** `services/pipeline/test/pipeline.test.ts:294` sums `poolCounts` into a `totalRemaining` figure against a fixture whose pool items predate `generatorVersion`, so narrowing the count drops that sum — most likely to zero. That assertion is *supposed* to change: it is measuring the number whose meaning this unit deliberately alters. Update the fixture to stamp current-version items, or update the expected total, and say which in the commit. This is the one place in this plan where editing an existing assertion is correct rather than a warning sign; contrast U4, where any test edit means the refactor went wrong.
- **Verification:** `pnpm --filter @mowkoban/pipeline test` passes. Reverting the filter turns the all-stale-bucket test red.

### U4. Extract the date-rewrite engine, with `reassign-calendar` as its first caller

- **Goal:** One implementation of the walk, the fences, and the three-leg transaction, parameterized by what makes a date wrong and what makes a board eligible.
- **Requirements:** R6, R7, R8, R9; AE3, AE4, AE5; KTD6, KTD7, KTD8.
- **Dependencies:** none. Deliberately lands before U5 so the refactor is proven by an existing suite rather than a new one.
- **Files:**
  - `services/pipeline/src/rewriteCalendar.ts` — new. The shared engine.
  - `services/pipeline/src/reassign.ts` — becomes a thin caller supplying the size-mismatch predicate and its own report shape.
  - `services/pipeline/test/reassign.test.ts` — unchanged assertions; this is the proof.
- **Approach:** Lift the walk (`reassign.ts:83-86`), the horizon fence (`:77`, `:94-104`), the `publishedAt` fence (`:105-112`), the three-leg transaction (`:136-179`), the cancellation re-classification (`:180-198`), and the shared bookkeeping path (`:128`, `:200-205`) into the new module. Parameterize the two rules that differ — a `needsRewrite(day, date)` predicate and a candidate-eligibility filter — plus one seam for reporting: the engine hands each classified date back to its caller, and the caller tallies. Report composition stays per-command because the two count different things (`reassignedBySize` versus a per-generator-version tally), and forcing one report shape is what would make this extraction leaky. Keep the classification-to-tally handoff on the single shared path so dry-run and real counts still cannot diverge.
- **Execution note:** This is a pure refactor. `reassign.test.ts`'s 13 tests must pass with their assertions untouched — if a test needs editing to stay green, the extraction changed behaviour and should be reworked rather than the test adjusted. That suite already covers all four races, the crashed-publish window, dry-run parity, and idempotency; it is a stronger proof of this refactor than anything written fresh.
- **Patterns to follow:** `services/pipeline/src/reassign.ts` in its entirety, and the design record at `docs/solutions/design-patterns/rerunnable-production-data-resize-pipeline-command.md` — particularly its five elements and the two guards (`AND signature = :oldSig`, and `#s = :d` on the release leg) that its own passing tests did not find. Preserve both guards verbatim; they are the reason this extraction is worth doing rather than copying.
- **Test scenarios:**
  - All 13 existing `reassign.test.ts` tests pass unmodified, including dry-run/real parity (`:228-239`), the horizon date never rewritten even when unpublished (`:241-267`), and all three race cases (`:269-299`, `:301-326`, `:328-374`).
  - The extracted engine's dry-run and real paths still share one bookkeeping path — assert every field of the two reports matches, including the walk's `scanned` count, which the existing parity test omits.
- **Verification:** `pnpm --filter @mowkoban/pipeline test` passes with `reassign.test.ts` unmodified. A diff of that test file showing any assertion change means the unit failed.

### U5. Add `refresh-calendar`

- **Goal:** Every unplayed, unfrozen future date moves onto a corrected puzzle, or is reported as a shortage.
- **Requirements:** R5, R6, R7, R8, R9, R11; AE3, AE4, AE5; KTD5, KTD6, KTD7, KTD8.
- **Dependencies:** U2, U4.
- **Files:**
  - `services/pipeline/src/refresh.ts` — new. The command: options, report shape, predicate, candidate filter, summary line.
  - `services/pipeline/src/cli.ts` — subcommand wiring (`:229-236` is the sibling), the `--dry-run` real-client exception (`:162-167`), the `USAGE` note (`:141-142`), and the unknown-flag warning (`:152-161`).
  - `services/pipeline/test/refresh.test.ts` — new.
- **Approach:** Supply the engine a `needsRewrite` of "day item's `generatorVersion` is not current" and a candidate filter of "pool item's `generatorVersion` is current". Report by that same axis rather than by size. Extend the CLI's `reassign-calendar` special-casing to cover both commands rather than adding a parallel branch — the dry-run exception, the flag warning, and the `USAGE` note all need to name both, and three separate `command === 'reassign-calendar'` checks drifting apart is a realistic failure. Exit nonzero on shortages, matching the sibling.
- **Execution note:** Prove the skips before the rewrites. A published date, a horizon date, and an already-current date are the three ways this command must decline to act, and each is a silent no-op if wrong — a suite that only covers successful rewrites would pass against a command with no fences at all.
- **Patterns to follow:** `services/pipeline/test/reassign.test.ts` for suite shape, especially the fixture that spans two month boundaries (`:59-105`) and the crash-injection test (`:376-400`). `services/pipeline/test/fakes/dynamo.ts:33-57` already evaluates the AND-conjunction conditions these legs need, and `:88-89` provides `failBeforeTransact` — no fake changes should be required, and needing one is a signal the guards drifted.
- **Test scenarios:**
  - Covers R5. A date holding a stale-generator puzzle is rewritten to a current-generator board, and the displaced board is released back to spare.
  - Covers R6 / AE3. A date with `publishedAt` is skipped, left byte-identical, and logged; other dates in the same run are still fixed.
  - Covers R7 / AE4. A date inside the publish horizon is skipped even with no `publishedAt` stamp — the crashed-publish window.
  - Covers R8. A rewritten date's replacement comes from its own size bucket; a board of another size is never selected.
  - Covers R9 / AE5. A bucket with no current-generator spares reports a shortage, leaves that date's existing puzzle in place, and the run continues to the next date.
  - Covers R9. A released stale board is not re-selected later in the same run for another date.
  - Idempotency: a second run over the same table is a no-op, pinned by a byte-identical table snapshot.
  - Dry-run parity: the table is byte-identical after a dry run, and every field of the dry-run and real reports matches — `scanned` included.
  - Race: the chosen board is claimed by a concurrent writer mid-run; the command falls through to the next candidate rather than clobbering.
  - Race: the date is published mid-run; the transaction cancels and the date is abandoned, not rewritten.
  - Crash mid-run leaves every date all-or-nothing; the rerun completes the remainder.
  - The walk stops at the first calendar gap.
  - Covers R11. Every board the command selects came from the pool and therefore already passed `validateLevel` at generation; assert the selected board's stored `optimalMoves` equals its solution length, so a corrupted pool item cannot be scheduled.
- **Verification:** `pnpm --filter @mowkoban/pipeline test` passes. `refresh-calendar --dry-run` against the fake table exits zero and writes nothing; removing either fence turns a skip test red.

### U6. Document the operator procedure

- **Goal:** An operator can size the top-up, review real counts, and run the swap without re-deriving any of it.
- **Requirements:** R5; AE5; KTD7, KTD9.
- **Dependencies:** U5, U7.
- **Files:**
  - `docs/runbook.md` — extend the bank-operations step that already covers targeted top-ups and `reassign-calendar` (`:134-144`).
- **Approach:** Write the sequence: run `depth-report` — which after U7 reports assignable spares, so its numbers are the ones to size against — then generate the top-up per size with `generate --count N --size N`; run `refresh-calendar --dry-run` against the real table and review the per-size counts; then run it for real.

  Size the top-up with three terms, not one. Unplayed dates of that size is only the first. Add margin for duplicate signatures and validation rejects, which the generate report counts. Then add headroom the swap will not consume — because the swap is designed to spend the entire corrected pool, its success state is otherwise an alarm state: every bucket lands near zero spares, which trips `PoolSpareAlarm` at its threshold of 10 and fires the low-reservoir email the morning after a clean run. Leave each bucket comfortably above that threshold, plus whatever the calendar's ongoing extension will draw before the next top-up. Both operational constraints this needs are already written in that step and apply unchanged — never run two `generate` commands concurrently (`:136-138`), and never run the rewrite in a window overlapping the 03:00 UTC DailyPublish (`:141-144`) — so extend the existing prose rather than restating them in a new section. State the expected scale, roughly 1,087 rewrites across eleven sizes, so an operator reviewing the dry run knows what a plausible number looks like.
- **Patterns to follow:** `docs/runbook.md:139-144`, the `reassign-calendar` procedure. Same shape, same warnings, same dry-run-first discipline. The `generate --size N --count M` syntax KTD9 depends on is already documented at `:134-137`; reference it rather than re-explaining it.
- **Test expectation: none** — documentation. The procedure it describes is exercised by U5's dry-run parity test.
- **Verification:** The entry names every flag the command accepts, and a reader who has never seen this plan can execute it.

---

## Verification Contract

| Gate | Command | Expectation |
|---|---|---|
| Generator tests | `pnpm --filter @mowkoban/game-core test` | All pass, including the new density mean-error guard and the per-board tolerance bound |
| Pipeline tests | `pnpm --filter @mowkoban/pipeline test` | All pass; `reassign.test.ts`'s 13 tests green with **assertions unmodified** |
| Typecheck | `pnpm typecheck` | Clean — `generatorVersion` crosses `game-core` and `pipeline` |
| Lint | `pnpm lint` | Clean |
| Full suite | `pnpm test` | Clean |

**Mutation gate (U1).** Reverting only the `+ 1` in the target must turn the new mean-error assertion red, and nothing else. Run it and record the result in the test's docblock — the density error survived three years precisely because no assertion covered it, and a guard that cannot be shown to fail is not yet a guard.

**Refactor gate (U4).** `git diff` on `services/pipeline/test/reassign.test.ts` must be empty. The extraction is proven by an untouched suite; an edited assertion means behaviour moved.

**What this PR does not verify.** The production swap is not run here. Its pre-flight is `refresh-calendar --dry-run` against the real table (KTD7), reviewed by an operator per U6 — the first point at which real per-size counts exist. Nothing in CI can stand in for that.

---

## Definition of Done

- The generator's mean signed error across the four recipes and eleven sizes is within half a tile, down from −1.375, and a test asserts it.
- That test is shown to fail when the correction is reverted, with the mutation recorded in its docblock.
- No single size-and-recipe combination misses by more than the generator's own convergence tolerance plus one tile.
- Same seed and arguments still produce a byte-identical board and signature.
- The requested tall-grass count is still hit exactly; the added tile did not come out of the tall-grass reserve.
- Newly banked puzzles carry `generatorVersion`; pre-fix items without it still read, assign, and publish.
- The field survives the pool-to-day copy, asserted by exact key set rather than by spot-check.
- `assign-calendar` will not fill a date from a stale-generator board, and reports a shortage instead — asserted by exclusion, not only by inclusion.
- One rewrite engine serves both `reassign-calendar` and `refresh-calendar`, with `reassign.test.ts` green and unmodified.
- Both of the adversarially-found guards survive extraction verbatim: `AND signature = :oldSig` on the day-item put, and `scheduled = :thisDate` on the release leg.
- `refresh-calendar` declines to touch a published date, a horizon date, or an already-current date, with a test for each.
- Its dry run writes nothing and its counts match a real run field for field, `scanned` included.
- Shortages are reported and drive a nonzero exit; a date is never left without a puzzle.
- A second run is a no-op against a byte-identical table snapshot, and a crash mid-run leaves every date all-or-nothing.
- The CLI's dry-run exception, unknown-flag warning, and `USAGE` note all name both commands, from one condition rather than three.
- Spare-inventory counts — and therefore the `PoolSpareLevels` metric, its alarm, and the low-reservoir email — count only assignable boards, asserted through the emitted metric rather than the report alone.
- Retired inventory is reported as its own number, so the drop from roughly 1,400 spares to the assignable count reads as accounted-for rather than as loss.
- `docs/runbook.md` carries the sizing arithmetic, the dry-run-first sequence, and the two scheduling constraints.
