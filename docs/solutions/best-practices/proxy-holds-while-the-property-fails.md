---
title: A proxy holds while the property it stands for fails
date: 2026-08-31
category: best-practices
module: apps/web responsive layout + e2e viewport guards
problem_type: best_practice
component: testing_framework
severity: medium
applies_when:
  - "Writing a threshold assertion on a rendered dimension, count, or duration"
  - "Choosing a CSS media condition to gate a responsive rule"
  - "A test fixture fixes a variable that production varies (one board size, one locale, one plan tier)"
  - "Reviewing a guard that already passes a mutation test"
  - "Splitting one responsive behaviour across two media queries with different thresholds"
tags: [proxy-metrics, test-quality, verification-guards, responsive-css, fixture-fidelity, media-queries, e2e-tests, silent-pass]
---

# A proxy holds while the property it stands for fails

## Context

The mobile arrow-pad branch shipped two guards that were sound by every check in
`docs/solutions/best-practices/falsifiable-verification-guards.md` — they ran in
CI, on viewports that could reach the failure state, and they reddened when the
mechanism they protected was deleted. Both were still blind, because each
measured a **proxy** for the property it was supposed to protect, and the proxy
and the property agreed only on the cases in hand.

**Proxy 1 — lawn width standing in for board legibility.** The landscape guard
asserted the lawn was at least 200px wide, on the reasoning that a collapsed
lawn is an unplayable one. But `.board` is sized by its container, not its
content: `width: min(100%, var(--content-max-width, 40rem), calc(100cqh * var(--cols) / var(--rows)))`
(`apps/web/src/board/board.css:100`). Every Mowkoban board is square, so the
`cols / rows` term is 1 and drops out — `.board` measures **identically at 5x5
and 16x16**. The e2e fixture is 5x5 (`apps/web/e2e/.generated/fixture.json`),
and the calendar serves up to 16x16 on fifth Sundays, which is the ceiling by
construction since a month has at most five (`packages/game-core/src/difficulty/bucket.ts:108-124`).
So a 140px lawn satisfied the threshold while rendering 8.75px tiles on the
hardest day of the year. The number was real, measurable, and stable — and
invariant to the one variable that decides whether the board can be played.

**Proxy 2 — `orientation: landscape` standing in for "short viewport".** The
topbar wraps to two rows and eats 99px of vertical space whenever the viewport
is *narrow*. Landscape phones are narrow, so gating the compact-chrome rule on
`(orientation: landscape)` looked right and tested green on every landscape
viewport. A 375x667 **portrait** phone has exactly the same 99px topbar, was
never matched by the rule, and overflowed by 85px with the arrow pad below the
fold — the precise defect the branch existed to fix, surviving in the
orientation the branch had spent all its attention on.

## Guidance

**Ask what varies the property but not the metric.** This is a different
question from "what change would make this guard fail?", and it catches a class
that question cannot.

The mutation test in `falsifiable-verification-guards.md` holds the *inputs*
fixed and varies the *mechanism*: delete the protected code, watch the guard
redden. Proxy 1 passes that test cleanly — break the flex chain, the lawn
collapses, the width drops under 200px, the assertion goes red. It is a
falsifiable guard. It is also blind, because the mutation test only ever
explores the fixture you already have.

The complementary move holds the mechanism fixed and varies the **input space**:

- Change the board from 5x5 to 16x16. Tiles fall from 28px to 8.75px; the lawn
  width does not move at all. The property broke, the metric did not.
- Rotate a narrow tall phone to portrait. The topbar still wraps to 99px;
  `orientation` flips and the rule stops applying. The property is unchanged,
  the condition inverted.

When the answer to "what varies the property but not the metric?" is a case
production actually serves, the metric is a proxy and needs replacing.

**Replace the proxy with the quantity the requirement is about.** Both fixes are
the same shape — stop measuring the thing that correlates, start deriving the
thing that matters:

```ts
/* The largest board a daily puzzle can serve (fifth Sundays -- see issue #23). */
const MAX_BOARD_COLS = 16;
const MIN_TILE_PX_AT_MAX_BOARD = 12;

const lawn = await page.evaluate(() => {
  const b = document.querySelector('.board');
  return b ? b.getBoundingClientRect().width : 0;
});
expect(lawn / MAX_BOARD_COLS).toBeGreaterThanOrEqual(MIN_TILE_PX_AT_MAX_BOARD);
```

The measured lawn is still the 5x5 fixture's — that is the only lawn these tests
can render. Dividing by the largest column count the calendar can serve asks the
question that decides playability using the lawn actually in hand. For the CSS,
`(orientation: landscape)` kept only the part that is genuinely about
orientation — laying the lawn beside the pad — while chrome compaction moved to
`@media (max-height: 820px) and (max-width: 1000px)`, which is what the topbar
wrapping was always a function of.

**When you split one behaviour across two queries, sweep the band between
them.** Proxy 2's fix initially set the layout switch at 500px and the chrome
switch at 700px, which left every viewport in between with one rule applied and
the other not: 667x520, 667x701, 375x701 and 900x600 were all broken by the fix
itself. Two thresholds for one behaviour is a gap unless the thresholds are
equal or the band is explicitly checked.

## Why This Matters

A proxy metric produces a guard that is falsifiable, honest about what it
measures, and wrong about what it protects — the hardest kind to catch in
review, because every individual check on it passes. Nothing in the assertion,
the fixture, or the CI configuration is defective. The defect is in the
inference from one to the other, and it is invisible unless someone names the
variable the fixture holds constant.

The cost here was not hypothetical. Replacing Proxy 1's threshold immediately
reddened two tests and exposed a defect nobody had found: the landscape rule
that drops the lawn's floor to make room for the pad was also matching the
finished-day recap, which renders no pad at all. The recap gave up its floor for
nothing and sat at 114px on a 568x320 screen — 7.1px tiles on a fifth-Sunday
board, on the one surface whose entire job is reviewing the route you just drew.
A width threshold would never have surfaced it, because 114px was never the
number that mattered.

Proxy 2's cost was the branch's own premise. The work was scoped as a landscape
fix from the first review finding onward, and "landscape" quietly became the
condition in the CSS. Portrait phones with the identical defect were outside
every rule, every test viewport, and every mockup until a hand sweep found them.

## When to Apply

- **Threshold assertions on rendered dimensions.** Ask what the requirement is
  really about — legibility, reachability, fit — and whether the number you can
  measure moves when that fails.
- **Any fixture that fixes a variable production varies.** One board size, one
  locale, one plan tier, one payload shape. The fixture is not wrong; asserting
  a quantity that is invariant to the fixed variable is.
- **Media conditions.** `orientation`, `hover`, `pointer` and device-width
  breakpoints are all proxies for something else. Name the property first
  (available height, precise pointing, reading distance), then pick the
  condition closest to it.
- **Guards that already survived a mutation test.** Passing that test is
  evidence the guard is wired up, not evidence its metric tracks the property.
  The two questions are independent and both are worth asking.
- **Derived or ratio quantities generally.** When the requirement is about
  `A / B` and the fixture pins `B`, asserting on `A` alone silently asserts
  nothing about the ratio.

## Examples

**Proxy 1 — before/after**

- Before: `expect(lawnWidth).toBeGreaterThanOrEqual(200)`. Passes on the 5x5
  fixture at 231px; would pass at 140px while rendering 8.75px tiles on 16x16.
  Reddens correctly if the flex chain breaks, so it survives mutation testing.
- After: `expect(lawn / MAX_BOARD_COLS).toBeGreaterThanOrEqual(12)`. The
  playing surfaces hold 14.4px tiles at 667x375. Applying it exposed the
  padless-recap floor bug described above.
- Not every surface can meet the same bar, and saying so beats forcing it: 12px
  tiles at 16 columns needs a 192px lawn, and a 375px-tall landscape recap
  carrying a date, HUD and countdown tops out near 177px. That surface instead
  asserts the frame's floor reaches it — the mechanism that was actually broken
  — and the residual cramping is recorded with measurements against issue #23.

**Proxy 2 — before/after**

- Before: `@media (orientation: landscape) and (max-height: 500px)` gating both
  the side-by-side layout and the compact topbar. 375x667 portrait overflowed
  85px, pad below the fold.
- After: `@media (orientation: landscape) and (max-height: 700px)` for the
  layout only, plus `@media (max-height: 820px) and (max-width: 1000px)` for
  chrome. The second is keyed on what the topbar's wrapping is a function of,
  so it matches portrait phones with the same problem.

## Related

- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the
  parent principle, and the one this doc sharpens. That doc asks whether a guard
  *can* fail; every axis on its list assumes the metric tracks the property once
  it does. Proxy 1 answers "yes, it can fail" and is still blind, which is the
  gap this doc names: mutation varies the mechanism, and some blind spots are
  only reachable by varying the inputs.
- `docs/solutions/workflow-issues/verification-claims-must-match-what-was-falsified.md`
  — the neighbouring scope question. There, a red result is over-claimed; here, a
  green result is under-examined.
- `docs/solutions/developer-experience/playwright-e2e-prod-build-cannot-exercise-dev-only-features.md`
  — the same branch hit this again: a hand sweep against the dev server showed a
  10px overflow at 375x667 that production does not have, because dev registers
  the inverted test theme and force-shows the theme switcher. A measurement is
  only as good as the harness that produced it.
- `docs/solutions/best-practices/local-rehearsal-of-a-ci-gate-is-not-the-gate.md`
  — cited in this branch's plan as the reason the e2e suite was wired into CI
  before anything else was attempted.
- Issue #23 (`DJRkod/mowkoban`) — 16x16 legibility on phones, due before
  2026-11-29. It inherits the tile measurements recorded here rather than
  re-deriving them.
