# Mobile arrow-pad mockups

Ten directions for on-screen arrow buttons beneath the puzzle on phones.

> **Chosen: 07, the pixel-art cross.** Shipped on the daily puzzle, Replay and
> the Tutorial; swipe and tap-a-neighbouring-tile are unchanged. See
> `apps/web/src/board/ArrowPad.tsx` and the `.arrowpad` rules in
> `apps/web/src/board/board.css`.
>
> Two changes to 07 as measured here. Keys scale with viewport height
> (`clamp(44px, 8dvh, 64px)`) instead of being fixed at 64px, so a short phone
> gives height back to the lawn rather than pushing the pad off-screen. And the
> gap to the action row was widened past the 36px measured below, because
> separation from Undo — not target size — is what the table showed to be the
> real risk.

**Real renders, not drawings.** Each variant was injected into the running app in a
Pixel 7 viewport (412x839, DPR 2.625) on an 11x11 board — the largest weekday
size — with five moves already played, then screenshotted. Board art, theme
tokens, fonts, and the shell layout are the app's own. Every number below was
read off the rendered DOM, not estimated.

`contact-sheet.png` shows all ten together.

## What the numbers mean

| Column | Meaning |
|--------|---------|
| **Target** | Smallest edge of any arrow button. The app's own minimum elsewhere is 44px (the `.topbar__themes button` and `.topbar__beta` rules in `shell.css`). |
| **Gap** | Closest edge-to-edge distance between two arrows. |
| **To non-arrow** | Closest distance from any arrow to a control that is *not* an arrow — the mis-tap that actually costs you something. |
| **Height** | Total pad height. |
| **Adds** | Extra vertical overflow past the fold, *beyond the 89px the app already overflows* (see below). |

| File | Direction | Target | Gap | To non-arrow | Height | Adds |
|------|-----------|-------:|----:|-------------:|-------:|-----:|
| `01-cross-64.png` | Classic cross, 64px squares, empty centre | 64px | 11px | 36px | 220px | +6px |
| `02-cross-76-circles.png` | Same cross at 76px circles, 14px gutters | 76px | 20px | 36px | 268px | +54px |
| `03-t-layout.png` | T-layout: up on its own row, L/D/R beneath | 70px | 10px | 36px | 162px | — |
| `04-inline-row.png` | One full-width row of tall pills | 74px | 10px | 36px | 86px | — |
| `05-split-thumbs.png` | Left/right at the screen edges, up/down stacked between | 76px | 12px | 36px | 176px | — |
| `06-right-anchored.png` | Cross under the right thumb, actions keep the left half | 62px | 11px | **79px** | 214px | — |
| `07-pixel-cross.png` | Cross dressed in the board's pixel-art language | 64px | 14px | 36px | 224px | +10px |
| `08-floating-overlay.png` | Translucent pad floated over the lawn itself | 66px | 8px | 44px | 222px | — |
| `09-cross-centre-undo.png` | Cross with Undo occupying the dead centre | 68px | 13px | **9px** | 234px | +20px |
| `10-actions-above.png` | Full-size cross alone; actions moved above the board | 74px | 17px | **424px** | 258px | +44px |

## What the renders establish

**Every variant clears the 44px minimum.** The smallest target across all ten is
62px (06). Target size is not the axis that separates these designs — separation
is.

**The lawn is width-limited, so pad height costs no board size here.** At 412px
the board is capped at 388px by the `width: min(100%, ...)` declaration on
`.board` in `board.css`, not by the height reserve. Growing the pad does not shrink the lawn on this phone.
It would on a shorter one, and on a 16x16 fifth-Sunday board the tiles are ~22px
regardless.

**Adjacency, not size, is the real risk — and it is mostly the action row.**
Six variants sit 36px from Undo/Restart. Only three change that: 06 (79px, by
moving the pad to one side), 10 (424px, by moving the actions away entirely),
and 09 (9px — it puts Undo *inside* the ring of arrows, the worst separation of
the set despite having generous targets).

**08 trades lawn size for lawn visibility, and the trade is worse than it
sounds.** The floating pad costs no height, but as rendered it obscures roughly
the bottom half of an 11x11 lawn — tiles the player still has to plan around.

## Two pre-existing issues these renders surfaced

Both are in the shell today, independent of any arrow pad, and both were
measured rather than inferred:

1. **The page already overflows a Pixel 7 by 89px with no pad at all.**
   `--topbar-height` is `3.25rem` (52px), but the topbar wraps to two rows on a
   phone and really renders **99px**. The `.content` rule in `shell.css` carried
   `min-height: calc(100dvh - var(--topbar-height))` under 480px, reserving 47px
   more than the screen has. The same stale token fed `board.css`'s height
   reserve. **Both are fixed** -- the min-height is gone (the shell grid's `1fr`
   row already sized that region) and the lawn now measures its own container
   with `100cqh` instead of subtracting a guessed reserve.

2. **`.actions` was `position: sticky; bottom: 0` under 480px**, so it floated
   over whatever sat beneath the board. In the first capture pass it rendered on
   top of the arrow pads. These shots pin it static so the layout being judged
   is visible. **Fixed** -- sticky is now scoped to the views that still scroll
   (About, Archive, the Ready screen), and the playing surfaces, which no longer
   scroll, do not get it.

Both are cited by rule rather than line number on purpose: the original
citations here pointed at `shell.css:242`, `:335-339` and `:341-346`, and every
one of them rotted the moment this branch edited the file above them.

## Reproducing

The capture harness is disposable and lives in the session scratchpad, not the
repo. It starts `vite` on a spare port (never `vite preview`, which rebuilds
`dist/` and would overwrite the deployed bundle — see `docs/runbook.md` §7),
drives the app to its active phase, then injects one variant's markup and CSS
per shot.
