/* The Halloween theme (U6).
 *
 * A real production theme, and the first one: it registers at module import in
 * the production path, not behind a development-only branch. It is REGISTERED
 * from the day it ships and LISTED only from 31 October (U3), so the art can be
 * precached weeks ahead without the picker giving anything away (R17).
 *
 * It provides three mowed drawings, one unmowed, one tall grass and one rock —
 * fewer than the default theme, which is a complete theme rather than a partial
 * one (R15/KTD6). All eight position-semantic slots are supplied in full,
 * because those have no fallback.
 *
 * No sprite CSS is written here. `themeSpriteCss` generates the scoped
 * background-image rules from the sprite record at registration (U2), so this
 * module carries art and tint tokens only.
 *
 * Art provenance: hand-drawn in Pixelorama; the editor sources accompany the
 * exported PNGs and no art in this project is AI-generated. Where those sources
 * live in the repo is still open (#64) — only the exports are referenced here.
 */
import { registerTheme, themeList, type Theme, type ThemeSprites } from './themes';

/* BASE_URL-prefixed, exactly as `TILE_SPRITE_URLS` is built, and never written
 * root-absolute. Vite rewrites `url()` inside a stylesheet to the build's base
 * but not a string built in JS, so a hardcoded `/tiles/…` here would work on the
 * live build and silently point at the LIVE origin from the bench. */
const BASE = `${import.meta.env.BASE_URL}tiles/halloween/`;

const SPRITES = {
  mowed1: `${BASE}mowed1.png`,
  mowed2: `${BASE}mowed2.png`,
  mowed3: `${BASE}mowed3.png`,
  grass1: `${BASE}grass1.png`,
  tallgrass1: `${BASE}tallgrass1.png`,
  rock1: `${BASE}rock1.png`,
  mowrioU: `${BASE}mowrio-u.png`,
  mowrioD: `${BASE}mowrio-d.png`,
  mowrioL: `${BASE}mowrio-l.png`,
  mowrioR: `${BASE}mowrio-r.png`,
  fenceLeft: `${BASE}fence-left.png`,
  fenceRight: `${BASE}fence-right.png`,
  fenceTop: `${BASE}fence-top.png`,
  fenceBottom: `${BASE}fence-bottom.png`,
} satisfies ThemeSprites;

/**
 * The tint block: the agreed visual reach is the whole page, not the board alone
 * (R18/R19), so the canvas tokens and the interactive colour both move.
 *
 * Sampled from the sprites rather than invented — `mockups/halloween-theme/`
 * records the pixel counts behind each value. `--tile-base` is the lawn orange in
 * both modes, so any transparent sprite edge reads warm rather than green.
 *
 * The two modes take the accent from opposite directions, and that is forced by
 * measurement rather than taste. In the dark the lawn's own `#df7026` carries a
 * near-black label at 5.79:1 and reads as a link at 5.38:1 on the surface. On a
 * pale ground the same orange manages only 2.84:1 as text — worse than the
 * default theme — so light mode uses a darkened burnt orange from the same
 * family. Every pair in both modes clears 4.5:1 for text and beats the shipped
 * default theme; `apps/web/test/theme-halloween.test.ts` measures the token
 * values themselves rather than a screenshot (AE13).
 *
 * `--color-border` is deliberately not held to 3:1. It is a hairline divider in
 * this design, not a control boundary, and the shipped default theme sits at
 * 1.3-1.6:1 on the same pairs; holding a new theme to a bar the default never
 * met would be inventing a requirement rather than meeting one.
 */
const HALLOWEEN_CSS = `
[data-theme='halloween'] {
  --color-bg: #f7efe4;
  --color-surface: #fffdfa;
  --color-text: #241610;
  --color-text-muted: #6b4536;
  --color-accent: #a8481a;
  --color-accent-strong: #8a3a12;
  --color-accent-contrast: #fffdfa;
  --color-border: #ddc8b4;
  --tile-base: #df7026;
}

@media (prefers-color-scheme: dark) {
  [data-theme='halloween'] {
    --color-bg: #14101a;
    --color-surface: #1e1726;
    --color-text: #f3e6d8;
    --color-text-muted: #b09a86;
    --color-accent: #df7026;
    --color-accent-strong: #f08a3c;
    --color-accent-contrast: #14101a;
    --color-border: #3a2e44;
    --shadow-card: 0 10px 30px rgb(0 0 0 / 45%);
    --tile-base: #df7026;
  }
}
`;

/** The Halloween theme entry. */
export const halloweenTheme: Theme = {
  id: 'halloween',
  name: 'Halloween',
  thumbnail: SPRITES.mowrioD,
  variants: { rock: 1, mowed: 3, grass: 1, tallgrass: 1 },
  sprites: SPRITES,
  css: HALLOWEEN_CSS,
  /* Two dates, two shapes, on purpose (KTD12). `activation` recurs every year;
   * `firstListed` is absolute, so the picker does not vanish each 1 November.
   * `override` takes over whatever the player chose, and they can switch back
   * for the rest of the day. */
  season: {
    activation: '10-31',
    firstListed: '2026-10-31',
    policy: 'override',
  },
};

/**
 * Register unless already registered.
 *
 * Exported alongside the import-time side effect because `resetThemesForTest()`
 * clears the registry and re-registers only the default, while the module cache
 * makes a plain re-import a no-op — so without this every test following the
 * reset pattern would silently run with Halloween absent.
 */
export function registerHalloweenTheme(): void {
  if (themeList().some((theme) => theme.id === halloweenTheme.id)) return;
  registerTheme(halloweenTheme);
}

// Side effect on import: importing IS registering, as the dev theme does.
registerHalloweenTheme();
