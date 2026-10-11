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

## The artist's original drop is kept too

`Halloween Theme/` at the repo root is the folder the art arrived in, with the
artist's own names and grouping (`Fence/Half Fence Left.pxo`), plus the zip it
came in. It duplicates what is here and under `apps/web/public/tiles/`, and it
is kept anyway.

It was deleted once, in `e2fc59f`, on the reasoning that every file in it was
byte-identical to something already committed. That reasoning was correct and
the decision was still wrong: it is the folder the person who drew the art goes
to when they want to look at the art, and saving a few hundred kilobytes does
not pay for taking that away. Deduplication is a good instinct about generated
files and a bad one about someone's working materials.

So: this directory is where the editable masters live for the pipeline's
purposes, and `Halloween Theme/` is where they live for the artist's. Do not
"tidy" the second one into the first.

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
