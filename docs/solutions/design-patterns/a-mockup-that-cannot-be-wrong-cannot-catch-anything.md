---
title: "A mockup that cannot be wrong cannot catch anything"
date: 2026-09-07
category: design-patterns
module: mockups/leaderboard-day-nav (design mockup tooling)
problem_type: design_pattern
component: tooling
severity: medium
applies_when:
  - "Mocking up a control that does not exist in the app yet, so there is nothing to inject and nothing to measure"
  - "Comparing more than two or three design options, where a wrong one can hide in the pile"
  - "A variant reuses a real class that keys on a viewport media query, a dvh/dvw unit, or a :has() predicate"
  - "The design has states with a right answer — an end of a range, an empty state, a permission gate — that a written requirement already pins down"
  - "Committing a standalone script under a directory that belongs to no package, before running the repo's root-level lint"
tags: [mockups, falsifiability, design-review, viewport-media-query, capture-script, eslint-config]
related_components: [apps/web, mockups, eslint-config]
---

# A mockup that cannot be wrong cannot catch anything

## Context

A plan for Leaderboard day navigation needed six competing layouts for a Previous/Next control that does not exist yet. The usual output is a drawing per option, or a screenshot per option. Both share one property: they *depict* the design, so they cannot be wrong about it, and therefore cannot catch anything.

`mockups/leaderboard-day-nav/` was built the other way. `variant.html` renders one variant at one date out of the app's own stylesheets, with data shaped like the real API response; `capture.cjs` drives it through the states the requirements name and exits non-zero when a requirement breaks. Both properties — true to render, and falsifiable — fall out of one choice: build the mockup out of the real thing, then check it against the requirement instead of photographing it.

That choice paid twice. It caught a variant violating R3 (`docs/plans/2026-09-07-001-feat-leaderboard-day-navigation-plan.md:64` — "Next Day is absent, not disabled, when the displayed date is the current puzzle"), and it caught a bug in the checker itself.

"True to render" is the user's own standing requirement, first stated on the sign-in mockups and repeated on every set since (session history). This technique is a third way of meeting it, not a replacement for the two already in `AGENTS.md:18-19`. The prior sets inject a variant into the *running app* and screenshot it, with measured numbers in the README. That is strictly better when it is available, because nothing is invented — but it needs the thing to exist. When the control is a proposal, there is nothing to inject and nothing to measure, and the discipline has to move from *measuring the render* to *asserting the states*.

## Guidance

### 1. Link the real stylesheets from source; do not copy them

`mockups/leaderboard-day-nav/variant.html:10-12`:

```html
<link rel="stylesheet" href="../../apps/web/src/layout/shell.css" />
<link rel="stylesheet" href="../../apps/web/src/leaderboard/leaderboard.css" />
<link rel="stylesheet" href="../../apps/web/src/archive/archive.css" />
```

A copied stylesheet is a fork that starts rotting the moment it is committed. A `<link>` into source cannot drift. Everything invented sits below one comment that draws the line (`variant.html:14-20`), so a reader can tell evidence from proposal by which side of it a rule is on.

**Verify before relying on this.** It worked because all three sheets are plain CSS with no external resolution: `grep -n "@import\|url(\|@font-face"` returns nothing in any of them at the current tree. They are custom-property driven, and no build step rewrites them, so a browser loading them off disk over `file://` gets what the app gets.

State the negative plainly: **a repo with CSS modules, Tailwind, a preprocessor, or web fonts cannot do this.** Hashed class names, a JIT content scan, `.scss` that never resolves in a browser, or an `@import` to a font host all mean the file on disk is not the file the app renders. There, serve the mockup through the dev server so the real pipeline produces the CSS — never paste a compiled stylesheet into `mockups/`, which reintroduces the fork.

### 2. A container is not a viewport

Variant 4 puts the nav in the app's own `.actions` class specifically to inherit a phone-only treatment. The rule it bets on is at `apps/web/src/layout/shell.css:410` and `:421-424`:

```css
@media (max-width: 480px) {
  .actions {
    margin-top: auto;
    padding-bottom: calc(var(--safe-bottom) + var(--space));
  }
```

A media query resolves against the **viewport**, not the box the markup sits in. Six 390px columns laid out in one 1400px page would resolve `max-width: 480px` as false and silently render every variant in its desktop treatment — a mockup that looks beautiful and is wrong about the one behaviour variant 4 exists to demonstrate. Nothing would look broken.

So the contact sheet uses real iframes sized to a phone (`index.html:96-104`), and says so in the artifact itself (`index.html:148-153`). `capture.cjs:27-31` takes the same care, using a real device context rather than a resized element.

The general rule: **if any real class you reuse keys on a viewport media query, a `dvh`/`dvw` unit, or a `:has()` predicate, each variant needs its own viewport.** An iframe is the cheapest one.

### 3. Query-param navigation, not cross-frame scripting

`variant.html` reads its whole state from the URL and every control is a plain anchor back into the same file (`variant.html:314`):

```js
const href = (d) => `?v=${variant}&d=${d}`;
```

The contact sheet steers all six frames by rewriting `src` (`index.html:202-204`), not by messaging into them. So there is no `postMessage`, no shared bridge, and no same-origin dance: the artifact is fully interactive from `file://`, `capture.cjs:11` drives it with `pathToFileURL` and no server, and a reviewer opens `index.html` by double-clicking it.

The interaction model is not a lie either. The app is hash-routed (`apps/web/src/router.ts:48-51` drives the route from `window.location.hash` and a `hashchange` listener), so moving a day really is a navigation. A mockup faking navigation with a click handler would be quietly proposing a different control than the one that would ship.

### 4. Assert the states; do not just photograph them

This is what makes the mockup falsifiable. `capture.cjs:18-20` names the three dates that matter in the vocabulary of the requirements, and `:34-43` walks every variant through them, checking before it shoots:

```js
const nextCount = await p.locator('[data-nav="next"]').count();
if (date === NOW && nextCount > 0) problems.push(`v${i + 1}: Next control still present on the current puzzle`);
if (date === PAST && nextCount === 0) problems.push(`v${i + 1}: Next control missing on a past day`);
```

Three more assertions cover the range floor, the frame count, and a privacy invariant (`capture.cjs:48-49`):

```js
const leaked = await p.locator('.friends__result, .friends__late, .friends__unplayed').count();
if (leaked > 0) problems.push(`gated board leaked ${leaked} board field(s)`);
```

The board follows the real response contract, so that last check enforces on a mockup the same class of invariant the real app deserves — and it costs two lines. The script then fails loudly: `process.exit(problems.length ? 1 : 0)` (`capture.cjs:86`).

The frame-count and rows-rendered checks earn their place separately: a frame that loads nothing still screenshots as a clean empty box, so "the PNG looks fine" is not evidence.

### 5. What the assertions caught

**A variant that greyed out a control the requirement said must be absent.** R3 is specific: *absent, not disabled*. A disabled-looking chevron renders perfectly, looks deliberate, and screenshots as a design decision — reviewing the PNG would likely have let it through. The `nextCount > 0` assertion does not care how the control looks; it fails because the element is in the DOM at all. The committed variants now take absence literally in three shapes — a spacer that holds the gap open, a label explaining the end of the range, and outright omission that lets the row reflow (`README.md:40-45`). A screenshot review would have argued about which looked best; the assertion settled whether any was legal.

**A false negative that exposed the checker's own assumption.** The first selector looked for one control shape, because the first variant had one. Six variants have six: a round chevron, a wide destination pill, a bare edge chevron, an anchor inside `.actions`, an underlined breadcrumb link, and a segment button. A shape-specific selector reports "absent" for a control present in a different shape — the check passes, and the pass means nothing.

The fix was a variant-independent hook: every control now carries `data-nav="prev"` or `data-nav="next"`, and both assertions address controls by that attribute alone (`capture.cjs:38`, `:55`). Generalize it — **an assertion that must hold across N variants needs a hook that is not part of what varies.** A selector encoding a class, a tag, or a position is testing the variant, not the requirement, and it will fail open.

## Why This Matters

A drawing is unfalsifiable by construction: it is a picture of an intention, so it agrees with the intention no matter what. Built out of the shipped stylesheets, at a real viewport, from data shaped like the real response, and checked against the written requirement, a mockup becomes capable of disagreeing with you — and both things it disagreed with here are things a review of six PNGs would plausibly have missed.

**Building the artifact also produced product findings that prose exploration had not.** Both are recorded at `mockups/leaderboard-day-nav/README.md:49-56`. The gated board turns out to be identical for every skipped day, so the date is the only thing distinguishing one screen from the next — a direct consequence of the plan's calendar-stepping decision that only becomes visible when you actually step. And one variant of six taxes the board's own width rather than the page's chrome, wrapping long rows; that distinction is invisible in a description of six shapes and unmissable in the render. A third, smaller one arrived unbidden: `late` renders as `LATE`, because `.friends__late` sets `text-transform: uppercase` (`apps/web/src/leaderboard/leaderboard.css:55-60`). Nobody writing prose would have predicted the shout.

### The corollary: a committed checker joins the repo's lint surface

`AGENTS.md:21` says to keep the capture harness disposable — scratch, not a deliverable. For the injected-render technique that is right; the harness there starts a dev server and drives the live app. **For this technique it is wrong**, and the conflict is worth naming rather than glossing: the script *is* the falsifier, so it has to be committed and re-runnable, or the artifact reverts to a pile of PNGs.

A prior review had already flagged the cost of the old rule from the other side — that a disposable harness "means the README's `no vite preview` claim can't be verified from the repo alone" (session history). Committing the checker closes that: `mockups/leaderboard-day-nav/README.md:70` states the claim and the script is there to be read.

The price is that a standalone Node CommonJS file lands in a repo whose root `eslint .` assumes browser ESM. Running the config without the mockups entry against `capture.cjs` produces exactly 15 errors — `no-undef` on `require` (×5), `__dirname` (×2), `console` (×2), `process` (×1), plus `@typescript-eslint/no-require-imports` (×5). The file belongs to no package, so nothing else in the repo tells lint what environment it runs in. The fix is a scoped config block at `eslint.config.mjs:19-36` declaring `files: ['mockups/**/*.cjs']` as `sourceType: 'commonjs'` with Node globals.

**Why config and not an ignore entry.** Adding `mockups/**` to the `ignores` list at `eslint.config.mjs:10` silences the same 15 errors in one line — and stops linting the file forever. The script decides whether a design requirement is met; a typo in it turns a real failure into a silent pass, which is exactly the false-negative class above. The config entry says something true and narrow (*these files are Node CommonJS*) and keeps every other rule live, including the unused-vars rule that would catch a dropped assertion variable. An ignore entry says something false and broad (*these files do not matter*).

Budget for this. "Commit the checker" means the checker is now code the repo maintains: a config entry, and a README line telling the next person how to run it.

## When to Apply

Use the linked-source, asserted-state technique when **all** of these hold:

1. The thing being varied does not exist in the app yet. If it does — a third-party widget's options, a component you can inject — use the prior technique instead (`AGENTS.md:18-19`), which invents nothing.
2. The app's CSS is consumable as-is from disk. Check with `grep -n "@import\|url(\|@font-face"` before committing to the approach; if it fails, serve through the dev server.
3. The design has states with a right answer that a written requirement already pins down. Assertions need something to assert — six pretty layouts with no stateful requirement give the script nothing to fail on, and you are back to photographs.
4. You are comparing more than two or three options, so a wrong one can hide in the pile.

Two triggers are sufficient on their own: a variant reusing a real class that keys on a viewport media query or a `dvh`/`dvw` unit (per-variant viewports become mandatory), and a state involving a privacy or authorization gate (shaping the fake data like the real response and asserting nothing leaks costs two lines).

Do not reach for it when a single sketch settles the question, when there is one option rather than six, or when the requirement is purely aesthetic. Assertions cannot adjudicate taste, and a script asserting nothing meaningful is pure cost.

## Examples

**The full loop, end to end.** Requirement (`docs/plans/2026-09-07-001-feat-leaderboard-day-navigation-plan.md:64`): "R3. Next Day is absent, not disabled, when the displayed date is the current puzzle." Render (`variant.html:384`): with no next date, emit `<span class="daynav__spacer" aria-hidden="true"></span>` — no anchor, no `data-nav`. Check (`capture.cjs:39`): `if (date === NOW && nextCount > 0) problems.push(...)`. Exit (`capture.cjs:86`): non-zero if the chain breaks anywhere along it.

**Marking the seam between shipped and proposed.** A reader has to be able to tell which parts of a mockup are evidence and which are invention. The artifact says so in three places: the comment on the links, the comment opening the proposed block, and the real/proposed/omitted table at `mockups/leaderboard-day-nav/README.md:11-16`.

The Omitted row is the one people forget. It records that the Remove control is left out on purpose so the variants are compared on navigation alone, and that the real current-puzzle page still has it. An omission that is written down is a scoping decision; an omission that is not is a bug waiting for whoever implements it.

## Related

- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the general form of the central idea ("a guard that cannot fail certifies nothing"). This doc is that principle applied to a design mockup, where the assertable states are UI conditions rather than test fixtures; read that one first.
- `docs/solutions/best-practices/every-argument-needs-a-test-that-fails-when-ignored.md` — the complementary rule, and the closest thing to a diagnosis of the checker false negative: an assertion orthogonal to five of six variants was an assertion that could not fail for them.
- `docs/solutions/design-patterns/theme-pass-through-reuse-class-names-for-new-surfaces.md` — the sibling idea of reusing the real thing so it cannot drift, there applied to class names on a shipped surface rather than stylesheets in an offline artifact.
- `AGENTS.md` — the "Mockups belong in `mockups/`" section. Its two rules still hold, but its disposable-harness rule is wrong for this technique and the section does not yet mention it.
- `mockups/leaderboard-day-nav/` — the artifact itself, and `mockups/arrow-pad/README.md` for the injected-render technique this one sits beside.
- GitHub issue #47 — the parked feature these mockups were built to plan.
