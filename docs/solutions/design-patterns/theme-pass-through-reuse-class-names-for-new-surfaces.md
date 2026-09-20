---
title: "Theme pass-through: new UI surfaces inherit art by reusing the themed component's class names"
date: 2026-08-18
category: design-patterns
module: apps/web lawn legend / theme system
problem_type: design_pattern
component: frontend_stimulus
severity: medium
applies_when:
  - "Building a new UI surface (legend, key, help panel, onboarding, preview) that must show the same art as an existing themed component"
  - "A themable system swaps art by layering scoped CSS over global class names, so the set of class names is the theme contract"
  - "Needing a class whose rules are coupled to its origin container's geometry (absolute positioning, sizes derived from custom properties) to render somewhere else"
  - "Reviewing a change that adds sprite, icon, or background-image rules to a stylesheet outside the component that owns the art"
tags:
  - "theming"
  - "css-custom-properties"
  - "class-name-reuse"
  - "sprite-art"
  - "solidjs"
  - "verification-guards"
  - "data-driven-ui"
  - "tutorial"
related_components:
  - "theme-registry"
  - "board"
  - "tutorial"
---

# Theme pass-through: new UI surfaces inherit art by reusing the themed component's class names

## Context

Mowkoban's board art is themable. A Theme is a complete named visual identity — sprite slots covering tiles, fences and Mowrio, plus palette tokens in light and dark. The mechanism is deliberately CSS-only. `PH`, the built-in placeholder theme, is the *absence* of a theme attribute: `applyRootAttribute` removes `data-theme` from the document root when the active id is the default and sets it otherwise, so PH renders through the plain, unscoped rules in `apps/web/src/styles/tiles.css` and `apps/web/src/board/board.css`. Every other theme layers `[data-theme='<id>'] …` blocks over those same rules, injected into `document.head` at registration.

> **Two details have changed since this was written; the argument below is unaffected and is why the doc stands.**
> **Sixteen was never the contract.** A theme now declares how many drawings it provides for each variant-bearing state (mowed, grass, tall grass, rock) while the eight position-semantic slots — four Mowrio facings, four fence pieces — stay mandatory for every theme. `SPRITE_SLOTS` is the default theme's own list, not a set every theme matches.
> **The scoped block is generated, not authored.** `themeSpriteCss` builds a theme's `background-image` rules from its sprite record at registration; a theme's own `css` string is now for tint tokens and filters only, and is injected after the generated block. This *strengthens* the claim below rather than weakening it: the theme contract is no longer a set of selectors an author has to remember, it is a set a generator must cover — which is exactly why the guard that checks that coverage has to be scraped from the stylesheets rather than written down, and why a substring match there is not good enough (see `falsifiable-verification-guards.md`).

That design has a consequence most theming systems share but few write down: **the set of global class names is the theme contract.** A theme author does not enumerate components; they enumerate selectors. The dev-only inverted test theme's entire art override is three of them (`apps/web/src/styles/theme-inverted.dev.ts:19-21`):

```css
[data-theme='inverted'] .tile,
[data-theme='inverted'] .board__fence,
[data-theme='inverted'] .board__player,
```

Three names cover every sprite the game draws. Any surface painting with those three is themed. Any surface painting with a fourth is not — until every theme author remembers to add it, and nothing tells them to.

The lawn legend made this concrete. It exists because the how-to-play rules *name* the tile types but never *point at* them; a player who cannot distinguish tall grass from grass burns moves and blames the game. So the app ships a legend: six rows, each a small piece of art (`apps/web/src/board/legend.ts:66-113`). Six pieces of art that must look like whatever the player's current theme looks like — including themes that do not exist yet.

*Where it renders has changed once since; the pattern has not.* The legend was first built for the tutorial, as six rows of art beside a name and a rule. A later copy pass removed those descriptions and moved the pictures onto the Ready screen's How-to-play rules, which is why the data and the swatch component now live beside the board whose classes they borrow rather than under `tutorial/`. Every claim below survived the move untouched — the whole point of the pattern is that the art is not the surface's to own.

The obvious implementation is a legend stylesheet with six `background-image` rules. It would have worked on the day it shipped, in PH, and quietly stopped being right the first time someone added a real second theme.

## Guidance

### 1. Render the new surface with the existing component's class names

Every legend row carries a `className` that is a real board class, and the component emits it unchanged (`legend.ts:51`, commented "Board CSS class carrying the sprite — already theme-scoped"):

- tile rows call the shared helper — `tileClass('grass')`, `tileClass('tallgrass')`, `tileClass('mowed')`, `tileClass('rock')` (`legend.ts:71, :79, :87, :95`) — the same helper `Board.tsx` uses, producing `tile tile--grass` and friends;
- the fence row carries the bare `'board__fence'` (`legend.ts:103`), with the sprite-bearing `--right` / `--left` modifiers supplied by the component (`Swatch.tsx:35, :39`);
- the player row carries `'board__player board__player--d'` (`legend.ts:110`).

The swatch's own stylesheet contains layout only. Its header states the rule for the next reader (`apps/web/src/board/swatch.css:3`): "These rules deliberately carry NO background-image of their own."

The single swatch-side override touching a board class is `.swatch .board__player { transition: none; }` (`swatch.css:36-37`) — suppressing a transform animation meaningless on a static swatch. That is the shape of an acceptable local override: it adjusts *behaviour* the new context does not want, never *art* the theme owns.

### 2. Lift a geometry-coupled class by supplying the custom properties it reads

`.board__fence` and `.board__player` are not free-floating sprite classes. They are absolutely positioned and sized against their container's grid (`board.css:67-70`, `:96-101`):

```css
.board__fence {
  position: absolute;
  width: calc(100% / var(--cols));
  height: calc(100% / var(--rows));
```

`--rows` and `--cols` come from `Board.tsx:186`, set on `.board-frame` from the level size; the positioned ancestor they resolve against is `.board { position: relative }` (`board.css:19`). Dropped anywhere else, these classes size themselves to a fraction of nothing.

The legend does not fork them. It makes each swatch a one-cell board (`swatch.css:12-23`):

```css
.swatch {
  --rows: 1;
  --cols: 1;

  position: relative;
  display: grid;
  grid-template-columns: 1fr;
  width: var(--swatch-cell, 2.75rem);
  overflow: hidden;
}
```

One element plays both roles the board splits across two: it is the custom-property source *and* the positioned containing block. With `--rows: 1; --cols: 1`, `calc(100% / var(--cols))` resolves to `100%` and the board's own rules make the sprite fill the swatch. `.board__player` needs nothing further — it already declares `top: 0; left: 0` and positions purely by transform (`board.css:97-99`), so with no transform applied it lands at the swatch origin.

The fence needed one more idea, and it is the most instructive part. A fence sits on the *edge between* two tiles; a single cell cannot express that. So the fence swatch is a **two-cell** mini-board — `--cols: 2` with a doubled width and a two-column grid (`swatch.css:27-32`) — holding two grass tiles and the same pair of half-fence sprites `Board.tsx` draws, at `left: 0%` and `left: 50%` (`Swatch.tsx:36, :40`). Those literals are not eyeballed. `Board.tsx:226-229` computes a fence half's position as `left: (cell.col / cols) * 100 + '%'`; for a one-row, two-column board that is exactly `0%` and `50%`. The mini-board is a *real* board of size 1×2, and the board's own arithmetic produces the legend's numbers.

### 3. Keep the data-to-theme coupling explicit even when nothing reads it

Each row names the `SpriteSlot` its art comes from (`legend.ts:49`, values at `:69, :101, :108`). Nothing consumes that field at runtime. It exists so the coupling is *checkable* — the seam that lets a test fail if a slot is renamed away. An inert field whose only job is to be asserted on is a legitimate design element, not dead code, but only if a test actually asserts on it, and only as wide as what it enumerates (see the honest gap in Examples).

### 4. Make the whole thing data, and enforce it with tests rather than convention

The legend is a `readonly LegendRow[]` (`legend.ts:66`) rather than hand-written markup, which is what lets tests iterate it. Four guards in `apps/web/test/legend.test.tsx` hold the pattern in place, checking four genuinely different things:

1. **The class names are really the board's.** `it('paints <id> with the board class the active theme already styles')` (`legend.test.tsx:79-82`) renders each swatch and queries the DOM for `[data-legend="grass"] .tile--grass`, `[data-legend="mowrio"] .board__player--d`, and the rest; `it('draws a fence as the same half-sprite pair Board.tsx uses')` (`:85-90`) covers `.board__fence--right` and `--left`. Its comment is the thesis in one line: "A theme restyles a swatch only if the swatch uses the board's classes." This is the guard that fails if someone refactors to swatch-specific class names, and the one that makes the pattern more than a comment.
2. **The swatch owns no art.** `it('owns no art of its own…')` (`legend.test.tsx:92-94`) asserts `swatch.css` contains no `background-image`. The fixture strips CSS comments first (`legend.test.tsx:29-32`) because the file's own header *discusses* sprite art — the guard is about what the stylesheet declares, not what it talks about.
3. **Every engine tile state is depicted.** `it('depicts every tile state the engine can produce')` (`legend.test.tsx:37-40`) compares the sorted legend tile set against the sorted `TILE_STATES` from `@mowkoban/game-core/engine`. It is a two-way equality, so it also fails on a legend row naming a state the engine cannot produce. A companion, `it('also covers the two things that are not tiles')` (`:42-46`), covers the fence and mower rows a `TileState` check structurally cannot reach.
4. **Every named slot is real.** `it('names only sprite slots the theme registry actually has')` (`legend.test.tsx:48-52`) asserts `SPRITE_SLOTS` contains each row's slot.

Guards 1 and 2 gained something in the move. They used to render `TutorialView` — the whole tutorial, board and all — to check a swatch's class names, so a failure anywhere in that view reddened a claim about theming. They now render `<Swatch>` alone, one row per case, which is both faster and narrower: the test fails for the reason it is named after. Guard 1 also widened from the four rows the old legend happened to render to **every** row, including `mowed` and `mowrio`, which no screen currently pictures. Pass-through has to hold before a surface is allowed to use a row.

Guard 3 required an upstream change: `TILE_STATES` in `packages/game-core/src/level.ts:13` is now a runtime `as const` list with `TileState` derived from it at `:15`. A bare union type cannot be iterated, so exhaustiveness could not have been asserted at all. Deriving the type from a runtime list is the small enabling move that makes coverage checkable.

## Why This Matters

**A missed class name fails silently, and fails on someone else's change.** Suppose the legend had shipped `.swatch--grass { background-image: url('/tiles/grass1.png') }`. Nothing breaks that day. Months later someone adds the first real second theme, writes the three selectors they can see in `theme-inverted.dev.ts`, runs the app, and the board looks right. The How-to-play pictures still show PH's grass beside the new theme's board — in the one place whose entire job is to teach a newcomer which tile is which. No test fails; no reviewer notices, because the legend is not the file under review. The failure lands on a future contributor with no way to have known.

The pattern converts that from "remember to update N surfaces per theme" into "there is nothing to remember." The legend does not appear in any theme's selector list because it has no name of its own to appear under.

**The counter-example is three lines away.** The inverted theme's selector block has a fourth entry (`theme-inverted.dev.ts:22`):

```css
[data-theme='inverted'] .topbar__themes button[aria-label='Inverted (test)'] img {
```

The theme switcher renders each theme's thumbnail as a real `<img src={theme.thumbnail}>` (`apps/web/src/layout/ThemeSwitcher.tsx:30`). A URL in an attribute cannot be restyled by a class-based override, so the inverted theme has to hardcode a selector containing **its own display name**. Every future theme needs its own version of that line, and produces a stale-looking switcher button if it forgets. Same file, same feature, two surfaces: one inherits everything for free, one requires per-theme bookkeeping forever. The difference is entirely whether the art arrives through a shared class name or a per-instance URL.

**The geometry half is what makes the pattern reach.** Reusing a self-contained class like `.tile` is unremarkable. The interesting claim is that `.board__fence` and `.board__player` — absolutely positioned, sized off `--rows`/`--cols`, meaningless outside a board — are *also* reusable, because their coupling is to **named custom properties**, not to a DOM ancestor path or a JS-computed layout. Anything that can supply `--rows`, `--cols`, and a positioned ancestor gets those classes working. A custom property is a documented input; a hardcoded size is not. That is worth aiming for when writing the original component: express geometry through custom properties and you get portability you did not plan for.

**It closes a real hole in an existing repo invariant.** `AGENTS.md`'s sprite-URL union invariant requires that "Every sprite referenced in CSS — static files or theme-contributed `css` blocks — must appear in the theme registry's sprite-URL union." But the enforcing test builds its CSS corpus by hand: `allCss = css + boardCss + themeCssBlocks().join('\n')` over `tiles.css` (`apps/web/test/tiles.test.tsx:20`) and `board.css` (`:120-121`) only. `swatch.css` is not in that list. A `url('/tiles/…')` written there would have been invisible to the invariant's guard — the invariant would still be stated in AGENTS.md and still be true of every file the test happened to read. The swatch's "no `background-image`" guard is what keeps the hand-enumerated corpus complete without extending it: one guard says every sprite in the corpus is in the union, the other says this new file puts nothing outside the corpus. Because the legend emits only existing classes, the sprite-URL union gains zero entries and the service-worker precache is unchanged.

## When to Apply

Apply this when building any new surface that must show art an existing themed component already shows:

- legends, keys and glossaries; onboarding and tutorial screens; help and settings previews; empty states; anywhere a "here is what X looks like" swatch appears.
- Any themable system where art is swapped by layering scoped CSS over global class names — the tell is a theme, skin, or brand file whose payload is a *list of selectors*. That list is the contract; every name not on it is unthemed.
- Whenever you are about to write a `background-image`, `mask-image`, icon font, or inline `<svg>` in a stylesheet that is not the one owning that art. Stop and check whether an existing class already carries it.

Apply the geometry half — supplying custom properties instead of duplicating rules — when the class you want is coupled to its origin container: it is `position: absolute` or `fixed`; its size or offset is `calc(…)` over custom properties; or it assumes a specific grid, flex, or transform context. Read the class's rules, list every custom property it reads, and make the new wrapper a minimal, honest instance of the original container. If the class needs a container the new surface genuinely cannot be (a scroll container, a portal root, an aspect-ratio ancestor), that is the signal to refactor the class instead of forcing it.

**Do not apply it when:**

- the art genuinely differs — a legend that must show a *different* rendering (annotated, cutaway, scaled beyond legibility) is a new surface with new art, and inventing class names is correct there. Just be sure a theme author will be told about them.
- the art arrives as a URL in an attribute rather than a class (the theme-switcher thumbnail case). Class reuse cannot help; hand the surface the theme record instead.
- the origin class's coupling is to JavaScript-computed state rather than CSS custom properties. Then reuse means reusing the component, not the class name.

**Honest trade-offs:**

- *It couples the new surface to the origin component's internals.* Renaming `.board__fence` now breaks the swatches as well as the board. That is deliberate: the alternative coupling — every theme to every surface — is worse because it is many-to-many and unenforced, whereas this one is one-to-many and caught by a test on the next run. Still, the board's class names are now effectively internal API, and the guard at `legend.test.tsx:79-90` is what makes a rename loud instead of silent.
- *The mini-board wrapper is a small conceptual lie.* `.swatch` is not a board and never will be, but it must keep answering `--rows` and `--cols` truthfully. If `board.css` later reads a third property, every mini-board has to learn it, and nothing currently detects the omission — the sprite would simply render at the wrong size.
- *It constrains visual freedom.* The legend cannot show grass at a different scale, crop, or treatment than the board does, because it is literally the board's rule.
- *One override slipped in already* (`transition: none`) and it was correct. But the boundary between "suppressing behaviour" and "restating art" is a judgement a reviewer makes each time; the tests do not police it. The `background-image` guard catches only the worst case.

And whenever you do apply it, **write the guard in the same change**. The pattern is invisible in the diff — a reviewer sees `class={row.className}` and cannot tell it was a deliberate choice rather than a coincidence. A DOM-querying test asserting the specific origin class names is what converts intent into an enforced invariant.

## Examples

**The three swatch shapes** (`apps/web/src/board/Swatch.tsx:15-45`). One `<Switch>`, three `<Match>` branches, every sprite class from the board:

- *tile* — a wrapper plus `<div class={props.row.className} />`. That is the whole implementation; `.tile` supplies `aspect-ratio: 1` (`tiles.css:23`), which is where the swatch's height comes from, since the swatch declares only a width.
- *player* — the same wrapper with a `tileClass('mowed')` tile underneath and `board__player board__player--d` on top, mirroring the board, where Mowrio always stands on a cut tile.
- *fence* — the two-cell mini-board: `--pair` for `--cols: 2`, two grass tiles, then the two half-fences at `left: 0%` and `left: 50%`. The inline comment at `Swatch.tsx:32-33` states the fidelity claim — "Exactly how Board.tsx draws a fence: the near-edge half on each of the two cells, meeting on the shared grid line" — and it is literally true against `Board.tsx:226-229`.

**Two `TileState` vocabularies, mapped in the data.** The engine's states are PascalCase — `['Rock', 'Mowed', 'Grass', 'TallGrass']` (`packages/game-core/src/level.ts:13`) — while the CSS art states are lowercase — `['rock', 'mowed', 'grass', 'tallgrass']` (`apps/web/src/styles/tiles.ts:3`). Two exported symbols, both named `TILE_STATES`, both with a derived `TileState`. Each legend row states the correspondence in one place: `className: tileClass('tallgrass')` beside `tile: 'TallGrass'` (`legend.ts:79, :81`). Be explicit about which `TileState` you mean when working in this area.

**A gap in the seam, honestly reported.** The fence row names one slot, `'fenceRight'` (`legend.ts:101`), but its swatch paints two — `board__fence--right` *and* `board__fence--left` (`Swatch.tsx:35, :39`), i.e. the `fenceRight` and `fenceLeft` slots. Because the field is singular, renaming `fenceLeft` in `SPRITE_SLOTS` would not fail guard 4. The seam covers half of what that row draws. This is the generic risk with an inert-but-asserted field: **it protects exactly what it enumerates, so the enumeration must match what the surface actually renders.** Widening it to a slot list would close the gap; the limitation is recorded at `legend.ts:22-25` until then.

**A stale pointer had already crept in, and then the file moved out from under the fix.** The same comment block originally cited the enforcing test as `test/tutorial-legend.test.ts` — a file that has never existed. It was corrected to `apps/web/test/tutorial.test.tsx`, which was right for four days: when the tutorial stopped rendering a legend, the suite moved to `apps/web/test/legend.test.tsx` and the corrected pointer went stale too. Twice wrong, for two unrelated reasons, on a comment doing real explanatory work. That is the argument for the guards being the primary artifact and the comments being commentary: prefer citing a `describe` block name over a filename when the filename is the volatile part. The comment now names the `lawn legend` suite (`legend.ts:22`), which survives a file move.

## Related

- `docs/solutions/ui-bugs/attempt-timer-starts-before-css-tile-art-loads.md` — owns the sprite-manifest and preload invariant this pattern rides on. The legend satisfies it by adding zero URLs, and that doc's union-completeness test is the one whose hand-enumerated CSS corpus the legend's "no `background-image`" guard keeps honest.
- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the discipline the four legend guards should be held to. Its story of a completeness test blind to modules outside its import graph is structurally identical to `tiles.test.tsx` being blind to CSS files outside its `readFileSync` list — which is the gap the legend guard closes from the other side.
- `docs/solutions/developer-experience/playwright-e2e-prod-build-cannot-exercise-dev-only-features.md` — the only concrete second theme is dev-only and stripped from production builds, so any e2e proof that the legend actually re-themes can run on the dev-server harness only.
- `docs/solutions/best-practices/static-site-deploy-gate-recover-build-env-from-served-bundle.md` — the deploy half of the same ship; adjacent by provenance rather than subject.
- `AGENTS.md`'s sprite-URL union invariant — the two theme invariants a reader of this pattern needs alongside it: the sprite-URL union rule, and that the theme switcher stays hidden in production until a second real theme registers.
- `CONCEPTS.md` — "Theme", "Sprite slot", and "Tutorial" define the domain terms this doc uses.
