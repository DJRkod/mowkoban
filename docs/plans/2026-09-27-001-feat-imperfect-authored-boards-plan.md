---
title: Boards Without a Perfect Route - Plan
type: feat
date: 2026-09-27
topic: imperfect-authored-boards
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Boards Without a Perfect Route - Plan

## Goal Capsule

- **Objective.** Let a board be placed on the calendar when its best possible route still steps on grass it has already cut. This unblocks the drawn 31 October jack-o'-lantern, whose best route is 130 moves against a 122 floor.
- **Product authority.** This plan owns the rule that decides which boards are placeable, and the words the app uses when a player matches the best route. Bringing an exact solver into the repo, and importing boards from the notebook's editor, are separate work and are not active scope.
- **Open blockers.** None. The board, its route, and its proven optimum already exist.
- **Execution profile.** Eight units across six packages — `game-core`, `api-contract`, `pipeline`, `api`, `web`, `infra` — plus the root docs, dependency-ordered. U1 and U4 are the units others wait on. The work is behaviour-changing in a path that writes to the published calendar, so each unit carries a test that fails if its change is ignored.
- **Stop conditions.** Stop and ask if implementation finds that the 31 October board fails validation for a reason other than perfection, or that a player-facing surface would have to say a board admits no clean mow.
- **Tail ownership.** The four gates in the Verification Contract are the bar. `ce-work` owns branch, commits, and PR.

---

## Product Contract

### Summary

Validation gains a perfection setting, on by default. A hand-painted board is checked with it off, which drops the complaints that only apply to levels built from their own route, and the app stops calling a matched optimum a "perfect mow" when the board admits no perfect mow.

### Problem Frame

Every board the game has ever served can be mowed with no wasted step — a route exists that enters each tile exactly as often as it needs cutting. That was true by construction: the generator builds a route first and derives the board from it, so the floor `grass + 2 × tallGrass` was always achieved. `validateLevel` encodes that as a requirement rather than a coincidence, and refuses any solution with a wasted step.

Hand-authored boards break the coincidence. A board is drawn as a picture first, and whether its silhouette admits a perfect route is a property of the drawing that no artist can see while drawing it. The 31 October board is a jack-o'-lantern: its rocks form two eyes and a toothy grin, its corners are cut to round the pumpkin, and its best possible route retraces eight steps. It is a legal, completable, fully-solved board that the pipeline refuses.

The cost is not that one board is rejected. It is that the set of drawable pictures is silently restricted to those that happen to satisfy a mathematical property, and the artist finds out only after drawing. Today's alternative is to redraw until the property holds.

### Key Decisions

- **Perfection becomes a setting, not an assumption.** Three of the validator's complaints rest on a level being built from its own route: a wasted step, a move count above `grass + 2 × tallGrass`, and a stored optimum that differs from that floor. The first two come off for a hand-painted board and stay on for everything else. The third is not a perfection rule at all once examined — see the Planning Contract — so it changes what it compares rather than switching off.

- **The floor is reported, not re-checked.** A route replayed to completion cannot take fewer moves than `grass + 2 × tallGrass`: every move cuts at most one level, so finishing the lawn costs at least that many. A below-the-floor check could never fail. The floor is still worth reporting beside the verdict, as the honest statement of what the board costs at minimum.

- **Matching the optimum reads the same on every board** (session-settled: user-directed — chosen over naming the board's limit to the player, or splitting the celebration into two tiers: matching the best route is the achievement either way, and telling players that some boards cannot be mowed cleanly introduces an idea the game has never needed). A player who matches the optimum sees the same score and the same treatment whether or not the board admitted a perfect route. The word "perfect" leaves the copy because it is the one part that would be untrue.

- **A shorter run is a proof, not a suspicion** (session-settled: user-directed — chosen over leaving the case undetected, and over refusing the run: every run is already replayed, so the evidence is in hand rather than inferred). Checking a route and searching for one are different problems. The referee already checks: it replays every submitted run and proves it is legal, completes the lawn, and took the moves it claims. It cannot prove a route is the shortest — that is a search, and it is the solver this plan does not adopt. But a checked run finishing in fewer moves than the stated optimum settles the question on its own: the stated optimum is wrong, and the true one is no higher than that run. The system computes that proof today and discards it.

- **An authored board's optimum is proven at its source** (session-settled: user-directed — chosen over designing for an unproven "best found" result: any board run through the notebook's solver returns a proven optimum). The repo carries the number rather than deriving it. This is what keeps "nobody can score below the optimum" true without the repo having to prove minimality itself.

- **Levels built from their own route keep the strict rule.** The generator still derives each level from a route that crosses every grass tile once and every tall-grass tile twice, so its routes are perfect by construction and the strict checks stay both true and worth enforcing. Only hand-painted levels relax, which is what keeps a generator regression detectable.

### Requirements

**Which boards are placeable**

- R1. A hand-painted board is placeable when its stored route completes the lawn legally, whatever its wasted-step count.
- R2. A level built from its own route is still rejected when its route wastes a step or exceeds the floor.
- R3. A board's stored optimal move count equals the length of its stored route.
- R4. Every other check is unchanged for both kinds of board: route legality against rocks, fences and bounds; the route starting on the start cell; full completion of the lawn; and agreement between the stored move count and the route.
- R5. Validation reports the theoretical floor beside its verdict, whichever kind of board it checked.
- R6. The 31 October jack-o'-lantern passes, replacing the placeholder board currently on that date.

**What a player sees**

- R7. A player who matches the optimum sees the same score, the same wording and the same treatment regardless of whether the board admitted a perfect route.
- R8. No surface tells a player that a board's best route wastes steps, or that boards differ in whether a clean mow exists.
- R9. No player-facing wording claims a run was perfect when the board admits no perfect run.

**When the stated optimum is wrong**

- R10. A run that completes the lawn in fewer moves than the board's stated optimum is recorded as it was played, with the player's real move count.
- R11. Such a run marks its date as needing correction, so the wrong optimum is discoverable rather than silent.
- R12. No player-facing score reads as better than the best shown beside it: a player is never shown a negative deviation, and the best shown beside their own score is never higher than their own move count.
- R14. Such a run raises an operator alert rather than waiting to be found, because a beaten optimum means the board's stored number needs correcting.

**Vocabulary**

- R13. The project's shared vocabulary stops asserting what this change retires: that every optimum is guaranteed by construction at generation time, and that only a board admitting a re-crossing-free route is placeable.

### Acceptance Examples

- AE1. **Covers R1, R6.** Given the jack-o'-lantern and its 130-move route, when it is validated as a hand-painted board, then it is accepted — its eight wasted steps are not a reason for refusal.
- AE2. **Covers R2.** Given that same board and route, when it is validated as a level built from its own route, then it is rejected for wasting steps — the relaxation is not global.
- AE3. **Covers R4.** Given a route transcribed with an off-by-one in its coordinates, when it is validated as a hand-painted board, then it is rejected — it no longer starts on the start cell, or it walks into a rock.
- AE4. **Covers R7, R9.** Given a player who finishes the jack-o'-lantern in 130 moves, when their result is shown, then it reads the same as any other matched optimum and does not describe the run as perfect.
- AE5. **Covers R7.** Given a player who finishes a board that does admit a perfect route, matching its optimum, when their result is shown, then it reads identically to AE4.
- AE6. **Covers R3.** Given a board whose stored optimal count disagrees with its route length, when it is validated, then it is rejected whichever kind of board it is.
- AE7. **Covers R10, R11, R12.** Given a board stating 130 as its best and a player who completes it in 129, when their run is refereed, then the 129 is recorded as played, the date is marked for correction, and the player is not shown a score below the stated best.

### Scope Boundaries

- **Bringing an exact solver into the repo.** Computing a board's optimum rather than carrying it is the larger half of issue #61 and stays a separate decision. It needs a mixed-integer solver the TypeScript stack does not have, a time budget measured in minutes, and an answer for a deadline that expires.
- **Importing boards from the notebook's authoring tools.** A path from the editor's export into the repo, including the 1-indexed to 0-indexed conversion, is separable and places no board the current rules reject. The 31 October board is transcribed from an already-verified extract rather than imported.
- **Redrawing the board so it has a perfect route.** This is today's behaviour and the thing being replaced.
- **How the leaderboard and the all-player average compute.** Neither changes meaning. The leaderboard orders on raw moves and is untouched. The all-player average's only change is the zero floor R12 requires on each contribution (KTD6).
- **The friend leaderboard's "best" figure.** A row renders a player's moves against the date's stated best, so a below-optimum run reads `129 moves (best 130)` there. It stays that way: the figure is the date's number shared by every row, and clamping it per row would show one date's best differently to different viewers. R12 governs the best shown beside a player's *own* score.
- **Restating a result already recorded against a wrong optimum.** Correcting a date's optimum later does not rescore anyone who already played it.
- **`recalibrate`'s whole-item writes inside the publish horizon (issue #55).** This plan adds no writer to a bank day item, so it does not inherit that hazard. Left open deliberately.

### Dependencies / Assumptions

- **Assumption: an optimum carried from the notebook's solver is correct.** The repo replays the route and can prove it is legal, completes the lawn, and has the stated length. It cannot prove no shorter route exists. That gap is covered by the source, not by the repo — and R3 is the repo-side check that the source's proof actually held (see KTD2).
- **The replacement validation and generation come from the notebook.** Its validator already carries a perfection setting and already draws the line at hand-painted levels; its generator still builds each level from its own route. This plan adopts that shape rather than designing one. The solver is a third thing and is not adopted here.
- **The board and its route already exist**, extracted and verified against the engine: 12×12, 110 grass, 6 tall grass, 27 rock, a 130-move route with zero illegal steps and nothing left unmowed. Rendered in both themes in `mockups/halloween-board/`.
- **The jack-o'-lantern reads as a picture only under the Halloween theme.** The default theme draws rocks as separate boulders with gaps, so the face scatters. This does not affect placement, and 31 October applies the Halloween theme to everyone.

<!-- ce-section: work-relationships -->
### How This Work Fits Together

This plan owns one of the three things issue #61 bundles: the rule that decides which boards are placeable. The breakdown below is the current understanding, not a committed roadmap.

- **Accept boards without a perfect route** — this plan.
  - Enables the 31 October board, and any drawn shape after it.
  - Can proceed independently of everything below.
- **Compute the optimum in the repo** — an exact solver, ported or adopted.
  - Depends on nothing here, but would make this plan's carried-number assumption unnecessary.
  - Still to decide: whether it is ever worth the dependency, given the notebook already answers.
- **Import boards from the notebook's editor** — the export path and its coordinate conversion.
  - Shares the authored-board corpus with this plan.
  - Can proceed independently; places no board this plan does not already allow.

### Sources / Research

- Issue #61, which carries the analysis of the three validator checks and the solver's formulation.
- `packages/game-core/src/validate.ts` — `validateLevel`. Its `ValidationResult` already carries `lowerBound`, so R5 needs no new field.
- `packages/game-core/src/engine/replay.ts` — `replay`, which is the only thing that walks the board. `wasted` and `complete` come from it alone, so the setting gates interpretation, not the walk.
- `packages/game-core/src/engine/board.ts` — `optimalLowerBound`. Its only production consumer is `validateLevel`.
- `services/pipeline/src/authored/index.ts` — the authored-board corpus and the `HOLLOW` placeholder holding 31 October. Its module header states the retired restriction as doctrine.
- `services/pipeline/src/authoredCalendar.ts` — `boardIsValid` and `runAuthoredCalendar`, where an authored board is validated before placement.
- `services/api/src/score/routes.ts` — the submit referee. It copies the day's stated optimum onto the result row and never compares it to the player's moves, so R10 is already the behaviour. `flagged` there is the precedent for marking without rejecting.
- `services/api/src/counters/routes.ts` and `packages/api-contract/src/counters.ts` — `GET /owner/stats` and `OwnerStatsDay`, the product's only operator-facing surface, already per-date.
- `services/api/src/stats/routes.ts` — the one deviation site already floored at zero.
- `mockups/halloween-board/` — the board rendered in both themes, its extracted level and route, and the engine replay that verified it.
- `Algorithm/Mowkoban 2.0.nb`, subsections *Halloween Level*, `MowValidateLevel`, `MowSolveLevel`, `MowFinalizeLevel` — the board's origin and the validation shape adopted here.
- `docs/solutions/best-practices/removing-a-restriction-revives-the-branches-it-hid.md` — the pre-merge checklist for scope widening.
- `docs/solutions/best-practices/every-argument-needs-a-test-that-fails-when-ignored.md` — same package, same failure mode as adding an options argument.
- `docs/solutions/best-practices/user-facing-copy-is-a-tested-contract.md` — verify copy removal against the built bundle, not a source grep.
- `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md` — for the two "never" sentences this plan introduces.

---

## Planning Contract

**Product Contract preservation.** Changed, each with its reason:

- The "Perfection becomes a setting" decision — two complaints became three checks, one of which changes its comparison rather than switching off. Research found a third check the decision undercounted.
- R13 — widened from the definition of Optimal to the vocabulary that asserts the retired restriction, because the Authored board entry states it too and would otherwise contradict shipped behaviour.
- R7 — "celebration" became "treatment", since the scored result screen has no celebration to preserve.
- R12 — reworded from "better than the stated best" to "better than the best shown beside it", after review found the original first clause unsatisfiable: a friend's leaderboard row shows a player's moves against the date's shared stated best and cannot be clamped per row.
- R14 — new, on the user's instruction that a beaten optimum should raise an operator alert rather than wait to be found.
- Scope Boundaries — two entries added: the all-player average's zero floor is carved out of the untouched-arithmetic boundary (it was forbidden and required in the same document), and the friend leaderboard's best figure is named as deliberately unchanged.
- Dependencies / Assumptions — gained a `(see KTD2)` cross-reference so the repo-side check is findable from the assumption it covers.

Everything else is carried verbatim.

### Key Technical Decisions

- KTD1. **The setting is an argument the caller passes, not a property of the board.** `validateLevel` receives a level and a route; provenance is a property of a calendar *day*. The authored placement path knows what kind of board it is holding and says so; the generator path says nothing and gets the strict default. This mirrors `MowValidateLevel`'s `"Perfect"` option exactly (inherits *Perfection becomes a setting, not an assumption*).

- KTD2. **The stored-optimum check changes what it compares instead of switching off.** Today it asks `optimalMoves === optimalLowerBound(level)`. It becomes `optimalMoves === routeLength`, ungated for both kinds of board. For a generated level the two are identical, so nothing changes there. For an authored board it becomes the load-bearing definition: the stated optimum *is* the length of the route the repo ships.

  This is not a weakening. The notebook's `MowFinalizeLevel` sets `OptimalMoves` to `Min[provedBound, moves]`, so a board whose optimality the solver actually proved has `OptimalMoves == Moves`, and a board where the solver timed out has `OptimalMoves < Moves`. The equality check is therefore the repo-side enforcement of the notebook's proven-optimal certificate — but only because KTD4 carries both numbers. With one number the check compares a value to itself and can never fire.

- KTD3. **The options object is optional; the field inside it is not.** `exactOptionalPropertyTypes` is on (`tsconfig.base.json`), so an optional property will not accept an explicitly-passed `undefined` — a trap `services/pipeline/test/authoredCalendar.test.ts` already documents. A second parameter shaped `opts?: { perfect: boolean }` sidesteps it: callers either omit the argument entirely or state the value. Do not add an optional property that callers might spread `undefined` into.

- KTD4. **`AuthoredBoard` carries the solver's proven optimum as its own field** (session-settled: user-directed — chosen over letting `moves` double as the optimum and documenting that the check cannot fire: the plan claims the check works, so the record should let it). Today both authored call sites pass `optimalMoves: board.moves`, which makes KTD2's comparison a tautology — the timed-out-solver shape (`OptimalMoves < Moves`) cannot even be represented, let alone refused. A required `optimalMoves` on `AuthoredBoard`, transcribed from the notebook's `MowFinalizeLevel` output, gives the check two independent numbers and makes it refuse exactly the boards whose optimum was never proven. The cost is one more hand-entered number per board, which U3's extract comparison covers.

- KTD5. **The wrong-optimum signal is a per-date tally, a log line, and an alarm** (session-settled: user-directed — chosen over surfacing it only on the owner page: a beaten optimum means the stored number needs correcting, so it should page rather than wait to be found). The per-date aggregate item already carries `flaggedCount` as an ADD-only attribute, so the tally follows that precedent for the bump — but `flaggedCount` is summed into the window-wide `flaggedResults` and is *not* rendered per date, so the per-date field and column are new. The per-date precedent to copy is `avgOverOptimal`: an aggregate attribute, a field on `OwnerStatsDay`, and a cell in the rendered table. The aggregate bump is best-effort and swallows failures, which is why the log line exists; the alarm is what turns a discoverable signal into a noticed one. The *evidence* is never lost through any of the three, because every result row permanently stores both the player's moves and the optimum they were scored against (inherits *A shorter run is a proof, not a suspicion*).

- KTD6. **Floor what a player sees; leave the operator's number honest.** The player-facing all-player average gets a lower bound of zero on each contribution. The uncapped `deviationSum` does not — a figure dragged below zero is exactly the signal an operator wants. Note it has a second reader beyond the owner page: `services/pipeline/src/recalibrate/run.ts` divides it by the result count as its observed-difficulty signal. Leaving it unfloored is still right, because recalibrate has never run (issue #51) and a negative mean there would mean the same thing it means on the owner page.

- KTD7. **Both numbers on the score line are clamped, not just the deviation** (session-settled: user-directed — chosen over leaving the true stated best beside a clamped deviation: `+0  129 moves · optimal 130` contradicts itself, and a self-consistent line beats a literally-true one). The deviation is floored at zero and the best shown beside it is the lower of the day's stated optimum and the player's own moves, so a 129-move run against a stated 130 reads `+0  129 moves · optimal 129`. The player's real move count is never clamped.

  Clamping two numbers keeps the markup byte-identical, which matters because `apps/web/test/attempt.test.tsx` holds `PRE_CHANGE_RECAP_DOM`, a verbatim HTML string whose docstring forbids regenerating it. That fixture pins an ordinary result (3 moves against an optimal of 2), where both clamps are no-ops — so it stays green without being re-snapshotted. Note the fixture therefore does *not* forbid a conditional branch gated on `moves < optimalMoves`; clamping is chosen on its own merits, not because the fixture compels it.

- KTD8. **The revealed optimal route is left as it is** (session-settled: user-approved — chosen over hiding or redrawing the route: the alternative is showing players something other than the real best route). From 1 November the archive draws 31 October's optimal route. That route re-traverses 14 segments across 9 distinct edges, one of them four times, and passes over 13 tiles more than once — eight is the wasted-*move* count, not a crossing count, and the remaining repeats are second cuts of tall grass.

  How much of that a player sees is less than it sounds. `apps/web/src/board/RoutePath.tsx` draws the optimal route as one polyline through cell centres at zero offset, so a segment retraced along the same edge is painted exactly over itself and reads as a single line; and because consecutive points are adjacent cell centres, the line never geometrically crosses itself at all. A tile re-entered from a different side reads as a junction. So the doubling back is inconspicuous rather than dramatic. No unit implements this decision — the archive's existing rendering is unchanged, and the decision exists to stop a later unit hiding or redrawing the route.

- KTD9. **The 31 October board is transcribed from the verified mockup extract.** `mockups/halloween-board/board.json` already holds the level, the 0-indexed start and fences, and the route — and records an engine replay proving zero illegal steps, full completion, 8 wasted moves and a 122 floor. Its `route.directions` is a 130-character *string* where the corpus uses a `Direction[]`, so transcription splits it. No import path is built.

### High-Level Technical Design

Which checks fire, by kind of board. The three boxed checks are the ones this plan touches; everything above them is unchanged for both kinds.

```mermaid
flowchart TB
  A[validateLevel: level + route] --> B[replay: bounds, rocks, fences, wasted, complete]
  B --> C[route starts on start cell / start tile mowed / no fence on rock]
  C --> D[stored move count equals route length]
  D --> E{perfect?}
  E -->|"true - default, generator path"| F["refuse a wasted step"]
  E -->|"true"| G["refuse moves above grass + 2 x tallGrass"]
  E -->|"false - authored path"| H[both skipped]
  F --> I["stored optimum equals route length - KTD2, both kinds"]
  G --> I
  H --> I
  I --> J["verdict + reported floor"]
```

What happens when a run arrives below the stated optimum. The referee path is unchanged except for the tally and the log; the two clamps are downstream of it.

```mermaid
flowchart TB
  A[submit: directions] --> B[replay proves legal + complete]
  B --> C["record row as played: real moves, day's stated optimum"]
  C --> D{"moves < stated optimum?"}
  D -->|no| E[ordinary result]
  D -->|yes| F["bump per-date below-optimal tally + log the date"]
  F --> G[owner stats shows the date]
  C --> H["all-player average: contribution floored at 0"]
  C --> I["player's deviation: clamped at 0 where displayed"]
```

### Assumptions

- The jack-o'-lantern's 130 is the proven optimum, so `optimalMoves === moves === 130` and KTD2's check passes. If it did not, the board would be refused — which is the intended behaviour, not a bug to work around.
- No authored board reaches the bench. `apps/web/src/bench/fakeBackend.ts` derives `wasted` as `Math.max(0, moves - optimalMoves)`, which conflates waste with deviation and would be wrong for an imperfect board. CONCEPTS.md already forbids an authored board's grid and route reaching a bench artifact, so this stays a latent inconsistency rather than a defect — noted so nobody "fixes" the fake by feeding it a real authored board.

### Sequencing

The declared graph is U1 → U2 → U3 and U4 → U5, with U6 and U7 independent of both chains, and U8 last so the vocabulary describes shipped behaviour rather than intended behaviour. U4, U5 and U6 all edit `services/api/test/score.test.ts`, so they serialize against that file even though their subjects are independent — worth knowing before splitting them across parallel workers.

---

## Implementation Units

### U1. Perfection becomes a setting on `validateLevel`

- **Goal.** `validateLevel` can be asked to judge a hand-painted board without the two complaints that only apply to levels built from their own route, and its stored-optimum check compares against the route rather than the floor.
- **Requirements.** R1, R2, R3, R4, R5. Covers AE1, AE2, AE3, AE6. Implements KTD1, KTD2, KTD3.
- **Dependencies.** None.
- **Files.**
  - `packages/game-core/src/validate.ts` — add the second parameter; gate the wasted-step and above-the-floor complaints; change the stored-optimum comparison; rewrite the module header, which currently states that move counts must "land exactly on the theoretical minimum".
  - `packages/game-core/test/validate.test.ts` — new. There is no dedicated test for `validateLevel` today; its coverage is incidental, inside the pipeline's authored suite and the generator property test. Mode-specific behaviour belongs here.
- **Approach.** The second parameter is `opts?: { perfect: boolean }`, defaulting to strict when absent (KTD3). Only two branches consult it — the wasted-step complaint and the above-the-floor complaint. `replay` still runs unconditionally and still returns `wasted`; the setting changes whether a non-zero `wasted` is an issue, not whether it is computed. The stored-optimum branch compares `optimalMoves` against the resolved route length and gets a new issue string, since the old one names `grass + 2 * tallGrass`. `lowerBound` is already in the return shape and stays there unchanged.

  This unit's check only has teeth because U2 and U3 give it two independent numbers to compare (KTD4). Write it as if the caller could pass an `optimalMoves` that disagrees with the route, because after U2 it can. Also decide, and state in the code, whether an absent `optimalMoves` is still skipped: today the branch is guarded by `optimalMoves !== undefined`, both production callers pass it, and nothing observable turns on the choice — but leaving it implicit hands the next reader a puzzle.
- **Execution note.** Write the two-direction test first. The failure mode this unit is most exposed to is an argument that is accepted and ignored — the same defect `docs/solutions/best-practices/every-argument-needs-a-test-that-fails-when-ignored.md` records in this package, where 500 seeded property tests were orthogonal to a parameter and shipped green.
- **Patterns to follow.** `MowValidateLevel`'s `"Perfect"` option in `Algorithm/Mowkoban 2.0.nb`, including which checks it does and does not gate: the stored-move-count-versus-route check stays ungated there too. The `opts?: { … }` shape mirrors `AuthoredOpts` in `services/pipeline/src/authoredCalendar.ts`.
- **Test scenarios.**
  - Covers AE1. The jack-o'-lantern level and its 130-move route, validated with the setting off: valid, no issues.
  - Covers AE2. The same level and route, validated with the setting omitted: invalid, and the issues name the wasted steps and the count above the minimum. This is the assertion that fails if the argument is ignored in the permissive direction.
  - A perfect generated-shape level validated with the setting off: still valid. The relaxation must not become a licence — it drops two complaints, not the others.
  - Covers AE6. A board whose stored optimum differs from its route length: invalid in both modes, with the new issue string. Run it with the optimum below the route length *and* above it.
  - Covers AE6, KTD2 non-vacuity. A board whose stored optimum equals the floor but not the route length (130-move route, optimum stated as 122): invalid with the setting off. This is the case the old check accepted and the new one must refuse — the notebook's timed-out-solver shape.
  - Covers AE3. The jack-o'-lantern route with one direction changed, validated with the setting off: invalid, naming an illegal move or an unmowed board. Proves the relaxation did not disable the replay.
  - Covers AE3. A route that does not begin on the start cell, with the setting off: invalid.
  - Covers R4. Stored move count disagreeing with the route, with the setting off: invalid. Ungated, as in the notebook.
  - Covers R5. `lowerBound` equals `grass + 2 × tallGrass` on the returned result in both modes, including when the verdict is invalid.
  - A level with an unresolvable solution (neither cells nor directions) with the setting off: still the early refusal.
- **Verification.** `packages/game-core` tests pass, including the existing 500-seed generator property test, which asserts an empty issue list and must stay green because the default is strict. Mutation check: force the setting to be read as `false` unconditionally and confirm the strict-direction test reddens; then force it to `true` and confirm the permissive-direction test reddens. Both directions, per the argument-ignored learning.

### U2. The authored path validates with perfection off, and the generator path proves it did not

- **Goal.** `place-authored` accepts a board whose best route wastes steps, and the generator's banking path still refuses one.
- **Requirements.** R1, R2. Covers AE2. Implements KTD1, KTD4.
- **Dependencies.** U1.
- **Files.**
  - `services/pipeline/src/authoredCalendar.ts` — `boardIsValid` passes the setting and passes `board.optimalMoves` rather than `board.moves`; `authoredItem()` writes the same field onto the day item; reword the `refusedInvalidBoard` message, which currently says a board "does not replay perfectly"; update the `boardIsValid` docstring.
  - `services/pipeline/src/authored/index.ts` — add the required `optimalMoves` field to `AuthoredBoard` (KTD4) and backfill it on `CORRIDOR` and `HOLLOW`, where it equals `moves`. Also two prose fixes: the module header states the no-solver restriction as an invariant, and the `moves` field docstring claims it "equals grass + 2 * tallGrass by construction" — false for an imperfect board. `MAX_AUTHORED_DIMENSION`'s own derivation is about per-tile legibility and does *not* lean on the restriction; leave it alone.
  - `services/pipeline/test/authored.test.ts` — the corpus-wide assertions here break; see Approach.
  - `services/pipeline/test/authoredCalendar.test.ts` — placement-level coverage of the relaxed path and the unchanged refusals.
- **Approach.** `boardIsValid` passes `optimalMoves: board.moves` today, which makes KTD2's comparison a tautology. Switch both it and `authoredItem()` to the board's own `optimalMoves` field, so the stated optimum a player is scored against is the number the solver proved and the validator can actually disagree with the route. The generator call site in `services/pipeline/src/generate.ts` is *not* touched: it keeps the strict default, and the point of leaving it alone is that a generator regression stays detectable.

  Three existing assertions in `authored.test.ts` rest on the retired invariant and must be re-aimed rather than deleted: every corpus board's issue list being empty, every corpus board's `moves` equalling `optimalLowerBound(level)`, and the single-tile mutation guard that currently proves a defect only because the floor moved. Keep the wasted-step negative case and add its permissive counterpart, so both directions of the setting are pinned at this call site too.

  The `placeholder`, `isLocked` and pre-release-margin refusals are carve-outs that predate this change and must keep refusing for their own reasons — a widened rule silently inheriting an existing carve-out is the third failure shape in `docs/solutions/best-practices/removing-a-restriction-revives-the-branches-it-hid.md`.
- **Patterns to follow.** The refusal-outcome union and `done(...)` shape already in `runAuthoredCalendar`. `AuthoredOutcome` is a closed union, so reuse `refusedInvalidBoard` rather than adding a member.
- **Test scenarios.**
  - Covers AE1 at the placement level. A board with a wasting best route places successfully on a free future date.
  - Covers AE2. The same board offered to the generator's validation path is refused, with the wasted-step issue in the report. The assertion that fails if the authored setting leaked to the generator.
  - A board whose route is illegal is still refused as an invalid board, with the reworded message.
  - A board whose stored optimum differs from its route length is refused.
  - `placeholder: true` boards are still refused, on the placeholder ground and not the validity ground — assert the outcome, not just that it failed.
  - A date inside the pre-release margin is still refused with `refusedLocked`. (`isLocked` *is* the margin check — one ground, not two.)
  - A date carrying no day item is still refused with `refusedNoDayItem`, asserted on that ground rather than on validity. That carve-out exists to stop an authored board creating a maintenance island, and it was written when only perfect boards could reach it.
  - A board whose carried `optimalMoves` is below its route length is refused at the placement call site — the unproven-solver shape, now representable and now caught.
  - Withdraw still works on a date the relaxed path placed.
  - Every board in `AUTHORED_BOARDS` validates under the setting the placement path actually uses — rewritten from the current unconditional empty-issues assertion so it stays a real guard rather than becoming permanently true.
  - Every board whose replay reports `wasted === 0` *also* validates strictly. Without this, no corpus board is checked strictly any more: `CORRIDOR` is perfect today, and a wasteful typo in its hand-written route would silently redefine its optimum upward rather than failing.
- **Verification.** `services/pipeline` tests pass. Mutation check: flip the setting at the `boardIsValid` call site and confirm the imperfect-board placement test reddens; remove the generator-path refusal assertion's fixture imperfection and confirm that test reddens.

### U3. The jack-o'-lantern enters the corpus and takes 31 October

- **Goal.** 2026-10-31 serves the drawn pumpkin instead of the `HOLLOW` placeholder.
- **Requirements.** R6. Covers AE1. Implements KTD9.
- **Dependencies.** U1, U2.
- **Files.**
  - `services/pipeline/src/authored/index.ts` — add the board; retire `HOLLOW` or move it off 2026-10-31.
  - `services/pipeline/test/authored.test.ts` — the new board joins the corpus-wide assertions.
  - `services/pipeline/test/authoredCalendar.test.ts` — the placement of the new board on 2026-10-31: the outcome, and the written `provenance` and `authoredName`.
  - `services/pipeline/test/authored-survives-maintenance.test.ts` — the new board must survive calendar maintenance like any authored day.
- **Approach.** Transcribe from `mockups/halloween-board/board.json`: 12×12 grid, start at row 0 column 0, two fences, and the 130-character direction string split into a `Direction[]` (the extract stores it as a string, the corpus wants an array). The existing corpus builds routes with a local `run(dir, n)` helper so long runs are not hand-typed; a 130-move route with no long runs is better transcribed as the split string with the source recorded in a comment, since a hand-grouped version is a second place for the route to be wrong. `moves` is 130, and `optimalMoves` is also 130 — the notebook's proven figure, carried as its own field (KTD4).

  `HOLLOW` is a placeholder that exists to hold the date. Decide between deleting it and moving it to a far-future date; deleting is cleaner, but `CORRIDOR` shows the corpus is content to carry a placeholder, and keeping one exercises the placeholder refusal that U2 must not break. Prefer moving `HOLLOW` to a free future date so that refusal keeps a live fixture.
- **Execution note.** An off-by-one in this transcription silently mis-scores an entire day, and the replay is the only thing that would catch it. Assert the engine facts from the extract — zero illegal steps, complete, 8 wasted, 122 floor, 130 moves — as literal expected values, not as values read back from the board being tested.
- **Patterns to follow.** `CORRIDOR` and `HOLLOW` in the same file for field shape, naming (`name` is a stable id, never the date) and the one-line `subject`.
- **Test scenarios.**
  - The corpus board's grid, size, start, fences and directions are deep-equal to `mockups/halloween-board/board.json` (with the extract's direction string split into an array). This is the assertion that catches the error class the literals cannot: mirroring or rotating the grid *and* the route together preserves 130 moves, 8 wasted, a 122 floor, zero illegal steps and full completion — and puts the grin above the eyes.
  - Covers AE1. The new board validates under the authored setting with no issues.
  - Its replay reports exactly 8 wasted moves, completes the board, and has zero illegal steps — as literals.
  - Its carried `optimalMoves` is 130, asserted as a literal against the notebook's figure.
  - `optimalLowerBound` on its level is 122 and its `moves` is 130, asserted as literals. This is the pin that the board really is imperfect, so the unit cannot pass by accident on a board that happens to be perfect.
  - `moves` equals the transcribed route's length, and the route's length is 130.
  - Exactly one board in the corpus claims 2026-10-31, and it is not a placeholder.
  - Placing it on 2026-10-31 succeeds and writes `provenance: 'authored'` with its `authoredName`.
  - It survives a calendar reassignment and a refresh, like any authored day.
- **Verification.** `services/pipeline` tests pass. Mutation check: change one direction in the transcribed route and confirm the replay assertions redden; change the stated `moves` to 122 and confirm the optimum check reddens.

### U4. A run below the stated optimum is recorded as played, and pinned that way

- **Goal.** The referee's existing behaviour — record the real move count, never reject, never clamp — is protected by a test instead of holding by accident.
- **Requirements.** R10. Contributes to AE7.
- **Dependencies.** None.
- **Files.**
  - `services/api/test/score.test.ts` — new cases only.
- **Approach.** No production change. The referee copies the day's stated optimum onto the result row and never compares it to the player's moves, so a below-optimum run is already recorded as played. That is correct and must not drift: nothing states it, and a future reader adding a plausibility guard beside the existing `flagged` computation would have no reason to know it matters. Pin it with a day whose stated optimum exceeds what its route actually needs, so a submitted run legitimately finishes below the stated number.
- **Execution note.** Build the fixture so the run is genuinely legal and complete against a day item whose `optimalMoves` is inflated. A fixture that cannot produce a below-optimum run makes every assertion here vacuously true.
- **Patterns to follow.** The existing submit tests in `services/api/test/score.test.ts` and the fakes in `services/api/test/fakes/`.
- **Test scenarios.**
  - A legal, complete run of 129 moves against a day stating 130: the submit succeeds rather than returning an error status.
  - The stored row carries `moves: 129` — the real count, not clamped to 130 and not rejected.
  - The stored row carries `optimalMoves: 130` — the day's stated number, unaltered by the run that beat it.
  - Vacuity pin: the same fixture with the day stating 129 records `moves: 129` too, proving the first assertion is about the recorded value and not about the fixture failing to submit.
  - The run is still subject to the ordinary illegal-route and incomplete-route refusals.
- **Verification.** `services/api` tests pass. Mutation check: add a `Math.max(day.optimalMoves, outcome.moves)` clamp where the row is built and confirm the recorded-moves assertion reddens.

### U5. The wrong optimum reaches the operator

- **Goal.** A date whose stated optimum a player has beaten is visible on the owner stats page, and leaves a log line when it happens.
- **Requirements.** R11, R14. Contributes to AE7. Implements KTD5.
- **Dependencies.** U4.
- **Files.**
  - `services/api/src/score/routes.ts` — one ADD-only attribute in the per-date aggregate bump, contributed as a value on the single unconditional expression rather than behind a branch; one log line where the row is recorded.
  - `services/api/src/lib/log.ts` — add `date` to `ALLOWED_FIELDS`. Without this the log line silently emits nothing useful.
  - `packages/api-contract/src/counters.ts` — a required numeric field on `OwnerStatsDay`, reading 0 when a date has none.
  - `services/api/src/counters/routes.ts` — read the attribute and render a cell.
  - `infra/lib/jobs-stack.ts` — a metric filter on the new log term, wired to an alarm through the existing notify helper.
  - `docs/runbook.md` — a review step for the alarm, and the new event added to §6's log-hygiene must-be-absent list.
  - `services/api/test/score.test.ts` — the tally is bumped and the line is emitted.
  - `services/api/test/counters.test.ts` — the field and the cell.
- **Approach.** Three mechanisms, each doing a different job. The **tally** is one more ADD-only attribute on the per-date aggregate item, bumped from the same place `flaggedCount` is. The **log line** makes the event durable at the moment it happens, because the aggregate bump is explicitly best-effort and swallows its failures. The **alarm** is what turns discoverable into noticed: a beaten optimum means the stored number is wrong and every later player that day is scored against it, so it should page rather than wait for someone to open a page (R14).

  Two corrections to make while implementing. First, `flaggedCount` is *not* the per-date rendering precedent — it is summed into the window-wide `flaggedResults` and `OwnerStatsDay` carries no flagged field at all. The per-date precedent is `avgOverOptimal`: aggregate attribute, `OwnerStatsDay` field, table cell. Copy that shape and keep `flaggedCount` only as the precedent for the ADD-only bump. Second, `bumpAggregate` documents an invariant — one expression on every path, with terms contributing a value of zero rather than being skipped by a branch. Honour it: the tally contributes 1 when the run is below the stated optimum and 0 otherwise. A `ConditionExpression` would abort the whole aggregate update for every ordinary run.

  The log line carries the date and nothing identifying. This needs care: the adjacent `score-recorded` line already emits an identity hash, and the allowlist's own comment says the route-recovery fields are safe *because* they are never a date next to an identity hash. So allowlist `date`, and do not add an identity field at this call site.

  On the Owner grant: the new field is a per-date count, no identity and no individual move count. Worth noting the argument has to be made over the whole row rather than the field alone — `OwnerStatsDay` already carries `avgOverOptimal`, which on a date with one play *is* that player's exact deviation. This plan does not change that, but the next field added here should be judged the same way.
- **Patterns to follow.** `avgOverOptimal` end to end for the per-date field and cell; `flaggedCount` for the ADD-only bump only. `RouteUploadFilter` / `RouteUploadVolumeAlarm` in `infra/lib/jobs-stack.ts` for the metric-filter-to-alarm shape, including `treatMissingData: NOT_BREACHING`. The owner-gating pattern in `docs/solutions/design-patterns/owner-access-sub-allowlist-self-service-grant.md`.
- **Test scenarios.**
  - A below-optimum run bumps the date's below-optimal tally by one.
  - An ordinary run does not bump it, and an exactly-optimal run does not either — the boundary is strict inequality.
  - Two below-optimum runs on the same date by different identities bump it to two.
  - The owner stats response carries the count on the right date, and 0 on a date with none.
  - The rendered owner page shows the cell, and a date with a non-zero count is distinguishable from one without.
  - The count is correct on a date with exactly one play, which is the shape the Owner-grant argument turns on.
  - A non-owner session is refused the endpoint, unchanged.
  - The aggregate bump failing does not fail the submit — the existing best-effort behaviour still holds with the new attribute present.
  - An ordinary run still bumps the aggregate: the tally contributes 0 rather than the update being skipped. This is the assertion that fails if the tally is implemented as a branch or a condition expression.
  - The log line is emitted for a below-optimum run, carries the date, and is absent for an ordinary one. Assert the date actually survives the allowlist — an unlisted field is dropped silently, so a test that only checks the event name would pass over an empty line.
  - The log line carries no identity field.
- **Verification.** `services/api` tests pass, and `infra`'s synth snapshot is updated for the new filter and alarm. Mutation check: change the tally's value expression from `<` to `<=` and confirm the exactly-optimal boundary test reddens; remove `date` from the allowlist and confirm the log-line test reddens.

### U6. No player-facing score reads as better than the best beside it

- **Goal.** A player who beats the stated optimum reads a self-consistent line — `+0  129 moves · optimal 129` — and the all-player average is not dragged below zero by their run.
- **Requirements.** R12. Contributes to AE7. Implements KTD6, KTD7.
- **Dependencies.** None.
- **Files.**
  - `services/api/src/score/routes.ts` — lower-bound the on-time deviation contribution that feeds the all-player average. Leave the operator-facing deviation sum honest (KTD6).
  - `apps/web/src/attempt/AttemptFlow.tsx` — the result summary's score line, and the replay overlay's over-optimal line.
  - `apps/web/src/attempt/share.ts` — the share card's over-optimal figure.
  - `apps/web/src/archive/ArchiveView.tsx` — the per-row figure.
  - `services/api/test/score.test.ts`, `services/api/test/stats.test.ts`, `apps/web/test/attempt.test.tsx`, `apps/web/test/archive.test.tsx`.
- **Approach.** Four client sites render the deviation with a hard-coded leading `+`, so a negative renders as `+-1`. Clamp **both** numbers at each display site (KTD7): the deviation floored at zero, and the best shown beside it lowered to the player's own move count when their run beat it. Clamp rather than branch — the recap DOM fixture in `apps/web/test/attempt.test.tsx` is a verbatim markup string whose docstring forbids regenerating it, and two clamps that are no-ops on an ordinary result leave that markup byte-identical.

  One site needs its **branch condition** changed too, not just its numbers. The replay overlay tests `count() === props.optimalMoves` to decide between the matched-optimum message and the over-optimal line, so a practice run that *beats* the stated optimum falls to the else-branch and would render a clamped `+0 over optimal` beneath a lower move count. Change it to `<=`. This surface matters more than the scored one: replay allows undo and restart, so it is where a player hunting a shorter route would actually find one.

  On the server, the on-time deviation sum is already capped above at a maximum counted deviation and needs the matching floor below. The stats endpoint's deviation is already floored at zero, so the player-facing stats view needs no change — confirm that rather than assume it. `deviationSum` is deliberately left unfloored (KTD6).

  Prefer one shared clamp helper the client sites call over independent `Math.max` calls, so the relationship is structural rather than several places that must agree — `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md` is explicit that collapsing a hand-maintained agreement into a single read is better than testing it repeatedly. `apps/web/src/attempt/share.ts` is the natural home: it is already on this unit's file list and already exports a cross-feature helper that the leaderboard imports.
- **Test scenarios.**
  - A result of 129 moves against a stated 130 renders `+0  129 moves · optimal 129` on the result screen — both numbers clamped, and the real move count untouched. The recap DOM fixture still matches byte-for-byte for the ordinary case it pins.
  - The same result renders its clamped pair on the archive row and in the share card text.
  - A 129-move practice run against a stated 130 renders the matched-optimum message in the replay overlay, not a clamped over-optimal line. This is the branch-condition assertion; a clamp alone leaves it failing.
  - A practice run of 131 against 130 still renders the over-optimal line. The pin that `<=` did not become `<= anything`.
  - An ordinary result of 131 against 130 still renders `+1  131 moves · optimal 130` everywhere. The non-vacuity pin: without it, clamps that returned zero and the player's own moves unconditionally would pass every assertion above.
  - The all-player average over a date containing one below-optimum run and two ordinary ones equals the average with the below-optimum run's contribution treated as zero, not as a negative.
  - The all-player average's existing upper cap still applies — the floor did not replace it.
  - The owner page's mean over-optimal for that date is *not* floored, and can read below zero.
  - The player-facing stats view's average over optimal is unaffected, because its server-side source already floors at zero.
- **Verification.** `services/api` and `apps/web` tests pass, and `pnpm --filter @mowkoban/web e2e` across all three configs. Mutation check: remove the floor from the on-time contribution and confirm the all-player average test reddens; remove one client clamp and confirm that surface's test reddens.

### U7. "Perfect" leaves the product

- **Goal.** Nothing a player reads claims a run was perfect, and a matched optimum reads the same on every board.
- **Requirements.** R7, R8, R9. Covers AE4, AE5.
- **Dependencies.** None.
- **Files.**
  - `apps/web/src/attempt/AttemptFlow.tsx` — the replay overlay's completion message.
  - `apps/web/test/attempt.test.tsx` — the assertion over that message.
  - `apps/web/test/archive.test.tsx` — the assertion that the archive row renders no wasted-step figure.
- **Approach.** Exactly one user-visible string in the app says "perfect": the tinker-replay overlay's `'Optimal route. Perfect mow! 🏆'`, shown when a practice run's move count equals the optimum. Replace the perfection claim and keep the rest — `'Optimal route. 🏆'` says the true thing, matches the tutorial's existing `That's the optimal route. 🏆`, and keeps the settled vocabulary ("optimal", never "par"). The two other matches in the source are code comments and ship nothing.

  The scored result screen needs no wording change at all: it has no matched-optimum branch, no trophy and no celebration — a player who matches the optimum sees a bare `+0`. R7's "same treatment on every board" is therefore satisfied by there being nothing conditional to preserve, and R8 holds because no surface mentions waste. That is worth a test rather than a shrug, since a future change could easily add a conditional celebration that reads as a claim about the board.
- **Execution note.** Verify the word is gone from the built bundle, not from a source grep. `docs/solutions/best-practices/user-facing-copy-is-a-tested-contract.md` records 27 source files still matching a term that had been fully removed from the product.
- **Patterns to follow.** The tutorial's completion wording in `apps/web/src/tutorial/TutorialView.tsx`, which already uses "optimal" and the same trophy.
- **Test scenarios.**
  - Covers AE4. The replay overlay's matched-optimum message no longer contains "perfect", case-insensitive, and still names the optimal route.
  - Covers AE4, AE5. The scored result screen's score line for a matched optimum on an imperfect board is identical to the same line on a perfect board, given the same moves and optimum. Assert the rendered text, not the component's internals.
  - No player-facing surface renders the `wasted` field, which is on the wire in two responses. Assert its absence from the result screen and the archive row, so an imperfect board's eight wasted steps cannot surface as a number.
  - The over-optimal branch of the replay overlay is unchanged for a non-matching run.
  - The built bundle contains no case-insensitive match for "perfect mow".
- **Verification.** `apps/web` tests and the three e2e configs pass. Grep the built bundle for the retired wording and expect zero matches. Mutation check: restore the old string and confirm the copy assertion reddens.

### U8. The vocabulary stops asserting the retired restriction

- **Goal.** `CONCEPTS.md` and the module headers describe what the code now does.
- **Requirements.** R13.
- **Dependencies.** U1, U2, U3. The glossary entries this unit edits describe placement rules only, so it does not wait on the player-facing or operator work.
- **Files.**
  - `CONCEPTS.md` — the `Optimal` entry ("guaranteed by construction at generation time — never estimated") and the `Authored board` entry, which states the removed restriction outright: "only a silhouette admitting a route that mows every grass tile once and every tall-grass tile twice with no re-crossing is placeable".
  - `mockups/halloween-board/README.md` — its "The blocker this render surfaced" section records the refusal as open and says the calendar entry stays the placeholder until #61 lands.
- **Approach.** `Optimal` becomes the known-minimal move count, guaranteed by construction for a generated level and carried from a proven external solve for a hand-authored one — and the repo's check that the two agree is the stated optimum equalling the shipped route's length. `Authored board` keeps the first half (the board and its route are supplied together, because nothing in the project can solve a board) and loses the re-crossing restriction. Add nothing about how a wrong optimum is detected: the glossary names domain concepts, not mechanisms.

  The mockup README is a dated design artifact and its finding about the two themes stands; only the blocker section needs to say the refusal was lifted and the board placed.
- **Test scenarios.** Test expectation: none — documentation only, no behavioural change. The behaviour these entries describe is covered by U1 through U7.
- **Verification.** `pnpm lint` passes. Read both changed `CONCEPTS.md` entries against the shipped behaviour of U1–U3 and confirm no sentence asserts a restriction the code no longer enforces.

---

## Risks & Operational Notes

- **Place the board on or before 2026-10-24 — this is the plan's only date-sensitive step.** The publish horizon is seven days counted from today inclusive, so 31 October first falls inside it on 2026-10-25. Placement still works afterwards: `reconcileObject` re-uploads the puzzle object whenever one already exists, keyed deliberately on the object existing rather than on the publish stamp. But issue #57 is open — replacing a published board does not invalidate the edge cache for its puzzle key — so a late placement risks the edge serving the placeholder payload until the cached object expires, on the one day of the year it must not. Placing before the date enters the horizon avoids the question rather than managing it.

- **U1, U2, U3 and U8 are the placement-critical set; U4, U5 and U6 are not.** The placement deadline gates the validator change, the authored path, the board itself, and the vocabulary that describes them — plus U7, whose one-string change is what keeps "Perfect mow!" off a board with no perfect mow. U4 through U6 handle a run below the stated optimum, which for *this* board cannot happen: its 130 is the notebook's proven optimum, carried and checked (KTD4). They are defence for the next authored board. If any of U4–U6 is unfinished by 2026-10-20, land the placement-critical set as its own PR and let the rest follow, rather than putting the date behind work that cannot affect it.

- **`place-authored` has no `--dry-run` (issue #56), so the live run on 31 October is the only run.** Rehearse against the pipeline test fakes, then place the board on a free future date and withdraw it, before touching 2026-10-31. The read-only-pass-before-live-run discipline the calendar rewrites follow has no equivalent here yet.

- **The relaxation widens what the authored path accepts, and every carve-out on that path predates it.** `placeholder`, the lock inside the pre-release margin, and the no-day-item refusal were each written when only perfect boards could reach them. U2 asserts each still refuses on its own ground rather than trusting that it does — a pre-existing carve-out silently inheriting a widened rule is the failure shape `docs/solutions/best-practices/removing-a-restriction-revives-the-branches-it-hid.md` names.

- **Between U1 and U8 the glossary describes behaviour the code no longer has.** U8 lands last within its own group so it describes what shipped, which means a reader mid-sequence finds `CONCEPTS.md` asserting the retired restriction. Acceptable within one change; it is not acceptable to land U1–U3 without U8, which is why U8 sits inside the placement-critical set above rather than after everything.

- **A board shipped with a beatable optimum stays mis-scored for its early finishers.** Scope Boundaries rule out rescoring a recorded result, so the alarm and tally shorten the window rather than repair it. That is the accepted trade, and it is the reason KTD4 carries the proven number rather than inferring it.

- **The board is a picture only under the Halloween theme,** and 31 October applies that theme to everyone. A player who switches to the default look on the day, or replays the date from the Archive in December under their own theme, sees an ordinary lawn with scattered rocks. This is a property of the art, documented in `mockups/halloween-board/README.md`, and this plan does not change it.

---

## Verification Contract

The four gates, run as written from the repo root. A fan-out or a filtered subset is not the gate.

| Gate | Command | Applies to |
|---|---|---|
| Types | `pnpm typecheck` | every unit; `exactOptionalPropertyTypes` makes U1's options shape a real risk |
| Lint | `pnpm lint` | every unit |
| Unit and integration | `pnpm test` | U1–U7; U8 has no behavioural coverage |
| Browser | `pnpm --filter @mowkoban/web e2e` | U6, U7 — runs three configs, not one |
| Infra synth | covered by `pnpm test` | U5 — the metric filter and alarm change the synth snapshot |

Additional proofs this plan owes:

- **Mutation check per unit.** Each of U1–U7 names its own; U8 is documentation-only and has none. Run each once, at the granularity a real regression occurs at, in a tree nobody else is writing to. A guard nobody has tried to break is assumed vacuous.
- **Non-vacuity pins.** U1's permissive-direction case, U3's 130-versus-122 literals, U4's equal-optimum fixture, U5's exactly-optimal boundary, and U6's ordinary `+1` case each exist so a change that satisfies the requirement trivially cannot pass. Do not drop them as redundant.
- **Built-bundle check for U7.** Grep the built web bundle, not the source, for the retired wording.
- **The recap DOM fixture stays byte-identical.** `PRE_CHANGE_RECAP_DOM` in `apps/web/test/attempt.test.tsx` is a designed tripwire whose docstring forbids regenerating it from new code. If U6 reddens it, the clamp was implemented as a markup change and should be reworked, not re-snapshotted.
- **The generator path is unchanged, and proven so.** The 500-seed property test in `packages/game-core/test/generate.property.test.ts` asserts an empty issue list; it must pass without modification.

---

## Definition of Done

Global:

- All four gates green, run as written.
- Every U1–U7 mutation check has been run and reddened the intended guard.
- `place-authored` places the jack-o'-lantern on 2026-10-31 and the date no longer holds a placeholder.
- No player-facing surface says "perfect", and none renders a negative deviation or a wasted-step count.
- The below-optimal signal appears on the owner stats page for a date that has one, emits a log line carrying the date and no identity, raises an alarm, and appears nowhere a player can read.
- `CONCEPTS.md` asserts no restriction the code no longer enforces.
- No dead ends left in the diff: no abandoned options-shape experiments, no commented-out old checks, no regenerated fixtures standing in for the tripwire they replaced.

Per unit:

| Unit | Done when |
|---|---|
| U1 | Both directions of the setting are pinned by tests that fail if the argument is ignored, and the stored-optimum check refuses a route-length mismatch in both modes |
| U2 | An imperfect board places, the generator path still refuses one, a board whose carried optimum is below its route length is refused, and the placeholder, lock and no-day-item refusals still fire on their own grounds |
| U3 | 2026-10-31 serves the pumpkin, its grid and route are deep-equal to the committed extract, its imperfection and its carried 130 are asserted as literals, and it survives calendar maintenance |
| U4 | A 129-move run against a stated 130 records as 129 with the day's optimum unaltered, with a vacuity pin proving the fixture can submit |
| U5 | The owner page shows the affected date, the log line names it and survives the allowlist, the alarm fires on one occurrence, and a failed tally does not fail the submit |
| U6 | A below-optimum run reads `+0` beside its own move count at every player-facing site, a below-optimum practice run takes the matched-optimum branch, an ordinary run still reads `+1`, and the all-player average floors the contribution while `deviationSum` does not |
| U7 | The built bundle has no match for the retired wording, and a matched optimum renders identically on a perfect and an imperfect board |
| U8 | Both changed glossary entries describe shipped behaviour, and the mockup README's blocker section records the refusal as lifted and the board placed |
