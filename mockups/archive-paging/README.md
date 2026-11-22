# Archive month paging — four variants

Four ways to reach the whole puzzle history once the Archive's thirty-day default window
goes away. The decision this set informs: **what replaces an unbounded scroll** when
`archiveDates()` stops truncating the range at thirty days and floors only at
`OPEN_BETA_END_DATE`. (That window has since been removed, and the constant that held it
with it; the range now runs from the floor to the day before the current puzzle.)

**Open [`index.html`](index.html) in a browser.** All four frames are live at once: the
months really step, the lists really scroll, the calendar cells really respond, and the
ends of the range really drop the control that has nowhere to go.

## What is real and what is proposed

| | |
|---|---|
| **Real** | Every row. `index.html` `<link>`s the app's actual stylesheets (`apps/web/src/layout/shell.css`, `apps/web/src/archive/archive.css`) **from source** — not copies. Edit the app's CSS and these frames change with it. The rows use the real markup `ArchiveView.tsx` emits: `.archive__row` → `.archive__link` → `.archive__date` + `.archive__result`, with `.archive__play`, `.archive__beta` and `.archive__late`. The accent measured in-frame is `rgb(74, 143, 60)` — `--color-accent` itself, not a stand-in. |
| **Real** | The date range and its rules. 2026-08-17 → 2026-11-16, 92 boards, floored at `OPEN_BETA_END_DATE`, plus two played Open Beta days (2026-08-16, 2026-08-14) that stay listed because `archiveDates()` keeps played beta dates. Descending, newest first, current puzzle absent. |
| **Proposed** | The navigation chrome only — month headers, month pager, month index, calendar grid. All `mk-` prefixed, and all written against the app's own custom properties, so they would drop into the real stylesheets unchanged. |
| **Sample** | The results. Which days are played, the moves over optimal, and the `late` tags come from a fixed seed (`mulberry32(20260817)`), so the history is the same on every open but is nobody's real record. |
| **Real** | The leaderboard disclosure, and it is load-bearing for this decision. Played official rows gain `.archive__row-head` (the flex wrapper that makes the link and the button siblings, because a button cannot nest in an anchor), the `Leaderboard` control with its caret, and an `.archive__panel` that stays mounted and hides behind `[hidden]` — the same structure `ArchiveStandings` builds. It appears on exactly the rows the app gives it: signed in, played, and not a beta date. Late rows keep it; beta rows never get one. Expanding shows friends' standings as `.friends__row`s with the `(you)` marker, styled by the app's `leaderboard.css`. |
| **Sample** | Who the friends are and where they placed. Seeded per date, so a row always reopens to the same standings. |

## The variants

All four are in `index.html`, mounted simultaneously and addressable as `[data-variant]`.

| Frame | Shape | The trade |
|-------|-------|-----------|
| `a` | Sticky month headers over one continuous list | Nothing is hidden and every board stays reachable by scrolling. **It labels the scroll without shortening it** — 8.5 screens today, and it is the only variant whose cost grows without bound. |
| `b` | One month per page, `‹ ›` stepping | Plain list, least to build, most conventional. Reaching an old board costs one tap per month — three taps to August today, thirty-nine to the launch month in three years. |
| `c` | Month index, then days | The only variant whose **top level stays one screen** however old the site gets: 4 rows today, 16 in a year, 40 in three. Costs one extra tap to open any month. |
| `d` | Month pager with a calendar grid | A month at a glance; streaks and gaps read as shape rather than as rows, which suits a daily game. Same per-month reach cost as `b`; its day cells **miss the 44px tap target on every phone narrower than 412px**; and it is the only variant that **cannot keep the leaderboard disclosure in place** — tapping a played cell has to abandon the grid for a day view (both below). |

## Measured

Read off the rendered DOM in Chromium, not estimated. Frame is 390px wide max, representing a
phone's content area below the top bar; the real app's column is `--content-max-width: 40rem`.

| | `a` | `b` | `c` | `d` |
|---|---|---|---|---|
| Screens of scroll, today | **8.5** | 1.6 | 1.0 | 1.0 |
| Items in the first screenful | 94 rows | 16 rows | 4 months | 30 cells |
| Row height | 44.0px | 44.0px | — | — |
| Smallest control | — | 44.0px | 44.0px | **43.5px** |

Projected from the measured row heights as the archive grows (+365 boards, +12 months a year):

| | boards | months | `a` screens | `c` top-level screens |
|---|---|---|---|---|
| today, 2026-11-17 | 92 | 4 | 8.5 | <1 |
| 2027-11-16 | 457 | 16 | ~41 | ~1.8 |
| 2029-11-16 | 1,187 | 40 | ~107 | ~4.4 |

### The standings constraint — what rules `d` out of the day level

Today, opening a past day you played shows your friends' results on it, in place. That is
not decoration on a row; it decides which of these shapes can carry it.

The control is a **sibling of the row link** inside the row (`.archive__row-head` — a button
cannot nest in an anchor, and a tap on it would navigate), and its panel expands as a sibling
*below* that wrapper. So the behaviour needs a row with a second slot and somewhere to grow.

- `a`, `b`, `c` keep rows. The disclosure works in them unchanged — expand it in any frame.
- `d` has no rows. A calendar cell is a 44px square button with no sibling slot and nowhere
  to expand, so it must **navigate to a day view** instead. Tap a played day in frame `d` to
  see what that costs: the grid you were reading disappears to show one day's standings.

That is the strongest argument against a calendar at the day level, and it is independent of
the tap-target problem below. It does not touch `c`'s month index, which is a navigation
level rather than a results level — a calendar could still live *inside* a month if its cells
only navigated, but it would be paying this cost on every played day.

### The row's width budget, with the control present

Measured at 320px, the narrowest viewport the suite runs, on a played official row:

| row | link | date | result | control |
|---|---|---|---|---|
| 294 × 44 | 165 × 44 | 81.8 × 23.2 | 28.2 × 23.2 | 121 × 44 |

The date sits on one line with room to spare, which confirms `archive.css`'s own claim that
at 320px "the link still holds ~173px against a date needing ~82px". Adding month chrome
above the list does not touch this budget; nesting anything *inside* the row would.

### The tap-target finding

Variant `d`'s calendar cells are sized by `aspect-ratio: 1` across seven columns, so they
shrink with the viewport. Measured:

| viewport | 320px | 360px | 390px | 412px |
|---|---|---|---|---|
| day cell | 31.5 × 34.9 | 37.2 × 37.2 | 41.5 × 41.5 | **44.5 × 44.5** |
| pager step | 44.0 × 44.0 | 44.0 × 44.0 | 44.0 × 44.0 | 44.0 × 44.0 |

A 7-column square grid only clears the 44px floor at 412px and above. Anything narrower —
which includes the `mobile-tiny` (320px) and `mobile-short` (375px) e2e projects — puts the
day cells under it. The `mobile` project is a Pixel 7 at 412px and is the only phone
viewport in the suite that clears it. Choosing `d` means either accepting that, giving the cells a
`min-height` and letting them stop being square, or dropping to fewer columns on narrow
phones. **This is the kind of thing a drawn mockup would have flattered**; it only appeared
because the frames render through the app's real cascade.

The first pass of this set also had 30px-tall pager arrows. They are 44px here because the
measurement caught it.

## The correction — 2026-11-21

Two faults in the pager, found while shipping it. Both are fixed in `index.html`.

**1. The end of the range disabled its control; the shipped convention is absence.** The
repo settled this before this set existed (`docs/plans/2026-09-07-001-feat-leaderboard-day-navigation-plan.md`,
"absent, not disabled"), and `docs/solutions/design-patterns/a-mockup-that-cannot-be-wrong-cannot-catch-anything.md`
records a variant being rejected for greying a control a requirement said must be gone. The
frames now omit the control entirely at each end — no attribute, no greyed glyph, nothing in
the DOM.

**2. `justify-content: space-between` only worked *because* the controls were disabled, and
that is the lesson.** A disabled control still occupies its slot, so the row always had three
things to space out and the month name always looked centred. Make the control genuinely
absent and the row has nothing left to push against: the label slides to whichever side still
has a control. Measured on variant `b` at 320px, after the controls were made absent but
before the layout was fixed — the label's centre against the pager's own centre:

| page | controls in the DOM | label centre, `space-between` | label centre, `1fr auto 1fr` |
|---|---|---|---|
| newest month (November 2026) | older only | **+80.2px** | 0.0px |
| any middle month | older + newer | 0.0px | 0.0px |
| oldest month (August 2026) | newer only | **−92.3px** | 0.0px |

The fix is the one the implementation uses: `grid-template-columns: 1fr auto 1fr` with the
label in track 2 and each control pinned to its own outer track (`archive.css`,
`.archive__pager`). Re-measured at 320px and 390px, the label's centre sits 0.0px off the
pager's centre on every page, with one control, both, or neither. Step controls stay
44.0 × 44.0.

**A mockup whose controls never disappear cannot reveal a layout fault that only appears when
they do.** This is a limit of the whole set, not an erratum about one CSS declaration. These
frames were real renders through the app's real cascade, which is what caught the 30px arrows
and variant `d`'s under-44px cells — but a render can only exercise the states it can be put
into, and `disabled` meant the two end-of-range states were never drawn. The rule the set was
built on ("render, do not draw") needs a second half: **render every state the shipped
behaviour can reach**, and when a requirement says an element is gone, the mockup has to
remove it.

## How this set was produced

A single standalone page, the same arrangement as `mockups/leaderboard-day-nav/`: real
stylesheets linked from source, fake data shaped like the real thing, proposed chrome written
against the app's tokens. It is **not** injected into the running app, so the frames exercise
the real row CSS but not the real `.shell` grid or routing.

Measurements were taken with disposable Playwright scripts against `file://` — scratch, not
kept. To retake them, drive `index.html` and read `getBoundingClientRect()` off
`[data-variant] .archive__link`, `.mk-step`, `.mk-month` and `.mk-day`. The correction's
centring numbers came the same way: step variant `b` to each end of the range and compare
`.mk-pager__label`'s centre with `.mk-pager`'s, once as the page stands and once with the old
`justify-content: space-between` rule injected over it (`addStyleTag`) to re-create the
pre-correction layout against controls that now really do disappear.

**One trap, recorded because it nearly produced a false finding.** Each frame carries
`.content` so that `.content a.archive__link` — the app's own specificity — applies to the
rows. That class brings `padding: var(--space)` with it, and this page already supplies the
page gutter, so the row was being narrowed by 24px. At 320px that was enough to wrap the
date at its hyphens and make the row 67px tall, which read exactly like a real layout bug in
a surface that has none. `.screen.content { padding: 0 }` is the fix. A harness that is
narrower than the thing it models will manufacture defects.

## Status

**Decided and shipped, 2026-11.** Variant `b` — one month per page with `‹ ›` stepping — is
what the Archive does now (`docs/plans/2026-11-17-001-feat-month-paged-archive-plan.md`), and
the thirty-day window this set was built to replace is gone. Everything below this paragraph
is how the set read while the decision was open, and is kept as the evidence it was.

Decision open. This set was built during the brainstorm for a paged, full-history archive;
no shape has been chosen and nothing here is implemented.

The standings constraint above arrived after the first pass of this set, which had omitted
the disclosure to compare the variants "on navigation alone". That was the wrong call: the
behaviour is what a row is *for* on a played day, and leaving it out flattered `d` — the
variant it rules out of the day level.

Not yet explored, and the larger half of the work: `GET /results` currently returns the whole
history in one response with no cursor (`services/api/src/score/routes.ts`, `RESULTS_PAGE_SIZE
= 100` paged server-side and concatenated), and that same call feeds the seasonal theme unlock
(`apps/web/src/styles/unlock.ts`) and route recovery. Paging the **view** is what this set
shows. Paging the **fetch** is a separate decision with a sharper edge: done carelessly,
whether a player owns the Halloween theme would start depending on which page they are
looking at.
