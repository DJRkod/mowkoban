---
title: Readable Archived Result Board - Plan
type: feat
date: 2026-08-25
topic: readable-archived-result-board
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Readable Archived Result Board - Plan

## Goal Capsule

- **Objective:** Turn the archived result screen from a flat mowed rectangle into something a player can read a route against — the original lawn underneath, the optimal route and the player's own route drawn on top, each independently switchable.
- **Product authority:** `MKB Archive.txt`, five changes the owner wrote against the live archive view. Four are taken as written; the fifth ("a separate toggle for your own path") needs a capability that does not exist yet, and this plan supplies the smallest one that works.
- **Product Contract preservation:** Product Contract unchanged. Planning added the Planning Contract, Implementation Units, Verification Contract, and Definition of Done below; no R-ID was rewritten, renumbered, or dropped.
- **Open blockers:** None.

---

## Product Contract

### Summary

Archived results render the date's original lawn instead of a uniformly mowed one, with two independent overlay toggles — the optimal route and the player's own route. The player's own route becomes available by storing the winning move sequence on the device at submit time. Three lines of copy change alongside: the archive-play lateness warning is removed, the all-player average is relabelled, and the route note stops claiming the optimal route is unique.

### Problem Frame

An archived result today is a completed board, and a completed board is featureless. Every mowable tile is drawn `Mowed`, because the client does not keep the move list once a result is recorded and synthesizes the lawn as fully mown (`apps/web/src/attempt/AttemptFlow.tsx:182-211`). The gold optimal-route line is then drawn across a blank field: the route is visible, but nothing it passes over is. A player cannot see which tiles were tall grass, where the rocks forced a detour, or why the optimal route bends where it bends.

The same screen carries a warning written for a player about to start an archive run — "Archive play. Results record as late and never count as official." — which stays on screen for a date that was played weeks ago and whose result the player is now examining. It sets an expectation that is already moot by the time most people read it.

The cost is that the archive's most interesting artifact, the optimal route, is unreadable at exactly the moment it becomes available.

### Key Decisions

- **The original lawn and the route annotations appear together, gated on route reveal.** A board shows grass and tall grass only when its optimal route has been revealed — the same instant the date's successor is released and the viewer holds a result (`CONCEPTS.md`, Optimal). This keeps today's recap untouched: a player who finishes and reloads still sees their own mown lawn, which is the completion payoff. It also means the toggles never appear on a board that has nothing to annotate.
- **The player's own route is stored on the device, not on the server.** Nothing persists it today: the client drops the move list on submit, the server replays `directions` as referee and writes a result row without them, and the attempts table that does hold moves is documented write-only and skipped entirely for anonymous players (`services/api/src/score/routes.ts:137`). Writing the winning sequence to local storage at submit time mirrors the existing per-date `FinalPose` precedent (`apps/web/src/attempt/storage.ts:32`), costs no API change, and adds no player route data to the server. The price is stated plainly in R8: it works on the device you played on, for results recorded after this ships.
- **Both copy replacements apply everywhere the strings appear.** "Everyone who finished on time" and the gold-line note both live in `AttemptFlow`, which the archive and today's play share. The replacements read correctly in both places, and scoping either one to the archive would mean threading a prop through a shared component to produce two labels for one number.
- **Both toggles default on, and the choice persists across dates.** The point of the change is to make the archived board readable; defaulting the overlays off would ship a bare lawn under a score card. The toggles exist so a player can strip back to the plain board, which is the less common intent.
- **Removing the archive-play warning leaves the Open Beta banner standing.** The two are branches of one conditional; only the archive-play branch was named for removal, and the Open Beta line makes a different claim that is still true.

### Requirements

**Copy**

- R1. The archive day view no longer warns that archive play records late.
- R2. An Open Beta archive date still shows its Open Beta banner.
- R3. The all-player average is labelled "Average above optimal" wherever it renders.
- R4. The route note reads "One optimal route is shown."

**The readable board**

- R5. A result board whose optimal route is revealed renders the date's original lawn — grass, tall grass, rocks, fences — in place of a uniformly mowed one.
- R6. A result board with no revealed route renders exactly as it does today.
- R7. The mower marker keeps its current position and facing on both boards.

**Route overlays**

- R8. A player's own route renders on a result board only when this device holds the route for that date.
- R9. The own route is visually distinct from the optimal route, and where the two coincide the optimal route stays legible.
- R10. Each overlay has its own toggle, and the two are independent.
- R11. Both toggles start on.
- R12. A toggle choice persists across dates and across sessions on that device.
- R13. Completing a scored run stores that run's move sequence on the device for that date.
- R14. Replay carries no annotations and no toggles.

### Which lawn renders

```mermaid
flowchart TB
  A[Result board] --> B{Is this date's optimal route revealed?}
  B -->|no| C[Mowed lawn, no overlays, no toggles]
  B -->|yes| D[Original lawn: grass, tall grass, rocks, fences]
  D --> E{Does this device hold the player's own route?}
  E -->|no| F[Optimal route toggle only]
  E -->|yes| G[Optimal route toggle + own route toggle]
```

### Archived result screen composition

```mermaid
flowchart TB
  H[Date] --> I[Time and move count]
  I --> J[Original lawn with route overlays and mower marker]
  J --> K[Overlay toggles]
  K --> L[Score card, dismissible to view the board]
```

### Key Flows

- F1. Reviewing an archived date played on this device
  - **Trigger:** The player opens an archived date whose successor has been released and for which they hold a result.
  - **Steps:** The original lawn renders with both routes drawn and the score card over it; the player dismisses the card to see the board, and switches either overlay off to compare.
  - **Outcome:** The player can see which tiles were tall grass, where their own route diverged from the optimal one, and what each detour cost.
- F2. Reviewing an archived date played elsewhere or before this shipped
  - **Trigger:** Same as F1, but no move sequence is stored on this device.
  - **Steps:** The original lawn renders with the optimal route and its toggle. Nothing offers a route that cannot be drawn.
  - **Outcome:** The player gets the readable board and the optimal route; the own-route affordance is absent rather than present-and-empty.
- F3. Finishing the current puzzle
  - **Trigger:** The player completes the day's lawn and the result records.
  - **Steps:** The finished lawn stays on screen with the score over it, as today. The run's move sequence is stored for that date. The average is labelled "Average above optimal".
  - **Outcome:** No visible change to the finish moment beyond the relabelled average; the stored route makes F1 possible once the date is archived.

### Acceptance Examples

- AE1. **Covers R5, R6.** Given the current puzzle is finished and the page is reloaded, the recap shows the mowed lawn with no overlays and no toggles.
- AE2. **Covers R8.** Given an archived result recorded before this shipped, the own-route toggle is absent from the screen — not present and disabled.
- AE3. **Covers R1, R2.** Given an Open Beta archive date, the Open Beta banner renders and no lateness warning appears.
- AE4. **Covers R11, R12.** Given a first visit to any archived result, both overlays are drawn. Given the optimal-route toggle is then switched off, the next archived result opened in a later session draws only the own route.
- AE5. **Covers R14.** Given a Replay started from an archived recap, no route is drawn and no toggles render.
- AE6. **Covers R3.** Given today's result screen, the average is labelled "Average above optimal".
- AE7. **Covers R9.** Given a run that matched the optimal route exactly, both overlays on, the optimal route remains identifiable rather than hidden under the own route.

### Scope Boundaries

- No player route is stored on the server, and no existing result is backfilled with one. Routes recorded before this ships are gone.
- The lateness rules are unchanged. Only the pre-emptive banner goes; the result screen's "counts as late" line and the archive list's `late` tag stay.
- The archive list rows are untouched.
- Replay is untouched, including its no-annotations rule.
- Overlays do not extend to the current puzzle's recap, even though a player's own route is not a spoiler there. Annotations follow the reveal gate as a single rule.

#### Deferred to Follow-Up Work

- Pruning stored routes. `FinalPose` already accumulates one entry per played date without bound, so this follows an existing precedent rather than setting one; the route string is larger but still small against a 5 MB budget.
- Carrying the player's own route across devices, which would need a server-side field and would only apply to results recorded after that change.

### Dependencies and Assumptions

- The route reveal gate is unchanged: an archived date with a recorded result always has its optimal route, by construction, so there is no waiting state for the readable board to render.
- Local storage is already the per-date persistence mechanism for this flow (`apps/web/src/attempt/storage.ts`), and a stored route is a small string per date.
- Relabelling the all-player average drops the population qualifier from the visible text. The figure still covers on-time finishers only; `CONCEPTS.md` remains the definition of record.

### Sources

- `apps/web/src/attempt/AttemptFlow.tsx:182-211` — the synthesized all-mowed board and the comment recording why the move list is gone.
- `apps/web/src/attempt/AttemptFlow.tsx:641`, `:780` — the two shared strings.
- `apps/web/src/archive/ArchiveView.tsx:130-141` — the archive-play warning and its Open Beta sibling.
- `apps/web/src/board/OptimalPath.tsx` — the existing overlay, its coordinate space, and its archived-only rule.
- `services/api/src/score/routes.ts:137`, `:506-518` — the write-only attempts table and the result row that omits `directions`.
- `packages/api-contract/src/score.ts:50` — `directions` on the submit request, received and discarded.
- `apps/web/src/attempt/storage.ts:32` — the `FinalPose` per-date local-storage precedent.
- `CONCEPTS.md` — Optimal (the reveal gate), Recap, Replay (no annotations of any kind).

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Store the route when the result records, not when the lawn is completed.** The obvious site is `finish()` beside `saveFinalPose` (`apps/web/src/attempt/AttemptFlow.tsx:437`), and it is wrong. A completed run whose submission comes back `already-played` never becomes this date's result, but the route would already be stored — and would then be drawn beside a recorded result it did not produce, with a path length that contradicts the move count on the card. `recorded()` (`:495`) is the only site where the route and the result are known to be the same run.
- KTD2. **Refuse to draw an own route whose length disagrees with the result's move count.** A cheap presence check would render whatever is in storage; comparing `route.length` against `displayResult().moves` makes the guard fail when they disagree instead of drawing a lie. This covers routes written by an earlier version of the format, a partially-written entry, and any path KTD1 did not anticipate.
- KTD3. **Gate the original lawn on the synchronous reveal predicate, not the fetched solution.** `revealed()` (`:166`) is computed from the date and the clock; `solution()` arrives from a network call moments later. Gating tiles on `solution()` would render the mowed lawn first and flip it to grass when the fetch lands. The lawn keys on `revealed()`, the gold overlay on `solution()`, so only the overlay appears late.
- KTD4. **On a revealed date the original lawn wins over the live finished board.** `finishedBoard()` currently prefers the in-memory played board when one exists, which is what a player sees immediately after finishing. Preferring the original lawn on revealed dates means an archive run someone just completed and an archive result someone is revisiting render identically — one rule instead of two. The cost is that finishing an archive run no longer ends on a mown lawn; the daily puzzle, which is never revealed at finish time, keeps that beat untouched.
- KTD5. **Generalize the existing overlay into a two-variant route component rather than copying it.** Both routes are the same geometry — a polyline through cell centres walked from `level.start` — differing only in stroke treatment and whether an arrowhead is drawn. The alternative duplicates the walk, and a future fix to the coordinate maths would have to land twice.
- KTD6. **The overlay preference is a module-level signal seeded from local storage, mirroring the theme registry.** `apps/web/src/styles/themes.ts` already solves exactly this problem — a global reactive preference that survives reload and exposes a reset for tests. Following it keeps one persistence idiom in this app instead of two.
- KTD7. **Delete the banner assertion rather than re-pinning it, and add the guard that is missing underneath.** `apps/web/test/archive.test.tsx:226` pins a lateness commitment, not wording, so there is no new string to paste in. The commitment itself survives on two other surfaces — the archive list's `late` tag (guarded at `apps/web/e2e/archive.spec.ts:40,81`) and the result screen's "counts as late" line (`apps/web/src/attempt/AttemptFlow.tsx:603`, **guarded nowhere**). Removing the banner without adding that assertion would leave the whole post-play lateness claim untested.

### Assumptions

Recorded rather than confirmed, because this run proceeded without a scoping check.

- The toggles belong below the board, beside the existing route note, rather than inside the score card or in a settings surface. The note already occupies that position and reads as a caption for the annotations.
- "Both toggles start on" means the stored preference is absent, not that every visit resets. A player who switches an overlay off keeps it off.
- The own-route toggle's absence when no route is stored (R8) applies to the toggle only. The optimal-route toggle still renders, so the controls region never disappears entirely on a revealed board.
- Toggling an overlay off does not revert the lawn to mowed. The lawn follows the reveal gate alone (KTD3), so it does not flicker as the player compares.

### High-Level Technical Design

The own route is the only genuinely new data path. It has one write site, one read site, and a gate between them.

```mermaid
flowchart TB
  A[Player completes the lawn] --> B["finish(): submit directions"]
  B --> C{Submission outcome}
  C -->|rejected / already-played| D[Nothing stored]
  C -->|recorded| E["recorded(): save route for this date"]
  E --> F[localStorage: mowkoban:route:DATE]
  F --> G[Recap or archive view loads the date]
  G --> H{"route.length === result.moves?"}
  H -->|no| I[No own route, no own-route toggle]
  H -->|yes| J[Own route available, toggle rendered]
```

### Sequencing

U1 is independent and can land first or alone. U2, U3, and U4 are independent of each other and all feed U6. U5 and U6 both edit the result render block in `AttemptFlow.tsx` and are easiest to land in that order. U7 verifies the whole surface and needs everything before it.

---

## Implementation Units

### U1. Copy replacements and the assertions underneath them

- **Goal:** Land R1-R4 and move the three assertions they break, treating each by what it was protecting rather than pasting the new text in.
- **Requirements:** R1, R2, R3, R4. Covers AE3, AE6.
- **Dependencies:** none.
- **Files:**
  - `apps/web/src/archive/ArchiveView.tsx` — remove the archive-play branch; collapse the `Show`/fallback into a plain `Show when={isBetaDate(date)}` so the Open Beta banner keeps rendering.
  - `apps/web/src/attempt/AttemptFlow.tsx` — relabel the average (`:641`); replace the route note (`:780`).
  - `apps/web/test/archive.test.tsx` — delete the banner assertion at `:226` and the test that owns it; re-point or delete `:216`.
  - `apps/web/test/attempt.test.tsx` — update the route-note assertion at `:372`; add the missing lateness guard.
  - `apps/web/e2e/archive.spec.ts` — replace the banner expectation at `:96`.
- **Approach:** Per KTD7, the two archive assertions are not wording updates. `:226` asserted the banner is present, which is now false, so the assertion and its `it` block go. `:216` asserted a beta date does *not* show the banner — after removal that can never fail for any date, so it is vacuous; delete it rather than leave a guard that cannot go red. In its place add an assertion that the result screen's `.attempt__late` line renders for a late result, which is where the lateness commitment now lives alone and is currently untested. `attempt.test.tsx:372` is a plain wording change. The six `all-players-average` assertions read the `data-slot` attribute and the numeric value, not the label, so R3 breaks none of them.
- **Patterns to follow:** `docs/solutions/best-practices/user-facing-copy-is-a-tested-contract.md` — the wording-versus-commitment split, and the bundle-grep verification rather than a source grep.
- **Test scenarios:**
  - Covers AE3. A non-beta archived date renders no lateness warning anywhere in the day view.
  - Covers AE3. An Open Beta archived date still renders its Open Beta banner.
  - A recorded late result renders the "counts as late" line on the result screen. (New guard; must fail if that line is deleted.)
  - Covers AE6. The all-player average line reads "Average above optimal" and still carries the signed one-decimal figure, including a genuine `+0.0`.
  - The route note on a revealed archived date reads "One optimal route is shown."
- **Verification:** `pnpm --filter @mowkoban/web test` passes. A production build's bundle contains neither "record as late" nor "Everyone who finished on time"; source-only greps do not count.

### U2. Overlay visibility preference

- **Goal:** A global, persisted, reactive pair of booleans controlling which route overlays draw.
- **Requirements:** R10, R11, R12. Covers AE4.
- **Dependencies:** none.
- **Files:**
  - `apps/web/src/board/overlays.ts` (new) — the signal pair, the storage read/write, and a test reset export.
  - `apps/web/test/overlays.test.ts` (new).
- **Approach:** Per KTD6, mirror `apps/web/src/styles/themes.ts`: a module-level signal, a single storage key holding both flags, a lazy seed on first read, and a `resetOverlaysForTest()` export so suites do not leak state between cases. Both flags default true when the key is absent, unparseable, or storage throws. Every storage access is wrapped the way `storage.ts` wraps its own — a private-mode browser must degrade to in-memory defaults, never throw.
- **Patterns to follow:** `apps/web/src/styles/themes.ts` for the signal-plus-storage shape and the test reset; `apps/web/src/attempt/storage.ts` for the try/catch-and-ignore discipline on every localStorage call.
- **Test scenarios:**
  - Covers AE4. With no stored preference, both flags read true.
  - Setting a flag false persists it; a fresh module read returns false.
  - A corrupt or non-JSON stored value falls back to both true rather than throwing.
  - Storage that throws on read and on write leaves the flags usable in memory.
  - The two flags are independent: setting one does not move the other.
  - `resetOverlaysForTest()` restores both to true and clears the stored value.
- **Verification:** The new suite passes and the flags survive a simulated reload within the test.

### U3. Own-route capture and storage

- **Goal:** Persist the winning move sequence for a date at the moment its result is recorded, and read it back with a validity check.
- **Requirements:** R13. Partially serves R8.
- **Dependencies:** none.
- **Files:**
  - `apps/web/src/attempt/storage.ts` — `saveOwnRoute(date, directions)` and `loadOwnRoute(date)` beside the `FinalPose` pair.
  - `apps/web/src/attempt/AttemptFlow.tsx` — call the save from `recorded()`.
  - `apps/web/test/storage.test.ts` (extend, or create if absent).
  - `apps/web/test/attempt.test.tsx` — the call-site scenarios.
- **Approach:** Key on `mowkoban:route:<date>`, distinct from `mowkoban:attempt:<date>` so `clearAttempt` does not remove it. `loadOwnRoute` validates the parsed value is an array of `U`/`D`/`L`/`R` and returns null otherwise, matching `loadFinalPose`'s shape-check-then-null discipline. Per KTD1 the save fires in `recorded()` (`AttemptFlow.tsx:495`) — where the recorded result and the move list are known to be the same run — and specifically **not** in `finish()`, where an `already-played` rejection would leave a route with no matching result.
- **Patterns to follow:** `apps/web/src/attempt/storage.ts:26-54` — the key builder, the try/catch, and the parse-then-validate-then-null read.
- **Test scenarios:**
  - A recorded submission stores the run's move sequence under the date's route key.
  - A submission rejected as `already-played` stores no route, even though the lawn was completed.
  - A terminally rejected submission (illegal or incomplete route) stores no route.
  - `clearAttempt` for a date leaves that date's stored route in place.
  - `loadOwnRoute` returns null for absent, non-JSON, non-array, and bad-direction values.
  - A storage write that throws does not break the result screen.
- **Verification:** `pnpm --filter @mowkoban/web test` passes, including a case asserting the `already-played` path stores nothing.

### U4. Two-variant route overlay

- **Goal:** One overlay component that draws either the optimal route or the player's own route, visually distinguishable when superimposed.
- **Requirements:** R9. Covers AE7.
- **Dependencies:** none.
- **Files:**
  - `apps/web/src/board/OptimalPath.tsx` — generalize to take a variant; keep the module's archived-only docblock accurate.
  - `apps/web/src/board/board.css` — own-route classes alongside the existing `.board__path-*` set.
  - `apps/web/test/board.test.tsx` or a new `apps/web/test/routepath.test.tsx`.
- **Approach:** Per KTD5, keep the single `points()` walk and parameterize the presentation. The own route draws underneath the optimal route so a coincident pair still reads as gold on top, and takes a contrasting stroke plus a different weight so the two are separable where they diverge. Retain the existing dark under-stroke idiom so both routes stay legible against grass, tall grass, and rock. The existing `.board__path` positioning and `z-index` are shared; only the stroke classes differ. No theme registration is required — `apps/web/src/styles/theme-inverted.dev.ts` scopes tiles, fences, and the player marker, not paths.
- **Patterns to follow:** `apps/web/src/board/OptimalPath.tsx` for the coordinate space and the SVG `viewBox` convention; `apps/web/src/board/board.css:129-165` for the under/over stroke pairing.
- **Test scenarios:**
  - Covers AE7. Both variants rendered for the same direction list produce polylines with identical point sequences and different stroke classes.
  - Covers AE7. With both overlays mounted, the optimal route's element follows the own route's in document order.
  - A single-move route renders a polyline with two points and does not throw.
  - An empty direction list renders the start marker without an arrowhead and does not throw.
  - The rendered `viewBox` matches the level's column and row counts for a non-square board.
- **Verification:** The overlay suite passes and `pnpm --filter @mowkoban/web typecheck` is clean.

### U5. The original lawn on revealed result boards

- **Goal:** A result board whose route is revealed shows the date's real tiles; every other result board is unchanged.
- **Requirements:** R5, R6, R7. Covers AE1.
- **Dependencies:** none.
- **Files:**
  - `apps/web/src/attempt/AttemptFlow.tsx` — `finishedBoard()` (`:199-211`).
  - `apps/web/test/attempt.test.tsx`, `apps/web/test/archive.test.tsx`.
- **Approach:** Per KTD3, branch on `revealed()`, not `solution()`. When revealed, build the board from `createBoardState(lvl)` unmodified — the pristine grid already carries grass, tall grass, rocks, and a mowed start tile — and per KTD4 prefer it over the live played board so archive play and archive viewing agree. When not revealed, keep the existing behaviour exactly: the live board when present, otherwise the all-mowed synthesis. The stored `FinalPose` continues to place the mower on both branches (R7), so this is a change to the grid only.
- **Test scenarios:**
  - Covers AE1. A finished current-puzzle recap after reload renders mowed tiles and no grass.
  - An archived date with a revealed route renders grass and tall grass tiles.
  - Covers R7. The mower sits on the stored final pose with its stored facing on both the mowed and the original lawn.
  - A revealed date with no stored pose falls back to the level's start cell.
  - A revealed date renders the original lawn before the solution fetch resolves, and does not change tiles when it does.
  - Rock tiles and fences render identically on both branches.
- **Verification:** `pnpm --filter @mowkoban/web test` passes, including a case that asserts tile classes before the solution promise settles.

### U6. Toggles wired into the archived result view

- **Goal:** Render the two overlays and their controls on revealed result boards, honouring the stored preference and the own-route validity gate.
- **Requirements:** R8, R9, R10, R11, R14. Covers AE2, AE4, AE5.
- **Dependencies:** U2, U3, U4, U5.
- **Files:**
  - `apps/web/src/attempt/AttemptFlow.tsx` — the result render block (`:738-785`).
  - `apps/web/src/attempt/attempt.css` — the controls region.
  - `apps/web/test/attempt.test.tsx`, `apps/web/test/archive.test.tsx`.
- **Approach:** Load the date's own route once alongside the existing solution effect, and expose it only when KTD2's length check against `displayResult().moves` passes. The `Board` overlay slot takes both routes; pass whichever the preference flags currently allow. Place the controls where the route note already sits, so the note reads as their caption, and render the whole region only when `revealed()`. The own-route toggle renders only when a valid route exists (R8) — absent, not disabled. `Replay` receives no overlay prop and no controls (R14), which the existing component boundary already enforces.
- **Patterns to follow:** the existing `overlay={...}` prop on `Board` (`AttemptFlow.tsx:748`) and its `Show when={solution()}` gate; the `actions` class used by the neighbouring button rows.
- **Watch for:** `apps/web/test/archive.test.tsx:291` asserts every archived date renders `.board__path`. That assertion currently depends on nothing; after this unit it depends on the optimal-route flag defaulting on, so a preference left false by an earlier case in the file would fail it for an unrelated reason. Reset the preference between cases using U2's test helper.
- **Test scenarios:**
  - Covers AE2. An archived result with no stored route renders the optimal-route toggle and no own-route toggle.
  - A stored route whose length disagrees with the result's move count renders neither the own route nor its toggle.
  - Covers AE4. With both flags true, both overlays render; switching the optimal flag off removes that overlay and leaves the own route.
  - Covers AE4. A preference set on one date is honoured on the next archived date opened.
  - Covers AE5. A Replay started from a revealed recap renders no overlay elements and no toggles.
  - A non-revealed result renders no controls region at all.
  - Toggling an overlay off leaves the lawn tiles unchanged.
  - The controls carry accessible labels and are reachable by keyboard.
- **Verification:** `pnpm --filter @mowkoban/web test` passes; `pnpm lint` and `pnpm typecheck` are clean.

### U7. End-to-end coverage of the archived result screen

- **Goal:** Prove the surface works in a real browser against a production build.
- **Requirements:** R1, R5, R8, R10. Covers AE2, AE3.
- **Dependencies:** U1, U2, U3, U4, U5, U6.
- **Files:**
  - `apps/web/e2e/archive.spec.ts`.
  - `apps/web/e2e/.generated/fixture.json` if the existing fixture cannot express an unmowed lawn with tall grass.
- **Approach:** Extend the existing archive spec rather than adding a parallel one. The banner expectation at `:96` inverts to an absence check. Add coverage that a revealed archived date shows unmowed tiles, renders the optimal route, and toggles it off and back. Own-route coverage needs no clock manipulation: every archive date is already past its reveal boundary, so playing one records a result and makes the route available on the next visit. Drive it through that play-then-revisit sequence rather than seeding storage directly — seeding would prove the renderer and skip KTD1, which is the part most likely to be wrong.
- **Execution note:** The e2e suite runs against a production build; anything gated on a dev-only path will not be exercisable here.
- **Patterns to follow:** `apps/web/e2e/archive.spec.ts:40,81` for the played-row locators; `docs/solutions/developer-experience/playwright-e2e-prod-build-cannot-exercise-dev-only-features.md` for what the prod-build suite cannot reach.
- **Test scenarios:**
  - Covers AE3. A non-beta archived day view shows no lateness warning; an Open Beta day view still shows its banner.
  - A revealed archived date renders unmowed tile classes and a visible optimal route.
  - Switching the optimal-route toggle off hides the route; switching it back on restores it.
  - Covers AE2. An archived date never played in this browser shows no own-route toggle.
  - A date played in this browser and revisited after reveal shows both routes.
- **Verification:** `pnpm --filter @mowkoban/web e2e` passes both the prod and dev Playwright configs.

---

## Verification Contract

| Gate | Command | Applies to |
|---|---|---|
| Types | `pnpm typecheck` | U1-U7 |
| Lint | `pnpm lint` | U1-U7 |
| Unit and component tests | `pnpm -r test` | U1-U6 |
| Browser tests | `pnpm --filter @mowkoban/web e2e` | U7 |
| Removed copy is really gone | `pnpm --filter @mowkoban/web build`, then grep `apps/web/dist/assets/main-*.js` for "record as late" and "Everyone who finished on time" — both must be zero | U1 |

The bundle grep is a gate, not a formality: the source tree keeps both phrases in code comments after this change, so a source grep reports a number that has nothing to do with what ships.

---

## Definition of Done

- Every R1-R14 is met, and each of AE1-AE7 has a test that fails when its behaviour is removed.
- A revealed archived result renders the date's original lawn with both overlays and their toggles; today's recap after a reload is byte-for-byte the screen it is now, apart from the relabelled average.
- An archived result with no stored route renders the readable board and the optimal route, with no own-route affordance.
- The result screen's lateness line has a test that fails if the line is deleted — the guard that the removed banner's assertion was standing in for.
- All five gates in the Verification Contract pass, including the bundle grep.
- `CONCEPTS.md`'s Recap entry is updated to describe the revealed-date board, since it currently states the completed lawn stays on screen.
