# The 31 October board, rendered

The hand-authored Halloween board from `Algorithm/Mowkoban 2.0.nb` (subsection
*Halloween Level*, `$MowEditedLevel`), rendered in both themes so the picture can
be judged before anything is placed on the calendar.

It is a **jack-o'-lantern**: the corners are cut away to round the pumpkin, rocks
form two eyes and a toothy grin, and the fence pair at the top reads as the stem.

## The files

| File | Theme | OS scheme | Page background | Lawn | Tile | Variants used |
|---|---|---|---|---|---|---|
| `01-ph-light.png` | PH (shipped default) | light | `#f2f0e6` | 388×388 | 32.3px | mowed 4, rock 2 |
| `02-ph-dark.png` | PH | dark | `#131810` | 388×388 | 32.3px | mowed 4, rock 2 |
| `03-halloween-light.png` | Halloween | light | `#f7efe4` | 388×388 | 32.3px | mowed 3, rock 1 |
| `04-halloween-dark.png` | Halloween | dark | `#14101a` | 388×388 | 32.3px | mowed 3, rock 1 |
| `contact-sheet.png` | all four | — | — | — | — | — |
| `board.json` | the level and its route, extracted from the notebook | | | | | |

> **`board.json` is a load-bearing dependency, not just evidence.**
> `services/pipeline/test/authored.test.ts` imports it and asserts the shipped
> `JACK_O_LANTERN` board is deep-equal to it — grid, size, start, fences and the
> 130-character route. That is the only check that catches a transcription which
> preserves every derived fact (move count, wasted count, floor) while getting
> the picture wrong, such as a mirrored or rotated grid. Editing or removing this
> file breaks `pnpm test`, which is the intended behaviour; changing the board
> means changing both this file and the corpus entry together.
| `measurements.json` | everything read off the DOM, including the sprite URLs each theme resolved to | | | | | |

Four renders rather than two because each theme ships a light and a dark palette
and the viewer's OS setting picks between them. For Halloween the **dark** one is
the variant `mockups/halloween-theme/` settled on.

All four at a 412×915 phone viewport — a 12×12 lawn on a phone is the case worth
looking at. The lawn is square at 388px and a tile is 32.3px, comfortably above
the ~22px that made 16×16 boards a concern (issue #23).

## The finding: the face only reads in one theme

Put `01-ph-light.png` beside `04-halloween-dark.png`.

Under **Halloween** the rocks are solid black and butt flush against each other,
so the eyes and the grin are continuous shapes and the pumpkin reads instantly.
Under **PH** the rock sprite is an individual grey boulder with a highlight and
visible gaps, so the same cells read as scattered rocks on a lawn — there is no
face at all.

That is not a defect in either theme, but it decides something: **this board is a
picture only while the Halloween theme is applied.** On 31 October that is
everyone, so the reveal works. A player who switches to the default look on the
day, or replays the date from the Archive in December under their own theme, sees
an ordinary lawn. Worth knowing before this is treated as the centrepiece of the
day.

The tall grass placement also differs in how loud it is: PH's yellow tall grass
at the corners is conspicuous, while Halloween's reads as texture.

## The board, verified

```
M T T . . . . . . T # #      M  start (already mowed)
T . . . . . . . . . . #      .  grass
. . # . . . . . . # . .      T  tall grass
. . # # . . . . # # . .      #  rock
. . . . . . . . . . . .
. . . . . . . . . . . .
. . . . . . . . . . . .
. . . . . . . . . . . .
. . # # . # # . # # . .
. . . # # # # # # . . .
# . . . . . . . . . . #
# # T . . . . . . T # #
```

12×12, 110 grass, 6 tall grass, 27 rock, 1 mowed start at (0,0), two fences.

Replayed through the real engine (`@mowkoban/game-core`), not trusted from the
notebook:

- **0 illegal steps** — every move is legal against rocks, fences and bounds.
- **Board completes**, nothing left unmowed.
- **130 moves**, of which **8 are wasted** (steps onto an already-mowed tile).

## The blocker this render surfaced — since lifted

`optimalLowerBound` for this board is `110 + 2×6 = 122`. The route is **130**.

The board has **no perfect route**, and at the time of this render
`validateLevel` rejected it for exactly that:

```
  - 8 wasted step(s): not a perfect run
  - move count is above the theoretical minimum
  - stored optimal move count disagrees with grass + 2 * tallGrass
```

So it could not be placed by the authored-board machinery as it stood. That was
the first half of issue **#61**, and this render is what surfaced it.

**Resolved** by `docs/plans/2026-09-27-001-feat-imperfect-authored-boards-plan.md`.
Validation gained a perfection setting: hand-drawn boards are checked with it
off, which drops the first two complaints, and the third now compares the stored
optimum against the route's length rather than the floor. The board carries the
130 the notebook's integer program proved, and it holds 2026-10-31; `HOLLOW`
moved to 2027-10-31 and stays as the placeholder-refusal fixture.

The other half of #61 — computing a board's optimum inside the repo rather than
carrying it — is still open and still needs a mixed-integer solver the
TypeScript stack does not have.

## How this set was produced

`node mockups/halloween-board/capture.cjs`, from the repo root.

It boots the real Vite **dev server**, navigates to the real app, and replaces
the contents of `main.content` with this board — so the tile CSS, the sprites,
the theme tokens and the fonts are the product's own, and the Halloween theme is
applied by the app's own registry rather than by copied hex values. Never `vite
preview`: that rebuilds `dist/` and overwrites the deployed bundle.

The per-cell variant rolls come from a fixed generator, so both themes resolve
variants from the **same** fractions — which is what the shipped board does, and
what makes the four images comparable rather than four different lawns. Re-running
reproduces them.

The harness is scratch, not a deliverable, but it is written to fail rather than
to flatter. It checks that each theme resolved to its own sprite files, that the
variant counts read off the CSS match what the theme declares, and that the lawn
did not collapse. Three real mistakes were caught that way while building it:

- the board mounted outside the app shell, so the lawn's height-derived width had
  nothing to resolve against and collapsed to zero;
- the variant-count probe scanned every stylesheet and found `tiles.css`'s
  `.tile--mowed-4` whatever theme was active, reporting four drawings for a theme
  that provides three;
- the same probe then found nothing, because the CSSOM re-serialises
  `[data-theme='halloween']` with double quotes.

The contact sheet embeds the PNGs as data URIs: `setContent` gives the document
no URL, so a relative `src` resolves against nothing and every panel renders
blank.
