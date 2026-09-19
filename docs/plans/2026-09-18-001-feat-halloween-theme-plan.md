---
title: Halloween Theme - Plan
type: feat
date: 2026-09-18
topic: halloween-theme
artifact_contract: ce-unified-plan/v1
artifact_readiness: requirements-only
product_contract_source: ce-brainstorm
execution: code
---

# Halloween Theme - Plan

## Goal Capsule

- **Objective.** Ship a Halloween skin that takes over the board on 31 October and remains a permanent theme-picker option afterwards. Making that possible means the theme system stops assuming every theme has the shipped default's exact sprite counts.
- **Product authority.** This plan owns the theme and the theme contract it depends on. The hand-authored *board* for Halloween and the exact optimal solver are separate work and are not active scope here.
- **Open blockers.** Two fence sprites are unexported (#62), and the service worker precaches only the default theme's art (#63). Both are dated against 31 October.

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

- **The theme is hidden until its first Halloween, then listed permanently** (session-settled: user-directed — chosen over listing it only during October, listing it from the moment it ships, or listing it only for players who saw it live: players who were there on the night keep it, without needing per-player state the theme system does not have).

- **The picker appears on the activation day, with a working escape hatch** (session-settled: user-directed — chosen over debuting the picker the following day or letting the override re-assert over a player's choice: a visible control that ignores the player would be worse than no control). A selection made during an activation day holds for the rest of that day.

- **Variant counts belong to the theme** (session-settled: user-directed — chosen over the existing global constant: there is nothing canonical about the default theme having two rocks and four mowed tiles). Each theme declares what it provides and the board selects among only those.

- **The theme restyles the whole page, not the board alone** (session-settled: user-directed — chosen over tiles-only and tiles-plus-tints after reviewing rendered variants: only the full treatment reads as finished). The rendered comparison changed the answer rather than confirming it. The middle option was the weakest of the three, not a compromise between the other two: a green primary control sitting under an orange board on a dark page reads as a theme applied halfway, while leaving the page untouched at least reads as deliberate. Variants are in `mockups/halloween-theme/`.

- **The activation rule is data on a theme, not a Halloween special case.** Further seasonal boards are already anticipated, so a second holiday theme should need art and a date, not another branch in the resolver.

Theme resolution, including the escape hatch:

```mermaid
flowchart TB
  A[App boot, or midnight US Central rollover] --> B{Is the current puzzle date an activation date?}
  B -->|No| C{Stored selection, and still registered?}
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
- R4. A session left open across an activation or deactivation boundary changes skin without a reload.
- R5. Once the activation date passes, each player's own selection is active again, including for a player whose first visit is days later.
- R6. Activation never modifies a player's stored selection.

**Picker availability**

- R7. Before its first activation date, the Halloween theme is not offered in the picker.
- R8. From its first activation date onward, the Halloween theme is a permanent picker option.
- R9. During an activation day a player may select any offered theme, and that selection is active for the remainder of that day.
- R10. A selection made during an activation day becomes that player's stored selection.

**Theme contract**

- R11. A theme declares how many art variants it provides for each variant-bearing tile category, and the board selects only among the variants that theme provides.
- R12. The variant-bearing categories are mowed grass, unmowed grass, tall grass, and rock. Position-semantic sprites — the four player facings and the four fence pieces — remain required in full for every theme.
- R13. A theme whose variant counts differ from the shipped default registers successfully and renders its own art, not the default's.
- R14. Registration still fails loudly, naming the offender, when a position-semantic sprite is missing.
- R15. The Halloween theme is complete on its own terms with three mowed variants, one unmowed, one tall, one rock, four player facings, and four fence pieces.

**Offline and delivery**

- R16. The Halloween art is cached ahead of the activation date, so a player who opens the app offline on 31 October sees the theme rather than missing art.
- R17. Deploy date and activation date are independent: shipping the art early must not make the theme visible in the picker or active on the board before its activation date.

**Visual reach**

- R18. The Halloween theme restyles page surfaces, background and text alongside the board's tiles.
- R19. Interactive colour follows the active theme, so primary controls, the current navigation item and the picker's own pressed state move off the default accent.
- R20. Text and controls under the Halloween theme stay legible to the same standard as the default theme, in both light and dark system settings.

### Key Flows

- F1. Halloween arrives
  - **Trigger:** The puzzle date rolls over to 31 October at midnight US Central.
  - **Steps:** The active theme resolves to Halloween for every player. Sessions already open re-resolve and change skin in place. The picker becomes visible, now offering two themes.
  - **Outcome:** Every player sees the Halloween art over the day's board, with no message explaining it.
  - **Covered by:** R1, R2, R3, R4, R8

- F2. A player would rather have the ordinary art
  - **Trigger:** A player on the activation day opens the picker and selects the default theme.
  - **Steps:** The selection is stored and takes effect immediately. The override does not re-assert for the rest of the day.
  - **Outcome:** That player finishes Halloween in the art they chose, and that choice is their stored selection afterwards.
  - **Covered by:** R9, R10

- F3. Halloween ends
  - **Trigger:** The puzzle date rolls over to 1 November.
  - **Steps:** The active theme resolves from the player's stored selection, untouched by the override. Halloween remains in the picker.
  - **Outcome:** Players are back on their own selection and can return to Halloween whenever they like.
  - **Covered by:** R5, R6, R8

### Acceptance Examples

- AE1. **Covers R2.** Given a player whose device clock reads 22:30 on 30 October in a timezone three hours behind US Central, when they open the app, then the current puzzle date is 31 October and the Halloween theme is active — the skin matches the board, though their own calendar still reads 30 October.
- AE2. **Covers R5, R6.** Given a player who had selected a non-default theme before October and does not open the app between 30 October and 3 November, when they return on 3 November, then their selected theme is active and their stored selection is exactly what it was before Halloween.
- AE3. **Covers R9, R10.** Given a player on 31 October who selects the default theme, when they continue playing and reload later the same day, then the default theme is still active and the override has not returned.
- AE4. **Covers R7, R8.** Given the Halloween art has shipped but the puzzle date is 20 October, when a player looks for a theme control, then none is offered; and given the puzzle date is 5 November, then Halloween is offered alongside the default.
- AE5. **Covers R11, R13, R15.** Given the Halloween theme provides three mowed variants and one rock variant, when a board with many mowed tiles and several rocks renders, then every tile shows Halloween art, no tile is blank, and no tile falls back to the default theme's art.
- AE6. **Covers R16.** Given a player who installed the app in September and has been offline since, when they open it offline on 31 October, then the Halloween theme renders from cache with no missing sprites.
- AE7. **Covers R18, R19.** Given the Halloween theme is active, when a player looks at the page around the board, then surfaces, background and text are themed, and the primary control and current navigation item use the theme's own accent rather than the default green.
- AE8. **Covers R4.** Given a session open at 23:59 US Central on 30 October, when midnight passes without the player reloading, then the skin changes to Halloween.

### Success Criteria

- Tall grass is distinguishable from mown and unmown grass at phone size, checked on a real device rather than a desktop render. In the default theme tall grass is separated by hue as well as texture; in the Halloween set every ground state shares one orange and the separation is texture alone. Tall grass is the only tile that costs two moves instead of one, so misreading it costs a move — this is a playability signal, not an aesthetic one.
- A player who has never changed a setting sees the switch as a deliberate holiday, not as a rendering fault.

### Scope Boundaries

- The exact optimal solver and support for boards without a perfect route — tracked in #61. Unrelated to the skin; it governs what shapes an authored board may take.
- The hand-authored Halloween board itself. The placement machinery already exists; the board is art plus a corpus entry.
- Any second seasonal theme. The activation rule should generalize so April Fool's needs only art and a date, but no other theme ships here.
- Player-supplied or downloadable themes. Themes remain compiled into the app.
- Server involvement in theming. Theme selection stays entirely client-side.
- A general per-theme asset-manifest format. Only what R11 through R15 require.

### Dependencies / Assumptions

- **Two fence sprites are unexported** (#62). `Half Fence Right` and `Half Fence Top` exist only as editor sources. Fence pieces are position-semantic, so R14 makes these a hard blocker rather than a cosmetic gap.
- **The service worker precaches only the default theme's art** (#63), from a hardcoded list, and its cache version must be bumped or existing clients never fetch the new list. R16 depends on both halves.
- **Where theme art sources live is unsettled** (#64). Deciding after the art is committed churns asset paths and the precache list.
- **Assumption: no production player currently has a stored theme selection.** The app ships one theme and hides the picker below two, so 2026 has no override conflicts to resolve. R1's override behavior first has real effect on 31 October 2027, which is why the rule is settled now rather than later.
- **Assumption: the Halloween art is hand-drawn.** Editor source files accompany every sprite. No AI-generated art is served publicly in this project, and keeping the sources is the durable record of that.

### Outstanding Questions

**Deferred to Planning**

- How a theme declares its variant counts, and how theme-scoped styling replaces the current unscoped variant rules.
- How activation dates are expressed so a recurring annual date and a one-off date are both representable.
- Whether the art is renamed to the existing web-safe convention as part of this work or as part of #64.

<!-- ce-section: work-relationships -->
### How This Work Fits Together

This plan owns the Halloween theme and the theme-contract change it requires. The breakdown below is how the surrounding work is currently understood, not a committed roadmap; a later plan may revise, split, or discard any of it.

- Hand-authored holiday puzzles — `docs/plans/2026-09-15-001-feat-hand-authored-holiday-puzzles-plan.md`
  - **Shares** the 31 October 2026 date, and nothing else. The board and the skin are independent deliverables that happen to land together.
  - **Can proceed independently of** this plan in both directions.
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
