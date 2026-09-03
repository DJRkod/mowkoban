# Past-Leaderboard placement mockups

Six places a past date's Leaderboard could live, once the Archive is allowed to
show one. The decision is **where it goes**, not what it contains — every
variant shows the same four-row board.

> **Not yet chosen.** Filed to inform the decision. Two things are already
> settled and constrain every option below: a past Leaderboard shows the
> **final standings among those who played the date while it was live** (archive
> catch-up runs never appear, which falls out of the existing late-result rule),
> and **any friend may see any past date**, which reverses the window posture
> recorded in `packages/api-contract/src/leaderboard.ts` and the "one day at a
> time" property in `CONCEPTS.md`.

**Real renders, not drawings.** Each variant was injected into the running app
(Vite dev server, never `vite preview`) at a Pixel 7 viewport — 412x839, DPR
2.625 — on an archive listing 17 dates, 4 of them played. Board art, theme
tokens, fonts and the shell layout are the app's own; the standings use the
live `.friends__*` rules from `apps/web/src/leaderboard/leaderboard.css`. Every
number below was read off the rendered DOM, not estimated. `options.json`
carries the raw measurements and `contact-sheet.png` shows all seven together.

The scenario is fixed across variants: the clock is pinned to 2026-09-03
15:00Z, so the list runs 2026-09-02 down to the 2026-08-17 floor. The viewer
has three friends; on the featured date (2026-09-02) two friends played and one
did not, so every variant renders the "Not played yet" row a real board
carries.

## What the numbers mean

| Column | Meaning |
|--------|---------|
| **Rows** | Dates the archive lists in this scenario. 4 are played, 13 are not. |
| **Row** | Collapsed row height. The current row is 44px. |
| **Open** | Height of the row once expanded, where a variant expands one. |
| **List** | Total archive-list height. |
| **Panel** | Height of the standings block itself. |
| **Target** | Smallest edge of the new control. The app's floor elsewhere is 44px (`.topbar__themes button`, `.topbar__beta` in `shell.css`). |
| **To nearest** | Closest edge-to-edge distance from the new control to another control — the mis-tap that costs something. |
| **Overflow** | Page scroll past the fold. The list already overflows by 120px unchanged. |

| File | Placement | Rows | Row | Open | List | Panel | Target | To nearest | Overflow |
|------|-----------|-----:|----:|-----:|-----:|------:|-------:|-----------:|---------:|
| `00-current.png` | Current archive, unchanged | 17 | 44px | — | 765.5px | — | — | — | 120px |
| `01-chevron-inline.png` | Chevron on every row; standings expand in place | 17 | 45px | 210.4px | 932.4px | 166.4px | 44px | **0px** | 286px |
| `02-rank-inline.png` | Rank printed on the row; nothing expands | 17 | 44px | — | 765.5px | — | — | — | 120px |
| `03-rank-and-chevron.png` | Rank on the row **and** a chevron for the full board | 17 | 45px | 210.4px | 932.4px | 166.4px | 44px | **0px** | 286px |
| `04-day-screen.png` | Standings on the archive day screen, under the recap | — | — | — | — | 236.1px | — | — | 72px |
| `05-bottom-sheet.png` | Glyph on played rows only; opens a bottom sheet | 17 | 44px | — | 765.6px | 257.4px | 44px | **0px** | 120px |
| `06-leaderboard-datenav.png` | The Leaderboard view steps through dates | — | — | — | — | — | 44px | 44.8px | 0px |

## What the renders establish

**Every new control clears the 44px floor.** Target size is not the axis that
separates these. Adjacency is — and it is worse here than on the arrow pad. In
01, 03 and 05 the new control measures **0px to its nearest neighbour**,
because it shares an edge with `.archive__link`, and that link is a full-row
navigation into a puzzle. A mis-tap does not select the wrong thing, it starts
a game. The arrow-pad set treated 9px as the alarming figure; this is zero.

**A per-row control is a control on 13 rows that have nothing to show.** The
archive lists every date in range, played or not, and only 4 of the 17 are
played. `01-chevron-inline.png` shows the resulting gutter running the full
length of the list beside the eight `Play` rows visible without scrolling. `05-bottom-sheet.png`
scopes its glyph to played rows and the list stays quiet — the same information
architecture, without the dead affordances. If a per-row control is chosen, it
should be 05's scoping, not 01's.

**Expansion is expensive in a way the row height hides.** One open row costs
166.4px of panel and takes the row from 45px to 210.4px, pushing page overflow
from 120px to 286px — and that is with a *single* row open and only three
friends on the board. A player with eight friends, or two rows open, is
scrolling a list that was previously a glance.

**02 is free.** Identical row height, identical list height, identical
overflow — the rank rides inside the existing `.archive__result` span. Note
that 2026-08-30 correctly carries no rank: it is a late result, and a late
result is not ranked on any board (`boardResult.ts:54`). The row shows `+5 LATE`
and stops, which is the honest rendering rather than a special case.

**04 lands where the question is already being asked.** The archived recap
already carries `Average above optimal: +3.1` — the all-player average — and
already has a `Leaderboard` link in its footer. "How did everyone do on this
one" is an established job of that screen, so friends' standings read as an
extension of it rather than a new concept, and it is the only variant that adds
no control to the archive list at all. It also has the lowest overflow of any
variant that shows a full board (72px).

**06 renders two problems that prose would have missed.** Every friend row
keeps its **Remove** button, so a frozen historical record offers to unfriend
people — a present-tense action sitting on a past-tense screen. And the invite
block below it reads *"you both appear on each other's daily leaderboard.
Nothing more."* directly beneath a board showing a date that is not today. The
copy contradicts the screen it is printed on. Both are fixable, but they are
work this variant creates and the others do not.

## Interactive prototypes

Stills cannot show responsiveness or how an interaction feels, so five of the
six placements are also working pages under `prototype/`. (03 has none: it is
01 and 02 composed, and both are prototyped separately.) Open
`prototype/index.html` from a checkout — no server, no build, no install. Every
page is the app's **real DOM** and the app's **real stylesheets**, captured
from the running dev server and inlined along with the tile sprites, so the
app's own media queries are live: resize the window and the layout responds
exactly as the product does.

| File | Option | What to try |
|------|--------|-------------|
| `prototype/index.html` | Landing page | Links to all five |
| `prototype/01-chevron.html` | 01 chevron on every row | Expand a played row, then an unplayed one — the second is the case the placement has no good answer for |
| `prototype/02-rank.html` | 02 rank on the row | Nothing to tap; check that 2026-08-30 (late) carries no rank |
| `prototype/04-day-screen.html` | 04 day screen | Use the **toggle: played** control in the prototype bar to switch to a date you have not played, and judge whether standings belong there |
| `prototype/05-bottom-sheet.html` | 05 bottom sheet | Glyphs appear on played rows only; tap one, dismiss with the scrim |
| `prototype/06-date-stepper.html` | 06 date stepper | Step back through dates, and note the Remove buttons and invite copy travelling with you |

The standings are faked and differ per date, so stepping and expanding show
different boards rather than the same four rows relabelled. The dark bar at the
top of each page is prototype chrome, deliberately unlike the app so it cannot
be mistaken for part of the design under review.

## How the set was produced

A disposable Playwright harness — `apps/web/e2e/mockup-capture.spec.ts` plus
`apps/web/playwright.mockups.config.ts`, both deleted after this capture —
started the Vite dev server on port 4176, installed the e2e mock layer
(`e2e/support/mocks.ts`) with a pinned clock and a fixed results list,
navigated to each surface, injected the variant's markup and candidate CSS, and
screenshotted the viewport. A second pass captured each view's live DOM and the
full text of every loaded stylesheet, inlined the tile sprites as data URIs, and
wrote the `prototype/` pages. The prototypes were then re-opened over `file://`
and driven — expand, toggle, open the sheet, step the date — with an assertion
that no page produced a script error, because generating a page is not evidence
that it works.

Two things went wrong in the first pass and are worth recording, because both
produced output that looked finished:

- **`page.addStyleTag` before `page.goto` is discarded by the navigation.** The
  first capture produced six renders of the app's default button chrome with no
  error anywhere. The style tag has to be added after the view loads.
- **A broken `<img>` still reports as visible.** The contact sheet was built
  from `file://` URLs, which a `setContent` page cannot load; the visibility
  wait passed and the sheet was seven broken-image icons. Fixed by embedding the
  PNGs as data URIs and asserting `naturalWidth > 0` rather than visibility.

Both failures shared a shape worth naming: the artifact was produced, the run
was green, and the output was wrong. Neither was caught by the harness — both
were caught by looking at the picture. The prototype pass has assertions for
exactly this reason.
