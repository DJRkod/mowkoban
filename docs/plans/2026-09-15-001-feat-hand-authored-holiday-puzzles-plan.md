---
title: Hand-Authored Holiday Puzzles - Plan
type: feat
date: 2026-09-15
topic: hand-authored-holiday-puzzles
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Hand-Authored Holiday Puzzles - Plan

## Goal Capsule

- **Objective:** Let the owner place a hand-drawn board on a chosen calendar date — any dimensions within the supported maximum, square or not — so that a handful of days a year carry a deliberate picture instead of a generated lawn.
- **Product authority:** This plan owns how an authored puzzle is written, validated, previewed, placed on a date, replaced, withdrawn, served and protected from the calendar-maintenance commands. It does not own the generator, the difficulty model, the theme system, or the solving algorithm being developed separately.
- **Open blockers:** None.
- **Product Contract preservation:** Changed R9, R11, R15 and R24; added R20-R30. R11 keyed its refusal to publication; publication happens up to seven days early while the board stays unreachable, and the owner directed that a board stay changeable until it could actually be served. R15 made an unrecorded day untouchable; every day item in the bank today is unrecorded, so as written it would have stopped all calendar maintenance. R9 gained the precondition that the date already carries a day item. R24's maximum gained a stated derivation point. All were confirmed before writing.

---

## Product Contract

### Summary

A hand-drawn board and the route that solves it are checked into the repo, validated on every commit, and placed on a named calendar date. The day plays and scores exactly like any other. The calendar-maintenance commands leave it alone because an exhaustive provenance check stops them reaching it, not because each one remembers to skip it. A board stays changeable until its date's pre-release margin closes.

### Problem Frame

Every puzzle date today is served by a board the generator made. The generator builds a level *from* its solution — it lays a route that crosses every grass tile once and every tall-grass tile twice, then reads the board off the route (`packages/game-core/src/generate/generate.ts:5-8`). That is why the optimal move count is exact rather than estimated, and it is also why nothing in the repo can solve a board: there has never been a board whose solution was not already known.

The consequence is that the site cannot say anything on a particular day. Halloween is a Saturday in 2026 and gets an 11x11 lawn indistinguishable from the other fifty-one Saturdays. The picture a designer would want to draw — a pumpkin, a straight line as a joke, a wide field with a single tuft in it — has no route into the calendar at all.

What stands in the way is not the size gate it first appears to be. `bucketForSize` rejects non-square boards and sizes outside 6x6..16x16 (`packages/game-core/src/difficulty/bucket.ts:41-49`), but in production it is only ever called as `bucketForSize(size, size)` on a size derived from the date (`services/pipeline/src/assign.ts:48-50`) — it maps a date to a pool, never a board to a bucket. An authored board never passes through it. The actual obstacle is that `bucket: SizeBucket` is a required field on every bank record (`services/pipeline/src/layout.ts:44`), and a 1x7 has no legal value for it.

Three maintenance walks then decide a date is *wrong* on grounds an authored board always trips: wrong size for the weekday (`services/pipeline/src/reassign.ts:76`), missing generator stamp (`services/pipeline/src/refresh.ts:81`), and out of rank within its size bucket (`services/pipeline/src/recalibrate/run.ts:216-384`). A fourth walk, the weekly difficulty fit, admits any played date past a minimum result count with an anomaly guard that looks only at the anonymous-identity ratio (`run.ts:166,178-186`).

A fifth writer is the one this plan creates. The daily publish job reads a day item, uploads the object, then stamps `publishedAt` by writing back the whole snapshot it read (`services/pipeline/src/publish.ts:86-92`), guarded only by `attribute_not_exists(publishedAt)`. Nothing writes a day item inside the publish horizon today — the rewrite engine fences it off (`rewriteCalendar.ts:121-129`) — so that blind write has never lost anything. Placement is the first writer inside the horizon, which makes it reachable.

The renderer handles rectangles already — aspect ratio and grid tracks come from separate row and column properties (`apps/web/src/board/board.css:64,116`). The guards around it do not. Four assertions pin the lawn as literally square (`apps/web/e2e/arrow-pad.spec.ts:206,287,388,407`), the tile-size check divides a lawn by a constant named for "the largest board a daily puzzle can serve" (`:25,47`), and the recap's floor compares the board's *width* against a *height*-derived minimum (`:420-428`). Because every board has been square, the lawn's `cols / rows` term has always been 1 and dropped out of all of them.

### Key Decisions

- **The shape is the point.** An authored puzzle starts as a drawing and a route is found through it, rather than starting as a route and accepting whatever shape falls out. (session-settled: user-directed — chosen over route-first authoring: a route-first board is cheap and always valid, but it cannot be made to look like anything.)
- **No solver is required for correctness.** The optimal count is `grass + 2 * tallGrass`, a floor no route can beat, so a supplied route that hits it with no wasted step is provably optimal. The validator already establishes this by replay (`packages/game-core/src/validate.ts:81-92`). (session-settled: user-approved — chosen over waiting on the solving algorithm in development: the solver answers whether a drawing is solvable at all, which is an authoring convenience, not a correctness gate.)
- **The calendar's size rules do not reach an authored board.** Any rectangle, any dimensions within the stated supported maximum. (session-settled: user-directed — chosen over redrawing each holiday annually to match the weekday ramp, and over pinning one size per holiday: the ramp gives the same holiday six different sizes in seven years, and neither alternative survives that.)
- **An authored day counts like any other day.** Streak, Leaderboard, all-player average, official result — no carve-out. (session-settled: user-directed — chosen over a streak-only carve-out and over an Open Beta-style exemption: a day that does not count reads as a day that did not happen.)
- **Maintenance acts only on what it placed.** Each command asks whether a day is its responsibility, replacing four independent questions about whether a day looks wrong. (session-settled: user-directed — chosen over teaching each command to skip authored days: four remembered skips leave the fifth consumer unprotected, and a missed skip deletes the board silently.)
- **Authored boards live in the repo and are validated in CI.** (session-settled: user-directed — chosen over supplying board data to a command ad hoc: for a handful a year the failure mode is shipping an unsolvable or ugly board on the one day people look, and CI catches the first while the bench catches the second.)
- **An authored day contributes nothing to the difficulty fit.** (session-settled: user-approved — chosen over letting it participate: a board with no calibrated difficulty is still a well-formed data point, which is what makes it dangerous.)
- **A board is fixed when it could first be served, not when it is published.** (session-settled: user-directed — chosen over the existing publish-time freeze: publication happens up to seven days early and the date gate returns 404 for the whole of that window, so a board changed before release was never seen by anyone.)
- **No authored board data reaches a committed or published artifact outside the pipeline workspace.** The preview fixture is local and gitignored. Withholding the optimal count while shipping the grid protects nothing: the count is `grass + 2 * tallGrass` over that grid, so the picture is the answer.

```mermaid
flowchart TB
  A[A day item on a future date] --> B{How did this board get here?}
  B -->|Assigned from the pool| C[This command placed it]
  B -->|Hand-authored| D[Not this command's to touch]
  B -->|Unrecorded| C
  B -->|Unrecognised marker| X[Throw: the walk surfaces an error]
  C --> E[reassign-calendar, refresh-calendar, recalibrate may rewrite it]
  D --> F[Left exactly as placed]
```

### Actors

- A1. The author — the site owner, the only person who creates authored boards.
- A2. The player — encounters an authored day as an ordinary puzzle day, with no announcement.
- A3. The calendar-maintenance commands — `reassign-calendar`, `refresh-calendar` and recalibrate's two walks, which rewrite future dates. `assign-calendar`'s date-skip behaviour needs no change (`services/pipeline/src/assign.ts:52`), but its pool-selection path is extracted for reuse by withdrawal in U7.

### Requirements

**Authoring, validation and preview**

- R1. A hand-authored puzzle is a board together with a route that solves it, held as one artifact.
- R2. Every authored puzzle is checked by the existing level validator, which replays the supplied route against the board and requires a perfect run at the theoretical minimum.
- R3. The lower-bound property the optimal count rests on is pinned by a test rather than asserted in a comment.
- R4. An authored puzzle that fails validation cannot reach production, and the check runs on every commit that touches one.
- R5. A candidate authored board can be played at real viewports on a local bench build before it is placed.
- R25. No authored board data — grid, route, optimal count or date — reaches a committed file or a published artifact outside the pipeline workspace.
- R30. The authored corpus contains at least one board whose silhouette is a deliberate picture rather than a plain rectangle, so the shape-first premise is proven rather than assumed.

**Board shape and size**

- R6. An authored board may be any rectangle, including non-square.
- R7. An authored board may be any dimensions within the supported maximum, including sizes outside the range the generator serves.
- R8. The calendar's weekday and Sunday size rules do not constrain an authored board.
- R24. The supported maximum board size is a stated constant, derived from the per-tile legibility floor on the daily playing surface in portrait at the smallest configured viewport with the closing-soon notice up, and every authored board is checked against it on both axes.
- R28. An authored board's optimal move count is at least one and below the longest route the referee accepts.
- R29. The lawn sits in the middle of the space its frame reserves, so the result card lands on the board rather than beside it.

**Placement on a date**

- R9. An authored puzzle is placed on a named calendar date that already carries a day item; a date with none is refused.
- R10. Placing an authored puzzle on a date that already carries a generated board returns that board to the pool, unscheduled and available for reassignment.
- R11. Placement, replacement and withdrawal are refused within a stated safety margin before the date's release instant.
- R12. Every placement, replacement and withdrawal is all-or-nothing: a date never ends up carrying two puzzles or none.
- R21. An authored board can be replaced by another, or withdrawn in favour of a generated board, at any time before that margin closes.
- R22. Once the margin closes, the date's board is fixed for good.
- R23. Placement re-validates the board as it writes, rather than relying on a commit having been checked.
- R31. A replacement that changes a published object invalidates the edge cache for that key, so the margin is not the only thing between a replaced board and a year-long cached copy.

**Maintenance ownership**

- R13. Each calendar-maintenance command acts only on days it placed, judged by how the day's board got there rather than by whether the board looks wrong.
- R14. An authored day is never rewritten, reassigned, resized, or re-sorted by any maintenance command.
- R15. A day with no recorded provenance is the maintenance commands' to act on, exactly as today.
- R16. A future kind of day cannot reach a maintenance command without that command being changed to admit it: an unrecognised provenance marker fails the type check at build time and throws at runtime rather than defaulting to owned.
- R32. A day item's provenance survives every write helper that reconstructs it.

**Play and scoring**

- R17. An authored day is scored, ranked, streaked and averaged exactly as any other day.
- R18. Nothing on screen marks an authored day as special.
- R19. An authored day contributes nothing to the weekly difficulty recalibration's fit.
- R20. An authored day's route is stored with it, so the date's optimal route is revealed to finishers like any other date's.
- R26. Board legibility is asserted on every surface that draws a lawn, against the board that surface's fixture actually renders.
- R27. Move counts read correctly when the count is one.

### Key Flows

- F1. Authoring a board
  - **Trigger:** A1 wants a picture on an upcoming date.
  - **Steps:** Draw the silhouette in rocks and fences; find a route that mows every grass tile once and every tall-grass tile twice with no wasted step; commit board and route together.
  - **Outcome:** CI validates the pair, or the commit fails. A drawing that admits no perfect route is redrawn.
  - **Covered by:** R1, R2, R4, R6, R7, R30
- F2. Previewing before placement
  - **Trigger:** A1 has a board that validates and wants to see it at phone size.
  - **Steps:** The baking script writes the candidate into a gitignored local fixture; A1 runs a local bench build that reads it when present.
  - **Outcome:** A1 plays the board weeks before it is due, and nothing about it is committed or published.
  - **Covered by:** R5, R25
- F3. Placing it on a date
  - **Trigger:** A1 places a validated board on a date that already carries a board and has not reached its margin.
  - **Steps:** The board is re-validated; the date's existing board is released back to the pool; the authored board takes the date and its provenance is recorded. The object is then reconciled.
  - **Outcome:** One transaction, all legs or none, followed by a separately retried object step.
  - **Covered by:** R9, R10, R11, R12, R23
- F4. Changing course before the margin closes
  - **Trigger:** A1 spots a flaw in a placed board, or decides the date should go back to an ordinary puzzle.
  - **Steps:** The same command replaces or withdraws it; after the transaction commits, the puzzle key is checked and re-uploaded if an object exists, and the edge cache invalidated. A withdrawal draws a fresh board from the pool for that date.
  - **Outcome:** The date carries exactly one board throughout, and nobody could have seen the old one.
  - **Covered by:** R11, R12, R21, R22, R31
- F5. A maintenance command meeting an authored day
  - **Trigger:** A3 walks future dates looking for work.
  - **Steps:** The command asks whether it placed the day's board; on an authored day it records the skip and moves on; on an unmarked day it proceeds as today; on an unrecognised marker it throws.
  - **Outcome:** The authored board is still exactly as placed, and the walk continues past it.
  - **Covered by:** R13, R14, R15, R16
- F6. Playing the day
  - **Trigger:** A2 opens the puzzle on the authored date.
  - **Steps:** The board is hidden until Start, as on any date; the picture is the first thing A2 sees when the clock begins; the run is refereed and recorded normally; once the successor releases, the stored route draws on the recap.
  - **Outcome:** A result, a rank, a streak, an average and a route, with no marker anywhere saying the day was special.
  - **Covered by:** R17, R18, R20

### Acceptance Examples

- AE1. **Covers R2, R4.** Given an authored board whose route leaves one grass tile unmowed, when CI runs, then the commit fails and the board cannot be placed.
- AE2. **Covers R2, R4.** Given an authored board whose route mows every tile but retraces one step, when CI runs, then the commit fails — a perfect run admits no wasted step.
- AE3. **Covers R6, R7.** Given a 1x7 board and a board at the supported maximum, when each is placed and played, then both are accepted, rendered at their own dimensions and scored, despite neither being a size the calendar serves.
- AE4. **Covers R10, R12.** Given a future date already carrying a generated board, when an authored board is placed on it, then the generated board becomes unscheduled and eligible for another date, and the authored board holds the date.
- AE5. **Covers R11, R22.** Given a date one second inside its pre-release margin, when placement, replacement or withdrawal is attempted, then it is refused and nothing is written; one second outside it, the same call is accepted.
- AE6. **Covers R13, R14.** Given an authored 1x7 board on a Thursday whose ramp size is 9x9, when `reassign-calendar`, `refresh-calendar` and both recalibrate walks run, then the board is untouched by all four and every other date is still corrected.
- AE7. **Covers R15.** Given a day item with no recorded provenance, when a maintenance command runs, then it is treated as the command's own and corrected as it would be today.
- AE8. **Covers R19.** Given an authored day on which every finisher scored exactly optimal, when the difficulty recalibration runs, then that date contributes nothing to the fit and does not shift the anomaly cutoff for any other date.
- AE9. **Covers R17, R27.** Given an authored board whose optimal is one move, when several friends finish it, then the Leaderboard ranks them by elapsed time, the Leaderboard, result screen and recap all read "1 move", and the day counts toward streaks like any other.
- AE10. **Covers R20.** Given an authored date whose successor has released and a viewer holding a result for it, when they open the recap, then the authored route is drawn.
- AE11. **Covers R21, R31.** Given an authored board already placed with an object at its puzzle key but whose margin has not closed, when it is replaced, then the transaction commits first, the object is replaced through the same payload-stripping path publish uses, the edge cache for that key is invalidated, and the horizon verification still passes.
- AE12. **Covers R24, R26.** Given a board at the supported maximum on the daily playing surface in portrait at the smallest configured viewport with the closing-soon notice up, when each tile is measured, then it clears the legibility floor.
- AE13. **Covers R16.** Given a third day-item variant added to the `DayItem` union, when the workspace is type-checked, then compilation fails at the predicate's exhaustiveness arm. Adding a member to the marker union alone does not and is not the mutation to run: each variant pins its own literal, so the set of markers reachable through a day item is unchanged.
- AE14. **Covers R20, R17.** Given an authored day item in the bank, when the referee looks up the date and when the reveal endpoint reads it, then both accept it exactly as they accept a generated day.
- AE15. **Covers R12.** Given a placement committed between the publish job's read of a day item and its `publishedAt` stamp, when the stamp lands, then the placement survives it.
- AE16. **Covers R25.** Given an authored board in the corpus, when the committed bench fixture and the built bench bundle are inspected, then neither contains its grid, route, optimal count or date.
- AE17. **Covers R32.** Given a day item carrying a provenance marker, when it passes through every write helper that reconstructs it, then the marker is still present.
- AE18. **Covers R26.** Given the non-square fixture, when the rendered lawn is measured on the daily surface and on Replay, then its width-to-height matches the fixture's declared `cols / rows` and its tiles clear the floor.

### Scope Boundaries

- The solving algorithm in development. This plan takes a board with its route, however that route was found.
- Any on-screen marking of a holiday — no banner, no greeting, no themed art or skin. The board is the whole of it.
- A graphical board editor. Boards are authored as data.
- Difficulty scoring or size-bucket ranking of authored boards. They are excluded from the difficulty model rather than modelled; player-facing Leaderboard ranking is unaffected (R17).
- Wiring the weekly recalibration Lambda, which currently fires a stub. Tracked separately as issue #51. U11's exclusion ships regardless (the type split forced it), but until #51 lands it is exercised only by the manually invoked CLI, never on a schedule.
- Changing the publish-time freeze for generated days. The release-margin lock is scoped to authored boards; pool-assigned days keep the fence they have. Publish's stamping write changes shape for every day (U7), but its freeze semantics do not.
- Landscape and recap legibility above the supported maximum stays issue #23's territory; U9's two-axis work supersedes that issue's single-axis measurement on the surfaces it touches.
- Retention of past authored boards. The corpus accumulates; pruning is a later decision.

### Dependencies and Assumptions

- The optimal count's correctness rests on `grass + 2 * tallGrass` being a true lower bound on any legal route. The property is sound but is currently asserted in prose only (`packages/game-core/src/engine/board.ts:38-41`), which is why R3 exists.
- **That bound is also an admissibility constraint on the drawing.** A board is authorable only if some route mows every grass tile exactly once and every tall-grass tile exactly twice with no re-crossing. A shape whose only solutions traverse a corridor more than its tile cost — a narrow neck between two lobes, tall grass on a dead end — is a perfectly good puzzle that this plan cannot ship. Without a solver the author cannot distinguish "unsolvable" from "solvable but not perfectly routable", so F1's loop is redraw until green. R30 forces that risk to the front of the sequence.
- **The first authored board is intended for 2026-10-31.** Its subject and dimensions are the author's choice and must be settled before U1 can complete; the plan assumes a board at or near 11x11, the size that date would otherwise serve. Which dimensions it has decides whether R27, R29 and the extreme-shape half of U9 gate that date at all.
- **The repository is private, and the authored corpus carries each board's grid, route, optimal count and date in plaintext.** Repository visibility, CI log visibility and fork access are therefore part of this feature's trust boundary and must not change without moving the corpus out of source control.
- A puzzle file is unreachable before its date's release instant. `infra/lib/date-gate.js` returns 404 for `puzzles/YYYY-MM-DD.json` while `Date.now()` is before midnight US Central on that date, and the 404 carries `no-store`, so no request reaches the origin and nothing caches. The service worker cannot hold a copy either: `apps/web/src/sw.ts:129-131` writes to cache only when `response.ok`.
- That gate is evaluated per CloudFront edge against its own clock, while the placement command uses the pipeline host's. The `puzzles/*` behavior is `CACHING_OPTIMIZED` and objects carry `max-age=31536000, immutable`. **The pre-release margin is one hour**, sized to exceed three quantities: edge-versus-pipeline clock divergence, the command's worst-case end-to-end duration, and an operator's reaction time if a placement needs undoing. R31's invalidation is the second line rather than the only one.
- **The supported maximum is a literal constant stated in the authored corpus module**, with its derivation recorded in that module's docblock: the largest square board whose tiles clear the per-tile legibility floor on the daily playing surface, portrait, at the smallest configured viewport, with the closing-soon notice up. U1 states it; U9 falsifies it. Because the lawn is never height-stretched, tile size reduces to `min(W/cols, H/rows)`, which is monotone in each axis independently — so a square board at the cap is the worst case and one constant bounds both axes.
- The bench build is publicly fetchable. `apps/web/src/bench/gate.ts` protects the page, not the files, and `infra/lib/edge-stack.ts` gives `/test/*` no edge authorization. That gate's own docblock justifies the absence of authorization on the grounds that "nothing in the bench build is secret"; U8 keeps that true by never committing authored data.
- `services/pipeline/test/fakes/dynamo.ts` models only AND-conjunctions of `attribute_not_exists(attr)` and `attr = :value`. Any new condition form must be taught to the fake before the guard it protects can be tested at all.
- `generateLevel` refuses boards below 3x3, so U9's non-square fixture is a hand-written `Level` literal rather than a generator call.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Provenance is a new field typed as a closed literal union; `kind` stays `'day'`.** An authored day is a distinct variant carrying the board, route, counts, date, `assignedAt` and a provenance marker, without the pool-only fields. The discriminator must not be `kind`, because `services/api` declares its own structural `DayItem` and gates on `kind === 'day'` at `score/routes.ts:168` and `solution/routes.ts:76`. The marker's type must be a literal union, never `string` — a widened type makes KTD4's exhaustiveness check compile forever and protect nothing. (session-settled: user-directed — instantiates the "maintenance acts only on what it placed" Key Decision.)
- KTD2. **The compiler enumerates consumers only inside the pipeline workspace.** `services/api` duplicates the day-item shape structurally and does not depend on `@mowkoban/pipeline`, so `pnpm typecheck` cannot name those two call sites. They are listed explicitly in U3 and covered by AE14. `services/api` never writes the bank, so those sites are read-only and cannot drop the marker.
- KTD3. **Ownership is one exported predicate with its own test file, not a hook on the rewrite spec.** `recalibrate` does not use `rewriteCalendar` — it walks future days itself (`recalibrate/run.ts:216-226`) — so a spec hook would cover two of the four walks and leave two to remember.
- KTD4. **The predicate switches exhaustively on the marker with a `never` assertion, and its default arm throws.** The arm fires on a new day-item *variant*, not on a new marker string — each variant pins its own literal, so widening the marker union alone leaves the reachable set unchanged. The compile-time half stops a third variant being added silently. The runtime half matters because `bankIo.ts:7-13` returns `out.Item as T` with no validation — the union is a compile-time claim over untyped bytes, and a rollback or a partially-rolled-forward fleet produces an unrecognised marker at runtime. Throwing surfaces it as an error; returning a boolean would silently rewrite the board.
- KTD5. **The ownership check runs before the bucket is resolved.** `rewriteCalendar.ts:116` calls `spec.targetBucket(day, date)` before `spec.needsRewrite` at `:117`, and an authored day has no bucket to return.
- KTD6. **Both the read path and the write path are guarded against dropping the marker.** A test pinning "unmarked means owned" cannot detect a dropped marker — it asserts that exact input is correct. Detection lives in two places instead: a test asserting the pipeline's day-item reads carry no `ProjectionExpression`, and a round-trip test through every write helper that reconstructs a day item. `pickBankRecordFields` (`layout.ts:88-109`) is an explicit field whitelist used by `assign.ts:77`, `rewriteCalendar.ts:157` and `recalibrate/run.ts:254`; a whitelist not taught about provenance drops it on write with no projection in sight.
- KTD7. **The lock is a one-hour margin before the release instant.** Placement, replacement and withdrawal are refused once `Date.now()` is within it, using `releaseInstantMs` imported from `@mowkoban/api-contract` rather than reimplemented — which means adding that workspace dependency to `services/pipeline`. The margin is a named exported constant shared by the command and its tests.
- KTD8. **The transaction commits first; the object is reconciled afterwards.** Ordering matters and neither direction is free. Re-uploading first means a failed pool-release leg leaves the new picture against the old scored item. So the transaction commits, and a separately retried step then HEADs the puzzle key and re-uploads when an object exists — never branching on `publishedAt`, which can be absent while an object exists. The re-upload goes through `publish.ts`'s exported `clientPayload()` and `CACHE_CONTROL` (the latter is module-private today at `publish.ts:20` and is exported as part of U7), so the replacement inherits the forbidden-key scan and the header rather than restating either.
- KTD9. **Publish stamps with an `UpdateExpression`, not a full-item `Put`.** `publish.ts:86-92` writes back the whole snapshot it read under `attribute_not_exists(publishedAt)`. A placement committing between the read and the stamp is erased, and because the condition still holds there is no failure to react to. Nothing writes day items inside the horizon today, so this has never lost anything; U7 is the first writer that does.
- KTD10. **Authored boards live outside `apps/web/`, and no authored data is committed there.** `bundle-guard.mjs:52` forbids `game-core/src/validate.ts` from every web bundle including the bench. The bench preview reads a gitignored local fixture that the baking script writes; `fixtures.generated.json` continues to carry only generated boards. The guard's check is structural — it parses the committed fixture and fails on any entry with a non-numeric key or carrying `optimalMoves`, `directions`, `solution` or a date-shaped string — because a substring scan over minified output has no authored values to search for and would certify nothing. `optimalLowerBound` joins the bench target's forbidden identifiers so the count cannot be derived in-browser instead.
- KTD11. **CI runs typecheck, lint, test and e2e.** `.github/workflows/ci.yml:24-29` installs Chromium and runs `pnpm e2e`, whose root script chains three Playwright harnesses; the prod harness builds the app first. Layout and bench guards are therefore CI gates.
- KTD12. **The difficulty-fit exclusion happens before candidacy.** `recalibrate/run.ts:178-186` takes the median of the candidate population's anonymous ratios as its anomaly cutoff, so excluding an authored date after candidacy would still move the cutoff for every other date.
- KTD13. **Ownership tests seed the authored day outside the publish horizon.** Inside the horizon the engine's existing fences would also produce a skip, masking whether the ownership check fired.
- KTD14. **The legibility guard reads the board's own dimensions off the DOM.** `expectPlayableLawn`'s three call sites (`:205`, `:293`, `:541`) all measure the same daily attempt surface — portrait, landscape, and with the closing-soon notice up — so no per-surface ceiling distinguishes them, and an authored day is played on all three. The helper therefore divides the measured lawn by the `--cols`/`--rows` the frame actually carries, which keeps every existing call site bound to its own fixture while the supported maximum is exercised by the new fixture case.
- KTD15. **Tile size and aspect ratio are two assertions, not one.** `.board` carries `aspect-ratio: calc(var(--cols) / var(--rows))` and is never height-stretched, so `width/cols` and `height/rows` are the same number by construction — asserting "two axes" is one measurement written twice and no mutation can redden it. The falsifiable pair is a single tile-size floor plus a separate assertion that the rendered box's width-to-height equals the fixture's *hardcoded expected* ratio, which fails when the fixture is swapped for a square board.

### High-Level Technical Design

A board's life, and where it can still change:

```mermaid
stateDiagram-v2
  [*] --> Authored: committed, CI validates
  Authored --> Placed: transaction writes the day item
  Placed --> Placed: replaced or withdrawn
  Placed --> Published: daily job uploads and stamps
  Published --> Published: replaced, object re-uploaded and invalidated
  Published --> Locked: the one-hour pre-release margin closes
  Locked --> [*]
```

The walks that read day items, and where the provenance question sits:

```mermaid
flowchart TB
  P[Provenance predicate, exhaustive switch, throws on unknown] --> W1[reassign-calendar]
  P --> W2[refresh-calendar]
  P --> W3[recalibrate: future re-sort walk]
  P --> W4[recalibrate: backward fit walk]
  W1 --> E[both reach it through rewriteCalendar]
  W2 --> E
  W3 --> S[recalibrate walks dates itself]
  W4 --> S
```

### Assumptions Carried Into Implementation

- A withdrawal leaves the date needing a board; it calls the pool-selection helper extracted from `assign.ts` in U7 rather than inventing a second selection path.
- The supported maximum is a literal dimension pair chosen and recorded in U1; U9 asserts that literal rather than computing it, revising it downward if it fails.

### Risks and Rollback

- **The provenance split reaches further than expected.** U3 changes a type every pipeline bank consumer reads. The compiler produces that list inside the workspace; the two `services/api` sites it cannot see are named in U3 and pinned by AE14.
- **A write helper that drops the marker makes an authored board maintainable again.** `pickBankRecordFields` is the live hazard, not a hypothetical projection. KTD6 guards both directions; AE17 is what reddens.
- **The publish job is a blind writer inside the horizon.** Until KTD9 lands, any placement racing the 03:00 UTC job is silently reverted with no error anywhere. U7 changes the stamp in the same unit that introduces the racing writer; they must not land separately.
- **Replacing an object depends on the date gate being the only thing serving puzzle files.** `infra/test/synth.test.ts:134-156` asserts the `puzzles/*` behavior carries exactly one viewer-request function, but not that the function *is* the date gate. U7 strengthens it.
- **Rollback is withdrawal, and it expires.** Before the margin closes, any authored board can be withdrawn and the date returns to a pool board. After that there is no rollback.
- **Centring `.board-frame` moves the lawn on every surface that mounts a Board** — daily, tutorial, Replay, recap and bench — for a shape that occurs a handful of days a year. U12 pins the unchanged square-board composition so a regression on the common case cannot ship unnoticed.

### Sequencing and Phasing

U1, U2, U3, U10 and U12 can start immediately. U3 gates U4 and U7. U4 gates U5, U6 and U11. U7 also depends on U1. U8 depends on U1. U9 depends on U1 (it asserts U1's stated constant) and lands in the same PR.

**What gates 2026-10-31:** U1, U3, U4, U5, U6, U7 — author, validate, place, and stop maintenance evicting it. If the first board is at or near 11x11 and its optimal is above one move, U9 and U12 do not gate that date and can follow it. U2, U8, U10 and U11 gate nothing. U11 shipped alongside U3 rather than waiting on issue #51 — the type split left no compilable alternative — but until #51 wires the Lambda its exclusion runs only under the manual CLI.

---

## Implementation Units

### U1. The authored-board artifact and its validation suite

- **Goal:** A place for authored boards to live, a type for them, the supported-maximum constant, and a test suite that fails CI on an invalid one.
- **Requirements:** R1, R2, R4, R24, R28, R30; supports R6, R7.
- **Dependencies:** None.
- **Files:** `services/pipeline/src/authored/` (new — the board data, the corpus index, and the supported-maximum constant with its derivation in the module docblock), `services/pipeline/test/authored.test.ts` (new).
- **Approach:** Follow the `apps/web/src/tutorial/level.ts` precedent: typed constants with the board drawn as ASCII in a header comment, not hand-edited JSON. Each entry carries the level, the solution in the `{ cells, directions }` shape `BankRecordFields.solution` uses, its move count and its date. Check in deliberately invalid boards as negative fixtures, including one that is solvable but admits no perfect route. State the supported maximum as a literal here — U9 falsifies it rather than producing it. `validateLevel` comes from the `@mowkoban/game-core/generate` subpath.
- **Patterns to follow:** `apps/web/src/tutorial/level.ts:1-51`; `apps/web/test/bench-fixtures.test.ts:1-8` for testing the committed artifact rather than the producer; `arrow-pad.spec.ts:25-38` for the shape of a stated constant whose derivation lives in its comment.
- **Execution note:** Write the failing validation tests against the negative fixtures first. Author the real picture board early — it is the plan's riskiest unproven assumption and the only way to find out whether a deliberate silhouette routes perfectly is to try.
- **Test scenarios:**
  - Covers AE1. A board whose route leaves one grass tile unmowed fails with `board is not fully mowed at the end`.
  - Covers AE2. A board whose route retraces one step fails with a wasted-step issue.
  - A board that is solvable but whose route exceeds the lower bound fails with `move count is above the theoretical minimum`, not a completion issue — the two failures are distinguishable.
  - A board whose stored move count disagrees with its route fails validation.
  - A board with a fence placed against a rock fails validation.
  - Every checked-in board validates, and its `optimalMoves` equals `optimalLowerBound` of its level.
  - Every checked-in board's rows and cols are each within the supported maximum.
  - Every checked-in board's `optimalMoves` is at least 1 and strictly below the referee's route cap (`services/api/src/score/routes.ts:72,148`).
  - The corpus is non-empty, and its count equals the number of board entries exported.
  - Covers R30. At least one checked-in board has a non-rectangular mowable region — its rock tiles form an interior silhouette rather than only a border.
  - No two authored boards claim the same date.
  - Mutating one tile of a valid board turns the suite red.
- **Verification:** `pnpm test` fails when any negative fixture is moved into the valid set.

### U2. Pin the optimal lower bound as a property

- **Goal:** Replace a prose assertion with a test, since the no-solver argument rests entirely on it.
- **Requirements:** R3.
- **Dependencies:** None.
- **Files:** `packages/game-core/test/engine.test.ts` or a new property test beside it, `packages/game-core/src/engine/board.ts` (comment only).
- **Approach:** Assert the property, not a value: for a set of levels, no legal complete route is shorter than `grass + 2 * tallGrass`. Existing coverage is a single value pin (`engine.test.ts:61`); the property-test precedent is `packages/game-core/test/generate.property.test.ts:96`.
- **Test scenarios:**
  - Over generated levels across several sizes, every produced route's length equals the lower bound and no replayed variation completes in fewer moves.
  - A hand-built level with tall grass has a lower bound strictly greater than its walkable tile count.
  - A level of all rocks except the start has a lower bound of zero — the degenerate case R28 excludes from the corpus.
  - Deleting either the tall-grass doubling or the grass term turns the suite red.
- **Verification:** Each term removed independently reddens.

### U3. Split the day item by provenance

- **Goal:** Make an authored day a distinct variant, so that reading a pool field requires narrowing first and no write helper can silently drop its marker.
- **Requirements:** R6, R7, R8, R13, R32; supports R14, R15, R16, R17.
- **Dependencies:** None (but gates U4, U7).
- **Files:** `services/pipeline/src/layout.ts`, `services/pipeline/src/bankIo.ts`, every pipeline consumer the type checker names, and — as consumers it cannot name — `services/api/src/score/routes.ts` and `services/api/src/solution/routes.ts`.
- **Approach:** Separate the pool-only fields from the fields every day item has. `kind` stays `'day'` on both variants; provenance is a separate field typed as a closed literal union (KTD1). Teach `pickBankRecordFields` about the marker in the same edit — it is a whitelist and will otherwise drop it. The module docblock at `layout.ts:1-37` is updated here.
- **Patterns to follow:** `layout.ts:62-85` for the discriminator style; `pickBankRecordFields` (`:88-109`) — note it is the hazard KTD6 names, not only a pattern.
- **Execution note:** Land the type change first and let `pnpm typecheck` produce the pipeline consumer list. That list is the checklist for U4 through U7 — do not compile it by hand, and do not assume it reaches `services/api`.
- **Test scenarios:**
  - An authored day item round-trips through the bank fake without acquiring a bucket.
  - Reading a pool field from an un-narrowed day item is a type error, written as `@ts-expect-error` so it reddens `tsc` when the error stops occurring.
  - A day item with no provenance marker narrows to generated.
  - Covers AE14. An authored day item satisfies the referee's day lookup and the reveal endpoint's `kind` check — both still see `kind === 'day'`.
  - Covers AE17. A day item carrying a marker survives `pickBankRecordFields` and publish's stamp with the marker intact; removing the marker from the whitelist reddens the suite.
  - The pipeline's day-item reads carry no `ProjectionExpression`; introducing one reddens the suite.
- **Verification:** `pnpm typecheck` passes and names every pipeline site that reads a pool field.

### U4. The ownership predicate

- **Goal:** One exported answer to "is this day mine to maintain?", with its own tests, that cannot silently admit a future variant at build time or at runtime.
- **Requirements:** R13, R15, R16.
- **Dependencies:** U3.
- **Files:** `services/pipeline/src/ownership.ts` (new), `services/pipeline/test/ownership.test.ts` (new).
- **Approach:** A predicate over a day item returning whether a pool-assigning command owns it, written as an exhaustive switch over the marker's literal union with a `never` assertion whose arm **throws** rather than returning a boolean (KTD4). Unmarked means owned. It holds no other logic.
- **Patterns to follow:** `services/api/src/score/boardResult.ts` and its dedicated test file; `apps/web/test/themes.test.tsx:71` for the `@ts-expect-error` shape.
- **Test scenarios:**
  - A generated day is owned.
  - An authored day is not owned.
  - A day with no provenance marker is owned, asserted directly rather than inferred.
  - A day item carrying an unrecognised marker makes the predicate throw, and the maintenance walk surfaces it as an error rather than treating the day as owned.
  - Removing the authored case from the predicate reddens the suite.
- **Verification:** Covers AE13 as a **typecheck mutation**, not a runtime test: add a third *variant* to the `DayItem` union, confirm `pnpm typecheck` fails at the `never` arm, revert. Widening the marker union alone compiles clean and proves nothing — verified during implementation, which is why the mutation is named this way. Vitest cannot observe a compile error, so this signal belongs to the Types gate.

### U5. Ownership in the rewrite engine

- **Goal:** `reassign-calendar` and `refresh-calendar` leave authored days alone, and say so in their reports.
- **Requirements:** R13, R14, R15; supports R16.
- **Dependencies:** U3, U4.
- **Files:** `services/pipeline/src/rewriteCalendar.ts`, `services/pipeline/src/reassign.ts`, `services/pipeline/src/refresh.ts`, `services/pipeline/test/reassign.test.ts`, `services/pipeline/test/refresh.test.ts`.
- **Approach:** The engine asks ownership at the top of each date's turn, before resolving the bucket (KTD5), emits a new outcome for a skipped day, and makes the bucket optional on the event it reports. Both callers gain a skip counter, and that counter joins the dry-run/real parity comparison — including `scanned`, which the design record notes was left out of the existing comparison.
- **Patterns to follow:** `rewriteCalendar.ts:51-90`; `reassign.ts:86-106`; `docs/solutions/design-patterns/rerunnable-production-data-resize-pipeline-command.md`.
- **Execution note:** Seed the authored fixture day outside the publish horizon and unpublished, so ownership is the only mechanism that can produce the skip (KTD13).
- **Test scenarios:**
  - Covers AE6. A fixture containing both an authored 1x7 day and a genuinely mis-sized generated day: the generated day is corrected, the authored day's stored item is byte-identical afterwards, and the report names it as skipped for ownership.
  - The walk continues past the authored day — every date after it is still scanned and corrected.
  - Covers AE7. An unmarked day is corrected exactly as today.
  - The report's skip counter is non-zero, so "untouched" cannot be satisfied by a walk that never reached the day.
  - Dry-run and real runs produce identical reports across every field including `scanned`.
  - A second run is a no-op, asserted by a byte-identical table snapshot.
  - Deleting only the ownership term reddens these tests, for each command independently.
- **Verification:** Two mutations, one per command, each reddening on its own, in an isolated tree with a clean `git diff --stat` afterwards.

### U6. Ownership in recalibrate's forward walk

- **Goal:** Recalibrate's future re-sort leaves an authored day on its date.
- **Requirements:** R14; supports R13, R16.
- **Dependencies:** U3, U4.
- **Files:** `services/pipeline/src/recalibrate/run.ts`, `services/pipeline/test/recalibrate.test.ts`.
- **Approach:** The forward re-sort walk (`run.ts:216-226`) skips unowned days before grouping them by bucket. Split from the fit exclusion (U11) because that half defends a Lambda that fires a stub, while this half is reachable today through the manually invocable CLI command.
- **Test scenarios:**
  - Covers AE6. The forward re-sort leaves an authored day on its date while re-sorting every generated day around it.
  - An authored day appears in no bucket grouping.
  - Deleting the skip reddens the suite.
- **Verification:** The forward walk is mutated on its own and reddens.

### U7. Place, replace and withdraw an authored board

- **Goal:** The command that puts an authored board on a date, changes it, or takes it away — and the publish change that stops it being silently reverted.
- **Requirements:** R9, R10, R11, R12, R20, R21, R22, R23, R31.
- **Dependencies:** U1, U3.
- **Files:** `services/pipeline/src/authoredCalendar.ts` (new), `services/pipeline/src/assign.ts`, `services/pipeline/src/publish.ts`, `services/pipeline/src/cli.ts`, `services/pipeline/src/commands.ts`, `services/pipeline/package.json`, `services/pipeline/test/authoredCalendar.test.ts` (new), `services/pipeline/test/fakes/dynamo.ts`, `services/pipeline/test/pipeline.test.ts`, `services/pipeline/test/refresh.test.ts`, `services/pipeline/src/layout.ts` (docblock), `infra/test/synth.test.ts`, `docs/runbook.md`.
- **Approach:** Five things.
  1. **Publish's stamp changes shape** (KTD9): from a full-item `Put` to an `UpdateExpression` setting only `publishedAt` under `attribute_not_exists(publishedAt)`. This lands here, not separately, because this unit introduces the racing writer.
  2. **The pool-selection loop is extracted.** `assign.ts:58-79` holds the pool-index order, the `scheduled` skip and the stale-generator skip inline inside `runAssignCalendar`. Extract an exported `selectPoolCandidate` that both `assign-calendar` and withdrawal call, so the filters cannot drift.
  3. **The transaction**: one per date, pinned on `assignedAt` (the authored variant has no `signature`), releasing any displaced pool board conditioned on it still pointing at this date. Re-validate before writing (R23). Refuse inside the one-hour margin, importing `releaseInstantMs` from `@mowkoban/api-contract`, which becomes a workspace dependency (KTD7).
  4. **Object reconciliation, after the commit** (KTD8): HEAD the puzzle key, re-upload through `publish.ts`'s `clientPayload()` and `CACHE_CONTROL` when an object exists, then invalidate that key at the edge (R31). `CACHE_CONTROL` is module-private at `publish.ts:20`; publish's only other change is adding `export` to it.
  5. **The infra assertion**: strengthen `synth.test.ts` so the `puzzles/*` viewer-request function is asserted to be the date gate specifically.
  Add the command to `USAGE`. The existing USAGE test iterates only `REAL_CLIENT_DRY_RUN` and will not cover it, so a new assertion is needed.
- **Patterns to follow:** `rewriteCalendar.ts:161-223` for the legs and cancellation handling; `assign.ts:85-100` for the conditional pair; `cli.ts:235-242` for subcommand wiring; `docs/runbook.md:801-804` for the invalidation shape.
- **Execution note:** The bank fake understands only two condition forms. Teach it the `assignedAt` pin before writing the guard that depends on it.
- **Test scenarios:**
  - Covers AE15. A placement committed between publish's read and its stamp survives the stamp.
  - Covers AE4. Placing over a generated day releases that board to the pool and the date carries the authored board.
  - Covers AE5. Placement is refused one second inside the margin and accepted one second outside it, against a pinned clock.
  - Covers AE11. Replacing a board whose object exists **with `publishedAt` absent** re-uploads it, invalidates the key, and the horizon verification still finds an object there.
  - A transaction whose pool-release leg fails leaves the existing object untouched — the object step never ran.
  - An object uploaded by publish between the HEAD and the commit is still re-uploaded on the post-commit pass.
  - The re-uploaded body contains no route, no optimal count and no score, and carries the imported `CACHE_CONTROL`, not a restated literal.
  - Covers AE3. A 1x7 and a board at the supported maximum each place successfully and round-trip with the optimal the referee scores against.
  - Withdrawal restores a pool board to the date via `selectPoolCandidate` and removes the authored item.
  - A board that fails validation is refused at placement even though it is committed.
  - Placing the same authored board on two dates is refused; two authored boards on one date in one run is refused.
  - Placement is refused on a date with no existing day item.
  - A second identical placement is a no-op, asserted by a table snapshot.
  - Covers AE10. After placement, the stored route is present in the shape the solution endpoint reads.
  - The authored command's name appears in `USAGE`.
  - The `puzzles/*` behavior's viewer-request function is the date gate, and no other behavior targets the puzzles bucket origin.
- **Verification:** Three mutations. The margin fence reverted to a bare `publishedAt` check reddens the refusal test. The HEAD-the-key branch reverted to a `publishedAt` branch reddens the crashed-publish test. Publish's stamp reverted to a full-item `Put` reddens AE15.

### U8. Preview a candidate board on a local bench build

- **Goal:** Play an authored board at a real viewport before it is placed, with nothing about it committed or published.
- **Requirements:** R5, R25.
- **Dependencies:** U1.
- **Files:** `apps/web/scripts/generate-bench-fixtures.ts`, `apps/web/src/bench/fakeBackend.ts`, `apps/web/src/bench/BenchShell.tsx`, `apps/web/scripts/bundle-guard.mjs`, `apps/web/test/bench-fixtures.test.ts`, `apps/web/test/bench-fake-backend.test.ts`, `apps/web/test/bench-side-effects.test.ts`, `apps/web/e2e/bench.spec.ts`, `.gitignore`.
- **Approach:** The baking script writes authored entries to a **gitignored** local file that the bench reads only when present; `fixtures.generated.json` continues to carry only generated boards, so `bench-fixtures.test.ts:33`'s numeric-key assertion is unaffected and nothing authored is ever committed. `Scenario.size` widens to `number | string` and `scenarioFromSearch` accepts a name, so the existing board `<select>` can list authored entries while `BENCH_SIZES` and `LARGEST_BENCH_SIZE` stay derived from numeric keys. The fake backend **omits** the optimal-count-bearing responses for an authored board rather than computing a count — deriving it with `optimalLowerBound` would put the answer in the browser, so that identifier joins the bench target's forbidden list. The bundle guard's new check is structural over the committed fixture, not a text scan.
- **Patterns to follow:** `apps/web/src/bench/fakeBackend.ts:52-58`; `generate-bench-fixtures.ts:14-18,33-38` for the disclosure reasoning this preserves.
- **Test scenarios:**
  - Covers AE16. The committed fixture contains no entry with a non-numeric key and no entry carrying `optimalMoves`, `directions`, `solution` or a date-shaped string.
  - `optimalLowerBound` does not appear in the built bench bundle.
  - An authored board loaded from the local fixture is selectable and renders at its own dimensions, not as a square.
  - `BENCH_SIZES` and `LARGEST_BENCH_SIZE` are unchanged by the presence of a named entry.
  - The bench still cannot reach the live backend.
  - Adding an authored entry to the committed fixture reddens the guard.
- **Verification:** `node scripts/bundle-guard.mjs dist-bench` fails when an authored entry is committed or the derivation identifier appears, and passes otherwise.

### U9. Legibility guards for boards the calendar never served

- **Goal:** Make the playability guards measure what they claim on every surface that draws a lawn.
- **Requirements:** R24, R26.
- **Dependencies:** U1 (asserts its stated constant; lands in the same PR).
- **Files:** `apps/web/e2e/arrow-pad.spec.ts`, `apps/web/e2e/global-setup.ts`, `apps/web/e2e/support/fixture.ts`, `apps/web/e2e/support/mocks.ts`.
- **Approach:** Three changes. First, `expectPlayableLawn` divides the measured lawn by the `--cols`/`--rows` read off the frame rather than a global constant (KTD14), so each of its three call sites (`:205`, `:293`, `:541`) stays bound to its own fixture. Second, the four squareness assertions (`:206`, `:287`, `:388`, `:407`) become aspect assertions against a **hardcoded expected ratio** rather than one computed from the fixture's own dimensions — a self-derived ratio passes on any fixture and cannot redden (KTD15). Third, a second fixture is added as a hand-written `Level` literal committed under `e2e/` with its own route, because `generateLevel` refuses boards below 3x3; `loadFixture` takes a name and existing specs keep the 5x5.
- **Patterns to follow:** `docs/solutions/best-practices/proxy-holds-while-the-property-fails.md`; `docs/solutions/best-practices/a-suite-that-does-not-pin-a-variable-is-sampling-it.md` for pinning the clock before navigation.
- **Test scenarios:**
  - Covers AE12. At the smallest configured portrait viewport with the closing-soon notice up, a board at U1's stated supported maximum clears the tile floor.
  - Covers AE18. On the non-square fixture, the rendered lawn's width-to-height equals the hardcoded expected ratio, and its tiles clear the floor.
  - Covers AE18. Replay's lawn clears the tile floor on the non-square fixture at every short-viewport project.
  - The existing landscape and closing-window assertions still pass on the 5x5 fixture.
  - Both the quiet and closing-soon clock states are pinned.
- **Verification:** Swapping the non-square fixture for a square board reddens the aspect assertion. Removing the `--rows` term from `expectPlayableLawn` reddens the 1-row case.

### U10. Retract the false fetchability comment

- **Goal:** Remove a comment that states a window that does not exist.
- **Requirements:** None — a correctness fix found during planning.
- **Dependencies:** None.
- **Files:** `infra/lib/jobs-stack.ts` (comment only).
- **Approach:** `jobs-stack.ts:45` claims a date becomes fetchable at D-1 09:00 UTC. Nothing implements that. Replace it with what the gate does, and cite the gate.
- **Test scenarios:** `Test expectation: none -- comment-only change with no behavioural effect.`
- **Verification:** The diff touches only comment lines; the synthesized template is unchanged.

### U11. Exclude authored days from the difficulty fit

- **Goal:** The weekly fit never sees an authored date.
- **Requirements:** R19.
- **Dependencies:** U3, U4. Originally deferred behind issue #51 on the grounds that it defends a Lambda firing a stub — that deferral did not survive U3: `recalibrate`'s fit walk reads `day.bucket` and `day.metrics`, so the type split could not compile without deciding what an authored day does there. The deferral was about value, not compilability, and the value argument still holds: until #51 wires the Lambda, this exclusion is only reachable through the manually invoked CLI.
- **Files:** `services/pipeline/src/recalibrate/run.ts`, `services/pipeline/test/recalibrate.test.ts`.
- **Approach:** The backward fit walk excludes an authored date before it becomes a candidate, so it cannot shift the anomaly median (KTD12). Record the exclusion in the audit record (`run.ts:89-101`).
- **Test scenarios:**
  - Covers AE8. An authored date with results at exactly optimal is absent from the fit, and the anomaly cutoff for the remaining dates is identical to a run where the authored date did not exist.
  - The audit record names the excluded date.
  - Excluding after candidacy instead of before changes the cutoff, and a test detects the difference.
- **Verification:** The exclusion is mutated to fire after candidacy and the cutoff test reddens.

### U12. Lawn centring and one-move copy

- **Goal:** Fix the two product surfaces that read wrong at extreme shapes and at a count of one.
- **Requirements:** R27, R29; supports R17, R18.
- **Dependencies:** None.
- **Files:** `apps/web/src/board/board.css`, `apps/web/src/leaderboard/LeaderboardRow.tsx`, `apps/web/src/attempt/AttemptFlow.tsx`, `apps/web/test/leaderboard.test.tsx`, `apps/web/test/attempt.test.tsx`.
- **Approach:** `.board-frame` gets `justify-content: safe center` — plain `center` overflows both ends, and board.css deliberately keeps a no-container-query fallback where the lawn can exceed the frame, which centred overflow would push above the scrollable area. Centring redistributes the reserved space rather than reclaiming it; growing the lawn is not the fix. For the copy: `LeaderboardRow.tsx:126` and `AttemptFlow.tsx:915` are the only two hardcoded plurals, and `:915` is the shared `ResultSummary` behind both the result and recap phases.
- **Test scenarios:**
  - Covers AE9. A one-move result reads "1 move" on the Leaderboard, the result screen and the recap.
  - Covers R18. No authored-day marker renders anywhere on an authored date.
  - On a 1-row fixture the result card lands over the lawn rather than below it.
  - A square board's composition is unchanged — the lawn's position on the common case is pinned so centring cannot regress it unnoticed.
- **Verification:** Reverting `safe center` reddens the 1-row composition test; reverting either plural reddens its surface's test.

---

## Verification Contract

| Gate | Command | Applies to | Signal |
|---|---|---|---|
| Types | `pnpm typecheck` | All units | 6/6 projects. U3 names every pipeline pool-field consumer. U4 carries AE13 as a typecheck mutation: a third `DayItem` **variant** must fail compilation |
| Lint | `pnpm lint` | All units | Clean from the repo root, not a filtered subset |
| Unit and integration | `pnpm test` | U1-U9, U11, U12 | All packages green; the authored corpus count is non-zero. U10 is comment-only and carries no test of its own |
| Browser | `pnpm e2e` | U8, U9, U12 | All three Playwright harnesses (prod-preview, dev-server, bench), every project green. CI-gated |
| Bench bundle | `node scripts/bundle-guard.mjs dist-bench` | U8 | No authored entry in the committed fixture and no derivation identifier in the built output |
| Mutation | Per-unit, isolated tree | U1, U2, U3, U4, U5, U6, U7, U8, U9, U11, U12 | Each named mutation reddens on its own; `git diff --stat` clean afterwards. U3's is the provenance field removed from `pickBankRecordFields`'s whitelist |

Run the gate commands as written. A filtered or fanned-out subset is a different check.

## Definition of Done

- A hand-drawn board of any rectangular shape within the supported maximum can be placed on a date outside its pre-release margin, is played and scored like any other day, and its route is revealed to finishers.
- At least one board in the corpus is a deliberate picture, so the shape-first premise is demonstrated rather than assumed.
- A placement committed during the publish window survives the stamp.
- A placed board can be replaced or withdrawn until the margin closes, and not after; a replacement re-uploads the object whenever one exists and invalidates the edge cache for that key.
- Every maintenance walk leaves an authored day byte-identical and says in its report that it saw it; every unmarked day is still maintained as today; an unrecognised marker fails the type check and throws at runtime.
- A day item's provenance survives every write helper that reconstructs it.
- An authored day contributes nothing to the difficulty fit and does not move the anomaly cutoff for any other date.
- No authored grid, route, optimal count or date appears in any committed file outside the pipeline workspace or in any published artifact.
- An invalid board cannot be committed, and the validation suite fails if the board corpus is empty.
- The lower-bound property is pinned by a test that reddens when either of its terms is removed.
- Every surface that draws a lawn asserts its tile floor against the board its fixture renders, the aspect assertion reddens when the fixture is made square, and a one-move result reads correctly everywhere.
- All six verification gates are green, and each named mutation has been run and reddened.

---

## Sources and Research

- `packages/game-core/src/generate/generate.ts:5-8` — levels are built from their solution, which is why no solver exists.
- `packages/game-core/src/validate.ts:19-34,81-92` — the validatable input shape; replays a supplied route, never searches.
- `packages/game-core/src/engine/board.ts:38-51` — the optimal lower bound, asserted in prose.
- `packages/game-core/src/level.ts:13-32` — the level type, already rectangle-capable.
- `packages/game-core/src/difficulty/bucket.ts:41-49,114-124` — the square-and-6-to-16 gate, called only on date-derived sizes.
- `services/pipeline/src/layout.ts:42-85,88-109` — the day item types, and `pickBankRecordFields`, the write-path whitelist KTD6 guards.
- `services/pipeline/src/bankIo.ts:7-13` — reads return `out.Item as T` with no validation; the union is a compile-time claim over untyped bytes.
- `services/pipeline/src/rewriteCalendar.ts:51-90,110-239` — the spec contract, the hook evaluation order, the contiguous walk, the horizon fence, the three transaction legs.
- `services/pipeline/src/assign.ts:48-58,58-79,85-100` — the date skip, the inline pool-selection loop U7 extracts, the conditional write pair.
- `services/pipeline/src/publish.ts:19-46,86-92` — the horizon, `clientPayload`, the module-private `CACHE_CONTROL`, and the full-item stamp KTD9 replaces.
- `services/pipeline/src/reassign.ts:76`, `refresh.ts:81`, `recalibrate/run.ts:166,178-186,216-226` — the rewrite predicates, the fit population and the two recalibrate walks.
- `services/pipeline/test/fakes/dynamo.ts:33-57,169-196` — the condition forms the fake models.
- `services/pipeline/test/refresh.test.ts:92-103` — the USAGE assertions, which iterate only `REAL_CLIENT_DRY_RUN`.
- `services/api/src/score/routes.ts:72,129,148,168,558,576` — the local day-item shape, the `kind` gate, the route cap, the referee.
- `services/api/src/solution/routes.ts:44,72-77` — the local day-item shape and the reveal endpoint's `kind` gate.
- `packages/api-contract/src/release.ts:104` — `releaseInstantMs`, the release math U7 imports.
- `infra/lib/date-gate.js` — puzzle files 404 until the release instant; the 404 is `no-store`.
- `infra/lib/edge-stack.ts` — the `puzzles/*` behavior and its gate association; `/test/*` has no edge authorization.
- `infra/test/synth.test.ts:134-156` — the existing assertion on the `puzzles/*` viewer-request association.
- `apps/web/src/sw.ts:129-131` — the service worker caches only `response.ok`.
- `.github/workflows/ci.yml:17-29` — typecheck, lint, test and `pnpm e2e` (which builds) on push and pull request.
- `apps/web/package.json:15` — `pnpm e2e` chains three Playwright configs.
- `apps/web/e2e/arrow-pad.spec.ts:25,38,205,206,287,293,388,407,420-428,541` — the tile floor and its three call sites, the four squareness pins, the recap's width-against-height floor.
- `apps/web/scripts/bundle-guard.mjs:44-59` — forbidden identifiers and source paths; no content check today.
- `apps/web/scripts/generate-bench-fixtures.ts:14-18,33-38` — why bench fixtures may ship routes, and why an authored board may not.
- `apps/web/src/bench/fakeBackend.ts:52-62,145,151,170,286,385` — fixture keying, the required `optimalMoves` on `FixtureBoard`, and every read of it.
- `apps/web/src/bench/gate.ts` — the bench gate protects the page, not the files.
- `apps/web/test/bench-fixtures.test.ts:33` — the numeric-key assertion a named committed entry would redden.
- `apps/web/test/themes.test.tsx:71` — the repo's `@ts-expect-error` precedent.
- `apps/web/src/tutorial/level.ts` — the one existing hand-placed board, baked and pinned by a test.
- `docs/runbook.md:801-804` — invalidation as part of a deploy, the pattern R31 follows.
- `docs/solutions/best-practices/a-trigger-on-one-route-branch-is-missing-from-the-others.md` — a deliberate omission needs an assertion.
- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the axes on which a guard certifies nothing; mutate one term, not the construct.
- `docs/solutions/best-practices/removing-a-restriction-revives-the-branches-it-hid.md` — a green suite after a widening change is evidence about the old scope.
- `docs/solutions/best-practices/proxy-holds-while-the-property-fails.md` — the lawn's aspect term has always been 1, so every layout guard is blind to it.
- `docs/solutions/design-patterns/rerunnable-production-data-resize-pipeline-command.md` — the safety properties a bank-rewriting command inherits.
- `docs/solutions/workflow-issues/parallel-mutation-testing-needs-one-tree-per-agent.md` — mutation passes need one tree each, checked by a post-suite diff.
- Issue #51 — the weekly recalibration Lambda fires a stub, so U11's exclusion is reachable only through the manual CLI until it lands.
- Issue #23 — 16x16 legibility on phones; U9's per-fixture floor supersedes its single-axis measurement on the surfaces it touches.
