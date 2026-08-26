---
title: Archived Board Review Fixes - Plan
type: fix
date: 2026-08-25
topic: archived-board-review-fixes
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-plan-bootstrap
execution: code
---

# Archived Board Review Fixes - Plan

## Goal Capsule

- **Objective:** Clear the three code findings and one weakened-guard finding that survived validation on PR #41, on the same branch, before it merges.
- **Product authority:** The `/ce-code-review` run on PR #41 (8 reviewers, 8 findings merged, 3 validated). Findings #2, #7, #3 and the two testing gaps behind item 5 of its actionable list.
- **Open blockers:** None. Finding #4 (lateness disclosure on unplayed archived dates) is a product decision left to the owner and is explicitly out of scope — see Scope Boundaries.

---

## Product Contract

### Summary

Five changes on the open PR. The reveal state gets sampled once for a finished view so a board on screen can no longer change under the player. The own-route write stops being skipped when the flow disposes mid-retry. The direction alphabet stops being spelled twice in one file. Two guards that cannot currently fail are made falsifiable. And PR #41's description is corrected where it makes a claim that is not true.

### Problem Frame

PR #41 shipped green: 697 tests, both Playwright configs, typecheck and lint clean, and four mutation checks proving the new guards could go red. An eight-reviewer pass then found four things that passing tests could not.

Two are real defects. `revealed()` is re-derived on every clock tick, and `TodayView` schedules its rollover a full second later, so for up to a second at the release instant a finished daily recap repaints as an unmowed lawn with route toggles before being swapped out — at midnight Central, which is exactly when players sit on their result waiting for the next puzzle. Separately, `trySubmit` returns on `disposed` before `recorded()` runs, so the new route write is skipped whenever the component unmounts between request and response.

The third is duplication introduced by this PR: `storage.ts` now spells `['U','D','L','R']` twice, thirty lines apart.

The fourth is the uncomfortable one. Two guards this PR added cannot fail. The KTD3 test snapshots the tiles after `findByTestId` has already let the solution fetch land, so its "before" is not before anything. And the all-player label's population commitment was deleted rather than loosened, leaving a code comment where a test used to be — the exact move `docs/solutions/best-practices/user-facing-copy-is-a-tested-contract.md` was written to prevent, on a label that doc records as having been wrong twice.

### Requirements

**The reveal instant**

- R1. A finished board that is already on screen never changes its tiles.
- R2. An archived result still shows the original lawn from its first paint, and a daily recap still shows the mowed lawn.
- R9. A finished board on screen never gains route lines or route controls it did not open with.

**The durable write**

- R3. A run the server records stores its own route, including when the component disposes before the response arrives.
- R4. A run the server does not record still stores nothing.
- R10. A stored own route is never left beside a resumable attempt record for the same date.

**Code hygiene**

- R5. The direction alphabet is spelled once in `apps/web/src/attempt/storage.ts`.

**Guards that can fail**

- R6. The test covering the reveal gate fails if the lawn is gated on the fetch instead of the sampled reveal state.
- R7. A test fails if the all-player label reintroduces a population claim.
- R8. A test fails if the all-player label's wording changes.

**Honest description**

- R11. PR #41's description makes no claim about lateness disclosure that the code does not support.

### Acceptance Examples

- AE1. **Covers R1, R2.** Given a daily recap on screen when the successor's release instant passes, the tiles do not change before the view is swapped. Given an archived result opened fresh, the first paint is the original lawn.
- AE2. **Covers R3.** Given a submission that succeeds after the component has disposed, the route for that date is present in storage afterwards.
- AE3. **Covers R4.** Given a submission rejected as `already-played` after disposal, no route is stored.
- AE4. **Covers R6.** Given the lawn gated on `solution()` instead of the sampled reveal state, the KTD3 test fails.
- AE5. **Covers R7.** Given the label changed to "Everyone's average above optimal", a test fails.
- AE6. **Covers R9.** Given a daily recap on screen when the release instant passes, no route line and no route controls appear.
- AE7. **Covers R10.** Given a submission that succeeds after disposal, no attempt record remains for that date.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Sample the reveal state once for the whole finished view, not just its lawn.** The frontend-races reviewer proposed driving `TodayView.recheck()` from the same tick source as `revealed()`. That fixes the symptom by making two independent schedulers agree, which is a standing coordination requirement anyone can later break. Sampling makes a mounted finished view *incapable* of changing regardless of what the timers do.

  The sample governs the tiles, the route-controls block, and the `ownRoute` memo together. Latching only the lawn would trade one visible inconsistency for a worse one: both overlay flags default on (`apps/web/src/board/overlays.ts`), so at the reveal instant the controls would appear and immediately paint route lines across a board the latch had just frozen as mowed — the featureless-board state R5/KTD4 of the previous plan exists to remove, and the mirror image of the failure `overlays.ts` calls "strictly worse than what it replaced". R1 would pass while the Problem Frame's actual complaint, "repaints as an unmowed lawn with route toggles", stayed half-addressed.
- KTD2. **Hoist the route write and `clearAttempt` together; leave `storeAnonId` behind the guard.** The reliability reviewer proposed running all three unconditionally on a recorded outcome. `storeAnonId` is genuinely pre-existing, untested at disposal, and nothing in this PR depends on it — widening to it turns a fix-up into a change nobody reviewed.

  `clearAttempt` is different, and moving only the route write would create a state this codebase has never produced: a stored route beside a resumable attempt record for the same date. The two were previously one statement block. If a later mount's `fetchResult` misses, `load()` falls through to `loadAttempt`, resumes a date that already has a recorded result, and a finishing replay overwrites `FinalPose` — so the recap would draw the old run's route under the new run's mower. Restoring the original coupling is the narrowest repair.
- KTD3. **Restore the population commitment as a negative assertion, not by reinstating `/everyone/i`.** The label wording is settled — the owner chose "Average above optimal" over two alternatives with the tradeoff stated *(session-settled: user-directed — chosen over "Everyone on time: average above optimal": the goal was to change wording, not behaviour)*. Re-pinning `/everyone/i` would reverse that decision. A negative guard (`not.toMatch(/everyone|all players|who played/i)`) passes against the settled copy today and still fails the day someone reintroduces the false population claim the original assertion existed to catch. That is loosening along the incidental axis, which is what the corpus doc prescribes.
- KTD4. **The deferred response earns its keep on the second half of the reveal test only.** No assertion ordering creates a window with the route in flight — `findByTestId` already yields to the microtask queue. But the AE4 mutation guard needs no window at all: `stubFetch` already 404s `/solution` when `solutionResponse` is null, which pins `solution()` at null for the test's lifetime, so a lawn re-gated on `solution()` stays mowed permanently and the assertion goes red on its own. The held fetch buys only the *tiles-unchanged-once-the-route-arrives* half, and confining it there keeps AE4's guard free of release-ordering flake.

### Assumptions

Recorded rather than confirmed, because this run skipped the scoping gate.

- "Stage the fixes" means the mechanical set the review put in its actionable list — items 1, 2, 3 and 5 — and not finding #4, which the review flagged as the owner's decision and which was not picked up.
- These land as further commits on `feat/readable-archived-result-board` and ride PR #41, rather than opening a second branch.
- Sampling the reveal state (KTD1) makes the `CONCEPTS.md` Recap entry's **final** sentence true and its **third** sentence false. The third currently reads "Once revealed it is the lawn as the puzzle originally set it" — after this change a daily recap held past its own reveal instant is a revealed date still showing a mowed board, which is exactly the case U1 creates. U1 rewrites both sentences; an earlier draft of this plan claimed only the final sentence needed touching, which checked the sentence the change helps and not the one it contradicts.

---

## Implementation Units

### U1. Sample the reveal state once for the finished view

- **Goal:** A finished view holds one consistent reveal state for its whole life — tiles, controls and overlays together.
- **Requirements:** R1, R2, R9. Covers AE1, AE6.
- **Dependencies:** none.
- **Files:**
  - `apps/web/src/attempt/AttemptFlow.tsx` — a sampled reveal accessor, used by `finishedBoard()`, the `route-controls` block, and the `ownRoute` memo.
  - `CONCEPTS.md` — the Recap entry's third and final sentences.
  - `apps/web/test/attempt.test.tsx`.
- **Approach:** Sample `revealed()` on first evaluation for the finished view and use the sampled value everywhere the finished view branches on reveal. Directionally: a `let` initialised once (`lawnRevealed ??= revealed()`). The operator matters and is worth a comment — `??=` preserves a sampled `false`, whereas `||=` or a truthiness check would re-evaluate on every daily mount and silently defeat the fix. Every archived mount samples true (the archive never lists an unrevealed date) and every daily mount samples false (`TodayView` keys the flow on the date), so both normal cases are unchanged.

  In `CONCEPTS.md`, rewrite the third sentence so it describes a decision made at first paint rather than a live dependency, and rewrite the final sentence so it names first-paint sampling as the mechanism rather than the reveal instant.
- **Patterns to follow:** the existing lazily-initialised non-reactive locals in this component (`solutionRequested`, `puzzleRetried`) — same shape, same reason.
- **Test scenarios:**
  - Covers AE1. A daily recap mounted before the reveal instant keeps mowed tiles after the clock advances past it.
  - Covers AE6. That same recap renders no `.board__path` and no `route-controls` after the clock advances.
  - Covers AE1. An archived result opened fresh renders original-lawn tiles on first paint, with its controls and both overlays present.
  - The mower keeps its stored pose across the same clock advance.
  - Replacing `??=` with `||=` turns the daily-recap scenario red.
- **Verification:** The daily-recap scenarios fail against the branch's current behaviour and pass after; every existing archive annotation test stays green untouched.

### U2. Keep the route write when the flow disposes mid-retry

- **Goal:** A recorded run stores its route even if nobody is watching by the time the server answers, and never leaves a resumable attempt beside it.
- **Requirements:** R3, R4, R10. Covers AE2, AE3, AE7.
- **Dependencies:** none.
- **Files:**
  - `apps/web/src/attempt/AttemptFlow.tsx` — `trySubmit`'s recorded branch and `recorded()`.
  - `apps/web/test/attempt.test.tsx`.
- **Approach:** On a recorded outcome, run `saveOwnRoute` and `clearAttempt` before the `disposed` guard, and remove both from `recorded()` so neither runs twice. Per KTD2, `storeAnonId` stays where it is. `recorded()` has exactly one call site, so this restructuring is available without touching the rejected or retry branches.

  The KTD1 invariant of the previous plan must survive intact and is the thing to re-check: the write still happens **only** on a recorded outcome, never on `rejected` and never on `retry`. Keep its rationale comment attached to the write wherever it lands — it is the reason the call site is not obvious.
- **Execution note:** Write the disposal test first and watch it fail; the current behaviour is a silent omission, so a passing test proves nothing until you have seen it red.
- **Patterns to follow:** the `disposed` checks already in `trySubmit` and the solution effect.
- **Test scenarios:**
  - Covers AE2. A submission that resolves `recorded` after the component disposes leaves the route in storage.
  - Covers AE7. That same submission leaves no `mowkoban:attempt:` entry for the date.
  - Covers AE3. A submission that resolves `already-played` after disposal leaves no route.
  - A terminal rejection after disposal leaves no route.
  - A normal (undisposed) recorded submission calls `saveOwnRoute` exactly once — asserted by spying on `Storage.prototype.setItem` and counting writes to the route key. A second identical write is byte-invisible in the stored value, so reading storage back would pass whether or not the duplicate was removed.
  - The existing already-played and terminal-rejection tests still pass unchanged.
- **Verification:** The disposal tests go red against the branch's current (pre-fix) behaviour and green after; all four pre-existing own-route capture tests stay green. Note the baseline is this branch, not `main` — `saveOwnRoute` does not exist on `main`, so a red there would come from the missing feature rather than the skipped write.

### U3. Spell the direction alphabet once

- **Goal:** One direction list in `storage.ts`.
- **Requirements:** R5.
- **Dependencies:** none.
- **Files:** `apps/web/src/attempt/storage.ts`.
- **Approach:** Hoist `DIRECTIONS` above `loadFinalPose` and use it in that function's facing check in place of the inline literal.
- **Test scenarios:** `Test expectation: none -- pure consolidation with no behavioural change; the existing loadFinalPose and loadOwnRoute validation tests already cover both call sites and must stay green.`
- **Verification:** Both storage suites pass with no test edits.

### U4. Make the two unfalsifiable guards fail

- **Goal:** Two tests that currently cannot go red can.
- **Requirements:** R6, R7, R8. Covers AE4, AE5.
- **Dependencies:** U1 (the reveal test asserts the sampled behaviour).
- **Files:**
  - `apps/web/test/attempt.test.tsx` — the reveal test, its fetch stub, and the all-player label test.
- **Approach:** Two independent repairs in one file.
  - *The reveal test:* split it in two per KTD4. The mutation guard is the cheap case — leave `solutionResponse` null so the stub 404s, and assert the original lawn renders anyway; re-gating on `solution()` turns that red with no timing involved. The held-fetch case covers only the second half: arm a deferred promise the `/solution` branch of `stubFetch` awaits, assert the lawn and the absent route line while it is held, release, then assert the tiles are byte-identical. Reset the deferred to null in `beforeEach` beside `solutionResponse`.
  - *The label test:* add a negative population guard per KTD3, plus an assertion pinning the literal label text. The negative guard is the commitment; the literal is the wording. Do not reinstate `/everyone/i` or `/on time/i` — see KTD3.
- **Execution note:** For each repair, mutate the code it guards and watch it fail before keeping it. The whole point of this unit is guards that can go red, so a green test is not evidence here.
- **Patterns to follow:** `apps/web/test/archive.test.tsx`'s `holdList` deferred-response pattern — with a caveat: its only call site arms the hold and never releases, so the release half is new here. The stub replaces the module-level variable with the real resolver inside the promise executor, so the test must re-read that variable after the fetch has been issued rather than calling the placeholder it armed. `docs/solutions/best-practices/user-facing-copy-is-a-tested-contract.md` for the wording-versus-commitment split.
- **Test scenarios:**
  - Covers AE4. With no solution served, the board still renders original-lawn tiles.
  - Covers AE4. Re-gating the lawn on `solution()` instead of the sampled reveal state turns that case red.
  - With the solution held, the board shows original-lawn tiles and no route line; after release, the tiles are byte-identical and the line is present.
  - Covers AE5. The label renders the literal string "Average above optimal".
  - Covers AE5. The label matches no population claim (`everyone`, `all players`, `who played`).
  - Changing the label to "Everyone's average above optimal" turns the population guard red while the numeric assertions stay green.
- **Verification:** Each mutation produces a red test naming the right thing; the full web suite is otherwise green.

### U5. Correct the PR description

- **Goal:** PR #41 stops asserting something the code does not support.
- **Requirements:** R11.
- **Dependencies:** U1, U2, U3, U4 — land the code first so the description is rewritten once.
- **Files:** none in the repo; this edits the PR body on GitHub.
- **Approach:** The body currently says the lateness claim "survives on two other surfaces." Both named surfaces are post-result: the result screen's `.attempt__late` line, and the archive list's `.archive__late` tag, which renders only inside the played-row branch. An unplayed archived date therefore carries no lateness disclosure anywhere before Start. Replace the claim with what is true, and name the gap as a known, owner-owned decision rather than dropping the subject.
- **Test scenarios:** `Test expectation: none -- this edits a GitHub PR body, not the repository.`
- **Verification:** The rendered PR body no longer contains the "two other surfaces" claim and states the pre-Start gap explicitly.

---

## Verification Contract

| Gate | Command | Applies to |
|---|---|---|
| Types | `pnpm typecheck` | U1-U4 |
| Lint | `pnpm lint` | U1-U4 |
| Unit and component tests | `pnpm -r test` | U1-U4 |
| Browser tests | `pnpm --filter @mowkoban/web e2e` | U1, U2 |
| Mutation proof | Re-gate the lawn on `solution()`; swap `??=` for `||=`; change the label to reintroduce a population claim; move the route write back behind the `disposed` guard. Each must turn a named test red | U1, U2, U4 |
| PR body | The rendered body of PR #41 no longer claims the lateness disclosure survives on two other surfaces | U5 |

The mutation row is a gate, not a formality: two of the findings in this plan are guards that pass while proving nothing, so "the suite is green" is the exact signal that failed here.

---

## Definition of Done

- R1-R11 met, with AE1-AE7 each covered by a test that fails when its behaviour is removed — except R11, which is verified against the rendered PR body.
- A finished view on screen holds one reveal state: its tiles, controls and overlays cannot change under the player.
- A recorded run stores its route through disposal and leaves no resumable attempt beside it; a non-recorded run still stores nothing.
- `storage.ts` names the direction alphabet once.
- Every mutation in the Verification Contract produces a red test.
- All gates pass.

---

## Scope Boundaries

### Out of scope

- **Finding #4 — no lateness disclosure before Start on an unplayed archived date.** Confirmed real: `ArchiveView` renders only the beta banner, the ready screen says nothing about lateness, and the `.archive__late` tag exists only on played rows. It is out of scope because restoring any pre-Start warning reverses an explicit owner instruction ("Remove this entirely"), which is a product call and not a defect the code proves. U5 corrects the PR description's inaccurate account of it; U5 does not change the behaviour.
- The four reviewer claims the validator refuted: the e2e `/solution` mock's missing reveal gate (a unit test already covers the client gate), the per-tick solution retry (pre-existing and byte-identical on base), the sign-in claim re-pointing a route (`claimAnonHistory` moves that identity's own results), and the cross-tab preference clobber (matches the sanctioned `themes.ts` idiom, and the proposed fix is a no-op).

### Deferred to follow-up work

- Bounding the solution-fetch retry. Pre-existing, unchanged by PR #41, and only newly *visible*; worth its own change against `main`.
- Pruning stored routes and poses, already deferred by the previous plan.
- Asserting the own-route/optimal DOM order that AE7 of the previous plan depends on, and seeding a same-length wrong route to probe the length guard's blind spot.
- Widening KTD3's negative guard beyond the three historical phrasings. A synonym for the population ("every finisher", "the field") would reintroduce the false claim and pass the guard.
- Pinning that the finished view no longer subscribes to the per-second tick. U1 removes that subscription as a side effect — `finishedBoard()` and the `ownRoute` memo both stop tracking `nowTick()` — but no test holds it there, so a later refactor could restore the per-tick storage reads unnoticed.
