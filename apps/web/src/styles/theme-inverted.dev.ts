/* REMOVE-BEFORE-RELEASE: dev-only test theme (R11). This module exists only
 * to exercise theme switching end-to-end (registration, switcher, persistence,
 * scoped CSS, preload union) before real second-theme art exists. It is
 * imported exclusively inside main.tsx's `import.meta.env.DEV` branch, so Vite
 * drops it from production builds (R12/KTD5). Delete this file — and its
 * import and tests — when a real second theme lands. */
import { PH_SPRITES, PH_VARIANTS, registerTheme, themeList, type Theme } from './themes';

/* Scoped style block (KTD3/KTD5, AE5):
 *  - sprite-bearing elements get `filter: invert(1)` (tiles, fences, player,
 *    and this theme's own switcher thumbnail);
 *  - the existing palette tokens are overridden — light values on the bare
 *    scoped selector, dark values inside `prefers-color-scheme: dark` which
 *    itself scopes `[data-theme='inverted']` — so OS light/dark toggling swaps
 *    variants without changing the selected theme.
 * Values are rough hex inversions of shell.css's palettes: distinctness over
 * aesthetics, this whole theme is a throwaway pipeline proof. */
const INVERTED_CSS = `
[data-theme='inverted'] .tile,
[data-theme='inverted'] .board__fence,
[data-theme='inverted'] .board__player,
[data-theme='inverted'] .topbar__themes button[aria-label='Inverted (test)'] img {
  filter: invert(1);
}

[data-theme='inverted'] {
  --color-bg: #0d0f19;
  --color-surface: #000000;
  --color-text: #dbcfe0;
  --color-text-muted: #a399ac;
  --color-accent: #b570c3;
  --color-accent-strong: #c385cf;
  --color-accent-contrast: #000000;
  --color-border: #292d3d;
  --tile-base: #9557b0;
}

@media (prefers-color-scheme: dark) {
  [data-theme='inverted'] {
    --color-bg: #ece7ef;
    --color-surface: #e2dbe5;
    --color-text: #1b1623;
    --color-text-muted: #655871;
    --color-accent: #833b9a;
    --color-accent-strong: #702e88;
    --color-accent-contrast: #efe9f3;
    --color-border: #ccc0d4;
    --tile-base: #b385c7;
  }
}
`;

/** The dev-only inverted test theme entry. PH's sprite record is reused
 * verbatim: the inversion is pure CSS filter, so the preload union gains no
 * new fetches (KTD2). Its variant counts are PH's for the same reason — it
 * paints PH's art, so declaring anything else would promise drawings that do
 * not exist. */
export const invertedTheme: Theme = {
  id: 'inverted',
  name: 'Inverted (test)',
  thumbnail: PH_SPRITES.mowrioD,
  variants: PH_VARIANTS,
  sprites: PH_SPRITES,
  css: INVERTED_CSS,
};

/** Register the inverted theme unless it already is (tests re-register after
 * resetThemesForTest; the module cache makes plain re-import a no-op). */
export function registerInvertedTheme(): void {
  if (themeList().some((t) => t.id === invertedTheme.id)) return;
  registerTheme(invertedTheme);
}

// Side effect on import: main.tsx's dev-only dynamic import is the sole
// production-facing entry point, and importing IS registering.
registerInvertedTheme();
