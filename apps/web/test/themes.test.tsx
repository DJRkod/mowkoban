/* U1 theme registry tests: written before implementation (red-first). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
  themeSpriteCss,
  type Theme,
} from '../src/styles/themes';
import { TILE_SPRITE_URLS } from '../src/styles/tiles';

/** A complete test theme with distinct URLs, matching PH's variant counts
 * unless a caller overrides them. */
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
    variants: { rock: 2, mowed: 4, grass: 1, tallgrass: 1 },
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

  it('U1: a declared variant count of zero is rejected, naming the state', () => {
    const bad = makeTheme('empty', { variants: { rock: 0, mowed: 4, grass: 1, tallgrass: 1 } });
    expect(() => registerTheme(bad)).toThrow(/rock/);
  });

  it('U1: declaring four mowed drawings but supplying three is rejected', () => {
    // The count is a promise about art. A theme may legitimately provide three
    // (R11), but it may not claim four and ship three — the board would resolve
    // a fourth drawing that does not exist and paint the bare tile colour.
    const bad = makeTheme('overclaim');
    delete bad.sprites.mowed4;
    expect(() => registerTheme(bad)).toThrow(/mowed4/);
  });

  it('U1: a theme with fewer variants than PH registers and keeps its own counts', () => {
    const lean = makeTheme('lean', { variants: { rock: 1, mowed: 3, grass: 1, tallgrass: 1 } });
    expect(() => registerTheme(lean)).not.toThrow();
    // Its unused sprites stay out of the preload union: the union is built from
    // what each theme DECLARES, not from whatever keys its record happens to
    // carry, so a leftover mowed4 is never fetched.
    expect(allThemeSpriteUrls()).not.toContain('/tiles/lean/mowed4.png');
    expect(allThemeSpriteUrls()).toContain('/tiles/lean/mowed3.png');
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
    // The css is also exposed for the manifest-completeness scrape. Since U2 a
    // block carries the theme's generated sprite overrides too, so the theme's
    // own css is contained in one of the blocks rather than being one outright.
    expect(themeCssBlocks().some((block) => block.includes(tintedCss))).toBe(true);
  });
});

/* ---------------------------------------------------------------- U2 -------
 * Theme-scoped tile and board art.
 *
 * Every assertion here reads CSS TEXT rather than computed style. That is
 * deliberate: computing the cascade in jsdom tests jsdom, not this code, and
 * the repo already scrapes stylesheets this way (tiles.test.tsx). Proof that a
 * real browser resolves these rules to the theme's art belongs in the browser
 * suite (U8).
 */

/** Every class in tiles.css/board.css that paints a sprite, scraped from the
 * stylesheets rather than listed here. This is the independent source the
 * coverage assertion needs: listing the classes in this file would only
 * restate what the generator does, and would pass on the day someone adds a
 * sprite class to the board that no theme can override. */
function spritePaintingClasses(): string[] {
  const css = ['src/styles/tiles.css', 'src/board/board.css']
    .map((path) => readFileSync(resolve(process.cwd(), path), 'utf8'))
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const classes = new Set<string>();
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/background-image:\s*url\('\/tiles\//.test(match[2] ?? '')) continue;
    for (const cls of (match[1] ?? '').matchAll(/\.([A-Za-z0-9_-]+)/g)) {
      classes.add(cls[1]!);
    }
  }
  return [...classes];
}

describe('theme-scoped sprite css (U2, R13/R15)', () => {
  it('covers every class the board paints a sprite with', () => {
    const painting = spritePaintingClasses();
    // Guard-of-the-guard: a silent zero-match scrape would make the loop below
    // vacuous and this whole test would pass against an empty generator.
    expect(painting.length).toBeGreaterThanOrEqual(16);
    expect(painting).toContain('tile--mowed-4');
    expect(painting).toContain('board__fence--top');

    const css = themeSpriteCss(makeTheme('night'));
    for (const cls of painting) {
      expect(css, `${cls} is painted by the board but no theme can override it`).toContain(
        `.${cls}`,
      );
    }
  });

  it('paints only the theme own art: no default-theme path survives', () => {
    const css = themeSpriteCss(makeTheme('night'));
    const urls = [...css.matchAll(/url\('([^']+)'\)/g)].map((m) => m[1]!);
    expect(urls.length).toBeGreaterThanOrEqual(16);
    for (const url of urls) {
      expect(url.startsWith('/tiles/night/'), `${url} is not night own art`).toBe(true);
    }
    // And every rule is scoped to this theme, so it cannot leak onto another.
    for (const rule of css.split('}').filter((r) => r.includes('url('))) {
      expect(rule).toContain("[data-theme='night']");
    }
  });

  it('the default theme contributes no scoped block at all', () => {
    // PH IS the bare unscoped rules (KTD1) — no data-theme attribute is set
    // while it is active, so a [data-theme='ph'] block would be dead CSS.
    expect(themeSpriteCss(themeList()[0]!)).toBe('');
    expect(document.head.querySelector("style[data-theme-css='ph']")).toBeNull();
  });

  it('registration injects the generated block once, beside any css the theme wrote', () => {
    const ownCss = "[data-theme='tint'] { --color-accent: #e07a1f; }";
    registerTheme(makeTheme('tint', { css: ownCss }));
    const styles = [...document.head.querySelectorAll("style[data-theme-css='tint']")];
    expect(styles).toHaveLength(1);
    const text = styles[0]?.textContent ?? '';
    expect(text).toContain("[data-theme='tint'] .tile--mowed");
    expect(text).toContain(ownCss);
  });

  it('emits variant 1 before the higher variants, which is what makes them win', () => {
    // Not cosmetic. `[data-theme='x'] .tile--mowed` and
    // `[data-theme='x'] .tile--mowed-2` have IDENTICAL specificity (one
    // attribute + one class each), so the cascade falls through to source
    // order. A tile carries both classes at once — `tile--mowed tile--mowed-2` —
    // so if the bare state rule were emitted last it would win, and every
    // multi-variant tile under every theme would silently paint variant 1 while
    // each rule, read on its own, looked perfectly correct.
    const css = themeSpriteCss(makeTheme('night'));
    for (const state of ['mowed', 'rock'] as const) {
      const bare = css.indexOf(`.tile--${state} {`);
      expect(bare, `${state} bare rule missing`).toBeGreaterThanOrEqual(0);
      for (let n = 2; n <= 4; n += 1) {
        const variant = css.indexOf(`.tile--${state}-${n} {`);
        if (variant < 0) continue;
        expect(variant, `.tile--${state}-${n} must come after .tile--${state}`).toBeGreaterThan(
          bare,
        );
      }
    }
  });

  it('a theme with fewer variants overrides only the classes it provides', () => {
    // Deliberate, and safe because of U1: the board never resolves a fourth
    // mowed drawing under a three-mowed theme, so leaving .tile--mowed-4
    // pointing at the default art is unreachable rather than a fallback.
    const css = themeSpriteCss(
      makeTheme('lean', { variants: { rock: 1, mowed: 3, grass: 1, tallgrass: 1 } }),
    );
    expect(css).toContain('.tile--mowed-3');
    expect(css).not.toContain('.tile--mowed-4');
    expect(css).not.toContain('.tile--rock-2');
    // The position-semantic slots are never optional, whatever the counts.
    for (const cls of ['board__fence--top', 'board__player--u']) {
      expect(css).toContain(`.${cls}`);
    }
  });
});
