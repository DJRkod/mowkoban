---
title: Halloween Theme - Plan
type: feat
date: 2026-09-18
topic: halloween-theme
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Halloween Theme - Plan

## Goal Capsule

- **Objective.** Ship a Halloween skin that takes over the board on 31 October and remains a permanent theme-picker option afterwards. Making that possible means the theme system stops assuming every theme has the shipped default's exact sprite counts.
- **Product authority.** This plan owns the theme and the theme contract it depends on. The hand-authored *board* for Halloween and the exact optimal solver are separate work and are not active scope here. Where this plan and the Product Contract disagree, the Product Contract wins; where the plan and the repo's existing conventions disagree, the conventions win.
- **Execution profile.** Nine units, dependency-ordered, each landable on its own. U1 and U2 changed a contract every theme depends on and landed first and separately (PR #67). U9 owns the earned-the-theme question and is landable next, independently of everything else. U8 is the only unit that can fail for reasons outside this plan.
- **Open blocker.** Two fence sprites are unexported (#62). Fence pieces are position-semantic, so a theme missing one cannot register at all — this blocks U6 and therefore the ship, and it is not work this plan does. The precache gap formerly tracked as #63 is now U7, in scope, because R16 cannot be met without it.
- **Stop conditions.** Stop and ask if: the fence sprites do not arrive and the date approaches; the variant-count change in U1 forces a change to how boards are generated or scored (it should not — themes never affect playability); or U8 shows the existing no-new-sprite-requests assertion still cannot fail.
- **Tail ownership.** This plan does not name a branch or landing strategy. Follow repo convention, and prefer landing U1 and U2 ahead of the rest so a contract change is reviewable without the art alongside it.

---

## Product Contract

### Summary

A Halloween theme that activates itself for every player on 31 October, hands each player's own selection back on 1 November, and from that first Halloween onward sits permanently in the theme picker. Variant counts become a property of each theme rather than a global constant, so a theme need not mirror the shipped default's sprite set.

### Problem Frame

The game ships exactly one production theme. A second one was always the point of building a theme system, but the system was built around the only theme that existed: the number of art variants per tile category is a module-level constant, and the stylesheet rules that select variant art are unscoped and name the default theme's files directly. A theme shaped differently cannot be registered at all — registration fails on the missing slots before anything reaches the board.

Meanwhile a complete Halloween art set exists, drawn by hand, sitting outside the repo's theme directories. Its shape does not match the default's: three mowed variants rather than four, one rock rather than two. Nothing about those counts is canonical — they are simply what the first theme happened to have — but they are currently load-bearing.

Halloween is also a date that cannot move. The puzzle calendar rolls at midnight US Central for every player simultaneously, while the closest existing precedent for date-driven UI keys on the viewer's own device date. Those two clocks disagree for several hours each evening west of Central, and on this particular night the disagreement is between the board a player is looking at and the art it is drawn in.

### Key Decisions

- **Activation overrides any saved selection, and the selection is handed back afterwards** (session-settled: user-directed — chosen over honoring explicit picks, making Halloween sticky, or prompting on 1 November: Halloween is a shared one-day event, and nobody should be trapped in art they dislike or have a preference silently rewritten). The override is computed, never written. The stored selection is not modified, so 1 November is correct even for a player who does not open the app until 3 November.

- **Activation keys on the puzzle date, not the viewer's device date.** The skin then always matches the board on screen. Keying on the device date instead misaligns them on both evenings west of Central: the Halloween board arrives in ordinary art, and the Halloween art arrives over the following day's board.

- **The theme is hidden until its first Halloween, and after that it is earned by finishing the puzzle** (session-settled: user-directed — chosen over listing it permanently to everyone from the first Halloween: finishing the board is what earns the look, and a player who never played it should not keep it). Finishing late counts; finishing on time is not required. On an activation day the theme is offered to everyone regardless of whether they have earned it, so nobody is trapped mid-puzzle by a look they tried and wanted back.

  This supersedes an earlier version of this decision, which listed the theme permanently to everyone from its first Halloween on the grounds that doing so needed no per-player state. That rationale no longer applies: the unlock *is* per-player state, and the cost of holding it turned out to be small because the server already reports which dates a player has finished.

- **The picker appears on the activation day, with a working escape hatch** (session-settled: user-directed — chosen over debuting the picker the following day or letting the override re-assert over a player's choice: a visible control that ignores the player would be worse than no control). A selection made during an activation day holds for the rest of that day.

- **Variant counts belong to the theme** (session-settled: user-directed — chosen over the existing global constant: there is nothing canonical about the default theme having two rocks and four mowed tiles). Each theme declares what it provides and the board selects among only those.

- **The theme restyles the whole page, not the board alone** (session-settled: user-directed — chosen over tiles-only and tiles-plus-tints after reviewing rendered variants: only the full treatment reads as finished). The rendered comparison changed the answer rather than confirming it. The middle option was the weakest of the three, not a compromise between the other two: a green primary control sitting under an orange board on a dark page reads as a theme applied halfway, while leaving the page untouched at least reads as deliberate. Variants are in `mockups/halloween-theme/`.

- **The activation rule is data on a theme, not a Halloween special case.** Further seasonal boards are already anticipated, so a second holiday theme should need art and a date, not another branch in the resolver.

Theme resolution, including the escape hatch:

```mermaid
flowchart TB
  A[App boot, or midnight US Central rollover] --> B{Is the current puzzle date an activation date?}
  B -->|No| C{Stored selection, still registered AND still offered to this player?}
  C -->|Yes| D[Use the stored selection]
  C -->|No| E[Use the shipped default]
  B -->|Yes| F{Has the player chosen a theme today?}
  F -->|Yes| G[Use that choice for the rest of the day]
  F -->|No| H[Use the seasonal theme]
```

### Requirements

**Seasonal activation**

- R1. On the puzzle date 31 October, and every 31 October thereafter, the Halloween theme is active for every player regardless of what they had selected.
- R2. Activation is determined by the current puzzle date, so the active skin always matches the board being served.
- R3. Activation and deactivation happen with no announcement, prompt, badge, or copy change.
- R4. A session left open across an activation or deactivation boundary changes skin without a reload. While a player is actively playing a scored run the calendar-driven change is held and applied the moment they stop playing; a change the player makes themselves always takes effect at once, mid-run included.
- R5. Once the activation date passes, each player's own selection is active again, including for a player whose first visit is days later.
- R6. Activation never modifies a player's stored selection.

**Picker availability**

- R7. Before its first activation date, the Halloween theme is not offered in the picker.
- R8. From its first activation date onward, the Halloween theme is offered in the picker only to a player who has earned it, and once offered it stays offered permanently.
- R9. During an activation day a player may select any offered theme, and that selection is active for the remainder of that day. On an activation day the seasonal theme counts as offered to every player, earned or not.
- R10. A selection made during an activation day becomes that player's stored selection.

**Theme contract**

- R11. A theme declares how many art variants it provides for each variant-bearing tile category, and the board selects only among the variants that theme provides.
- R12. The variant-bearing categories are mowed grass, unmowed grass, tall grass, and rock. Position-semantic sprites — the four player facings and the four fence pieces — remain required in full for every theme.
- R13. A theme whose variant counts differ from the shipped default registers successfully and renders its own art, not the default's.
- R14. Registration still fails loudly, naming the offender, when a position-semantic sprite is missing.
- R15. The Halloween theme is complete on its own terms with three mowed variants, one unmowed, one tall, one rock, four player facings, and four fence pieces.

**Earning the theme**

- R24. The theme is earned by finishing a 31 October puzzle — a recorded result for that date. Finishing late counts exactly as much as finishing on time; only finishing at all is required.
- R25. A player who has not earned it still sees it, and can switch freely to and from it, for the whole of an activation day. Losing it is what happens the following day, not during the day.
- R26. Once earned, the theme stays offered when the app cannot reach the server, and follows a signed-in player to another device.
- R27. A stored selection naming the seasonal theme is not honoured by a player who has not earned it. Such a player falls back to the default rather than keeping a theme they never finished for.

**Offline and delivery**

- R16. The Halloween art is cached ahead of the activation date, so a player who opens the app offline on 31 October sees the theme rather than missing art.
- R17. Deploy date and activation date are independent: shipping the art early must not make the theme visible in the picker or active on the board before its activation date.

**Visual reach**

- R18. The Halloween theme restyles page surfaces, background and text alongside the board's tiles.
- R19. Interactive colour follows the active theme, so primary controls, the current navigation item and the picker's own pressed state move off the default accent.
- R20. Text and controls under the Halloween theme stay legible to the same standard as the default theme, in both light and dark system settings.

**Choice and persistence**

- R21. A choice made during an activation day survives a reload and a closed tab, and holds for the remainder of that day.
- R22. Choosing the theme already on screen counts as a choice, including when it is on screen because the calendar put it there rather than because the player picked it.

**Legibility**

- R23. Tall grass is distinguishable from mowed and unmowed grass at the smallest tile size the calendar serves, under every registered theme. Tall grass is the only tile costing two moves, and 31 October produces official results, so misreading it moves real numbers.

### Key Flows

- F1. Halloween arrives
  - **Trigger:** The puzzle date rolls over to 31 October at midnight US Central.
  - **Steps:** The active theme resolves to Halloween for every player. Sessions already open re-resolve and change skin in place. The picker becomes visible, now offering two themes — to everyone, whether or not they have earned the theme yet, since nobody can have finished today's board before playing it.
  - **Outcome:** Every player sees the Halloween art over the day's board, with no message explaining it.
  - **Covered by:** R1, R2, R3, R4, R8, R25

- F2. A player would rather have the ordinary art
  - **Trigger:** A player on the activation day opens the picker and selects the default theme.
  - **Steps:** The choice is stored and takes effect immediately, mid-run included. The override does not re-assert for the rest of the day.
  - **Outcome:** That player finishes Halloween in the art they chose, and that choice is their stored selection afterwards.
  - **Covered by:** R9, R10

- F3. Halloween ends
  - **Trigger:** The puzzle date rolls over to 1 November.
  - **Steps:** The active theme resolves from the player's stored selection, untouched by the override. Halloween remains in the picker for players who finished the puzzle, and disappears from it for players who did not.
  - **Outcome:** Players are back on their own selection. Those who finished Halloween can return to its art whenever they like; those who did not no longer see it offered, and a stored selection naming it falls back to the default.
  - **Covered by:** R5, R6, R8, R27

- F4. Earning it afterwards
  - **Trigger:** A player who skipped or never finished 31 October opens that date in the Archive and completes it, on any later day.
  - **Steps:** The run records a result, late by definition. The theme becomes offered in the picker from that moment.
  - **Outcome:** The player can wear the Halloween art from then on, without ever having played it on the night.
  - **Covered by:** R24, R8

### Acceptance Examples

- AE1. **Covers R2.** Given a player whose device clock reads 22:30 on 30 October in a timezone three hours behind US Central, when they open the app, then the current puzzle date is 31 October and the Halloween theme is active — the skin matches the board, though their own calendar still reads 30 October.
- AE2. **Covers R5, R6.** Given a player who had selected a non-default theme before October and does not open the app between 30 October and 3 November, when they return on 3 November, then their selected theme is active and their stored selection is exactly what it was before Halloween.
- AE3. **Covers R9, R10.** Given a player on 31 October who selects the default theme, when they continue playing and reload later the same day, then the default theme is still active and the override has not returned.
- AE4. **Covers R7, R8.** Given the Halloween art has shipped but the puzzle date is 20 October, when a player looks for a theme control, then none is offered; and given the puzzle date is 5 November and the player finished the 31 October puzzle, then Halloween is offered alongside the default.
- AE5. **Covers R11, R13, R15.** Given the Halloween theme provides three mowed variants and one rock variant, when a board with many mowed tiles and several rocks renders, then every tile shows Halloween art, no tile is blank, and no tile falls back to the default theme's art.
- AE6. **Covers R16.** Given a player who opened the app at least once after the Halloween art shipped and has been offline since, when they open it offline on 31 October, then the Halloween theme renders from cache with no missing sprites. A player who never came online after the art shipped cannot have received it, and is out of reach by construction.
- AE7. **Covers R18, R19.** Given the Halloween theme is active, when a player looks at the page around the board, then surfaces, background and text are themed, and the primary control and current navigation item use the theme's own accent rather than the default green.
- AE8. **Covers R4.** Given a session open at 23:59 US Central on 30 October with no run in progress, when midnight passes without the player reloading, then the skin changes to Halloween.
- AE9. **Covers R4.** Given a player part-way through a scored run at 23:59 US Central on 30 October, when midnight passes, then the board they are playing keeps its current art until they finish or leave it, and the Halloween skin is in place the next time a board paints.
- AE10. **Covers R21, R22.** Given a player on 31 October who taps the Halloween thumbnail while Halloween is already on screen because the calendar put it there, when they reload an hour later, then Halloween is still active as their own choice rather than as the calendar's.
- AE11. **Covers R4, R9.** Given a player part-way through a scored run on the activation day, when they choose a different theme from the picker, then the skin changes at once rather than waiting for the run to end.
- AE12. **Covers R4.** Given a player who stops playing just after the boundary and whose submission is still retrying against a dead network, when the run is no longer being played, then the held skin change applies without waiting for the submission to settle.
- AE13. **Covers R20.** Given the Halloween theme is active, when text and interactive controls are measured against their own backgrounds, then every pair meets at least 4.5:1 for text and 3:1 for control boundaries, in both light and dark.
- AE14. **Covers R23.** Given a board at the smallest tile size the calendar serves under the Halloween theme, when tall grass sits beside mowed and unmowed grass, then the three are distinguishable on a phone screen and under a colour-vision-deficiency simulation.
- AE15. **Covers R8, R24, R27.** Given two players on 5 November, one holding a recorded result for 31 October and one holding none, when each opens the picker, then the first is offered Halloween and the second is offered only the default — and if the second has a stored selection naming Halloween, they are shown the default rather than the theme they never finished.
- AE16. **Covers R24.** Given a player whose only result for 31 October is marked late, when they open the picker on any later date, then Halloween is offered — lateness is recorded but does not withhold the theme.
- AE17. **Covers R25.** Given a player on 31 October who has not finished the day's puzzle, when they switch to the default theme and then back, then both switches succeed and the Halloween art returns — the earning rule does not apply during the activation day itself.
- AE18. **Covers R26.** Given a player who earned the theme and has since gone offline, when they open the app on a later date with no network, then Halloween is still offered; and given that player signs in on a second device, then Halloween is offered there too once the app can reach the server.

### Success Criteria

- R23's legibility check is run on a real phone, against the hand-authored 31 October board as well as a generated lawn, and under a colour-vision-deficiency simulation. In the default theme tall grass is separated by hue as well as texture; in the Halloween set every ground state shares one orange and the separation is texture alone. Players with low vision or colour-vision deficiency are the population this change most exposes.
- A player who has never changed a setting sees the switch as a deliberate holiday, not as a rendering fault.

### Scope Boundaries

- The exact optimal solver and support for boards without a perfect route — tracked in #61. Unrelated to the skin; it governs what shapes an authored board may take.
- The hand-authored Halloween board itself. The placement machinery already exists; the board is art plus a corpus entry.
- Any second seasonal theme. The activation rule should generalize so April Fool's needs only art and a date, but no other theme ships here.
- Player-supplied or downloadable themes. Themes remain compiled into the app.
- Server involvement in theming beyond reading what the player already finished. Theme *selection* stays entirely client-side and no theme state is ever stored server-side. The unlock reads the existing result list (`GET /results`), which the Archive already fetches; it adds no endpoint, no field, and no write.
- A general per-theme asset-manifest format. Only what R11 through R15 require.

### Dependencies / Assumptions

- **A 31 October puzzle must exist and be finishable**, because finishing it is what earns the theme (R24). The calendar serves a board on that date either way, so this does not make the hand-authored board a prerequisite — but it does mean the two plans now share a date, and withdrawing 31 October's board entirely would leave the theme unearnable.
- **The unlock depends on an identity the server can resolve.** `GET /results` answers for a signed-in account by cookie and for an anonymous player by stored id, and anonymous rows expire on a TTL. An anonymous player who loses their stored id loses the server's memory of the result, which is why R26 keeps a device-local record as well.

- **Two fence sprites are unexported** (#62). `Half Fence Right` and `Half Fence Top` exist only as editor sources. Fence pieces are position-semantic, so R14 makes these a hard blocker rather than a cosmetic gap.
- **The service worker precaches only the default theme's art** (#63), from a hardcoded list, and its cache version must be bumped or existing clients never fetch the new list. R16 depends on both halves.
- **Where theme art sources live is unsettled** (#64). Deciding after the art is committed churns asset paths and the precache list.
- **Assumption: no production player currently has a stored theme selection.** The app ships one theme and hides the picker below two, so 2026 has no override conflicts to resolve. R1's override behavior first has real effect on 31 October 2027, which is why the rule is settled now rather than later.
- **Assumption: the Halloween art is hand-drawn.** Editor source files accompany every sprite. No AI-generated art is served publicly in this project, and keeping the sources is the durable record of that.

### Outstanding Questions

**Deferred to Implementation**

- Whether the art is renamed to the existing web-safe convention here or as part of #64. Either works; the manifest test compares whatever names the art ends up with, so the choice does not change any other unit.
- The exact shape of the Halloween tint values. The mockups in `mockups/halloween-theme/` carry a palette sampled from the sprites; treat it as a strong starting point, not a specification.

<!-- ce-section: work-relationships -->
### How This Work Fits Together

This plan owns the Halloween theme and the theme-contract change it requires. The breakdown below is how the surrounding work is currently understood, not a committed roadmap; a later plan may revise, split, or discard any of it.

- Hand-authored holiday puzzles — `docs/plans/2026-09-15-001-feat-hand-authored-holiday-puzzles-plan.md`
  - **Shares** the 31 October 2026 date, and more than the date: this theme paints every tile that board is drawn with. A deliberate picture rendered in an art set whose ground states separate by texture alone is the one case where R23 has real stakes, and that day's results are official.
  - **Can proceed independently of** this plan in delivery, but not in review — the R23 check must be run against the authored board, not only a generated lawn.
- Exact optimal solver for boards without a perfect route — #61
  - **Enables** authored boards of any shape, by lifting the requirement that a board have a route standing on every tile exactly once.
  - **Can proceed independently of** this plan.
  - **Still to decide:** what "optimal" means to a player when the best possible route steps on already-cut grass, and what the leaderboard shows.
- Further seasonal themes, April Fool's being the named candidate
  - **Depends on** the activation rule from this plan being data rather than a Halloween branch.
  - **Still to decide:** whether every seasonal theme overrides a player's selection the way Halloween does, or whether that is specific to Halloween.

### Sources / Research

- `apps/web/src/styles/themes.ts` — the theme registry: the sprite-slot list, the registration guard that rejects an incomplete theme, boot-time resolution from storage, and the per-theme style-override hook.
- `apps/web/src/styles/tiles.ts` — the global variant-count constant R11 replaces, the sprite URL list, and the pre-render art warm-up.
- `apps/web/src/styles/tiles.css` and `apps/web/src/board/board.css` — the unscoped variant rules that name the default theme's files directly. These are why R13 is structural rather than additive.
- `apps/web/src/board/Board.tsx` — where a tile's variant is chosen from the global count.
- `apps/web/src/layout/ThemeSwitcher.tsx` — the picker, including the rule that hides it below two themes, which is why R8 also governs when the control first appears.
- `apps/web/src/attempt/date.ts` and `packages/api-contract/src/release.ts` — the two clocks. The former carries the device-date precedent and the re-check-on-focus pattern R4 needs; the latter defines the midnight-US-Central puzzle date R2 selects.
- `apps/web/src/sw.ts` — the precache list and cache version behind R16.
- `apps/web/src/styles/theme-inverted.dev.ts` — the only existing second theme, and the worked example of a theme contributing scoped style overrides.
- `mockups/halloween-theme/` — four rendered variants of how far the theme reaches, the sampled sprite palette behind the tint choices, and a capture script that fails unless each variant differs as labelled.
- `docs/plans/2026-08-15-001-feat-visual-theme-system-plan.md` — the original theme-system intent, including its note that per-theme precache was left ungeneralized.

---

## Planning Contract

**Product Contract preservation.** This planning round edited the Product Contract above; the text there is current and authoritative, and this note records what changed so the WHAT/HOW boundary stays visible. R4 was narrowed so only the calendar-driven change is held, and only while a player is actively playing. AE6 was rewritten because the original described a client that cannot exist — one offline since before the art shipped can never receive it. AE8 gained a no-run-in-progress precondition. R21, R22 and R23 were added, with AE9 through AE14, because the settled escape hatch and the stated legibility risk were not otherwise implementable or checkable. Nothing else was touched.

### Key Technical Decisions

- KTD1. **A theme is a lens, not a property of a puzzle** (session-settled: user-directed — chosen over resolving a theme per board date: a theme is "a filter through which the user sees any puzzle they select", and the app never needs to remember which theme a puzzle was played under). This settles every surface at once. An Archive board painted on 31 October wears Halloween; the hand-drawn Halloween board wears whatever the player has chosen when they revisit it in December. Neither is a defect. It also keeps the theme a single attribute on the document root, which is what makes switching free.

- KTD2. **Activation is a date-equality test, never a duration or an instant range.** Compare the current puzzle date to `'10-31'`; do not compute an activation window in milliseconds. Puzzle days are not all 24 hours — `packages/api-contract/src/release.ts:89-97` notes the November transition date is a 25-hour day — and `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md:124` records the exact bug this avoids: "on the fall-back DST date the puzzle day is 25 hours, so `+24h` lands an hour *before* the date stops being current". A date comparison is immune by construction. (For 2026 specifically the Halloween day is an ordinary 24 hours; the 25-hour day is 1→2 November, immediately after deactivation. The rule is chosen so that fact never has to be true again.)

- KTD3. **The override is computed, never written** (inherits the Product Contract decision "Activation overrides any saved selection, and the selection is handed back afterwards"; session-settled: user-directed). The stored selection is never modified by activation, so 1 November is correct for a player whose next visit is 3 November, with nothing to restore.

- KTD4. **Only the calendar-driven change is held, and only while a player is actively playing** (session-settled: user-directed — chosen over switching immediately or switching colours but freezing tiles: the lawn visibly reshuffles when variant counts differ, and interrupting one player's run buys nothing). Three boundaries make this safe rather than a trap:
  - A change the player makes themselves is never held. Switching is meant to be fast, free and reversible, `ThemeSwitcher.tsx:5-6` records that a click touches no game state, and `apps/web/e2e/theme.spec.ts` already pins mid-attempt switching as instant. A visible control that ignores the player is the failure the escape hatch exists to avoid.
  - The hold keys on active play only, not on submission. `apps/web/src/attempt/AttemptFlow.tsx:202` reports busy for `'active' || 'submitting'` and `trySubmit` retries without an attempt ceiling, so borrowing that predicate would strand a player on the wrong skin for the session whenever a submission cannot land. `TodayView` can afford the wider definition because disposing a submitting board loses the run; repainting one loses nothing.
  - Run state is **published, not lifted.** `AttemptFlow` additionally writes its phase to a module-level signal that the resolver reads; `TodayView` keeps its own `busy` prop and its own wider predicate, untouched. Lifting one shared boolean was tried and is wrong: `TodayView`'s hold swaps the date `AttemptFlow` is keyed on (`apps/web/src/attempt/TodayView.tsx:26-47`), so narrowing it to active-only would dispose a submitting board and lose the run. Publishing also covers archive runs for free — `AttemptFlow` writes the signal whichever parent mounts it, so `apps/web/src/archive/ArchiveView.tsx:269` needs no change despite passing no `onBusyChange`.

- KTD5. **Registration and listing are separate concerns.** `injectThemeCss` runs inside `registerTheme` (`apps/web/src/styles/themes.ts:70-77,94`), so a registered theme's styles are in the document whether or not it is active, and `preloadAllThemeArt` already warms the union of every registered theme's sprites. Halloween therefore registers from the day it ships — styles in place, art warmed and precached — while a separate listing rule keeps it out of the picker until 31 October. This is what makes R17 (deploy early, appear late) nearly free, and it is why the precache can be ready weeks ahead.

- KTD6. **Variant counts move onto the theme; position-semantic slots stay required for every theme** (inherits the Product Contract decision "Variant counts belong to the theme"; session-settled: user-directed). Mowed, unmowed, tall grass and rock are variant-bearing and each theme declares its own count. The four player facings and four fence pieces have one meaning each and stay mandatory, which is why the two unexported fence sprites (#62) are a hard blocker while three mowed variants instead of four is not a gap at all.

- KTD7. **The stored choice gains the day it was made.** Today the app stores a theme id and nothing else (`apps/web/src/styles/themes.ts:45`), which cannot distinguish a pick made in September from one made during the override. Store the day alongside the id, stamped from `currentPuzzleDate()` and never from `localCalendarDate()` — `apps/web/src/attempt/date.ts:1-8` warns that reaching for the wrong one fails silently. A choice stamped from the device clock would never match the puzzle date for a player east of Central, so their pick would be reverted on every reload. A choice whose day equals the current puzzle date suppresses the override; any older choice does not.

- KTD8. **Choosing the theme already on screen counts as a choice.** `setTheme` returns early when `id === activeId()` (`apps/web/src/styles/themes.ts:114`), which was correct while "active" and "chosen" were always the same thing. Under KTD3 they differ, so that guard would silently swallow a player deliberately keeping Halloween. The guard must compare against the *chosen* theme, not the displayed one.

- KTD9. **The precache list stays hand-maintained and a test enforces it against the registry; the cache version bumps with it.** Deriving the list inside the worker was tried and rejected: the worker is a separate Rollup entry (`apps/web/build-modes.ts:58-63`) that is registered as a **classic** worker at `apps/web/src/main.tsx:35`, so importing the registry makes Rollup factor shared modules into a chunk, `sw.js` gains a static `import`, registration fails with a SyntaxError, and `main.tsx` only `console.warn`s it — R16 dies silently, which is the exact failure mode this unit exists to prevent. The repo's own answer is a manifest test rather than a derivation: `docs/solutions/ui-bugs/attempt-timer-starts-before-css-tile-art-loads.md:109` has both the preloader and *the test* consume the union, and `apps/web/test/tiles.test.tsx` already enforces a sprite manifest that way. So the list stays a literal the worker can read with no dependencies, and a test in the app's own graph — where the registry is populated — fails when the two disagree. `docs/runbook.md:925-927` already documents the hand-maintained step and pairs it with a `CACHE_VERSION` bump; that instruction stays correct.

- KTD12. **A theme's seasonal data carries an override policy alongside its dates, and two dates rather than one.** The dates are different shapes and cannot be one field: activation is a recurring month-day (`'10-31'`, true every year), while listing is an absolute first-listed puzzle date (`2026-10-31`, true from then on). Collapsing them makes the picker vanish every 1 November, breaking R8. The policy field — overrides any choice, versus applies only when the player has no choice — exists because the plan already records the April Fool's override question as undecided while shipping override as the only expressible behaviour. Halloween declares override; a later theme declaring otherwise is then a value, not a resolver change. One cross-field invariant, enforced at registration: a theme's activation month-day must fall on or after its first-listed date, so activation implies listed. Without it a theme can take over every board while being absent from the picker — the override paints and the escape hatch is unreachable, which is the failure the escape hatch exists to prevent, in its worse form.

**The unlock rule (R24) makes that invariant necessary but no longer sufficient**, and this is the subtlety most likely to be got wrong. On an activation day every player is painted the seasonal theme and no player can yet have finished that day's board, so an unlock-gated listing rule would make the escape hatch one-way on exactly the day it matters most — the precise failure the paragraph above exists to forbid, arriving through a different door. Listing therefore has two independent sufficient conditions, not one: the current puzzle date is an activation date for this theme, **or** the player has earned it. Read the two as `||`, never as `&&`, and never collapse them into a single date comparison.

- KTD13. **Earned means the server recorded a result for a 31 October date, and the rule is written against the month-day rather than the literal 2026 date.** `GET /results` already returns one row per played date with a `late` flag (`packages/api-contract/src/score.ts`, `ResultListEntry`), and the Archive already fetches exactly that list — so the unlock needs no new endpoint, no new field and no write. Match on the month-day so a player who first arrives in 2027 can earn the theme from that year's Halloween rather than only from the Archive's 2026 entry, which keeps the rule the same shape as KTD2's recurring activation test. Ignore `late` entirely: R24 makes it irrelevant, and reading it would be the easiest way to accidentally require an on-time finish.

- KTD14. **The unlock is remembered on the device and confirmed from the account, and the two are combined as `or`, never as `and`** (session-settled: user-directed — chosen over asking the server every time, and over trusting the device alone: the theme must survive a lost connection and must follow a signed-in player to a new phone). A device that has ever seen the result records a durable flag; the server's list is authoritative when it answers. Combining them with `and` would fail both halves of R26 at once — offline the server does not answer, and on a new device the flag is absent. Note what this deliberately does not do: it never *revokes* on a negative server answer. An absent row can mean a TTL-expired anonymous identity rather than a result that never existed, and revoking a theme a player already earned is worse than leaving it granted, so the local flag is set by evidence and cleared by nothing.

- KTD10. **Every date-dependent test pins the clock.** `apps/web/vite.config.ts:53` pins `TZ` for the unit suite; the browser suite was never pinned, and `docs/solutions/best-practices/a-suite-that-does-not-pin-a-variable-is-sampling-it.md:174-183` records a rollover defect shipping through that gap thirteen days after the same lesson was learned elsewhere. An unpinned date-gated theme test is green on one machine and red on another, at random.

- KTD11. **The dev-only test theme stays this round.** `apps/web/src/styles/theme-inverted.dev.ts:1-6` asks to be deleted when a real second theme lands, and Halloween is that theme. Deleting it also deletes the tests that exercise switching, and it is the only theme that reuses another's sprite record. Retire it in its own change, not inside a deadline-bound one.

### High-Level Technical Design

Theme resolution, with the hold. Everything below is a pure function of the current puzzle date, the stored choice, and whether a run is in progress — there is no stored activation state anywhere.

```mermaid
flowchart TB
  A[The player chooses a theme] --> B[Paint it at once and store it with today's puzzle date]
  C[Boot, or a clock tick] --> D{Actively playing a scored run?}
  D -->|Yes| M{Puzzle date actually changed since the last resolve?}
  M -->|No| N[Nothing to do]
  M -->|Yes| E[Keep what is painted; mark the calendar change pending]
  E -.->|play stops, unless the player chose meanwhile| F
  D -->|No| F{Current puzzle date is an activation date?}
  F -->|No| G{Stored choice, still registered and still offered?}
  G -->|Yes| H[Paint the stored choice]
  G -->|No| I[Paint the default theme]
  F -->|Yes| J{Stored choice stamped with this puzzle date, still registered and listed?}
  J -->|Yes| K[Paint that choice - the escape hatch]
  J -->|No| L[Paint the seasonal theme]
```

A player's own choice clears any pending calendar change: their tap is the more recent instruction, and re-resolving over it when the run ends would undo a deliberate action with no event they could attribute it to. The `M` node matters for the same reason — without it, every tick of every run marks a change pending, so the release at run end is unconditional rather than boundary-triggered and the revert path is reachable from any mid-run pick. Note also that the escape-hatch branch asks the same still-registered question the ordinary branch does; a stamp matching today is not on its own reason to paint a theme this build does not carry.

Both stored-choice branches ask whether the theme is still *offered* to this player, not merely whether it is registered, and that is what implements R27: a player who chose Halloween on the night but never finished the board falls back to the default on 1 November rather than keeping it. On the activation day itself the question is trivially yes for everyone (U3's `or`), so the escape hatch is unaffected — which is the whole reason listing has two sufficient conditions rather than one.

Three further things this diagram makes visible that prose kept burying. The player's own choice enters on its own path and never passes the hold — drawing both entries through one gate is what made an earlier revision of this plan silently swallow a mid-run tap. Deactivation is not an event: 1 November simply fails the activation test, so nothing fires and nothing is restored. And the escape hatch is not a separate mode; it is the same stored-choice lookup with a date comparison attached.

### Assumptions

- No production player currently holds a stored theme choice, because the app ships one theme and hides the picker below two. The override's behaviour against an explicit choice therefore first has real effect on 31 October 2027.
- The Halloween art is hand-drawn; editor sources accompany every sprite. No AI-generated art is served publicly in this project.
- `mockups/halloween-theme/` renders the agreed visual reach and its palette is sampled from the sprites, so it is a usable reference for the tint values rather than something to re-derive.

### Sequencing

U1 and U2 are the contract change and must land before any Halloween art is registered; a theme with three mowed drawings cannot register or paint until both are done. **Both are done** — they landed together in PR #67, with per-theme variant counts and generated scoped sprite CSS.

U9 is independent of everything and can land first; U3 reads it. U3 and U5 are independent of each other and of the art. U4 depends on U3 (it needs a listing rule to drive) and on U5 (it needs to know whether a choice was made today). U6 registers the real theme and depends on U1, U2, U3 and #62. U7 depends on U6, because the manifest test compares the shell list against what is registered. U8 lands last and is the only unit that can fail for reasons outside this plan.

### Risks

- **A single missing sprite strands every player, silently.** `apps/web/src/sw.ts:61-68` installs with `cache.addAll`, which is atomic: one 404 rejects the whole install, the new worker is discarded, and every client keeps the old code and old cache with no error surfaced anywhere. The unexported fence sprites (#62) make this concrete rather than theoretical. U7 must assert every URL in the list resolves before it ships.
- **The change lands weeks before it is visible.** Registration, art, and precache all ship early by design (KTD5), so between the deploy and 31 October the only proof that activation works is the test suite. U8 exists to make that proof real.
- **Tall grass legibility.** Recorded under Success Criteria rather than as a gate, per the decision to ship the full-colour treatment without redrawing it. It is a playability signal — tall grass is the only tile costing two moves — so check it on a phone, not a desktop render.
- **Bundle budget.** `apps/web/scripts/bundle-guard.mjs` enforces a 50KB gzip budget on initial JS. A theme's registration and tint block are small, but the budget is a hard gate and is not checked by `pnpm test`.

---

## Implementation Units

### U1. Per-theme art variant counts

- **Goal.** A theme declares how many drawings it provides for each variant-bearing tile state, and the board only ever asks for one that exists.
- **Requirements.** R11, R12, R13, R14 (see KTD6).
- **Dependencies.** None.
- **Files.** `apps/web/src/styles/themes.ts`, `apps/web/src/styles/tiles.ts`, `apps/web/src/board/Board.tsx`, `apps/web/test/themes.test.tsx`, `apps/web/test/board-variants.test.tsx` (new).
- **Approach.** Split the flat sprite-slot list into the variant-bearing states (mowed, grass, tallgrass, rock) and the position-semantic slots (four player facings, four fence pieces). A theme supplies a count per variant-bearing state and must supply every position-semantic slot. Registration keeps throwing by name for a missing position-semantic slot, and now also for a variant count below one or a declared count with missing art. `Board.tsx`'s variant lookup reads the active theme's count rather than the module-level constant.
- **Patterns to follow.** The existing throw-with-the-slot-name behaviour in `registerTheme`; `apps/web/test/themes.test.tsx`'s use of `resetThemesForTest()` in `afterEach`.
- **Execution note.** The per-cell rolls are stored as raw fractions and multiplied by the count at lookup time (`apps/web/src/board/Board.tsx:96-102`), so the count is read live. Decide deliberately whether a count change repaints already-rolled cells, and pin that decision with a test — it is the mechanism behind the mid-run reshuffle that KTD4 exists to avoid.
- **Test scenarios.**
  - A theme declaring three mowed drawings and one rock registers successfully.
  - Covers AE5. Across a board with many mowed tiles and several rocks under a three-mowed theme, no tile ever resolves to a fourth mowed drawing or a second rock.
  - A theme missing a fence piece still throws, and the message names that piece.
  - A theme declaring a count of zero for a variant-bearing state is rejected.
  - A theme declaring four mowed drawings but supplying three is rejected.
  - The default theme is unchanged: four mowed, two rocks, and every board that rendered before renders identically.
- **Verification.** `pnpm --filter @mowkoban/web run test` passes, with two distinct mutations that prove different things. (a) Reverting the variant lookup in `Board.tsx` to the module-level constant must redden the AE5 coverage scenario — **this is the one that proves coverage**. (b) Raising the fixture's declared count above the art it supplies must redden the declared-versus-supplied rejection scenario; that trips registration and proves the guard, not the coverage. Running only (b) leaves `Board.tsx` free to still read the global while the gate passes. Mutate the fixture rather than Halloween: U1 lands before U6 creates the real theme.

### U2. Theme-scoped tile and board art

- **Goal.** A registered theme's own sprites reach the board, instead of the default theme's files being named directly in stylesheets.
- **Requirements.** R13, R15.
- **Dependencies.** U1.
- **Files.** `apps/web/src/styles/tiles.css`, `apps/web/src/board/board.css`, `apps/web/src/styles/themes.ts`, `apps/web/test/themes.test.tsx`.
- **Approach.** The default theme keeps the bare, unscoped rules it has today — that is what makes it the default. Every other theme layers scoped overrides generated from its own sprite record, so a theme author supplies art and not CSS. The generated block must cover every class the board paints with, including the variant classes beyond the first.
- **Patterns to follow.** `apps/web/src/styles/theme-inverted.dev.ts` is the worked example of a theme contributing a scoped block. `docs/solutions/design-patterns/theme-pass-through-reuse-class-names-for-new-surfaces.md` is the governing doctrine: the set of global class names *is* the theme contract, and any surface painting with a name outside that set is silently unthemed.
- **Test scenarios.**
  - Every class the board paints with appears in the generated block for a non-default theme — assert against the class list, not a hand-written copy of it, so a new sprite class cannot be added without the test noticing.
  - Under a non-default theme, no board element resolves to a default-theme image path.
  - The default theme's rendering is byte-identical to before this unit.
  - A theme's block is injected once even if registration is attempted twice.
- **Verification.** `pnpm --filter @mowkoban/web run test` passes; the class-coverage scenario fails if a sprite class is added to the board without being added to the generated block.

### U3. Listing a theme separately from registering it

- **Goal.** A theme can be fully registered — styles in the document, art warmed and precached — without appearing in the picker.
- **Requirements.** R7, R8, R17, R25, R27.
- **Dependencies.** U9 (the listing rule reads the unlock; U3 can be built first against a stubbed unlock and wired to U9 when it lands).
- **Files.** `apps/web/src/styles/themes.ts`, `apps/web/src/layout/ThemeSwitcher.tsx`, `apps/web/src/app.tsx`, `apps/web/test/themes.test.tsx`, `apps/web/test/themeswitcher.test.tsx`.
- **Approach.** Add an availability rule to a theme and a separate accessor for the themes a player may currently pick. The picker consumes the listed set; the preloader and precache keep consuming every registered theme. The existing rule that hides the picker below two themes now counts listed themes, which is what makes the control appear on 31 October rather than at deploy. The availability rule has two parts and they combine with `or`. A theme is listed when its **absolute first-listed puzzle date** (`2026-10-31`) has arrived — "the current puzzle date is on or after it", deliberately a different shape from KTD2's recurring month-day activation equality (see KTD12) — **and** either the current puzzle date is one of its activation dates **or** the player has earned it (U9). Reusing the recurring shape for the first-listed threshold makes the picker vanish every 1 November and reappear each October, which breaks R8; collapsing the second part to `and` instead of `or` makes the escape hatch one-way on Halloween itself, which breaks R25 and is the failure KTD12's amendment describes at length. The listed set now depends on the current puzzle date as well as the registry, and a date read is not reactive on its own — so the accessor takes the date from the same tick `App` owns in U4. Without that, a session open across midnight changes skin but the picker stays absent until a reload, contradicting F1's own steps.
- **Execution note.** Express the rule as data on the theme, not a branch naming Halloween — a second seasonal theme should need art and a date and nothing else (see Scope Boundaries).
- **Test scenarios.**
  - Covers AE4. With an unlisted second theme registered, the picker renders nothing and the switcher is absent from the document.
  - Once that theme becomes listed, the picker renders two buttons in registration order.
  - An unlisted theme's styles are still in the document and its art is still in the preload union.
  - A theme with no availability rule is listed, so the default theme's behaviour is unchanged.
  - An unlisted theme cannot be activated by a stored choice naming it.
  - Covers AE15, R27. With the clock at 5 November and the unlock absent, the theme is not listed and a stored choice naming it resolves to the default. With the unlock present, it is listed and the stored choice is honoured.
  - Covers AE17, R25. With the clock on 31 October and the unlock absent, the theme IS listed — and a mutation changing the rule's `or` to `and` reddens exactly this scenario while leaving every other listing test green.
  - Covers R8. With the clock pinned to 5 November 2026, and again to 1 June 2027, a theme first listed on 2026-10-31 is still listed. Without a later-year assertion the recurring-shape mistake stays green.
  - With the switcher mounted and the clock advanced across the activation instant, the picker appears without a reload.
  - A theme whose activation month-day falls before its first-listed date is rejected at registration.
- **Verification.** `pnpm typecheck`, `pnpm lint` and `pnpm test` pass (run as written, per `AGENTS.md`; a filtered subset is not the gate, and its exit status is the signal rather than its output). Three mutations, each proving a different thing: changing the absolute threshold to a recurring month-day reddens the 2027 scenario; changing the activation-or-earned `or` to `and` reddens the 31 October scenario and nothing else; and forcing the unlock to always-true reddens the 5 November unearned scenario. Run all three — the first alone leaves the new rule untested, and the second alone would pass against a rule that ignores the unlock entirely.

### U9. Has this player earned the theme

- **Goal.** One reactive answer to "has this player finished a 31 October puzzle", true offline and on a second device, that the listing rule can read without knowing where it came from.
- **Requirements.** R24, R26.
- **Dependencies.** None. Landable before U3 and independently testable.
- **Files.** `apps/web/src/styles/unlock.ts` (new), `apps/web/src/archive/api.ts`, `apps/web/src/app.tsx`, `apps/web/test/unlock.test.ts` (new).
- **Approach.** A small module owning one signal: earned, or not yet known to be. Two independent sources write it and neither can clear it (KTD14). A durable device flag is read synchronously at boot so the first paint is already correct offline. The account's result list — `GET /results`, which the Archive already fetches — is consulted when the app can reach it, and a matching row sets both the signal and the device flag. Match on the month-day of each row's `date`, not on the literal `2026-10-31`, and do not read `late` at all.
- **Patterns to follow.** `apps/web/src/styles/themes.ts`'s module-level signal plus a `resetForTest` export is the shape to copy, including the try/catch around every storage access. `apps/web/src/attempt/storage.ts` is the reference for validating a value on the way OUT of storage rather than trusting what the browser holds.
- **Execution note.** Reuse the Archive's existing fetch rather than adding a second call on boot — two requests for the same list is the kind of duplication that gets noticed in review and is easy to avoid by having the Archive's fetch feed this module. If that coupling turns out to be awkward, a single dedicated fetch is an acceptable fallback; say which was chosen and why.
- **Test scenarios.**
  - A stored device flag makes the signal true synchronously at boot, with no network call.
  - A result list containing a 31 October row sets the signal and writes the device flag.
  - A result list containing a 31 October row marked late sets it just the same (covers AE16).
  - A result list containing no 31 October row leaves an already-true signal TRUE — the absent row never revokes (covers KTD14's no-revoke rule).
  - A result list containing a 2027-10-31 row sets it, proving the rule matches the month-day rather than one literal date.
  - A result list containing 2026-10-30 and 2026-11-01 rows does NOT set it — the neighbouring dates are the ones a month-day match written loosely would wrongly accept.
  - Storage throwing on read and on write is survivable in both directions.
  - A failed or never-answered fetch leaves the signal at whatever the device flag said.
- **Verification.** `pnpm typecheck`, `pnpm lint` and `pnpm test` pass, checked by exit status. Two mutations: deleting the device-flag read reddens the offline scenario, and narrowing the month-day match to the literal `2026-10-31` reddens the 2027 scenario. A third is worth running once because it is the rule most likely to be "simplified" later — making an absent row clear the signal reddens the no-revoke scenario.

### U4. Seasonal activation on the puzzle date

- **Goal.** The seasonal theme takes over on its date for every player, and stands down the next day, without either being stored.
- **Requirements.** R1, R2, R3, R4, R5, R6.
- **Dependencies.** U3, U5.
- **Files.** `apps/web/src/styles/themes.ts`, `apps/web/src/styles/season.ts` (new), `apps/web/src/main.tsx`, `apps/web/src/app.tsx`, `apps/web/src/bench/entry-app.tsx`, `apps/web/src/attempt/AttemptFlow.tsx`, `apps/web/test/season.test.ts` (new). `TodayView.tsx` and `ArchiveView.tsx` are deliberately **not** in this list — see KTD4's third boundary.
- **Approach.** Keep `season.ts` a pure function of (current puzzle date, stored choice and its day, actively-playing) — the flow in the High-Level Technical Design, with the player's own choice on its own path that never passes the hold. Three wiring decisions the unit must make rather than leave to discovery:
  - **`AttemptFlow` publishes its phase; nothing else changes.** Write the phase to a module-level signal from the existing phase effect and clear it in `onCleanup`. The resolver holds on `phase === 'active'` only. Do not touch `TodayView`'s `busy` prop or its wider `active || submitting` predicate — that one guards board disposal, not repainting, and narrowing it loses runs. Export a reset for the signal alongside `resetThemesForTest()`'s shape: it is module-global mutable state, and a stale value would leave every later test in a file held.
  - **Boot resolution replaces `applyStoredTheme()` in `main.tsx` and in `apps/web/src/bench/entry-app.tsx`,** before first render. The bench is the production-mode artifact served for pre-release vetting — the natural surface for R23's phone check — and it is a second caller of `applyStoredTheme()`, so leaving it out means the theme is absent from the one place someone would go to look at it. `apps/web/src/styles/themes.ts:125-126` records why that call sits where it does — resolving inside `App` paints the stored choice first and the seasonal theme a frame later, which is the wrong-theme flash the current boot path exists to avoid.
  - **`App` owns the one tick subscription.** `useNowTick` (`apps/web/src/attempt/NextPuzzle.tsx:42-52`) is a per-caller factory that arms its interval in `onMount`, so calling it from `season.ts` module scope returns a signal that never advances and open sessions never repaint. Its existing callers are attempt screens only, so a player sitting on Archive or Leaderboard at midnight would otherwise have no subscriber at all. `apps/web/src/attempt/AttemptFlow.tsx:193-196` explains why a non-reactive clock read "goes stale the moment it matters — at a boundary".
- **Execution note.** Write the boundary test first. This unit's whole value is at two instants a year, and both are unobservable in ordinary use.
- **Test scenarios.**
  - Covers AE1. At an instant where the viewer's own calendar reads 30 October but the current puzzle date is 31 October, the seasonal theme is painted.
  - One second before the activation instant the default theme is painted; one second after, the seasonal one. Both assertions in one test, so the pair cannot drift apart — per `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md`.
  - Covers AE8. A session open across the boundary with no run in progress repaints without a reload.
  - Covers AE9. A session open across the boundary *with* a run in progress keeps its art until the run ends, then repaints.
  - Covers AE2. A player with an older stored choice who first opens the app on 3 November sees that choice, and the stored value is unchanged from before Halloween.
  - Activation is not reached by adding twenty-four hours to anything: a test constructing the boundary from `releaseInstantMs` for both dates passes, and one constructing it as activation-plus-24h is not written.
  - The resolver returns the same answer for the same inputs regardless of the machine's timezone.
  - Covers AE11. A choice made part-way through a scored run paints at once, and clears any pending calendar change so it is not re-resolved over when the run ends.
  - A choice made mid-run minutes before the activation boundary survives the run ending: the seasonal theme does not paint over it.
  - A tick during a run on a date that has not changed marks nothing pending.
  - Covers AE12. A run that stops across the boundary with its submission still retrying against a dead network releases the held change anyway.
  - An archive run in progress across the boundary is held, the same as a today run.
  - A view with no attempt mounted (Archive index, Leaderboard) repaints across the boundary — the tick subscription is not attached to an attempt screen.
- **Verification.** `pnpm --filter @mowkoban/web run test` passes with `TZ` pinned. The falsifiability check uses a fixture theme activating `'11-01'` and asserts **both halves in one test**: still active at `releaseInstantMs('2026-11-01') + 24h + 30min` — inside the 25th hour, where the puzzle date is still `2026-11-01` — and inactive at `releaseInstantMs('2026-11-02')`. The named mutation is replacing the date-equality test with `now < releaseInstantMs(activationDate) + 24h`; it must redden the still-active half. Asserting only the deactivation instant proves nothing, because both implementations report inactive there — the 25th hour is the only window where they differ. Pass full ISO dates: `releaseInstantMs` throws on a bare month-day (`packages/api-contract/src/release.ts:50-58`). Hardcode the 2026 instants and say why in the test — 1 November is the fall-back date only in 2026, so re-deriving these from the current year silently makes the guard vacuous.

### U5. A choice that holds for the day

- **Goal.** A player who picks a theme during an activation day keeps it for that day, across reloads — and picking the theme already on screen counts.
- **Requirements.** R9, R10, R21, R22.
- **Dependencies.** None.
- **Files.** `apps/web/src/styles/themes.ts`, `apps/web/test/themes.test.tsx`.
- **Approach.** Store the day a choice was made alongside the chosen id (KTD7), and migrate a bare stored id by treating it as a choice made long ago — which is the correct reading of every value currently in the wild. Change the early return in `setTheme` to compare against the chosen theme rather than the painted one (KTD8), so a deliberate tap on the seasonal theme records a choice instead of doing nothing.
- **Patterns to follow.** The existing storage handling wraps reads and writes so a throwing or unavailable store is non-fatal; keep that, and keep the silent fallback when a stored id is no longer registered.
- **Test scenarios.**
  - Covers AE3. A choice made on the activation day suppresses the seasonal theme for the rest of that day, including after a reload.
  - The same stored choice, one day later, no longer suppresses anything.
  - Covers AE10. Tapping the seasonal theme while it is painted by the calendar records it as a choice; a later reload the same day shows it as the player's own.
  - A bare stored id with no day, as written by the current app, still activates and does not suppress the seasonal theme.
  - A stored choice naming a theme that is no longer registered falls back silently to the default.
  - Storage that throws on read or on write leaves the app on a correct theme rather than failing to boot.
  - A choice made at an instant where the viewer's calendar date and the current puzzle date differ is stamped with the puzzle date, and the override stays suppressed on reload. The unit suite already pins `TZ` (`apps/web/vite.config.ts:53`), so that instant is directly constructible.
  - A stored day that is in the future, or malformed, is treated as not-today rather than throwing.
- **Verification.** `pnpm --filter @mowkoban/web run test` passes. Reverting the `setTheme` guard to compare against the painted theme reddens the AE10 scenario, and stamping the day from `localCalendarDate()` reddens the divergent-clock scenario.

### U6. The Halloween theme

- **Goal.** Halloween registers with its own art and tints, unlisted until its date.
- **Requirements.** R15, R18, R19, R20.
- **Dependencies.** U1, U2, U3, and #62 (the two unexported fence sprites).
- **Files.** `apps/web/public/tiles/halloween/` (new art), `apps/web/src/styles/theme-halloween.ts` (new), `apps/web/src/main.tsx`, `apps/web/src/bench/entry-app.tsx`, `apps/web/test/theme-halloween.test.ts` (new).
- **Approach.** Register at module import, as the existing themes do, but in the production path rather than behind a development-only branch. Export an idempotent `registerHalloweenTheme()` alongside the import-time side effect, following `apps/web/src/styles/theme-inverted.dev.ts:64-69` — `resetThemesForTest()` clears the registry and re-registers the default only, and the module cache makes a plain re-import a no-op, so without that export every test using the reset pattern this plan tells implementers to follow would silently run with Halloween unregistered. Declare three mowed drawings, one unmowed, one tall grass, one rock, four player facings and four fence pieces. Carry the tint values for the agreed visual reach — surfaces, background, text and the interactive colour — in both light and dark, following the scoped-block shape the development theme already uses.
- **Patterns to follow.** `apps/web/src/styles/theme-inverted.dev.ts` for the scoped block and the light/dark pair. Note its fourth selector, for its own picker thumbnail: `docs/solutions/design-patterns/theme-pass-through-reuse-class-names-for-new-surfaces.md:120-126` flags that as the one piece of per-theme bookkeeping nothing reminds an author about.
- **Test scenarios.**
  - Covers AE7. Under Halloween, the surface, background, text and interactive colour tokens all differ from the default theme's, in both light and dark.
  - Every declared sprite file exists at the path the theme names.
  - The theme registers in production, not only in development.
  - The theme registers in the bench build too. `apps/web/test/bench-side-effects.test.ts` asserts the bench entries never import `main.tsx`, so registration reached only through that import would leave the theme absent from the one production-mode artifact someone would open on a phone for the R23 check.
  - Covers AE5 at the registration level: the declared counts match the art actually supplied.
  - The picker thumbnail renders Halloween's own art rather than the default theme's.
  - Covers AE13. Every text and control colour pair in the theme is measured against its own background and meets 4.5:1 for text and 3:1 for control boundaries, in both light and dark. Measure the shipped token values, not a rendered screenshot.
- **Verification.** `pnpm --filter @mowkoban/web run test` and `pnpm --filter @mowkoban/web run typecheck` pass; `pnpm --filter @mowkoban/web run bundle-guard` still passes after a production build.

### U7. Offline precache, enforced against the registry

- **Goal.** Every registered theme's art is precached before its date, and existing installations actually receive the new list.
- **Requirements.** R16, R17.
- **Dependencies.** U6.
- **Files.** `apps/web/src/sw.ts`, `apps/web/src/sw-shell.ts` (new), `apps/web/test/sw-shell.test.ts` (new), `apps/web/e2e/offline-shell.spec.ts`, `docs/runbook.md`.
- **Approach.** Add Halloween's sprite paths to the shell list and bump `CACHE_VERSION` so installed clients re-precache (KTD9). Move the list into `apps/web/src/sw-shell.ts` as a plain literal with **no imports**, so `sw.ts` keeps importing only dependency-free modules and `sw.js` stays self-contained — the same shape as `apps/web/src/sw-paths.ts`, which is why the one testable part of the worker has tests today.

  The drift this used to invite is closed by a test, not by derivation. `apps/web/test/sw-shell.test.ts` runs in the app's graph, force-registers every theme the way `apps/web/test/tiles.test.tsx:17` already does, and asserts the shell list's tile entries equal the registry's sprite union exactly. Adding a theme without updating the list reddens it. Deriving the list inside the worker instead would join two deliberately separate module graphs and silently break service-worker registration — see KTD9.

  The runbook needs one amendment rather than two: its service-worker step at `docs/runbook.md:925-927` stays correct under this design, and only step 7 at `docs/runbook.md:930-933` — delete the development-only theme when a real second theme lands — contradicts KTD11 and must be annotated as deliberately deferred.

- **Execution note.** Installation is atomic. Assert every URL in the list resolves before shipping it, because a single missing file discards the whole update and leaves every client on the old version with nothing logged anywhere. The unexported fence sprites (#62) make that concrete rather than theoretical.
- **Test scenarios.**
  - Every sprite of every registered production theme appears in the shell list. Adding a theme without updating the list reddens this — that is the whole guard, and it is the one assertion R16 rests on.
  - The shell list contains no duplicates, since two themes may share a sprite.
  - `CACHE_VERSION` differs from the value shipped before this change.
  - `apps/web/src/sw-shell.ts` imports nothing, so the emitted `dist/sw.js` contains no `import` or `export` statement and registers as a classic worker.
  - Covers AE6. In `apps/web/e2e/offline-shell.spec.ts`, with the clock pinned to the activation date and the context offline after a controlled reload, the root element carries the seasonal theme and every one of its sprite URLs answers from the cache. That harness cannot paint a board — it serves no puzzle offline and asserts the unavailable state by design — so the evidence is the cache and the applied theme, not a rendered lawn.
- **Verification.** `pnpm --filter @mowkoban/web run test` and `pnpm --filter @mowkoban/web run e2e` pass. Removing one Halloween sprite path from the shell list reddens the manifest scenario; removing the `CACHE_VERSION` bump reddens its own.

### U8. Date-aware theme tests in the browser suite

- **Goal.** The browser suite proves activation, and stops asserting something this plan makes false.
- **Requirements.** R1, R2, R7, R8.
- **Dependencies.** U4, U6.
- **Files.** `apps/web/e2e/theme-prod.spec.ts`, `apps/web/e2e/theme.spec.ts`, `apps/web/playwright.shared.ts`.
- **Approach.** `apps/web/e2e/theme-prod.spec.ts` carries two assertions this plan falsifies, not one: the picker is absent in production, and the root element carries no `data-theme`. Both are true today and false on an activation date, since a non-default theme sets that attribute. Rewrite both to split across the boundary, with the clock pinned on each side. Put the timezone pin in `apps/web/playwright.shared.ts` so all three harnesses inherit it — **not** in `apps/web/playwright.config.ts`, which carries `testIgnore: ['**/theme.spec.ts', ...]` and so does not run the very spec the pin is for (KTD10).
- **Execution note.** Half of that guard is already repaired and half is not — do not spend this unit re-fixing the repaired half. `apps/web/e2e/theme.spec.ts:70-80` now polls all sixteen sprites on the Ready screen before Start, so deleting the preloader reddens it today. What remains blind is the post-switch half: that spec runs only on the development harness and switches between the default theme and the inverted one, which reuses the default's sprite record verbatim, so "no new sprite requests after switching" still proves nothing — and it cannot reach Halloween, which is unlisted before its date. Put the meaningful version of that assertion in the date-pinned production spec, where Halloween is listed and brings sprite URLs of its own.
- **Test scenarios.**
  - With the clock pinned before 31 October, the production build offers no theme control.
  - With the clock pinned to 31 October, the production build offers two, and the seasonal one is active without any interaction.
  - Switching away from the seasonal theme during the activation day persists across a reload.
  - The existing no-new-sprite-requests assertion reddens when the preloader is removed.
  - Both specs pass on a machine whose local timezone is not US Central.
  - On the activation date the root element carries the seasonal theme's `data-theme`; before it, none.
- **Verification.** `pnpm --filter @mowkoban/web run e2e` passes across all three harnesses. Switching to a theme with its own sprite URLs, in the date-pinned production spec, reddens when the preload union is narrowed to the default theme — that is the half this unit adds. The Ready-screen half already reddens and needs only re-confirming.

---

## Verification Contract

| Gate | Command | Applies to | Signal |
|---|---|---|---|
| Types | `pnpm -r typecheck` | All units | Exit 0 |
| Lint | `eslint .` | All units | Exit 0 |
| Unit and component tests | `pnpm test` | U1–U7, U9 | Exit 0, no new skips |
| Browser tests | `pnpm --filter @mowkoban/web run e2e` | U6, U7, U8 | Exit 0 across all three harnesses |
| Bundle budget | `pnpm --filter @mowkoban/web run bundle-guard` | U6 | Initial JS stays under the 50KB gzip budget |

Two gates are not commands and cannot be skipped:

- **Every guard this plan adds has been shown to fail.** Each unit's Verification names the mutation that should redden it; run that mutation once, in a tree nobody else is writing to. `docs/solutions/best-practices/falsifiable-verification-guards.md` is the doctrine, and this plan has one guard (U8's) already recorded as vacuous — assume the others can be too until shown otherwise.
- **R23 has been checked and passed** — tall grass distinguishable from mowed and unmowed grass on a real phone, under a colour-vision-deficiency simulation, and against the hand-authored 31 October board rather than a generated lawn alone. This gate blocks U6: 31 October produces official results that feed streaks, history and that date's all-player average permanently, so a tile players misread moves real numbers. If the check fails, the theme does not auto-apply on the date.

---

## Definition of Done

- Every requirement R1–R27 is met or explicitly carried in Scope Boundaries.
- Every acceptance example AE1–AE13 and AE15–AE18 has a test that fails without the behaviour it describes. AE14 is the exception and is satisfied by the R23 gate in the Verification Contract — a phone and a colour-vision simulation, not an automated check.
- All five gates in the Verification Contract pass.
- Each guard named in a unit's Verification has been mutation-checked once, and the mutation reddened it.
- The Halloween art is registered, unlisted before its date, and precached, with `CACHE_VERSION` bumped.
- #62 is closed — both fence sprites exported — or the theme is not shipped. A theme missing a position-semantic sprite cannot register, so there is no partial landing.
- No code from an abandoned approach remains in the diff. A change that spans a shared rendering contract accumulates dead ends; declaring done means they are removed rather than left for a reader to puzzle over.
- The development-only test theme and its tests are still present and passing (KTD11).
- `docs/runbook.md`'s add-a-theme checklist agrees with this plan. Its service-worker step at `:925-927` needs no change under this design; only step 7 at `:930-933` — delete the development-only theme when a real second theme lands — is annotated as deliberately deferred per KTD11. Leaving that contradiction standing makes the checklist authoritative, because the Goal Capsule says conventions win.
