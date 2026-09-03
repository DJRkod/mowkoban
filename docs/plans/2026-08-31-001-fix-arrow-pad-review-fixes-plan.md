---
title: Arrow Pad Review Fixes - Plan
type: fix
date: 2026-08-31
topic: arrow-pad-review-fixes
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-plan-bootstrap
execution: code
---

# Arrow Pad Review Fixes - Plan

## Goal Capsule

- **Objective:** Clear the findings from the `/ce-code-review` run on `feat/mobile-arrow-pad`, on the same branch, before it merges — including the landscape defect that makes the pad unreachable and the two gaps that stop the branch's own guards from ever failing.
- **Product authority:** The `/ce-code-review` run on `feat/mobile-arrow-pad` (6 reviewers, 13 findings, 1 rejected at validation), plus the landscape layout decision made against `mockups/landscape/`.
- **Open blockers:** None. Accepted trades are recorded in Assumptions and Known Gaps: 16x16 boards render 14px tiles while playing in landscape, and 8-11px on the recap, which issue #23 inherits.
- **Status:** Shipped on `feat/mobile-arrow-pad`, pushed and unmerged, awaiting team input. Sections marked **As built** record where implementation diverged from the decision written above it and why — the plan is not rewritten to match the code, so a reader can see which calls survived contact and which did not.

---

## Product Contract

### Summary

Fix the arrow pad so it is reachable in every orientation, and make the guards that protect it capable of failing. Landscape gets a side-by-side layout — lawn left, arrows right — with a single-row topbar; the e2e suite starts running in CI at viewports that can actually reach the failure states.

### Problem Frame

The arrow pad shipped on `feat/mobile-arrow-pad` works in portrait on common phones and is covered by a new unit suite and a new Playwright spec. Review found that neither of those claims survives contact with the edges.

In landscape the stacked play column overflows on every common phone — measured 217px on iPhone SE landscape (667x375) and 178px on Pixel 7 landscape (915x412) — putting the pad entirely below the fold. The lawn carries `touch-action: none`, so the natural way to reach it, dragging the lawn to scroll, is intercepted and classified as a swipe. Measured at 667x375: two drags registered two scored moves while `.content.scrollTop` never left 0. On the daily puzzle that is the player's one scored attempt of the day being spent trying to reach a control.

**Do-nothing baseline.** The pad is additive: swipe, tap-a-neighbouring-tile, arrow keys and WASD all still work in landscape. A landscape player who never reaches for the pad is unaffected. The harm needs a player who is in landscape, wants the pad, and drags the lawn to find it. There is no telemetry on how often the app is held in landscape, so the P1 severity is a judgement about a reachable and irreversible harm, not a measurement of its frequency.

Separately, the branch's defence rests on a Playwright hit test that never runs: `.github/workflows/ci.yml` runs `pnpm typecheck`, `pnpm lint`, `pnpm test` and never `pnpm e2e`. Even wired in, neither configured project (Pixel 7 412x915, desktop 1280x800) is short enough to produce the overflow or overlap state the spec exists to detect. The repo already documented this shape in `docs/solutions/best-practices/local-rehearsal-of-a-ci-gate-is-not-the-gate.md`: the branch was verified locally and reported green on that basis.

The remaining findings are smaller: three of the new layout selectors match a different set of surfaces than their comments claim, the lawn's width silently depends on container-query support with no guard, Replay's pad has no coverage at all, and there is dead and duplicated CSS.

### Requirements

- **R1.** In landscape the arrow pad is fully on screen and every key receives its own tap, with no scrollable overflow on any playing surface.
- **R2.** In landscape the lawn and the pad sit side by side — lawn left, arrows right — rather than stacked, on all three playing surfaces.
- **R3.** In landscape the topbar occupies a single row while every control in it keeps the app's 44px minimum hit area.
- **R4.** The e2e suite runs in CI on every push and pull request.
- **R5.** CI exercises at least one viewport short enough that a regression in the play column's height chain fails the suite.
- **R6.** A tap anywhere within an arrow key's face — not only its centre — is proven to reach that key.
- **R7.** The viewport pin applies to the three playing surfaces and not to the finished/recap board, without destabilising the recap's lawn.
- **R8.** The lawn does not change size when a run finishes, in both orientations.
- **R9.** The lawn keeps a working width rule in engines without container-query support.
- **R10.** Replay's pad is covered by an automated test, including its disabled contract while the score card is up.
- **R11.** In landscape the lawn never shrinks below a stated minimum, so an overflow regression surfaces as a failure rather than a silently smaller board. *(As built the minimum is stated as tile size at the largest board size rather than raw lawn width — see KTD8.)*
- **R12.** No dead, duplicated, or misdescribed CSS remains from the arrow-pad work, and every `shell.css` citation in `mockups/arrow-pad/README.md` resolves to the rule it names.
- **R13.** Hiding chrome in landscape does not remove a landmark or link that a non-playing view depends on.

### Acceptance Examples

- **AE1. Covers R1, R2.** On a 667x375 landscape viewport mid-run, the pad's bounding box is fully within the viewport, all four keys pass a hit test, and `.content` has no scrollable overflow — on the daily board, Replay, and the Tutorial.
- **AE2. Covers R1.** On the same viewport, a touch drag across the lawn changes the move counter by at most one — the drag is a legitimate swipe-move — and `.content.scrollTop` stays 0 with no second move registered, because there is nothing left to scroll.
- **AE3. Covers R3.** On a 667x375 landscape viewport the topbar's rendered height is under 56px and every topbar button measures at least 44px on both axes.
- **AE4. Covers R5, R11.** Reverting the play column's `flex` chain fails the e2e suite at the short viewport, and a lawn that shrinks below the landscape minimum fails it too.
- **AE5. Covers R6.** An element overlapping the lower half of a key while leaving its centre clear fails the reachability assertion.
- **AE6. Covers R7.** On the finished/recap board the shell is not pinned to the viewport, and the recap scrolls normally when its content is tall.
- **AE7. Covers R8.** The lawn's rendered width is identical in the last frame of play and the first frame of the result card, asserted separately in portrait and in landscape.
- **AE8. Covers R10.** A pad press during Replay moves the mower; a press while the score card is up does not.
- **AE9. Covers R13.** The `contentinfo` landmark remains visible on a non-playing view at 667x375.

### Scope Boundaries

#### Out of scope

- **The pad's visual design.** Variant 07 is settled; this plan fixes defects in it, not its look.
- **Focus management across the submitting -> result transition.** Validation rejected that finding: the whole section unmounts at completion regardless of the pad, and the app has no focus management anywhere. Pre-existing.
- ~~**Short-portrait viewports below ~500px tall**~~ **— no longer out of scope.** The plan assumed these would keep overflowing because the landscape work was gated on `(orientation: landscape)`. Implementation found the assumption backwards: a 375x667 *portrait* phone has the same 99px two-row topbar as a 667x375 landscape one, and gating the chrome compaction on orientation left it overflowing by 85px with the pad below the fold. The chrome query is therefore keyed on **height** (`max-height: 820px and max-width: 1000px`), not orientation, and only the side-by-side layout stays orientation-gated. A sweep after that change found and closed a second gap — layout switching at 500px while chrome switched at 700px left 667x520, 667x701, 375x701 and 900x600 broken.
- **Issue #23's broader 16x16 phone legibility review.** Due before 2026-11-29 and tracked separately. This plan records the landscape 16x16 measurement (below) so that review inherits a number rather than re-deriving one.
- **Moving the loose sign-in mockups at `mockups/` root into a per-decision subdirectory.**

#### Deferred to follow-up work

- A `CONCEPTS.md` entry for the arrow pad, and a `docs/solutions/` writeup of the guard-fidelity lesson. Both belong to `ce-compound` after this lands.
- Tying the two `:has()` surface lists together so a fourth board-hosting view cannot update one and miss the other. Real risk, no current defect.

---

## Planning Contract

### Key Technical Decisions

- **KTD1. Landscape puts the lawn beside the pad, not a shrunk stack.** In landscape the play surface lays out in two columns — lawn (with its date and HUD) left, pad right, pad vertically centred. Landscape has width to spare; side-by-side needs 343-423px of a 667-915px viewport. This removes the overflow rather than mitigating it, which is what makes the scroll-drag defect disappear instead of getting smaller. *(session-settled: user-directed — chosen over shrinking the lawn until the stack fits, and over hiding the pad in landscape. The deciding reason is that hiding the pad removes the control this branch exists to add. Note the 29px of residual overflow recorded for option C in `mockups/landscape/README.md` is not a fair comparison — option C was rendered with the uncompacted 99px topbar, and no C-plus-compact-topbar render exists.)*

  **As built: one wrapper, not three grid hosts.** U6 originally named a different grid host per surface because `Board` returned a fragment and each surface nested it differently. That was carried out and then replaced: `Board` now renders a `.board-play` wrapper around the frame and pad, which is `display: contents` in portrait — invisible to layout, so the frame and pad behave exactly as the direct children they used to be — and becomes a flex row in landscape. One rule covers all three surfaces regardless of how each nests `Board`, and a fourth board-hosting view inherits it rather than needing a fourth selector. See `apps/web/src/board/Board.tsx` and the `.board-play` rules in `board.css`.

- **KTD2. The topbar collapses to one row in landscape, keeping the 44px floor.** On a 667x375 viewport the topbar wraps to two rows and takes 99px of 375. Compacting it to 50px takes the lawn from 139px to 231px. Only padding, font size and icon size shrink: `min-width`/`min-height: 44px` on the theme and beta buttons is preserved, because dropping below the app's own documented floor on the shortest devices is the opposite of what this plan is for. Measured: a single 50px row using 482px of the 667px viewport. *(session-settled: user-directed — chosen over leaving the topbar alone, which renders a 13px-tile lawn on iPhone SE landscape.)*

- **KTD3. The e2e suite runs on every push and pull request.** *(session-settled: user-directed — chosen over PR-only or a narrower smoke subset: the layout invariant this branch introduces is only observable in a real browser.)* The real cost is larger than a local run suggests: `pnpm e2e` runs **both** Playwright configs, and the prod harness's `webServer` does a full `pnpm run build` with `reuseExistingServer: false` under CI. Budget a production build plus four projects across eight specs, not the ~5s a warm local run takes.

- **KTD4. Reachability is proven by a five-point hit test.** Probe the centre and four inset corners of every key. A centre-only probe stays green while an overlay covers part of a key. No partial occlusion has been observed — the original defect covered the centre and the single probe caught it — so this guards a hypothesised degradation rather than a seen one; it is cheap and the class is real.

- **KTD5. The recap accepts the lawn reflow; the stale comment is corrected instead.** *(Reversed from the first draft of this plan, which reserved the pad's footprint. Three reviewers converged against it: an empty pad-shaped gap beside a dimmed lawn reads as a rendering fault rather than a deliberate layout; the recap also renders a countdown and, on revealed dates, route toggles the active view never has, so reserving the pad's footprint alone still leaves the frame shorter and cannot satisfy a within-1px assertion; and in landscape the reservation would be in the wrong axis entirely. Rendering a disabled pad there was considered and rejected — it contradicts the review finding that the recap is a display surface with no pad.)* AE7 therefore asserts the lawn width is stable across the transition **as implemented**, and `AttemptFlow.tsx:832-835` is rewritten to describe what the code does.

- **KTD6. The container-query dependency is guarded with `@supports`, not a preceding declaration.** The lawn's width contains `var()`, so a `cqh` failure is invalid-at-computed-value-time: the declaration wins the cascade and then resets `width` to `auto`, and an earlier fallback declaration is not used. Verified — with `var()` present the two-declaration fallback yields `auto`; without it, it yields the fallback.

- **KTD7. The landscape query trades the lawn's floor for an explicit minimum.** Side-by-side needs `.board-frame { min-height: 0 }` in landscape, which overrides the portrait floor. Left there, the lawn could shrink without bound and the overflow assertion would become tautologically true — the guard could no longer fail. The landscape query therefore states the override deliberately and R11 adds a minimum-lawn assertion so a height regression surfaces as a failure instead of a smaller board.

  **As built, two corrections.** The trade is scoped to `.board-play:has(.arrowpad)`: the finished-day recap renders no pad, so dropping its floor bought nothing and cost the lawn — it fell to 114px on a 568x320 screen, 7px tiles on a fifth-Sunday board, on the surface whose whole job is reviewing the route just drawn. And the portrait floor itself moved from `min(45dvh, 320px)` to `min(40dvh, 320px)`: at 320x568 the 45dvh form resolved to 255.6px and was the binding constraint putting the pad past the fold on the first-generation SE.

- **KTD8. The minimum is stated as tile size at the largest board, not lawn width.** *(Added during implementation, replacing R11's original "lawn is at least 200px".)* A width threshold cannot see playability. Every board is square and the lawn is sized by its container rather than its column count, so `.board` measures identically at 5x5 and 16x16 — and the e2e fixture is 5x5. A 140px lawn passes a 200px-class threshold on the fixture while rendering 8.75px tiles on a fifth-Sunday 16x16 board. Dividing the measured lawn by `MAX_BOARD_COLS` asks the question that decides whether the hardest day is playable, using the only lawn the tests can actually measure. The playing surfaces hold 12px tiles at 16 columns; the recap instead asserts that the frame's floor reaches it, because 12px tiles need a 192px lawn and a 375px-tall landscape viewport carrying a date, HUD and countdown cannot geometrically supply one. Reviewing a 16x16 in landscape stays cramped — that is issue #23's territory, recorded in Assumptions.

### Assumptions

- **Browser support floor is unstated in the repo.** `apps/web/package.json` declares no `browserslist`, and Vite's target is JS-only. `container-type: size` and `:has()` shipped in the same browser generation (Chrome 105, Safari 16, Firefox 110+), so an engine lacking one lacks the other. KTD6 guards container queries; `:has()` degrades by not applying, which leaves the pre-existing scrolling behaviour rather than a broken layout. If a support floor is later stated and excludes those versions, both guards should be revisited together — or dropped together.
- **16x16 landscape renders 14px tiles while playing, and 8-11px on the recap.** Measured at 667x375 with this plan's CSS: the playing lawn is 231px regardless of board size, so 11x11 gives 21px tiles and 16x16 gives 14px. That is just above the 13px KTD2 rejects for 11x11, and it is accepted here: the alternative is a landscape lawn that grows past the pad's column.

  The recap is worse and cannot be fixed by this plan. Its lawn is 169px at 667x375 and 128px at 568x320 — 10.6px and 8px tiles at 16 columns — and the ceiling is geometric: the column also carries the date, HUD and next-puzzle countdown, leaving at most ~177px on a 375px-tall screen against the 192px that 12px tiles would need. Both numbers are recorded so issue #23's 16x16 legibility review (due before 2026-11-29) inherits measurements rather than re-deriving them.
- Hiding the Privacy footer in landscape is scoped to playing surfaces only, so the `contentinfo` landmark survives on every other view (R13/AE9).
- The right-side pad placement in landscape is fixed, not mirrored. A left-handed player reaches across the lawn. Accepted rather than adding a handedness setting.

---

## Implementation Units

### U1. Run the e2e suite in CI

**Goal:** Make the branch's layout guards capable of failing. Everything after this unit is verifiable; nothing before it is.

**Requirements:** R4.

**Dependencies:** None. First, deliberately.

**Files:**
- `.github/workflows/ci.yml`

**Approach:** Add a Chromium install step and an e2e run after the existing `pnpm test` step. `@playwright/test` is a dependency of `apps/web`, not the root, so the install must resolve there: `pnpm --filter @mowkoban/web exec playwright install --with-deps chromium`, then `pnpm e2e`. That root script runs both configs (prod-preview and dev-server), and the prod harness builds the app first — budget accordingly (KTD3).

**Patterns to follow:** `AGENTS.md` "Checks" names the four root commands as the bar; use them verbatim rather than a fan-out, per `docs/solutions/best-practices/local-rehearsal-of-a-ci-gate-is-not-the-gate.md`.

**Test scenarios:**
- `Test expectation: none -- CI configuration.` Verified by observing the workflow run on push.

**Verification:** The CI run executes the e2e step and reports the existing specs passing.

### U2. Add viewports that can reach the failure state

**Goal:** Give CI a viewport short enough that the play column's height chain can actually break the suite.

**Requirements:** R5.

**Dependencies:** U1.

**Files:**
- `apps/web/playwright.shared.ts`
- `apps/web/e2e/arrow-pad.spec.ts`

**Approach:** Add two touch-enabled Chromium projects to `sharedE2eConfig` — a short portrait (375x667) and a landscape (667x375). Add an overflow assertion to the arrow-pad spec asserting a playing surface's `.content` has no scrollable overflow; that single assertion covers the whole regression class the flex chain guards.

Note the blast radius: `sharedE2eConfig` is spread by **both** harnesses, so every existing spec meets these two viewports for the first time. At least one known failure is expected (`a11y-smoke.spec.ts` asserts the `contentinfo` landmark, which U4's footer rule must not hide off the playing surfaces — see R13).

**As built — four projects, and not in `sharedE2eConfig`.** Three corrections, each found by the projects failing to behave as this approach assumed:

1. **They live in a separate `shortViewportProjects()` export that only the prod config spreads.** A project-level `testMatch` overrides the config-level one, so putting these in the shared list leaked them into the dev harness — which exists only for `theme.spec.ts` — and ran the arrow-pad suite against the dev server, where the app force-shows the theme switcher and measures differently from production. That divergence produced a phantom 10px overflow at 375x667 that does not exist in the shipped build.
2. **Two more viewports: 320x568 and 568x320.** A hand sweep after the suite was already green found both broken. They are the smallest screens still in use and the shortest landscape a real player can have; every earlier measurement in this plan stopped short of them.
3. **They match a glob (`**/arrow-pad*.spec.ts`), not an exact filename.** Playwright errors only when a whole *run* finds no tests, never when one project finds none — so pinning `arrow-pad.spec.ts` meant renaming or splitting that file would drop all four projects to zero tests and still exit 0. The guards would vanish with nothing to say so. `forbidOnly` under CI was added for the same reason: one stray `test.only` would have exited 0 with the layout guards skipped.

**Execution note:** Land this before U4 and record which existing specs fail at the new viewports, so the landscape project's expected failure is distinguishable from collateral. The branch is intentionally red between U2 and U4; note that in the commit message so the CI history is readable later.

**Test scenarios:**
- Covers AE4. On the short project, a playing surface reports `scrollHeight - clientHeight <= 1`.
- On the landscape project against pre-U4 code, the pad's bounding box is not fully within the viewport — this fails, demonstrating the viewport reaches the state.
- Run the full existing suite on both new projects and record every failure before U4 begins.

**Verification:** The landscape project fails on current code for the documented reason; every other new-viewport failure is recorded.

### U3. Prove a tap anywhere on a key reaches it

**Goal:** Close the centre-only blind spot in the reachability assertion.

**Requirements:** R6.

**Dependencies:** U1.

**Files:**
- `apps/web/e2e/arrow-pad.spec.ts`

**Approach:** Extend `expectEveryKeyReachable` to probe five points per key — centre plus four inset corners — requiring all five to resolve to the button, and report the first offending point.

**Test scenarios:**
- Covers AE5. With a temporary overlay covering the lower half of one key and its centre clear, the assertion fails and names that key.
- With no overlay, all four keys pass on every configured project.

**Verification:** The overlay mutation reddens the assertion; removing it restores green.

### U4. Guard the container-query dependency

**Goal:** Stop the lawn losing its width rule in an engine without container queries. Independent of every layout change below.

**Requirements:** R9.

**Dependencies:** U1.

**Files:**
- `apps/web/src/board/board.css`

**Approach:** Wrap the `100cqh` width in `@supports (container-type: size)` over a plain two-argument base. A preceding declaration does not work — the value contains `var()`, so the failure is at computed-value time and resets `width` to `auto` (KTD6).

**Test scenarios:**
- `Test expectation: none in CI` -- both harnesses are Chromium with container-query support, so the unsupported path cannot be exercised. Verified by reasoning and the recorded `var()` behaviour; recorded as a residual risk.

**Verification:** The base declaration alone produces a working lawn width when the `@supports` block is removed.

### U5. Correct which surfaces the layout selectors match

**Goal:** Make the new selectors match the surfaces their comments claim, without cutting the height chain the recap's lawn depends on.

**Requirements:** R7.

**Dependencies:** U1.

**Files:**
- `apps/web/src/attempt/AttemptFlow.tsx`
- `apps/web/src/attempt/attempt.css`
- `apps/web/src/layout/shell.css`
- `apps/web/e2e/arrow-pad.spec.ts`

**Approach:** Three corrections, each decided here rather than left to the implementer:

1. The finished/recap branch reuses `class="attempt__active"`. Give it its own class (`attempt__finished`) and **split the two selectors deliberately**: drop the recap from `.shell:has(...)` — the viewport pin AE6 objects to — but keep it in `.content > *:has(...)`, which is what carries a definite height down the column. Removing it from both would leave `.board-frame`'s `flex: 1` resolving against a content-sized parent, changing the recap lawn's width via `100cqh` — the opposite of R8.
2. Drop the `.content > *:has(.tutorial)` term. It can never match (`.tutorial` is the direct child, so there is no descendant to find), and covering the second shape is a no-op because `tutorial.css` already gives `.tutorial` `flex: 1` directly.
3. Restore `position: sticky; bottom: 0` on `.actions` for non-playing views under 480px, scoped with the same `:has()` predicate so the two lists cannot drift. This branch had no reason to change About, Archive or the Ready screen; the global deletion was collateral.

**Test scenarios:**
- Covers AE6. On the finished/recap board the shell is not pinned to the viewport height, and the recap scrolls normally when its content is tall.
- The recap lawn's width is unchanged by this unit (measure before and after).
- The tutorial still fills the column and its pad stays reachable after the dead `:has()` term is dropped.
- On a non-playing view under 480px with a scrolling column, the action row is sticky to the bottom of the column.

**Verification:** All three selectors match exactly the surfaces their comments name, and the recap lawn's width is untouched.

### U6. Lay landscape out side by side with a single-row topbar

**Goal:** Make the pad reachable in landscape by using the axis landscape actually has, and stop the topbar consuming a quarter of a short viewport.

**Requirements:** R1, R2, R3, R11, R13.

**Dependencies:** U2 (the landscape project must exist and fail first), U5 (the recap must have its own class before landscape rules are written against the playing surfaces).

**Files:**
- `apps/web/src/attempt/attempt.css`
- `apps/web/src/tutorial/tutorial.css`
- `apps/web/src/layout/shell.css`
- `apps/web/e2e/arrow-pad.spec.ts`
- `mockups/landscape/README.md`

**Approach:** Under `(orientation: landscape) and (max-height: 500px)`:

- **Name the grid host per surface — the DOM shape differs.** `Board` renders `.board-frame` and `.arrowpad` as a fragment, so on the daily board they are direct children of `.attempt__active`. Replay nests `Board` inside `.attempt__finish`, and the Tutorial inside `.tutorial__board` (which also carries `width: min(100%, 20rem); margin-inline: auto`, to be lifted inside the landscape query). The grid host is therefore `.attempt__active`, `.attempt__replay > .attempt__finish`, and `.tutorial__board` respectively. On Replay and the Tutorial the date/HUD/intro/hint are not siblings of the pad, so they stay above the grid.
- **Place children explicitly.** `> * { grid-column: 1 }` with the pad at `grid-column: 2`, so conditional children — `ClosingSoonNotice`, `.attempt__saving`, the tutorial's `.actions` row — land in the lawn column instead of auto-flowing into the pad's. Do not use `grid-row: 1 / -1` on the pad; negative line numbers do not count implicit rows.
- **Items stretch into their row.** Centring the container collapses `.board-frame` to zero because it is a size container with no content height; only the pad gets `align-self: center`.
- **The lawn's floor is deliberately traded** (KTD7): the landscape query sets `.board-frame { min-height: 0 }`, and R11's minimum-lawn assertion replaces the floor as the thing that fails.
- **Topbar:** stop wrapping, drop the date slot, shrink nav font and theme icon size — but keep `min-width`/`min-height: 44px` on the buttons (KTD2). Hide the footer **scoped to playing surfaces only** (`.shell:has(.attempt__active, .attempt__replay, .tutorial) .shell__footer`), so `a11y-smoke.spec.ts`'s `contentinfo` assertion keeps passing elsewhere.

**As built.** The per-surface grid hosts above were implemented and then withdrawn in favour of the `.board-play` wrapper (KTD1) — one rule, three surfaces, and a fourth board-hosting view inherits it. Four further corrections came out of driving the real UI:

- **Two breakpoints, keyed differently.** Layout is `(orientation: landscape) and (max-height: 700px)`; chrome compaction is `(max-height: 820px) and (max-width: 1000px)`, deliberately **not** orientation-gated — see the reopened scope boundary above. 500px/700px as originally written left a band of viewports broken on both sides.
- **`flex-wrap: nowrap` on the topbar was a P1, not a fix.** Forcing one row overflowed the page sideways by 119px at 375 wide and 266px at 320. Worse, under `isMobile` Chromium answers horizontal overflow by widening the initial containing block, so `innerWidth` reported 494 for a 375px viewport and every box measurement in the suite silently changed units while the assertions kept passing. Removed, and `expectNoSidewaysScroll` now asserts both halves — no horizontal overflow *and* `innerWidth === visualViewport.width` — so a future ICB inflation cannot hide behind green tests.
- **The lawn's constraint had to be expressed as a width.** `max-height: 100%` on a definite-width element with `aspect-ratio` squashes it out of square. The lawn instead derives its width from the frame's height through `100cqh`.
- **`align-items: center` on the row collapsed the lawn to 0x0** — the same failure the bullet above predicts for the container, reached by a different route. Only the pad may be centred.

**Execution note:** Before implementing, render Replay and the Tutorial at 667x375 with this CSS and add their measurements to `mockups/landscape/README.md`. The existing renders cover only the daily board, and the Tutorial is the surface whose `.actions` row produced the original overlap defect — it is the least safe one to assume transfers.

**Patterns to follow:** the existing flex chain in `apps/web/src/attempt/attempt.css`, and the size-container arrangement in `apps/web/src/board/board.css`.

**Test scenarios:**
- Covers AE1. On the landscape project, on **each of** the daily board, Replay and the Tutorial: the pad is fully within the viewport, all keys pass the five-point hit test, and `.content` has no overflow.
- Covers AE2. On the landscape project, a touch drag across the lawn changes the move counter by at most one and `.content.scrollTop` stays 0.
- Covers AE3. The topbar's height is under 56px and every topbar button measures at least 44px on both axes.
- Covers AE4/R11. The lawn is large enough to render 12px tiles on a 16x16 board on the landscape project. *(As built — the original "at least 200px" is the threshold KTD8 replaced, because the 5x5 fixture makes lawn width blind to the board size that decides playability.)*
- Covers AE9. The `contentinfo` landmark is visible on a non-playing view at 667x375.
- The lawn remains square (width and height within 2px) on the landscape project.
- Portrait projects are unaffected: the existing four tests pass unchanged on `mobile` and `desktop`.

**Verification:** The landscape project, failing after U2, now passes on all three playing surfaces; portrait behaviour is unchanged; `mockups/landscape/README.md` reflects what shipped.

### U7. Keep the lawn stable across phases and correct the invariant comment

**Goal:** Make the recap's lawn behaviour and the comment that describes it agree.

**Requirements:** R8.

**Dependencies:** U5, U6.

**Files:**
- `apps/web/src/attempt/AttemptFlow.tsx`
- `apps/web/src/attempt/attempt.css`
- `apps/web/e2e/arrow-pad.spec.ts`

**Approach:** Per KTD5, accept the reflow rather than reserving a pad-shaped gap. Measure what the transition actually does to the lawn in both orientations, then rewrite the comment at `AttemptFlow.tsx:832-835` so it describes that behaviour instead of promising an invariant the code does not hold. If the measured difference is zero once U5 keeps the recap in the height chain, say so and keep the invariant claim — but only on evidence.

**As built — the reflow is real and now recorded in the comment.** Measured across the transition: 388 -> 388 at 412x915, 307 -> 441 at 375x667, 231 -> 149 at 667x375. The invariant claim was therefore dropped rather than kept. The 667x375 case is the one that matters and it later got worse before it got better: the landscape floor removal reached the padless recap too and took it to 114px at 568x320, which the tile-size work found and KTD7's `:has(.arrowpad)` scoping fixed.

**Test scenarios:**
- Covers AE7. The lawn's rendered width in the last frame of play and the first frame of the result card, asserted in portrait and in landscape, matches whatever the rewritten comment claims.
- The recap board still renders no pad: `.arrowpad` count there stays zero.

**Verification:** The comment and the measured behaviour agree, and a test pins the claim.

### U8. Cover Replay's pad

**Goal:** Give the one playing surface with no pad coverage a test, including its disabled contract.

**Requirements:** R10.

**Dependencies:** U1.

**Files:**
- `apps/web/e2e/arrow-pad.spec.ts`
- `apps/web/test/arrowpad.test.tsx`

**Approach:** No e2e spec currently enters Replay, so the entry path must be built: complete the run with `playMoves(page, fixture, ...)` as `daily-loop.spec.ts` does, then click the Replay button on `attempt-result`. Assert the pad is present, reachable, and moves the mower; then that a press while the score card is up does nothing. Replay's disabled source is `cardShown()`, distinct from the daily board's `submitting` and the tutorial's `complete()`.

**Test scenarios:**
- Covers AE8. In Replay, a pad press moves the mower and increments the move counter.
- In Replay with the score card up, every key is disabled and a press changes nothing; dismissing the card re-enables them.
- The tutorial's `complete()` and the daily board's `submitting` derivations each disable the rendered pad.

**Verification:** Replay's pad is exercised end to end, and all three disabled derivations are covered against a rendered pad rather than a bare prop.

### U9. Remove the dead and duplicated CSS, and fix every stale citation

**Goal:** Clear the mechanical leftovers so the next reader is not misled by a comment or citation that describes something the code does not do.

**Requirements:** R12.

**Dependencies:** U5, U6, U7 — land after the CSS those units touch has settled.

**Files:**
- `apps/web/src/board/board.css`
- `mockups/arrow-pad/README.md`

**Approach:** Fold the two `.arrowpad__key:active:not(:disabled)` blocks into one (they are split by an unrelated `:hover` rule). Remove the base `min-height: 0` on `.board-frame`, overridden ten lines later by the floor — and write the replacement comment to say **both** that the base declaration is dead because the floor below it wins **and** that the landscape query deliberately reinstates `min-height: 0` so the frame can shrink (U6/KTD7). A comment that concludes the declaration was never needed would be the same class of misleading comment this unit exists to remove.

Correct **all three** stale `shell.css` citations in `mockups/arrow-pad/README.md` — `shell.css:242` (now a blank line), `shell.css:335-339` and `shell.css:341-346` (both describing rules this branch deleted) — citing by selector rather than line number. Update the prose that still describes `.actions` as `position: sticky`, which U5 restored only for non-playing views.

**Test scenarios:**
- `Test expectation: none -- dead-code removal and documentation citations.` The existing suite passing is the check.

**Verification:** No duplicate selector remains in `board.css`, no declaration is overridden by a later rule in the same file, and every `shell.css` citation in the README resolves to the rule it names.

---

## Verification Contract

- `pnpm typecheck` · `pnpm lint` · `pnpm test` · `pnpm --filter @mowkoban/web e2e` all green — run as written, not as a fan-out.
- The e2e suite runs in CI and its result gates the branch.
- The landscape project fails on pre-U6 code and passes after, on all three playing surfaces.
- The five-point hit test reddens under a partial-occlusion mutation.
- The landscape minimum-lawn assertion reddens when the lawn is forced below 12px tiles at 16 columns (KTD8).
- Portrait behaviour on the Pixel 7 and short-portrait projects is unchanged: pad on screen, lawn square, zero overflow.

**As built — final state.** 84 tests pass across six Playwright projects (`mobile`, `desktop`, `mobile-short`, `mobile-landscape`, `mobile-tiny`, `mobile-tiny-landscape`); `typecheck`, `lint`, `test` and `build` are green.

Two verification lessons are worth carrying past this branch, both from guards that reported success on a broken state:

- **A guard that cannot fail is worse than no guard.** The lawn collapsed to 0x0 twice during U6, and a verifier reported "all layout claims hold" on the collapsed state — every claim was about elements it could still find, none about size. Mapping over an empty NodeList and filtering to failures yields `[]`, which passes. `expectEveryKeyReachable` now counts to four before probing, for the same reason.
- **Read the whole test summary.** A `tail -2` on a Playwright run hid a "3 failed" line above the passing count, and this branch nearly reported green on it.

## Definition of Done

- On every configured Playwright project — portrait and landscape — the pad is fully on screen with all keys reachable and no playing surface has scrollable overflow. All measurements in this plan are Chromium with device emulation; no WebKit engine is exercised anywhere in CI, so iOS behaviour is inferred, not verified.
- CI runs the e2e suite, and at least one configured viewport can fail on a play-column height regression, and one on an over-shrunken landscape lawn. Renaming or splitting the arrow-pad spec cannot silently empty those projects, and a stray `test.only` cannot exit 0 with the guards skipped.
- Every new selector matches exactly the surfaces its comment names.
- The lawn's behaviour when a run finishes matches the comment that describes it, pinned by a test in both orientations.
- No dead or duplicated CSS remains from the arrow-pad work, and every code comment in the touched CSS describes what the code does.
- `mockups/landscape/README.md` carries renders and measurements for all three playing surfaces, matching what shipped.

---

## Known Gaps at Merge

Two things this branch measured and did not fix. Both are recorded so the next reader inherits numbers rather than re-deriving them.

- **Reviewing a 16x16 board in landscape is cramped** — 10.6px tiles at 667x375, 8px at 568x320, against a geometric ceiling of ~11px on a 375px-tall screen. Belongs to issue #23's 16x16 legibility review (due before 2026-11-29), not here.
- **Archived-result route toggles are unactionable on short viewports** (issue #43). Pre-existing, surfaced by the new viewports rather than caused by them — which is why `shortViewportProjects()` is scoped to the arrow-pad spec: run unscoped, that failure's red would bury the signal these projects were added for.

One process rule came out of this work and now lives in `AGENTS.md`: **mockups belong in `mockups/`**, in a per-decision subdirectory with a README mapping every file — render, don't draw; measure, don't estimate. It was written after landscape option renders were put in a scratch directory instead.
