# Leaderboard day navigation — six variants

Six shapes for the Previous Day / Next Day controls on the Leaderboard page.

**Open [`index.html`](index.html) in a browser.** Every frame is live: the chevrons really
navigate, the board really changes, and the ends of the range really behave. The date strip at
the top jumps all six frames to the same day so they can be compared directly.

## What is real and what is proposed

| | |
|---|---|
| **Real** | The board card, rows, `(you)` marker, `late` tag, "Not played yet", the gated notice, every colour, radius, spacing token and hit-target floor. `index.html` and `variant.html` `<link>` the app's actual stylesheets (`apps/web/src/layout/shell.css`, `leaderboard/leaderboard.css`, `archive/archive.css`) **from source** — not copies. Edit the app's CSS and these mockups change with it. |
| **Real** | The response shape. The fake data is shaped like `GET /leaderboard`, so the render exercises the real rules: a gated board withholds every board field *and* `late`; a late row carries no result; the viewer is always present; the server's order is taken as given. |
| **Proposed** | The navigation chrome only. It has no counterpart in the app yet, by definition. It is written against the app's own custom properties so it would drop into the real stylesheets unchanged. |
| **Omitted** | The Remove control, so the variants are compared on navigation alone. The real current-puzzle page still has it; a past board never does (`LeaderboardRow` `removable={false}`). |

## The variants

| File | Shape | The trade |
|------|-------|-----------|
| `01-header-rail.png` | Date becomes the heading, flanked by round chevrons across the full column | Loudest, hardest to miss, biggest targets. Spends the `Leaderboard` heading — demoted to a small uppercase kicker above the date. |
| `02-destination-pills.png` | Two wide pills naming the day each goes to (`‹ Thu 3 Sep`, `Sat 5 Sep ›`) | You know where you are going before you tap. Costs the most vertical space, and fills an absent slot with a label rather than emptying it. |
| `03-edge-chevrons.png` | Bare chevrons hugging the sides of the board card, date as a centred caption | Quietest; the controls read as part of the board. **Costs 52px of list width on each side, which wraps longer rows onto two lines** — visible in the capture. |
| `04-bottom-action-row.png` | Nav below the list in the app's own `.actions` row | Under 480px `shell.css` gives `.actions` the viewport-bottom treatment, so the controls land under the thumb and the top of the page stays clean. Furthest from the date it controls. |
| `05-breadcrumb-strip.png` | One compact line of links, closest to the existing `← Back to archive` idiom | Cheapest to build and most consistent with what is already there. Smallest tap targets of the six. |
| `06-segmented-stepper.png` | A bare two-button segment on the heading row, borrowing `.archive__disclose` chrome | Compact, and reuses a control treatment the Archive already established. The date drops to a muted caption, which is the least prominent placement of the six. |

Each variant has a second capture, `*-current.png`, taken **on the current puzzle** — the state
where there is no next day and the Next control must not be present.

## The three end/edge states

| File | State |
|------|-------|
| `*-current.png` | On the current puzzle. Next is gone in all six. |
| `archive-floor.png` | On 17 Aug, the first official puzzle and the start of the archive range. Prev is gone. |
| `gated-board.png` | On a day you skipped. Names only — no results, no `late` markers, nothing about who played. The notice points at *that day's* puzzle, not the current one. |

Three ways to handle a missing control, and the variants deliberately split on it:

- **Hold the space** (01, 03) — a spacer keeps the date from sliding sideways as you reach an end.
- **Collapse** (05, 06) — the control and its separator are removed and the row reflows.
- **Fill with a label** (02, 04) — the slot says *why* there is nothing there ("Current puzzle",
  "Start of your archive").

## Found while building these

- **The gated board is bleak, and it is identical every time.** Walking Prev through a run of days
  you skipped shows the same four bare names over and over, with only the date changing. This is
  the honest cost of stepping one calendar day at a time rather than skipping to the next day you
  played. It is not a rendering problem — a gated response genuinely contains nothing else.
- **`late` renders uppercase.** `.friends__late` applies `text-transform: uppercase`, so it reads
  `LATE`. That is the shipped treatment, deliberately matched to `.archive__late`.
- **Variant 3 is the only one that changes the board's own width**, and it is the only one whose
  cost shows up in rows rather than in chrome.

## Reproducing the captures

```bash
export PATH="$HOME/AppData/Local/node-portable/node-v24.19.0-win-x64:$PATH"
node mockups/leaderboard-day-nav/capture.cjs
```

`capture.cjs` resolves Playwright from `apps/web/node_modules` and writes every PNG in this
directory. It also asserts the end states rather than only photographing them — that Next is
absent on the current puzzle and present on a past day, that Prev is absent at the archive floor,
and that a gated board leaks no board field — and exits non-zero if any of those breaks.

It never runs `vite build` or `vite preview`, so it cannot touch `apps/web/dist/`.
