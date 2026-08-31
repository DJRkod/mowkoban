# Landscape layout options

Three ways to lay out the play screen when a phone is held in landscape, where
the stacked portrait column overflows and pushes the arrow pad off screen.

> **Shipped: option A**, side-by-side with a compact topbar. The
> `shipped-*-667x375.png` renders below are the implemented result on all three
> playing surfaces, captured with no injected CSS.
>
> | File | Surface | Lawn | Tile | Key | Pad on screen | Blocked keys | Overflow | Topbar |
> |------|---------|-----:|-----:|----:|---------------|-------------:|---------:|-------:|
> | `shipped-daily-667x375.png` | Daily (11x11) | 231px | 21px | 51px | yes | 0 | 0 | 50px |
> | `shipped-replay-667x375.png` | Replay (5x5) | 167px | 33px | 51px | yes | 0 | 0 | 50px |
> | `shipped-tutorial-667x375.png` | Tutorial (3x3) | 154px | 51px | 51px | yes | 0 | 0 | 50px |
>
> Two things changed between the option renders and what shipped. The topbar
> keeps its 44px minimum hit area — the option-A mock shrank the theme buttons
> to 34px, below the floor the rest of the app enforces, on exactly the devices
> this work is for — which costs ~10px of lawn. And the chrome compaction is
> keyed on viewport **height** (`max-height: 700px`), not orientation: a
> 375x667 portrait phone has the same 99px topbar problem, and without this it
> overflowed by 85px with the pad below the fold.
>
> The Tutorial hides its intro paragraph in landscape. It carries more chrome
> than the other surfaces (heading, intro, hint, action row) and overflowed by
> 58px even side by side. The hint stays — it is the line that teaches the
> controls, and dropping teaching text from a tutorial to win pixels would be
> the wrong trade.

**Real renders, not drawings.** Each option was injected into the running app at
a real landscape viewport with three moves played, then screenshotted. Board
art, theme tokens, fonts and the shell layout are the app's own. Every number
below was read off the rendered DOM.

`contact-sheet.png` shows all six together. `options.json` carries the raw
measurements.

| File | Option | Viewport | Lawn | Tiles | Topbar | Pad | Overflow |
|------|--------|----------|-----:|------:|-------:|-----|---------:|
| `A-667x375-side-by-side-compact-topbar.png` | A: side-by-side + compact topbar | iPhone SE landscape | 241px | 22px | 40px | on screen, 44px | 0 |
| `A-915x412-side-by-side-compact-topbar.png` | A | Pixel 7 landscape | 278px | 25px | 40px | on screen, 52px | 0 |
| `B-667x375-side-by-side.png` | B: side-by-side, topbar as-is | iPhone SE landscape | 139px | 13px | 99px | on screen, 44px | 0 |
| `B-915x412-side-by-side.png` | B | Pixel 7 landscape | 219px | 20px | 56px | on screen, 52px | 0 |
| `C-667x375-no-pad-in-landscape.png` | C: no pad in landscape | iPhone SE landscape | 169px | 15px | 99px | absent | 29px |
| `C-915x412-no-pad-in-landscape.png` | C | Pixel 7 landscape | 219px | 20px | 56px | absent | 0 |

## What the renders establish

**Side-by-side removes the defect rather than mitigating it.** A and B both
show zero overflow, so there is nothing to scroll — and therefore no way for a
scroll drag to be eaten by the lawn's `touch-action: none` and turned into a
scored move. That was the P1 the arrow-pad review found.

**On the narrowest landscape the topbar is the whole story.** B's 139px lawn is
not caused by the pad; it is caused by the topbar wrapping to two rows and
taking 99px of a 375px-tall viewport. Compacting it to 40px nearly doubles the
lawn to 241px, the single largest lever in the set.

**Option C does not even fix the overflow.** Removing the pad still leaves 29px
of scroll on iPhone SE landscape, so the drag-eats-the-gesture problem survives
in the option intended to sidestep it.

**What A costs.** In landscape only, A hides the topbar date (the date still
renders above the board) and the Privacy footer, and shrinks the nav and theme
buttons.

## Reproducing

The capture harness is disposable and does not live in the repo. It starts
`vite` on a spare port (never `vite preview`, which rebuilds `dist/` and would
overwrite the deployed bundle — see `docs/runbook.md` §7), drives the app to its
active phase, injects one option's CSS, and screenshots.
