# Editable art masters

Pixelorama (`.pxo`) sources for the themes' sprites. **Nothing here is served.**
This directory sits outside every package's `public/`, which is published
wholesale — that separation is the point, not an accident of layout.

## Why the masters are in the repo

Theme art is never AI-generated (see `CONCEPTS.md`, *Theme*). These files are the
cheapest durable record of that: a `.pxo` is a layered hand-drawn source, and a
PNG export is not. Losing them means a future edit restarts from a flattened
image and the provenance evidence goes with it.

## Layout

One directory per theme. Each master is named for the sprite slot it exports to,
so a master and its export line up by name:

```
art/halloween/fence-bottom.pxo   ->   apps/web/public/tiles/halloween/fence-bottom.png
art/halloween/grass1.pxo         ->   apps/web/public/tiles/halloween/grass1.png
```

The names are the export's, not the artist's original filenames — `Unmowed
Grass/Unmowed1.pxo` became `grass1.pxo`, matching the slot it actually fills.
That mapping was derived by hashing each master's own PNG export against the
shipped set rather than inferred from the folder names, which did not always
agree with the slot.

Exported PNGs are not kept here. Every one that was is byte-identical to the
served copy, so storing both stored the art twice.

## PH has no masters here

Only Halloween's are committed. PH's shipped sprites predate this directory and
its editable originals are not in the repo — a gap worth closing if they still
exist, not a convention to copy.

## Adding a theme's art

1. Draw the slots the theme declares (`apps/web/src/styles/themes.ts` is the
   registry; a declared variant count with no art behind it is refused at
   registration).
2. Commit the `.pxo` masters here under `art/<theme>/`, named for their slots.
3. Export PNGs to `apps/web/public/tiles/<theme>/` under the same names.
4. Add every new URL to the service worker's precache list
   (`apps/web/src/sw-shell.ts`) and bump `CACHE_VERSION` — an installed client
   keeps serving its existing cache until that name changes, so art added
   without the bump never reaches returning players. A test enforces the list
   against the theme registry.
