# Halloween theme — how far should it reach?

Four renders of the same board, same sprites, same geometry. Only the art root
and the palette tokens differ. Built to answer one question left open in
`docs/plans/2026-09-18-001-feat-halloween-theme-plan.md`: does the Halloween
theme restyle only the board's tiles, or the page around them too?

Regenerate with:

```bash
node mockups/halloween-theme/capture.cjs
```

It exits non-zero if any variant fails to differ in the way its label claims.

## The variants

| | Art | Canvas tokens | Accent tokens |
|---|---|---|---|
| `00-current` | PH | — | — |
| `01-tiles-only` | Halloween | — | — |
| `02-tiles-tints` | Halloween | recoloured | — |
| `03-full-chrome` | Halloween | recoloured | recoloured |

Canvas tokens are `--color-bg`, `--color-surface`, `--color-text`,
`--color-text-muted`, `--color-border`, `--tile-base`. Accent tokens are
`--color-accent`, `--color-accent-strong`, `--color-accent-contrast` — the
interactive colour, so buttons, the active nav pill and the pressed state in
the theme picker all follow them.

Every pane includes the theme picker, which does not exist in production
today: the switcher is hidden below two registered themes, so it appears for
the first time on the day Halloween is listed.

## The palette is sampled, not invented

The dark pumpkin-night tints are derived from the delivered sprites rather than
chosen by eye. Sampling every non-transparent pixel in the set gives:

| Colour | Pixels | Where it lives |
|---|---|---|
| `#df7026` | 1083 | the lawn — mowed, unmowed and tall grass all sit on it |
| `#000000` | 500 | rocks, which are solid black, and Mowrio's outline |
| `#8e563b` | 133 | the mid-brown in the grass texture |
| `#663831` | 64 | the dark brown in tall grass |
| `#ffffff` | 32 | the fences, which are white |
| `#837e87` | 31 | grey accents |
| `#ac3131` | 18 | Mowrio's red |

So `--color-accent` in `03-full-chrome` is `#df7026` exactly — the lawn's own
orange — and the page background is the rocks' black with a slight violet lean.

## What the renders show

**Tall grass loses its hue distinction.** In PH, tall grass is bright yellow
against green: unmistakable, and it is the one tile that costs two moves rather
than one. In the Halloween set every ground state is the same `#df7026` orange,
separated by drawn texture alone. `apps/web/src/styles/tiles.css` states the
principle — "each sprite differs by drawn texture, not hue" — and Halloween
honours it, but PH in practice leans on hue as well. Worth a look on a real
phone before committing, because misreading tall grass costs a move.

**Rocks gain contrast.** Solid black reads more strongly than PH's grey.

**The green Submit button is the problem with the middle option.** In
`02-tiles-tints` the page has gone to a pumpkin night but the primary control
is still PH green, sitting directly under an orange board. It reads less like a
deliberate holiday skin than like a half-applied one — more discordant than
`01-tiles-only`, where the untouched white page at least looks intentional.

## Known stand-in

`Half Fence Right` and `Half Fence Top` have no PNG export yet (issue #62), so
in the Halloween panes those two halves are the Left and Bottom sprites
mirrored. `capture.cjs` asserts exactly two stand-ins are present on the
Halloween variants and none on the reference, so the substitution cannot be
quietly forgotten once the real exports land — the check fails until it is
updated.

## What the checks actually verify

Written to fail, not to pass. `capture.cjs` asserts, per variant:

- the picker has two buttons and exactly one is marked active, and it is the
  expected theme
- no element renders an empty sprite, and no request fails
- Halloween variants load nothing from PH's art directory, and the reference
  loads nothing from Halloween's
- the board never rolls a variant the active theme does not provide — PH allows
  `mowed4` and `rock2`, Halloween does not
- `--color-bg` moves on exactly the variants whose label says the canvas
  changed, and `--color-accent` on exactly those whose label says chrome did
- the primary control is inside the frame on every contact-sheet pane

That last one was added after the first contact sheet clipped the controls —
the one region where `02` and `03` differ.

The variant-count check was mutation-tested: setting the Halloween set to PH's
counts reddens it, along with the failed-request and console-error checks.
