---
title: Visual Theme System - Plan
type: feat
date: 2026-08-15
topic: visual-theme-system
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Visual Theme System - Plan

## Goal Capsule

- **Objective:** Let players re-skin Mowkoban between fully implemented visual themes via a header switcher; ship the system with PH as the only production theme.
- **Product authority:** GitHub issue [#5](https://github.com/DJRkod/mowkoban/issues/5); scope confirmed in the brainstorm dialogue behind this document. Product Contract unchanged by planning.
- **Open blockers:** None. All Outstanding Questions from the brainstorm are resolved in the Planning Contract below.
- **Stop conditions:** Surface (don't guess) if implementation would require changing the shipped PH look, weakening the sprite-manifest completeness test, or touching attempt/clock semantics.

---

## Product Contract

### Summary

A theme registry where each theme fully re-skins the game — all 16 board sprite slots plus UI tint tokens in light and dark variants — switched instantly from a row of Mowrio-thumbnail buttons in the header between the title area and Stats. The switcher hides when fewer than two themes exist; dev builds force it visible and register a color-inverted PH test theme.

### Problem Frame

The game has exactly one look: the owner's 16×16 "PH" (placeholder) pixel-art set, hardcoded across the sprite manifest, two CSS files, and the service-worker precache list. The owner will produce more art sets over time, but today there is no seam to add one — swapping art means overwriting files in place. No AI-generated art is acceptable as a stopgap, so the system must be buildable and testable before any second real theme exists.

### Key Decisions

- **A theme re-skins the full look, not just board sprites.** All 16 sprite slots plus a small set of UI tint tokens the theme overrides. (session-settled: user-directed — chosen over sprites-only: the whole game should visibly change, not just the lawn.)
- **Each theme carries light and dark tint variants; the OS setting still picks between them.** (session-settled: user-directed — chosen over one-fixed-look-per-theme: the existing `prefers-color-scheme` behavior keeps working under every theme.)
- **All registered themes' sprites are preloaded/precached, not fetched on switch.** (session-settled: user-approved — chosen over lazy loading or locking the switcher mid-attempt: switching to a cold theme would blank the board while the attempt clock runs, the exact bug class fixed for PH's own art; ~16 small PNGs per theme keeps the cost trivial at expected theme counts.)
- **Dev switching is exercised with a color-inverted PH theme, clearly signposted as to-be-removed at release.** (session-settled: user-directed — chosen over a one-button dev surface or a visually identical PH duplicate: inversion is programmatic, not generated art, and makes switching visibly verifiable.)
- **The inverted test theme is excluded from production builds entirely**, not merely hidden — production with only PH registered therefore shows no switcher at all.

### Requirements

**Theme model**

- R1. A theme is a registered entry comprising an id, a display name, a complete set of all 16 board sprite slots (mowed 1–4, grass, tall grass, rock 1–2, Mowrio up/down/left/right, fence left/right/top/bottom), and UI tint tokens in both light and dark variants.
- R2. A theme is only registrable when its sprite set is complete; partial themes are not representable.
- R3. No theme art is ever AI-generated; new production themes enter only when real art exists.

**Switcher surface**

- R4. The switcher renders in the header row between the title area and the Stats link, as one button per registered theme.
- R5. Each button shows that theme's Mowrio thumbnail — the theme selects which of its left-, right-, or down-facing Mowrio sprites to use (down by default) — scaled to fit the header row while preserving pixel-art chunkiness.
- R6. The currently active theme's button is visibly distinguished, and each button is labeled accessibly with the theme's display name.
- R7. The switcher is hidden entirely when fewer than two themes are registered; in the local dev environment it is always visible regardless of theme count.

**Switching behavior**

- R8. Clicking a theme button re-themes the entire game instantly — board sprites and UI tints — with no reload and no disturbance to board state, per-cell variant rolls, Mowrio's pose, or a running attempt.
- R9. Every registered theme's sprites are warmed the same way the active theme's are (preload and precache), so a switch never waits on network fetches — including mid-attempt.
- R10. The chosen theme persists on the device across sessions; if a stored choice no longer matches a registered theme, the game falls back to the default theme silently.

**Dev test theme**

- R11. Dev builds register a second theme derived from PH by color inversion, visibly labeled as a test theme and marked in code as to-be-removed at release.
- R12. The test theme and the dev force-visible behavior are absent from production builds, not merely hidden at runtime.

### Key Flows

- F1. Switching mid-attempt
  - **Trigger:** Player clicks a different theme's button while the attempt clock is running.
  - **Steps:** Sprites and tints swap in place; board contents, Mowrio's position and facing, move count, and the clock continue unaffected.
  - **Outcome:** The same game state rendered in the new theme, with zero loading gap. **Covers R8, R9.**
- F2. Returning player
  - **Trigger:** Player who previously picked a theme opens the game.
  - **Steps:** The stored choice is read; if it names a registered theme it applies before the board could render, otherwise the default theme applies.
  - **Outcome:** No flash of the wrong theme; no error on a stale choice. **Covers R10.**

### Acceptance Examples

- AE1. **Given** production with only PH registered, **when** the header renders, **then** no switcher appears between the title area and Stats. **Covers R7, R12.**
- AE2. **Given** the local dev environment, **when** the header renders, **then** the switcher is visible and shows PH plus the inverted test theme. **Covers R7, R11.**
- AE3. **Given** a mid-attempt board with a running clock, **when** the player switches themes, **then** every tile, fence, and Mowrio sprite changes style instantly and the move count, mowed cells, and elapsed time are unchanged. **Covers R8, R9.**
- AE4. **Given** a device whose stored theme id no longer exists, **when** the game loads, **then** it renders in the default theme with no error surfaced. **Covers R10.**
- AE5. **Given** OS dark mode and a non-default theme active, **when** the page renders, **then** the theme's dark tint variant applies; toggling the OS setting swaps to its light variant without changing the selected theme. **Covers R1.**

### Scope Boundaries

- No new artwork is produced by this work; the deliverable is the system, exercised via the inverted dev theme.
- Theme choice is per-device only — no account sync between devices.
- No in-app light/dark override control; light/dark remains OS-driven.
- No theme-specific sounds, animations, or board-shape changes — sprites and tints only.
- The service worker is untouched: the inverted theme reuses PH's PNGs, so the precache set is unchanged. The per-theme precache rule (add the new theme's sprites to `SHELL_URLS`, bump `CACHE_VERSION`) is documented for the first real second theme rather than implemented speculatively.

### Dependencies / Assumptions

- The existing sprite-manifest invariant (every CSS-referenced sprite appears in the preload manifest, test-enforced) must generalize to per-theme sprite sets rather than being weakened.
- Thumbnails reuse the theme's existing Mowrio sprites; no dedicated thumbnail art is required (see R5).
- Vite dead-code-eliminates `import.meta.env.DEV`-guarded branches in production builds; U4's verification confirms this on the built output rather than assuming it.

### Sources

- Grounding: `apps/web/src/styles/tiles.ts` (sprite manifest + `preloadTileArt`), `apps/web/src/styles/tiles.css` (per-state sprite rules), `apps/web/src/board/board.css` (fence + player rules), `apps/web/src/app.tsx:52-66` (topbar structure), `apps/web/src/layout/shell.css:7-53` (palette tokens, light + dark), `apps/web/src/sw.ts:32-58` (precache list), `apps/web/test/tiles.test.tsx:42-67` (manifest completeness guard), `apps/web/src/attempt/storage.ts` (localStorage guard pattern).
- Timer/preload invariant: `docs/solutions/ui-bugs/attempt-timer-starts-before-css-tile-art-loads.md`.
- Art-swap procedure and art-gated release rule: `docs/runbook.md`.
- Product issue: [DJRkod/mowkoban#5](https://github.com/DJRkod/mowkoban/issues/5).

---

## Planning Contract

### Key Technical Decisions

- **KTD1 — Themes apply as a root `data-theme` attribute; PH stays the default, unscoped CSS.** The existing rules in `apps/web/src/styles/tiles.css` and `apps/web/src/board/board.css` remain untouched as the default look; a non-default theme is a scoped override block (`[data-theme='<id>'] …`) layered on top. (session-settled: user-approved — chosen over refactoring every sprite rule to CSS custom properties: smaller diff, zero regression risk to the shipped PH look, and the manifest test keeps parsing plain `url()` literals.)
- **KTD2 — One registry module is the single source of truth for themes.** A theme entry carries id, display name, thumbnail facing (default down), its 16 sprite URLs, and tint overrides for light and dark. The preload warmer generalizes to warm the union of all registered themes' sprites (instantiates the preload-all Key Decision). `TILE_SPRITE_URLS` remains PH's list; the union manifest derives from the registry.
- **KTD3 — Tint overrides reuse the existing palette tokens, not a parallel layer.** A theme may override `--color-bg`, `--color-surface`, `--color-text`, `--color-text-muted`, `--color-accent`, `--color-accent-strong`, `--color-accent-contrast`, `--color-border`, and `--tile-base`, in both the light block and the `prefers-color-scheme: dark` block, scoped under its `data-theme` selector. (session-settled: user-approved — chosen over introducing theme-specific token names: existing components keep working unmodified.)
- **KTD4 — Persistence follows the established localStorage pattern.** Key `mowkoban:theme`, written and read with the same try/catch + shape-validation guards as `apps/web/src/attempt/storage.ts`; the stored id is validated against the registry at load, falling back to PH silently (R10). The attribute is applied before first render so there is no wrong-theme flash.
- **KTD5 — The inverted theme is a dev-only module using a CSS invert filter.** A module registered only inside an `import.meta.env.DEV` branch adds the theme entry and its scoped style (a `filter: invert(1)` treatment on sprite-bearing elements plus inverted tint tokens), so Vite drops the whole module from production builds (R12; instantiates the inverted-dev-theme Key Decision). Signposted in-code as to-be-removed at release.
- **KTD6 — The switcher is a new topbar element between the mode badge and the nav.** Buttons render the theme's Mowrio thumbnail as an `img` with `image-rendering: pixelated`, `aria-pressed` for the active theme, and `aria-label` from the display name. Visibility: registered-theme count ≥ 2, OR `import.meta.env.DEV`.

### High-Level Technical Design

```mermaid
flowchart TB
  LS[(localStorage mowkoban:theme)] -->|validated at boot| REG[Theme registry\nthemes.ts]
  DEV[Dev-only module\ninverted theme] -->|import.meta.env.DEV only| REG
  REG -->|active theme signal| ATTR[data-theme on document root]
  REG -->|union sprite manifest| PRE[preloadTileArt]
  REG -->|entries + thumbnails| SW[ThemeSwitcher\ntopbar buttons]
  SW -->|click: set + persist| REG
  ATTR --> CSS[Scoped CSS overrides\nsprites + tint tokens]
```

Directional guidance, not implementation specification: the registry owns a reactive active-theme value; everything else (attribute, switcher pressed-state, persistence) derives from it. The board never re-mounts on switch — only CSS resolution changes.

### Assumptions and Sequencing

- Units land in dependency order U1 → U2 → U3 → U4 → U5; U2 and U3 can proceed in parallel after U1.
- No production sprite files are added, moved, or renamed; `apps/web/public/tiles/` is untouched.

---

## Implementation Units

### U1. Theme registry, persistence, and boot apply

- **Goal:** A registry module that owns theme entries, the reactive active theme, persistence, and root-attribute application.
- **Requirements:** R1, R2, R10; KTD1, KTD2, KTD3, KTD4.
- **Dependencies:** None.
- **Files:** `apps/web/src/styles/themes.ts` (new), `apps/web/src/main.tsx` (apply stored theme before render), `apps/web/test/themes.test.tsx` (new).
- **Approach:** Theme interface per KTD2 with PH as the built-in default entry (its sprite list re-exporting the existing 16 URLs). A Solid signal holds the active theme id; a setter updates the signal, sets `data-theme` on the document root (removed/absent for PH), and persists. Load validates the stored id against registered ids and falls back silently. Registration asserts the 16-slot sprite set is complete (R2).
- **Patterns to follow:** localStorage guards and shape validation in `apps/web/src/attempt/storage.ts`; `as const` manifest style in `apps/web/src/styles/tiles.ts`.
- **Test scenarios:**
  - Happy path: registering a complete theme exposes it; setting the active theme updates the root attribute and persists the id.
  - Covers AE4: stored id `"gone"` with only PH registered → active theme is PH, no throw, attribute absent.
  - Edge: setting the already-active theme is a no-op; PH active means no `data-theme` attribute (default CSS applies).
  - Error: registering a theme missing a sprite slot throws (dev-time guard); localStorage unavailable (throwing stub) → registry still works in memory.
- **Verification:** New unit tests green; `pnpm typecheck` clean.

### U2. Preload generalization and manifest-test extension

- **Goal:** Every registered theme's sprites are warmed, and the completeness test enforces the union manifest.
- **Requirements:** R9; KTD2. Advances the preload invariant in `docs/solutions/ui-bugs/attempt-timer-starts-before-css-tile-art-loads.md`.
- **Dependencies:** U1.
- **Files:** `apps/web/src/styles/tiles.ts` (preload walks the registry union), `apps/web/test/tiles.test.tsx` (extend guard).
- **Approach:** `preloadTileArt()` warms the union of all registered themes' sprite URLs (deduplicated — the inverted theme reuses PH's files, so dev warms the same 16). The existing test's CSS-scrape assertion generalizes: every `url('/tiles/…')` in `tiles.css` + `board.css` + any theme-contributed style must appear in the union manifest, and the preload must fetch each union URL exactly once.
- **Patterns to follow:** the existing `Image` stub + idempotence test in `apps/web/test/tiles.test.tsx:42-67`.
- **Test scenarios:**
  - Happy path: with a second registered theme carrying distinct URLs, preload fetches both sets once each.
  - Covers AE3 (loading half): union preload means a switch needs zero new fetches.
  - Edge: duplicate URLs across themes are fetched once; calling preload twice stays a no-op.
- **Verification:** Extended tiles tests green; no CSS-referenced sprite outside the union manifest.

### U3. ThemeSwitcher header component

- **Goal:** The visible switching surface: thumbnail buttons in the topbar with correct visibility, accessibility, and instant switching.
- **Requirements:** R4, R5, R6, R7, R8; KTD6.
- **Dependencies:** U1 (registry); parallel with U2.
- **Files:** `apps/web/src/layout/ThemeSwitcher.tsx` (new), `apps/web/src/app.tsx` (render between mode slot and nav), `apps/web/src/layout/shell.css` (switcher styles), `apps/web/test/app.test.tsx` or `apps/web/test/themeswitcher.test.tsx` (new).
- **Approach:** One button per registered theme; `img src` = the theme's chosen Mowrio thumbnail sprite, sized to the topbar (~2rem) with `image-rendering: pixelated`. Visibility per KTD6 (`themes.length >= 2 || import.meta.env.DEV`). Clicking calls the registry setter — no other state involved, so a running attempt is untouched (R8). The inverted theme's thumbnail carries that theme's filter class so the button previews its look.
- **Patterns to follow:** topbar pill styling and `:empty` hiding in `apps/web/src/layout/shell.css:204-239`; nav link focus states.
- **Test scenarios:**
  - Covers AE1: one registered theme + DEV false (mocked) → switcher absent from the DOM.
  - Covers AE2 (surface half): two registered themes → two buttons, correct `aria-label`s.
  - Happy path: clicking the inactive theme's button sets `aria-pressed`, root attribute updates.
  - Covers AE3 (state half): render a mid-attempt board, switch theme, assert move count, mowed cells, and player position classes unchanged.
  - Edge: keyboard activation (Enter/Space) switches; active button re-click is a no-op.
- **Verification:** Component tests green; manual dev-server check shows the switcher between the date/mode area and Stats.

### U4. Inverted dev test theme

- **Goal:** A working second theme in dev builds only, proving the whole pipeline end to end.
- **Requirements:** R11, R12; KTD5.
- **Dependencies:** U1, U2, U3.
- **Files:** `apps/web/src/styles/theme-inverted.dev.ts` (new, dev-only), `apps/web/src/main.tsx` (DEV-gated import), `apps/web/test/themes.test.tsx` (extend).
- **Approach:** The module registers an `inverted` theme (PH's sprite URLs, display name "Inverted (test)", inverted tint token values for light and dark) and contributes its scoped style: `[data-theme='inverted']` applies `filter: invert(1)` to sprite-bearing elements (tiles, fences, player, switcher thumbnail). Import sits inside `if (import.meta.env.DEV)` so production builds drop it. File header comment marks it REMOVE-BEFORE-RELEASE per R11.
- **Execution note:** Verify the production exclusion on the built output, not by reading the source — build and confirm no `inverted` artifact ships.
- **Test scenarios:**
  - Covers AE2: in test environment with the dev module loaded, registry lists PH + inverted.
  - Covers AE5: with `data-theme='inverted'`, tint token overrides exist for both light and dark scopes (assert via injected style content).
  - Edge: production-build guard — see Verification (not unit-testable).
- **Verification:** `pnpm --filter @mowkoban/web build` output contains no `inverted` theme strings and no dev module chunk; `apps/web/scripts/bundle-guard.mjs` still passes (dev module adds zero production bytes).

### U5. End-to-end coverage and docs

- **Goal:** Prove the loop in a real browser and record the per-theme conventions for future art.
- **Requirements:** R7, R8, R10 (e2e); R3 and the precache rule (docs).
- **Dependencies:** U1–U4.
- **Files:** `apps/web/e2e/theme.spec.ts` (new), `docs/runbook.md` (extend art-swap section), `AGENTS.md` (generalize the sprite-manifest invariant note).
- **Approach:** E2e runs against the dev server, where the switcher is force-visible with both themes. Runbook gains the "adding a real theme" procedure: sprite folder convention, registry entry, `SHELL_URLS` addition + `CACHE_VERSION` bump, removal of the inverted test theme at release.
- **Test scenarios:**
  - Covers AE2: switcher visible on load with PH + Inverted buttons.
  - Covers F1/AE3: start an attempt, make moves, switch theme mid-attempt; assert elapsed timer keeps running, move count unchanged, board cells identical, and zero new `/tiles/` network requests fire on switch.
  - Covers F2/AE4-adjacent: pick Inverted, reload, assert it applies before board interaction; clear to an unknown stored id, reload, assert PH.
- **Verification:** `pnpm --filter @mowkoban/web e2e` green (existing 10 + new specs); runbook and AGENTS.md updated.

---

## Verification Contract

| Gate | Command | Proves |
|---|---|---|
| Types | `pnpm typecheck` | Registry/type seams across web package |
| Lint | `pnpm lint` | Conventions |
| Unit/component | `pnpm test` | U1–U4 scenarios, generalized manifest guard |
| E2E | `pnpm --filter @mowkoban/web e2e` | AE2, AE3, F1, F2 in a real browser |
| Bundle | `pnpm --filter @mowkoban/web build` then `apps/web/scripts/bundle-guard.mjs` | 50 KB gzip budget holds; dev-only module excluded |
| Prod exclusion | inspect `apps/web/dist` for `inverted` | R12 build exclusion |

All green is the bar for every change (repo standard).

## Definition of Done

- All Verification Contract gates pass.
- Every Acceptance Example (AE1–AE5) is enforced by at least one automated test.
- A production build renders no switcher and contains no inverted-theme code (AE1, R12).
- The dev server shows the switcher with PH + Inverted, and switching is visually instant mid-attempt.
- `docs/runbook.md` documents the add-a-real-theme procedure including the precache rule; `AGENTS.md`'s sprite-manifest invariant reflects the union manifest.
- No abandoned or experimental code from unused approaches remains in the diff.
