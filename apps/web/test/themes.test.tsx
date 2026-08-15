/* U1 theme registry tests: written before implementation (red-first). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  activeThemeId,
  allThemeSpriteUrls,
  applyStoredTheme,
  registerTheme,
  resetThemesForTest,
  setTheme,
  THEME_STORAGE_KEY,
  themeCssBlocks,
  themeList,
  type Theme,
} from '../src/styles/themes';
import { TILE_SPRITE_URLS } from '../src/styles/tiles';

/** A complete 16-slot test theme with distinct URLs. */
function makeTheme(id: string, overrides: Partial<Theme> = {}): Theme {
  const sprites = {
    mowed1: `/tiles/${id}/mowed1.png`,
    mowed2: `/tiles/${id}/mowed2.png`,
    mowed3: `/tiles/${id}/mowed3.png`,
    mowed4: `/tiles/${id}/mowed4.png`,
    grass1: `/tiles/${id}/grass1.png`,
    tallgrass1: `/tiles/${id}/tallgrass1.png`,
    rock1: `/tiles/${id}/rock1.png`,
    rock2: `/tiles/${id}/rock2.png`,
    mowrioU: `/tiles/${id}/mowrio-u.png`,
    mowrioD: `/tiles/${id}/mowrio-d.png`,
    mowrioL: `/tiles/${id}/mowrio-l.png`,
    mowrioR: `/tiles/${id}/mowrio-r.png`,
    fenceLeft: `/tiles/${id}/fence-left.png`,
    fenceRight: `/tiles/${id}/fence-right.png`,
    fenceTop: `/tiles/${id}/fence-top.png`,
    fenceBottom: `/tiles/${id}/fence-bottom.png`,
  };
  return {
    id,
    name: id.toUpperCase(),
    thumbnail: sprites.mowrioD,
    sprites,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  resetThemesForTest();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('theme registry', () => {
  it('registers PH as the built-in default at import time', () => {
    expect(themeList().map((t) => t.id)).toEqual(['ph']);
    expect(activeThemeId()).toBe('ph');
    // PH's sprites are exactly the existing 16 tile URLs.
    expect([...allThemeSpriteUrls()].sort()).toEqual([...TILE_SPRITE_URLS].sort());
  });

  it('registering a complete theme exposes it in registration order', () => {
    registerTheme(makeTheme('night'));
    expect(themeList().map((t) => t.id)).toEqual(['ph', 'night']);
    // Union manifest now carries both sets, deduplicated.
    expect(allThemeSpriteUrls()).toHaveLength(32);
    expect(allThemeSpriteUrls()).toContain('/tiles/night/rock1.png');
  });

  it('registering a theme with a missing sprite slot throws', () => {
    const bad = makeTheme('broken');
    // @ts-expect-error deliberately incomplete for the runtime guard
    delete bad.sprites.fenceTop;
    expect(() => registerTheme(bad)).toThrow(/fenceTop/);
  });

  it('registering a theme with an empty sprite URL throws', () => {
    const bad = makeTheme('blank');
    bad.sprites.rock2 = '';
    expect(() => registerTheme(bad)).toThrow(/rock2/);
  });

  it('rejects duplicate theme ids', () => {
    registerTheme(makeTheme('dupe'));
    expect(() => registerTheme(makeTheme('dupe'))).toThrow(/dupe/);
  });

  it('setTheme updates the root data-theme attribute and persists the id', () => {
    registerTheme(makeTheme('night'));
    setTheme('night');
    expect(activeThemeId()).toBe('night');
    expect(document.documentElement.getAttribute('data-theme')).toBe('night');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('night');
  });

  it('PH active means NO data-theme attribute (default CSS applies)', () => {
    registerTheme(makeTheme('night'));
    setTheme('night');
    setTheme('ph');
    expect(activeThemeId()).toBe('ph');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('setTheme with an unknown id is a no-op', () => {
    setTheme('nope');
    expect(activeThemeId()).toBe('ph');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it('setTheme with the already-active id is a no-op (no re-persist)', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem');
    setTheme('ph');
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('registry still works in memory when localStorage throws', () => {
    registerTheme(makeTheme('night'));
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(() => setTheme('night')).not.toThrow();
    expect(activeThemeId()).toBe('night');
    expect(document.documentElement.getAttribute('data-theme')).toBe('night');
  });
});

describe('applyStoredTheme', () => {
  it('activates a stored, registered theme at boot', () => {
    registerTheme(makeTheme('night'));
    localStorage.setItem(THEME_STORAGE_KEY, 'night');
    applyStoredTheme();
    expect(activeThemeId()).toBe('night');
    expect(document.documentElement.getAttribute('data-theme')).toBe('night');
  });

  it('AE4: stored id "gone" falls back to PH silently, attribute absent', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'gone');
    expect(() => applyStoredTheme()).not.toThrow();
    expect(activeThemeId()).toBe('ph');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('survives localStorage throwing on read', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => applyStoredTheme()).not.toThrow();
    expect(activeThemeId()).toBe('ph');
  });
});

describe('theme css injection', () => {
  it('injects a css-carrying theme style once, and only once', () => {
    const tintedCss = "[data-theme='tinted'] .tile { filter: invert(1); }";
    const theme = makeTheme('tinted', { css: tintedCss });
    registerTheme(theme);
    const styles = () =>
      [...document.head.querySelectorAll('style')].filter((s) =>
        s.textContent?.includes("[data-theme='tinted']"),
      );
    expect(styles()).toHaveLength(1);
    // Re-registering errors and must not duplicate the style tag.
    expect(() => registerTheme(makeTheme('tinted', { css: tintedCss }))).toThrow(/tinted/);
    expect(styles()).toHaveLength(1);
    // The css is also exposed for the manifest-completeness scrape.
    expect(themeCssBlocks()).toContain(tintedCss);
  });
});
