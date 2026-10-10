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
  chosenTheme,
  isChoiceFromToday,
  paintTheme,
  isThemeListed,
  isActivationDate,
  listedThemes,
  type Theme,
  type ThemeSeason,
} from '../src/styles/themes';
import { noteFinishedDates, resetUnlockForTest } from '../src/styles/unlock';
import { TILE_SPRITE_URLS } from '../src/styles/tiles';
import { localCalendarDate, releaseInstantMs } from '../src/attempt/date';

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
  resetUnlockForTest();
  localStorage.clear();
  vi.unstubAllGlobals();
});

/** A seasonal theme: takes over every 31 October, first listable in 2026. */
function seasonalTheme(id = 'spooky', overrides: Partial<Theme> = {}): Theme {
  return makeTheme(id, {
    season: { activation: '10-31', firstListed: '2026-10-31', policy: 'override' },
    ...overrides,
  });
}

/** Mark the season earned, the way finishing the puzzle would. */
function earnHalloween(): void {
  noteFinishedDates([{ date: '2026-10-31' }], ['10-31']);
}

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

  it('U1: a theme carrying no variant counts at all is rejected by name', () => {
    // The shape a hand-written theme entry takes before its author learns the
    // field exists. Without this guard the missing record surfaces as a
    // TypeError reading a property of undefined, from inside the registry — the
    // opposite of the loud, named failure every other slot problem produces.
    const bad = makeTheme('countless');
    // @ts-expect-error deliberately incomplete for the runtime guard
    delete bad.variants;
    expect(() => registerTheme(bad)).toThrow(/countless.*variant counts/);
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

  it('setTheme updates the root data-theme attribute and persists the choice', () => {
    registerTheme(makeTheme('night'));
    setTheme('night');
    expect(activeThemeId()).toBe('night');
    expect(document.documentElement.getAttribute('data-theme')).toBe('night');
    // Since U5 the stored value carries the day the choice was made, so it is a
    // JSON object rather than a bare id. Asserted through the accessor as well
    // as the raw value, so a shape change has to update both deliberately.
    expect(chosenTheme()?.id).toBe('night');
    expect(JSON.parse(localStorage.getItem(THEME_STORAGE_KEY) ?? 'null')).toMatchObject({
      id: 'night',
    });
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

  it('U5/KTD8: setTheme on the PAINTED theme still records a choice', () => {
    // Inverts this test's original expectation, deliberately. While "painted"
    // and "chosen" were always the same thing, a tap on the active theme was
    // pure noise and was swallowed. Under the seasonal override they differ: the
    // theme on screen may be there because the calendar put it there, and a
    // player tapping it is asking to keep it (R22/AE10). Swallowing that is the
    // defect, not the optimisation.
    const spy = vi.spyOn(Storage.prototype, 'setItem');
    setTheme('ph');
    expect(spy).toHaveBeenCalled();
    expect(chosenTheme()?.id).toBe('ph');
    spy.mockRestore();
  });

  it('U5: choosing the same theme twice in one day writes once', () => {
    // What survives of the original no-re-persist intent: a repeat tap is still
    // a no-op, but it now keys on the CHOICE being unchanged rather than on the
    // paint being unchanged.
    setTheme('ph');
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
function readBoardCss(): string {
  return ['src/styles/tiles.css', 'src/board/board.css']
    .map((path) => readFileSync(resolve(process.cwd(), path), 'utf8'))
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '');
}

/** How many sprite references the stylesheets contain, counted independently of
 * which rules the scrape below managed to parse. This is the self-balancing
 * floor: a hand-pinned count (`>= 16`) is today's exact number, so it cannot
 * notice a NEW sprite class written in a form the rule matcher misses — the
 * count stays 16 and the class is silently never checked. Counting references
 * and requiring one matched rule each closes that by construction. */
function spriteUrlReferenceCount(css: string): number {
  return [...css.matchAll(SPRITE_URL_RE)].length;
}

/* Deliberately permissive about how a sprite rule may be written: CSS allows
 * single, double, or no quotes, `background` shorthand as well as
 * `background-image`, and the path need not be root-absolute (a theme's URLs are
 * BASE_URL-prefixed). Matching only the one spelling the current stylesheets
 * happen to use is how a real new sprite class escapes the coverage guard. */
const SPRITE_URL_RE = /background(?:-image)?\s*:[^;}]*url\(\s*["']?[^)"']*tiles\//g;

/** Every class in tiles.css/board.css that paints a sprite, scraped from the
 * stylesheets rather than listed here. This is the independent source the
 * coverage assertion needs: listing the classes in this file would only
 * restate what the generator does, and would pass on the day someone adds a
 * sprite class to the board that no theme can override. */
function spritePaintingClasses(css: string): string[] {
  const classes = new Set<string>();
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!new RegExp(SPRITE_URL_RE.source).test(match[2] ?? '')) continue;
    for (const cls of (match[1] ?? '').matchAll(/\.([A-Za-z0-9_-]+)/g)) {
      classes.add(cls[1]!);
    }
  }
  return [...classes];
}

/** The class names a generated block actually declares a rule for, parsed out of
 * the emitted text rather than substring-searched.
 *
 * Substring matching is what this replaces, and it was vacuous: `.tile--mowed-2`
 * contains `.tile--mowed`, so `toContain('.tile--mowed')` passed while the bare
 * variant-1 rule was absent — proven by dropping exactly those rules from the
 * generator and watching this test stay green. `.tile--mowed` and `.tile--rock`
 * are the two live collisions, and they carry variant 1, the most-painted art on
 * the board. Same shape as the `moves` / `optimalMoves` lesson in
 * docs/solutions/best-practices/falsifiable-verification-guards.md. */
function declaredClasses(generatedCss: string, themeId: string): Set<string> {
  const scope = `[data-theme='${themeId}'] .`;
  const declared = new Set<string>();
  for (const rule of generatedCss.split('}')) {
    const start = rule.indexOf(scope);
    if (start < 0) continue;
    const selector = rule.slice(start + scope.length, rule.indexOf('{', start)).trim();
    if (selector) declared.add(selector);
  }
  return declared;
}

describe('theme-scoped sprite css (U2, R13/R15)', () => {
  it('covers every class the board paints a sprite with', () => {
    const css = readBoardCss();
    const painting = spritePaintingClasses(css);
    // Guard-of-the-guard, balanced against the stylesheets rather than pinned to
    // a number: every sprite reference the CSS contains must belong to a rule
    // the scrape actually parsed, so a zero-match or partial-match scrape fails
    // here instead of making the loop below vacuous.
    expect(painting.length).toBe(spriteUrlReferenceCount(css));
    expect(painting).toContain('tile--mowed-4');
    expect(painting).toContain('board__fence--top');

    const declared = declaredClasses(themeSpriteCss(makeTheme('night')), 'night');
    for (const cls of painting) {
      expect(
        declared,
        `${cls} is painted by the board but no theme can override it`,
      ).toContain(cls);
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

  it('registration injects one style tag carrying the generated block and the theme own css', () => {
    // Named for what it proves. The plan's U2 scenario asks for "injected once
    // even if registration is attempted twice", and that is NOT what this
    // establishes: `injectThemeCss`'s own querySelector guard is unreachable,
    // because its only caller throws on a duplicate id first. So a second
    // registration never reaches injection, and the single style tag below is
    // the duplicate-id throw doing the work, not idempotent injection. Deleting
    // that querySelector guard would redden nothing — it is cheap insurance for
    // a second call site that does not exist yet.
    const ownCss = "[data-theme='tint'] { --color-accent: #e07a1f; }";
    registerTheme(makeTheme('tint', { css: ownCss }));
    const styles = [...document.head.querySelectorAll("style[data-theme-css='tint']")];
    expect(styles).toHaveLength(1);
    const text = styles[0]?.textContent ?? '';
    // Both halves reach the document, generated art first so the theme's own
    // block can override it.
    expect(text).toContain("[data-theme='tint'] .tile--mowed");
    expect(text).toContain(ownCss);
    expect(text.indexOf("[data-theme='tint'] .tile--mowed")).toBeLessThan(text.indexOf(ownCss));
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
      // lastIndexOf, not indexOf: at equal specificity the LAST occurrence is
      // the one that wins, so a bare rule emitted twice (once correctly, once
      // after the variants) is the failure this must catch. indexOf would find
      // the harmless first copy and pass.
      const bare = css.lastIndexOf(`.tile--${state} {`);
      expect(bare, `${state} bare rule missing`).toBeGreaterThanOrEqual(0);
      let compared = 0;
      for (let n = 2; n <= 4; n += 1) {
        const variant = css.lastIndexOf(`.tile--${state}-${n} {`);
        if (variant < 0) continue;
        compared += 1;
        expect(variant, `.tile--${state}-${n} must come after .tile--${state}`).toBeGreaterThan(
          bare,
        );
      }
      // Non-vacuity: a generator that emitted no numbered variants at all would
      // skip every comparison above and still pass.
      expect(compared, `${state} had no numbered variant rules to order`).toBeGreaterThan(0);
    }
  });

  it('a theme with MORE variants than the default gets rules for classes no stylesheet has', () => {
    // The only case where a variant class has no unscoped counterpart at all:
    // tiles.css stops at .tile--mowed-4, so a five-mowed theme's fifth drawing
    // reaches the board solely through the generated block. If generation were
    // ever narrowed to classes the default stylesheet already declares, this is
    // the case that would break, and it would break as a tile painting the wrong
    // drawing rather than as an error.
    // `string | undefined` on the way in, not `string`: ThemeSprites declares its
    // variant slots through a pattern index signature, so spreading one yields
    // optional values. Typing the copy as Record<string, string> compiles on a
    // tolerant read and fails `tsc` under exactOptionalPropertyTypes.
    const sprites: Record<string, string | undefined> = { ...makeTheme('rich').sprites };
    sprites.mowed5 = '/tiles/rich/mowed5.png';
    sprites.mowed6 = '/tiles/rich/mowed6.png';
    const rich = makeTheme('rich', {
      variants: { rock: 2, mowed: 6, grass: 1, tallgrass: 1 },
      sprites: sprites as Theme['sprites'],
    });
    expect(() => registerTheme(rich)).not.toThrow();

    const declared = declaredClasses(themeSpriteCss(rich), 'rich');
    expect(declared).toContain('tile--mowed-5');
    expect(declared).toContain('tile--mowed-6');
    // And the board can actually ask for them: the count is what it reads.
    expect(rich.variants.mowed).toBe(6);
  });

  it('a theme with fewer variants overrides only the classes it provides', () => {
    // Deliberate, and safe because of U1: the board never resolves a fourth
    // mowed drawing under a three-mowed theme, so .tile--mowed-4 is unreachable.
    // Were it reached, the theme's own (0,2,0) `.tile--mowed` would beat the
    // unscoped (0,1,0) `.tile--mowed-4`, so the symptom would be one drawing
    // repeating — never the default theme's art showing through.
    const declared = declaredClasses(
      themeSpriteCss(
        makeTheme('lean', { variants: { rock: 1, mowed: 3, grass: 1, tallgrass: 1 } }),
      ),
      'lean',
    );
    expect(declared).toContain('tile--mowed-3');
    expect(declared).not.toContain('tile--mowed-4');
    expect(declared).not.toContain('tile--rock-2');
    // The position-semantic slots are never optional, whatever the counts.
    for (const cls of ['board__fence--top', 'board__player--u']) {
      expect(declared).toContain(cls);
    }
  });
});

/* ---------------------------------------------------------------- U5 -------
 * A choice that holds for the day.
 *
 * Every instant here is built from `releaseInstantMs`, never by adding hours to
 * anything: a puzzle day is 23 or 25 hours twice a year, and this suite's whole
 * subject is which DAY a choice belongs to. The clock is injected rather than
 * faked, following `currentPuzzleDate(now = new Date())` elsewhere in the repo —
 * a fake timer would also stop the intervals the switcher's own tests rely on.
 */
describe('a choice carries the day it was made (U5, R9/R10/R21/R22)', () => {
  const HALLOWEEN = '2026-10-31';

  /** An instant safely inside a given puzzle date. */
  function during(date: string): number {
    return releaseInstantMs(date) + 60 * 60 * 1000;
  }

  it('stamps the choice with the puzzle date it was made on', () => {
    registerTheme(makeTheme('spooky'));
    setTheme('spooky', during(HALLOWEEN));
    expect(chosenTheme()).toEqual({ id: 'spooky', day: HALLOWEEN });
    expect(isChoiceFromToday(during(HALLOWEEN))).toBe(true);
  });

  it('AE3: the same choice one day later is no longer from today', () => {
    registerTheme(makeTheme('spooky'));
    setTheme('spooky', during(HALLOWEEN));
    expect(isChoiceFromToday(during(HALLOWEEN))).toBe(true);
    expect(isChoiceFromToday(during('2026-11-01'))).toBe(false);
    // The stored day itself is untouched by the passage of time.
    expect(chosenTheme()?.day).toBe(HALLOWEEN);
  });

  it('AE3: survives a reload on the same day', () => {
    registerTheme(makeTheme('spooky'));
    setTheme('spooky', during(HALLOWEEN));

    // Reload: registry rebuilt from scratch, stored value re-read.
    resetThemesForTest();
    registerTheme(makeTheme('spooky'));
    applyStoredTheme();
    expect(activeThemeId()).toBe('spooky');
    expect(isChoiceFromToday(during(HALLOWEEN))).toBe(true);
  });

  it('stamps from the PUZZLE date, not the viewer calendar date', () => {
    // The suite pins TZ to America/Los_Angeles, two hours behind Central, so an
    // instant just after the Halloween release is still 30 October locally.
    // Stamping from the device date would write 2026-10-30, and this player's
    // choice would read as "not today" on every reload — silently, and only for
    // players west of Central.
    const justAfterRelease = releaseInstantMs(HALLOWEEN) + 1000;
    expect(localCalendarDate(new Date(justAfterRelease))).toBe('2026-10-30');
    registerTheme(makeTheme('spooky'));
    setTheme('spooky', justAfterRelease);
    expect(chosenTheme()?.day).toBe(HALLOWEEN);
    expect(isChoiceFromToday(justAfterRelease)).toBe(true);
  });

  it('AE10: tapping the theme already on screen records it as a choice', () => {
    // The calendar painted it; the player taps it to keep it. Before U5 this was
    // swallowed, because the id already matched the painted theme.
    registerTheme(makeTheme('spooky'));
    paintTheme('spooky');
    expect(activeThemeId()).toBe('spooky');
    expect(chosenTheme()).toBeNull();

    setTheme('spooky', during(HALLOWEEN));
    expect(chosenTheme()).toEqual({ id: 'spooky', day: HALLOWEEN });
  });

  it('painting never records a choice, and never writes', () => {
    // The override's whole contract (KTD3): it computes, it does not store.
    registerTheme(makeTheme('spooky'));
    const spy = vi.spyOn(Storage.prototype, 'setItem');
    paintTheme('spooky');
    expect(spy).not.toHaveBeenCalled();
    expect(chosenTheme()).toBeNull();
    spy.mockRestore();
  });

  it('migrates a bare stored id, as written before U5, to a choice from no day', () => {
    // Every value in the wild today is a bare id. Reading it as a choice made on
    // an unknown day is the correct migration: it activates, and it suppresses
    // nothing.
    localStorage.setItem(THEME_STORAGE_KEY, 'spooky');
    registerTheme(makeTheme('spooky'));
    applyStoredTheme();
    expect(activeThemeId()).toBe('spooky');
    expect(chosenTheme()).toEqual({ id: 'spooky', day: null });
    expect(isChoiceFromToday(during(HALLOWEEN))).toBe(false);
  });

  it.each([
    ['a future day', '2027-01-01'],
    ['a malformed day', 'someday'],
    ['an empty day', ''],
  ])('treats %s as not-today rather than throwing', (_label, day) => {
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ id: 'spooky', day }));
    registerTheme(makeTheme('spooky'));
    expect(() => applyStoredTheme()).not.toThrow();
    expect(activeThemeId()).toBe('spooky');
    expect(isChoiceFromToday(during(HALLOWEEN))).toBe(false);
  });

  it('a stored choice naming an unregistered theme falls back silently', () => {
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ id: 'gone', day: HALLOWEEN }));
    expect(() => applyStoredTheme()).not.toThrow();
    expect(activeThemeId()).toBe('ph');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('storage throwing on read leaves the app on the default', () => {
    registerTheme(makeTheme('spooky'));
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => applyStoredTheme()).not.toThrow();
    expect(activeThemeId()).toBe('ph');
  });

  it('storage throwing on write still paints and still remembers for this session', () => {
    registerTheme(makeTheme('spooky'));
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(() => setTheme('spooky', during(HALLOWEEN))).not.toThrow();
    expect(activeThemeId()).toBe('spooky');
    expect(chosenTheme()?.id).toBe('spooky');
  });
});

/* ---------------------------------------------------------------- U3 -------
 * Listing a theme separately from registering it.
 *
 * A registered theme is fully present — styles in the document, art warmed and
 * precached — whether or not the picker offers it. Listing is the separate
 * question, and since the theme is EARNED it has two independent sufficient
 * conditions rather than one date comparison.
 */
describe('listing is separate from registration (U3, R7/R8/R17/R25/R27)', () => {
  function during(date: string): number {
    return releaseInstantMs(date) + 60 * 60 * 1000;
  }

  it('runs with the bench override off, so the assertions below are not vacuous', () => {
    // The bench lists EVERY registered theme, date or no date. If `__BENCH__`
    // were ever true in this suite, every "not offered yet" assertion here
    // would pass for the opposite reason — the theme listed, the expectation
    // satisfied by the override rather than by the date rule it names. Vite
    // sets the define per build mode, so this is one token away from silently
    // inverting the whole block.
    expect(typeof __BENCH__).toBe('boolean');
    expect(__BENCH__).toBe(false);
  });

  it('AE4: before its first-listed date the theme is registered but not offered', () => {
    registerTheme(seasonalTheme());
    const before = during('2026-10-20');
    expect(themeList().map((t) => t.id)).toEqual(['ph', 'spooky']);
    expect(listedThemes(before).map((t) => t.id)).toEqual(['ph']);
  });

  it('an unlisted theme still has its styles and its art', () => {
    // The point of separating the two: registration is what makes R16/R17
    // possible — ship early, appear late — so nothing about being unlisted may
    // hold back the css block or the preload union.
    registerTheme(seasonalTheme());
    expect(document.head.querySelector("style[data-theme-css='spooky']")).not.toBeNull();
    expect(allThemeSpriteUrls()).toContain('/tiles/spooky/rock1.png');
  });

  it('a theme with no seasonal rule is always listed, so the default is unchanged', () => {
    registerTheme(makeTheme('night'));
    expect(listedThemes(during('2020-01-01')).map((t) => t.id)).toEqual(['ph', 'night']);
  });

  it('AE17/R25: on the activation day it is offered even though nobody has earned it', () => {
    // Nobody can have finished the day's board before playing it, so gating the
    // picker on the unlock alone would make the escape hatch one-way on exactly
    // the day it matters. This is the scenario the `or` exists for.
    registerTheme(seasonalTheme());
    expect(listedThemes(during('2026-10-31')).map((t) => t.id)).toEqual(['ph', 'spooky']);
  });

  it('AE15/R8: the day after, it is offered only to a player who earned it', () => {
    registerTheme(seasonalTheme());
    const after = during('2026-11-05');
    expect(listedThemes(after).map((t) => t.id)).toEqual(['ph']);

    earnHalloween();
    expect(listedThemes(after).map((t) => t.id)).toEqual(['ph', 'spooky']);
  });

  it('R8: once earned it stays offered in later years, not only each October', () => {
    // The first-listed threshold is absolute, not recurring. Reusing the
    // recurring activation shape here would make the picker vanish every
    // 1 November and reappear each October.
    registerTheme(seasonalTheme());
    earnHalloween();
    for (const date of ['2026-11-05', '2027-06-01', '2031-02-14']) {
      expect(isThemeListed(seasonalTheme(), during(date)), date).toBe(true);
    }
  });

  it('R27: an unearned stored choice naming it does not activate it', () => {
    registerTheme(seasonalTheme());
    localStorage.setItem(
      THEME_STORAGE_KEY,
      JSON.stringify({ id: 'spooky', day: '2026-10-31' }),
    );
    applyStoredTheme(during('2026-11-05'));
    expect(activeThemeId()).toBe('ph');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    // The choice itself is remembered — it is the theme that is withheld, so
    // earning it later restores the player's own preference rather than losing it.
    expect(chosenTheme()?.id).toBe('spooky');
  });

  it('R27: the same stored choice activates once the theme is earned', () => {
    registerTheme(seasonalTheme());
    earnHalloween();
    localStorage.setItem(
      THEME_STORAGE_KEY,
      JSON.stringify({ id: 'spooky', day: '2026-10-31' }),
    );
    applyStoredTheme(during('2026-11-05'));
    expect(activeThemeId()).toBe('spooky');
  });

  it('setTheme refuses a theme that is not currently offered', () => {
    registerTheme(seasonalTheme());
    setTheme('spooky', during('2026-11-05'));
    expect(activeThemeId()).toBe('ph');
    expect(chosenTheme()).toBeNull();
  });

  it('activation is a month-day equality, true every year', () => {
    const theme = seasonalTheme();
    expect(isActivationDate(theme, '2026-10-31')).toBe(true);
    expect(isActivationDate(theme, '2031-10-31')).toBe(true);
    expect(isActivationDate(theme, '2026-10-30')).toBe(false);
    expect(isActivationDate(theme, '2026-11-01')).toBe(false);
    expect(isActivationDate(makeTheme('plain'), '2026-10-31')).toBe(false);
  });

  it('rejects a theme whose activation day falls before its first-listed date', () => {
    // Such a theme would take over every board while absent from the picker:
    // the override paints and the escape hatch is unreachable.
    const bad = makeTheme('early', {
      season: { activation: '10-31', firstListed: '2026-12-25', policy: 'override' },
    });
    expect(() => registerTheme(bad)).toThrow(/early/);
  });

  it('rejects malformed seasonal data by name', () => {
    for (const season of [
      { activation: 'October', firstListed: '2026-10-31', policy: 'override' },
      { activation: '10-31', firstListed: '10-31', policy: 'override' },
      { activation: '10-31', firstListed: '2026-10-31', policy: 'whenever' },
    ]) {
      const bad = makeTheme('malformed', { season: season as ThemeSeason });
      expect(() => registerTheme(bad), JSON.stringify(season)).toThrow(/malformed/);
    }
  });
});
