/* U4 inverted dev test theme: written before implementation (red-first). */
import { afterEach, describe, expect, it } from 'vitest';
import {
  allThemeSpriteUrls,
  resetThemesForTest,
  themeList,
} from '../src/styles/themes';
import { TILE_SPRITE_URLS } from '../src/styles/tiles';
import { invertedTheme, registerInvertedTheme } from '../src/styles/theme-inverted.dev';

afterEach(() => {
  resetThemesForTest();
  localStorage.clear();
});

describe('inverted dev theme (R11)', () => {
  it('importing the dev module registers inverted alongside PH (side effect)', () => {
    // The import at the top of this file already ran the module's top-level
    // registration — exactly what main.tsx's dev-only dynamic import relies on.
    expect(themeList().map((t) => t.id)).toEqual(['ph', 'inverted']);
    expect(themeList()[1]?.name).toBe('Inverted (test)');
  });

  it('re-registering is idempotent (no throw, no duplicate entry)', () => {
    registerInvertedTheme();
    expect(() => registerInvertedTheme()).not.toThrow();
    expect(themeList().filter((t) => t.id === 'inverted')).toHaveLength(1);
  });

  it('reuses PH sprite URLs: the union preload manifest stays at 16 (KTD2)', () => {
    registerInvertedTheme();
    expect(allThemeSpriteUrls()).toHaveLength(16);
    expect([...allThemeSpriteUrls()].sort()).toEqual([...TILE_SPRITE_URLS].sort());
    expect(invertedTheme.thumbnail).toBe('/tiles/mowrio-d.png');
  });

  it('applies filter: invert(1) to sprite-bearing elements, scoped (KTD5)', () => {
    registerInvertedTheme();
    const style = document.head.querySelector("style[data-theme-css='inverted']");
    expect(style).not.toBeNull();
    const css = style?.textContent ?? '';
    for (const selector of [
      "[data-theme='inverted'] .tile",
      "[data-theme='inverted'] .board__fence",
      "[data-theme='inverted'] .board__player",
    ]) {
      expect(css).toContain(selector);
    }
    expect(css).toContain('filter: invert(1)');
  });

  it("AE5: tint tokens overridden in a scoped light block AND a prefers-color-scheme: dark block that itself scopes [data-theme='inverted']", () => {
    registerInvertedTheme();
    const css = invertedTheme.css ?? '';

    // Light block: [data-theme='inverted'] { ...tokens... } OUTSIDE any media
    // query (structural: the token appears in a scoped block before the media
    // block opens).
    const lightBlock = /\[data-theme='inverted'\]\s*\{[^}]*--color-bg:[^}]*--tile-base:[^}]*\}/;
    expect(css).toMatch(lightBlock);

    // Dark block: the media query must CONTAIN the scoped selector — the
    // selector inside the media block, not merely both present somewhere.
    const darkBlock =
      /@media \(prefers-color-scheme: dark\)\s*\{\s*\[data-theme='inverted'\]\s*\{[^}]*--color-bg:[^}]*--tile-base:[^}]*\}/;
    expect(css).toMatch(darkBlock);

    // Light and dark override values differ (a real variant swap, not a copy).
    const lightBg = css.match(lightBlock)?.[0].match(/--color-bg:\s*([^;]+);/)?.[1];
    const darkBg = css.match(darkBlock)?.[0].match(/--color-bg:\s*([^;]+);/)?.[1];
    expect(lightBg).toBeTruthy();
    expect(darkBg).toBeTruthy();
    expect(lightBg).not.toBe(darkBg);
  });
});
