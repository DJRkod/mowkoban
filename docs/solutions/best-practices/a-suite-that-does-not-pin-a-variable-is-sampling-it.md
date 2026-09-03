---
title: A suite that does not pin a variable is sampling it
date: 2026-09-03
category: best-practices
module: apps/web e2e layout guards, time-dependent UI
problem_type: best_practice
component: testing_framework
severity: high
applies_when:
  - "Writing or reviewing an e2e test for UI that changes with wall-clock time (countdowns, closing or expiry notices, day rollover, anything gated on `remaining() <= X`)"
  - "A spec directory pins an ambient variable in some files but not others"
  - "Adding UI that mounts only under a narrow condition, into a layout whose guards already pass"
  - "A suite has been green on every run so far, and the feature it guards has a state that exists for minutes out of every day"
  - "A fix pins an ambient variable in one test harness while another harness reads the same variable"
tags: [e2e-tests, playwright, clock-pinning, time-dependent-ui, silent-pass, test-quality, verification-guards, layout-guard, environment-fidelity]
---

# A suite that does not pin a variable is sampling it

## Context

`apps/web/e2e/arrow-pad.spec.ts` is the layout guard for the on-screen
directional pad. It asserts four properties on every viewport it runs on: every
arrow key receives its own tap at five points per key (`expectEveryKeyReachable`,
`:65` — centre plus four corners inset 8%), every key clears the app's 44px hit
floor (`MIN_TARGET_PX`, `:22`), the play column has nothing to scroll
(`expectNoColumnOverflow`, `:109`), and the lawn is wide enough to render 12px
tiles on the largest board the calendar can serve (`MIN_TILE_PX_AT_MAX_BOARD` /
`MAX_BOARD_COLS`, `:38` and `:25`). It runs on every project in the production
harness, four of which — 375x667, 667x375, 320x568, 568x320 — exist only because
the default phone projects are too tall for the column to overflow at all
(`apps/web/playwright.shared.ts:69-130`).

It did not pin the browser clock.

The daily surface grows one extra element in the last five minutes of a puzzle's
window: `ClosingSoonNotice` renders under `remaining() > 0 && remaining() <=
CLOSING_SOON_MS`, with `CLOSING_SOON_MS = 5 * 60_000`
(`apps/web/src/attempt/NextPuzzle.tsx:13`, gate at
`apps/web/src/attempt/NextPuzzle.tsx:78`). The window closes at midnight US
Central — `releaseInstantMs` adds a 5- or 6-hour offset to UTC midnight
depending on daylight time (`packages/api-contract/src/release.ts:104-107`), so
05:00Z in summer and 06:00Z in winter. For 1435 minutes of every day the spec
measured one layout; for 5 minutes it measured a different one. Nothing in the
file chose between them.

The notice was not a newcomer to the column. `NextPuzzle.tsx` landed 2026-08-18
(PR #26); `ArrowPad.tsx` landed 2026-08-31. The pad was designed into a column
that had carried the notice for thirteen days. A search of the whole arrow-pad
window — design, mockups, code review, fix plan, execution — finds no mention of
`closing`, `notice`, or `countdown` anywhere in it (session history), while that
same window reasons exhaustively and empirically about every other occupant of
the column: the frame, the action row, the Tutorial's Restart button, the 44px
target floor, the recap surface. Nothing was weighed and deferred here. The
element was never in view.

That is not a test of two states. It is a **sample** of whichever state the wall
clock served, and it came up the same way 99.65% of the time. The release gates
for PR #44 happened to run at **04:57Z** and produced **eight deterministic
failures across four viewports**, identical on three re-runs. The runbook
records the count and the window (`docs/runbook.md:676`); the per-viewport
split, the re-runs, and the table below were measured during the fix with a
temporary instrumented spec that dumped geometry per project, and are not
otherwise re-derivable from the tree — re-measure rather than trust them if
they start to matter.

Measured, no-notice baseline → notice up, before any fix:

| viewport | column overflow | pad vs. the fold | tiles at 16x16 |
| --- | --- | --- | --- |
| 412x839 (Pixel 7) | 0 → **13px** | 73px clear → 59px clear | 23.32 → 20.00 |
| 375x667 | 0 → **22px** | 18px clear → **4px below** | 19.47 → 16.67 |
| 320x568 | 0 → **57px** | 18px clear → **39px below** | 14.77 → 14.20 |
| 568x320 | 0 → 0 | on screen throughout | **12.29 → 9.59** |

Two different failures, which is the part worth keeping. In **portrait** the
lawn's floor is binding — `.board-frame` carries `min-height: calc(min(40dvh,
320px) - var(--lawn-floor-give))` (`apps/web/src/board/board.css:49-57`) — so the
notice's height cannot come out of the board and becomes column overflow
instead, pushing the pad off the bottom. In **short landscape** the layout query
deliberately drops that floor beside a pad
(`.board-play:has(.arrowpad) > .board-frame { min-height: 0 }`,
`apps/web/src/board/board.css:434-436`), so the notice comes straight out of the
lawn: no overflow, no scroll, nothing red — just a smaller board. The 568x320
baseline was already only **0.29px** above the 12px playability floor, so any
cost at all put it under.

## Guidance

**Ask of a suite: which inputs does it control, and which is it merely
sampling?** Every input the tests do not pin is one the schedule pins for them.
The states that variable never reaches during a run are not "probably fine" —
they are the states nobody has ever measured, and the green suite produces
confidence they have not earned.

The distinguishing question is cheap: *does the rendered output differ as a
function of something this file does not set?* Here the answer was one `Show`
gate five files away. The suite never lied about anything it measured; it simply
never named the axis it was riding.

**Pin every state, not just the quiet one.** The fix is two named constants and
one helper:

```ts
const QUIET = { at: '2026-09-03T15:00:00Z', today: '2026-09-03' };
const CLOSING = { at: '2026-09-03T04:57:00Z', today: '2026-09-02' };

async function startDailyAttempt(page: Page, when: { at: string; today: string }) {
  await page.clock.setFixedTime(new Date(when.at));
  await installMocks(page, fixture, { today: when.today });
  await page.goto('/');
  ...
}
```

(`apps/web/e2e/arrow-pad.spec.ts:163-172`.) Seven existing setup sites route
through it with `QUIET`; one new `closing window` describe (`:541`) asserts the
closing state on every viewport — one new test per viewport project, which took
the production harness from 84 tests to 90 on the branch the fix landed on, and
scales with however many viewport projects a branch carries. Note the
clock is set **before** `page.goto` — a fixed time installed after load has
already lost the render it was meant to control, which is why
`apps/web/e2e/beta.spec.ts:4` says so in its own header.

**Assert the differentiating element first.** The closing test opens with
`await expect(page.getByTestId('closing-soon')).toBeVisible()` (`:549`). Without
it, every assertion below passes on a page where the notice never rendered —
which is precisely how this state went unmeasured for the life of the file. A
second-state test that does not prove it reached the second state is the first
test again with extra runtime.

**Assert the property, not the proxy, once you can see both states.**
`expectNoColumnOverflow` stands in for "nothing the player needs is below the
fold", and in the newly-visible state the two genuinely part company: at
320x568 with the notice up, 9px of scroll remains beneath a **fully visible**
pad. The closing describe therefore asserts reachability and playability
directly rather than reusing the proxy (`:534-540`). A new state is also a new
test of whether the existing metrics still track what they stood for.

**Run the new guard against the unfixed code before trusting it.** The closing
describe was executed against the pre-fix CSS and failed on exactly the three
broken viewports, with the right message each time. A guard written after the
defect is understood is the easiest kind to write vacuously, because the author
already knows what the answer is supposed to be.

**When a transient element joins a solved layout, take the room from the axis
that has slack.** The three fixes in PR #44 are all that shape rather than
"shrink the new thing":

1. Compact the notice at phone widths — `@media (max-width: 1000px)` sets
   `font-size: 0.8125rem`, `line-height: 1.3`, `margin-bottom: 0.25rem`
   (`apps/web/src/attempt/attempt.css:195-203`). Same words either way; a warning
   is not worth shrinking into unreadability.
2. Lend the floor back. `--lawn-floor-give` defaults to `0px` and the attempt
   surface raises it to `2rem` while the notice is up (`board.css:49-57`,
   `attempt.css:205-207`). The floor is a **limit, not a target**, so lending
   from it does not shrink the lawn — it only lets the lawn keep trimming
   instead of the column overflowing and taking the pad off screen with it.
3. In short landscape, move the notice onto the date's line entirely —
   absolutely positioned at `inset-inline-start: 7rem` with `text-align: end`
   (`attempt.css:331-345`). Height is the scarce axis there; width is not, since
   lawn and pad together use barely half of a 568px row. The notice costs the
   column nothing.

## Why This Matters

The technique was already in the directory. `apps/web/e2e/archive.spec.ts:23`
and `apps/web/e2e/beta.spec.ts:28` both call `page.clock.setFixedTime` for
exactly this reason. This was never an unknown tool. It was an **unasked
question** — and that is what makes the lesson portable, because a technique you
already use in the same folder is not something a future audit will teach you.
Only the question will.

And this axis was already known to bite *here*. `apps/web/vite.config.ts:53`
pins `TZ: 'America/Los_Angeles'` for the unit suite, and the comment above it
says exactly why: "Unpinned, a suite is green on a Central developer machine and
red on a UTC CI runner, which is exactly how a rollover test shipped broken."
That pin arrived in PR #26 — **the same PR that added
`ClosingSoonNotice`**. One change introduced both the time-gated element and the
lesson about ambient time, and applied the lesson to the unit harness only,
framed narrowly as making that suite's timezone deterministic rather than as a
standing question. It was never carried across to Playwright. Thirteen days
later the pad was designed into the column that element lives in, and the same
class of failure — an ambient time input nobody pinned — shipped a defect
through the e2e suite instead.

That is the compounding part, and it is worth more than the pinning technique. A
lesson recorded in one harness's config comment does not defend the harness next
door. When an ambient variable burns you, the fix is not just the pin — it is
asking which *other* harnesses read the same variable and do not control it.

The cost was not theoretical. A real, daily, five-minute layout failure on the
smallest phones — 57px of scroll with the pad 39px below the fold — had been
shipping, in a suite whose entire reason for existing is that the pad must never
sit below the fold. It surfaced by luck: had the gates run at 04:52Z, PR #44
would have merged green with the defect intact and the suite would have kept
certifying it. The landscape half would still not have been caught at any hour
by the overflow check, because there the degradation is silent — no overflow, no
scroll, just a board that quietly stops being playable on the hardest day of the
year.

The failure mode also disguises itself as flakiness. Eight failures that appear
once and never reproduce read as infrastructure noise, and the standard response
— re-run it — is the one action guaranteed to hide the signal, since the re-run
almost certainly lands outside the window. Here three re-runs at 04:57Z returned
identical failures, which is what said "state" rather than "flake".

## When to Apply

The trigger is any UI that renders differently as a function of something the
test does not set:

- **Wall clock and calendar.** Countdowns, expiry banners, closing warnings,
  weekday-only features, month boundaries, DST transitions. The window is
  usually small, which is what makes the sampling look reliable rather than
  lucky.
- **Timezone and locale.** Already recorded in
  `falsifiable-verification-guards.md`, and already pinned in this repo at
  `apps/web/vite.config.ts:53` — for the unit suite only. Same shape, different
  axis, and the gap between those two harnesses is what this doc exists for.
- **Viewport, orientation, and device pixel ratio.** Made inputs here by the
  short-viewport projects; before that they were sampled too.
- **Feature flags, plan tiers, and rollout cohorts.** A flag read from a shared
  environment is a variable the suite samples on whatever value ops last set.
- **Network speed and reduced-motion.** Both change what is on screen at the
  instant an assertion runs.

A cheap audit, and the one that would have found this: **grep a spec directory
for the pinning call and look at who is missing from the list.** One spec
pinning a variable while its neighbour does not is a strong smell — either the
neighbour genuinely does not depend on it (say so in a comment) or it is
sampling. `grep -l setFixedTime apps/web/e2e/*.spec.ts` was a five-second query
with a three-file answer, available at any point in this file's life.

Then bound the fix the way any verification is bounded: pinning `QUIET` alone
would have made the suite deterministic and still measured one of two layouts.
Determinism is not coverage. Pin the states, plural.

## Examples

**Before/after — the setup**

- Before: each test called `installMocks` and `page.goto('/')` directly, with no
  clock control. Green from 05:00Z through 04:55Z; eight failures in the five
  minutes after that.
- After: `startDailyAttempt(page, QUIET)` at seven sites and
  `startDailyAttempt(page, CLOSING)` in a new describe, both constants carrying
  a matching `today` so the mocked puzzle date and the browser clock agree
  (`apps/web/e2e/arrow-pad.spec.ts:163-172`).

**Before/after — the assertion set in the new state**

- Before, implicitly: `expectNoColumnOverflow` as the fold proxy everywhere.
- After: notice-visible first, then `expectNoSidewaysScroll`,
  `expectEveryKeyReachable`, `expectGenerousTargets`, `expectPlayableLawn`, and
  an explicit `r.bottom <= innerHeight && r.top >= 0 && r.right <= innerWidth`
  on the pad (`:541-560`). The proxy is deliberately absent, and the file says
  why.

**The breakpoint gap that only re-measuring found.** The first compaction
attempt reused the repo's existing short-viewport condition, `@media (max-height:
820px) and (max-width: 1000px)` — a real, already load-bearing query
(`board.css:406`, `shell.css:598`, `tutorial.css:93`). It missed the Pixel 7
entirely, because that project is **839px tall**
(`apps/web/src/bench/viewports.ts:54`) and 839 > 820. The 13px overflow at
412x839 survived a fix that looked correct and reused an established breakpoint.
Re-measuring every viewport after the fix — not only the ones that had failed —
is what caught it. The shipped rule is width-only.

**The 568x320 figure, and why the tree records 10.2px.** The comments state
12.3px → 10.2px at 568x320 (`attempt.css:319`, `arrow-pad.spec.ts:530-531`,
`docs/runbook.md:681`). That is the cost with the phone-width compaction already
applied — `max-width: 1000px` matches a 568px viewport too — and it is the state
that motivated fix 3. The wholly unfixed figure is 9.59px. Both are under the
12px floor, which is the point: compaction alone does not clear it, because
there the notice is not competing with a floor, it is competing with the board.

**The deliberate non-fix.** After PR #44 the pad is fully on screen at every
configured viewport, and both landscape viewports return to their exact
no-notice lawn (12.29px tiles restored). **9px of scroll remains at 320x568**,
beneath a fully visible pad. Closing it costs roughly 40px of lawn and puts the
largest board under the 12px floor — the worse trade, so it was not taken. The
residual is recorded in the spec beside the assertion that deliberately does not
check for it (`:534-540`). A measured, named, argued residual is a result; an
unmeasured one is the same 9px with nobody accountable for it.

## Related

- `docs/solutions/best-practices/proxy-holds-while-the-property-fails.md` — the
  same branch, the complementary blind spot. There the metric failed to track
  the property; here the property was never evaluated in one of its two states.
  Note the interaction: that doc's fix (assert tiles, not lawn width) is what
  made the 568x320 landscape failure *visible at all*, since that surface never
  overflows. A proxy fix and a sampling fix compound.
- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the
  parent principle, and where the ambient-timezone form of this is already
  written down. Its environment-fidelity bullet asks whether the run *can*
  reproduce the failure; this doc's question is narrower and comes first: does
  the suite decide which state it measures, or does the schedule?
- `docs/solutions/workflow-issues/verification-claims-must-match-what-was-falsified.md`
  — the bound on "the new guard failed against the unfixed CSS". It failed on
  three viewports with three messages; that is what it proved, and no more.
- PR #44 (`DJRkod/mowkoban`) — the CSS fixes, the clock pinning, and the new
  `closing window` describe. `docs/runbook.md:662-690` carries the deploy entry
  and the same measurements from the operator's side.
