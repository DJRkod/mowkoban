/* U6 Halloween theme tests.
 *
 * The contrast block measures the SHIPPED TOKEN VALUES parsed out of the theme's
 * own css string, not a rendered screenshot (AE13). A screenshot would measure
 * whatever jsdom happened to composite; the tokens are what actually reach a
 * browser, and parsing them means adding a token without checking it is a test
 * failure rather than an omission nobody notices.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  isThemeListed,
  listedThemes,
  resetThemesForTest,
  themeSlots,
  themeSpriteCss,
} from '../src/styles/themes';
import { halloweenTheme, registerHalloweenTheme } from '../src/styles/theme-halloween';
import { noteFinishedDates, resetUnlockForTest } from '../src/styles/unlock';
import { releaseInstantMs } from '@mowkoban/api-contract';

afterEach(() => {
  resetThemesForTest();
  resetUnlockForTest();
  localStorage.clear();
});

/* ------------------------------------------------------------------ contrast */

function srgbToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return (
    0.2126 * srgbToLinear(r!) + 0.7152 * srgbToLinear(g!) + 0.0722 * srgbToLinear(b!)
  );
}

function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a) + 0.05;
  const lb = relativeLuminance(b) + 0.05;
  return Math.max(la, lb) / Math.min(la, lb);
}

/**
 * The token values the theme actually ships, per colour scheme.
 *
 * `light` is the bare scoped block; `dark` is the block inside the
 * prefers-color-scheme media query. Parsed structurally — the dark block is found
 * by taking the text after the media query opens — so a theme that declared its
 * dark values outside the query would fail here rather than silently render light
 * tints on a dark device.
 */
const DARK_QUERY = '@media (prefers-color-scheme: dark)';

function shippedTokens(css: string): { light: Record<string, string>; dark: Record<string, string> } {
  const read = (chunk: string): Record<string, string> =>
    Object.fromEntries(
      [...chunk.matchAll(/(--[a-z-]+):\s*(#[0-9a-fA-F]{3,8})\s*;/g)].map((m) => [m[1]!, m[2]!]),
    );
  const mediaAt = css.indexOf(DARK_QUERY);
  // No assertion here, deliberately. This runs while the suite is being
  // collected, so an `expect` failing at this point takes the WHOLE FILE down
  // with "no tests" instead of naming what broke — which is what happened when a
  // mutation hoisted the dark block out of the media query. An absent dark block
  // now yields an empty record, and the tests below say so by name.
  if (mediaAt < 0) return { light: read(css), dark: {} };
  return { light: read(css.slice(0, mediaAt)), dark: read(css.slice(mediaAt)) };
}

/** Pairs that carry text, so 4.5:1. `--color-accent` is here because the shell
 * paints the current nav item and links WITH it, not only as a button fill. */
const TEXT_PAIRS: [string, string][] = [
  ['--color-text', '--color-bg'],
  ['--color-text', '--color-surface'],
  ['--color-text-muted', '--color-bg'],
  ['--color-text-muted', '--color-surface'],
  ['--color-accent-contrast', '--color-accent'],
  ['--color-accent', '--color-bg'],
  ['--color-accent', '--color-surface'],
];

/** Every file actually sitting in the served Halloween art directory. */
function shippedFiles(): string[] {
  return readdirSync(resolve(process.cwd(), 'public/tiles/halloween'), {
    recursive: true,
    withFileTypes: false,
  });
}

/* --------------------------------------------------------------------- tests */

describe('the Halloween theme registers (U6, R15)', () => {
  it('registers from module import, in the production path', () => {
    // Imported at the top of this file, which is the same plain import main.tsx
    // makes. A dev-only dynamic import would leave it absent from production.
    expect(listedThemes(releaseInstantMs('2026-10-31') + 1000).map((t) => t.id)).toContain(
      'halloween',
    );
  });

  it('re-registering is idempotent, so the reset pattern keeps working', () => {
    resetThemesForTest();
    registerHalloweenTheme();
    expect(() => registerHalloweenTheme()).not.toThrow();
    expect(listedThemes(releaseInstantMs('2026-10-31') + 1000).filter((t) => t.id === 'halloween'))
      .toHaveLength(1);
  });

  it('R15: declares three mowed drawings, one unmowed, one tall, one rock', () => {
    expect(halloweenTheme.variants).toEqual({ rock: 1, mowed: 3, grass: 1, tallgrass: 1 });
  });

  it('every sprite it declares exists on disk at the path it names', () => {
    // The whole theme is unregistrable if one is missing, and a 404 in the
    // service worker's atomic addAll would discard the entire install (U7).
    for (const slot of themeSlots(halloweenTheme)) {
      const url = halloweenTheme.sprites[slot];
      expect(url, `slot ${slot} has no url`).toBeTruthy();
      expect(shippedFiles(), `${slot} -> ${url ?? 'nothing'}`).toContain(
        (url ?? '').split('/').pop(),
      );
    }
  });

  it('declares exactly fourteen sprites and the directory holds no others', () => {
    // Both directions. A declared sprite with no file makes the theme
    // unregistrable; a file nothing declares is shipped in the bundle and never
    // precached, which is the shape of art that silently rots. Only the second
    // half needed a new test, and it is the half that would otherwise go
    // unnoticed for a year.
    expect(themeSlots(halloweenTheme)).toHaveLength(14);
    expect(shippedFiles().slice().sort()).toEqual(
      themeSlots(halloweenTheme)
        .map((slot) => (halloweenTheme.sprites[slot] ?? '').split('/').pop())
        .sort(),
    );
  });

  it('names its own art everywhere, never the default theme"s", and is BASE_URL-aware', () => {
    for (const slot of themeSlots(halloweenTheme)) {
      const url = halloweenTheme.sprites[slot]!;
      expect(url, slot).toContain('tiles/halloween/');
    }
    // The thumbnail is one of its OWN Mowrio facings, not PH's (the picker would
    // otherwise advertise the theme with the default theme's art).
    expect(halloweenTheme.thumbnail).toContain('tiles/halloween/');
    expect(halloweenTheme.thumbnail).toContain('mowrio-d');
  });

  it('the shipped stylesheet is still what the sprite record generates', () => {
    /* The guarantee that moved.
     *
     * These rules were generated in the browser at registration, so the sprite
     * record could not drift from what the board painted -- they were the same
     * thing. Shipping a real stylesheet trades that for a file someone can edit
     * by hand, or forget to regenerate when the art changes. This is what keeps
     * the record authoritative: the committed CSS must still CONTAIN exactly
     * what `themeSpriteCss` emits for this theme.
     *
     * Regenerate with the generator rather than editing the file if this goes
     * red. Note the URLs match only because the sprite record is built from
     * `import.meta.env.BASE_URL`, which is '/' under vitest -- the same root
     * the stylesheet is written against.
     */
    const generated = themeSpriteCss(halloweenTheme);
    // Non-vacuity: `toContain('')` is true of every file.
    expect(generated.length, 'the generator produced nothing to compare').toBeGreaterThan(200);
    expect(shippedStylesheet()).toContain(generated);
  });

  it('the generated block paints the board with Halloween art and nothing else', () => {
    const css = themeSpriteCss(halloweenTheme);
    const urls = [...css.matchAll(/url\('([^']+)'\)/g)].map((m) => m[1]!);
    expect(urls.length).toBe(14);
    for (const url of urls) expect(url).toContain('tiles/halloween/');
  });
});

describe('when the Halloween theme is offered (U6, R17)', () => {
  it('R17: shipped early, it is not offered before its date', () => {
    // Deploy date and activation date are independent: registration happens the
    // day it ships so the art can precache, listing waits for 31 October.
    expect(isThemeListed(halloweenTheme, releaseInstantMs('2026-10-20') + 1000)).toBe(false);
  });

  it('is offered on the activation day to everyone, earned or not', () => {
    expect(isThemeListed(halloweenTheme, releaseInstantMs('2026-10-31') + 1000)).toBe(true);
  });

  it('afterwards is offered only to a player who finished the puzzle', () => {
    const after = releaseInstantMs('2026-11-05') + 1000;
    expect(isThemeListed(halloweenTheme, after)).toBe(false);
    noteFinishedDates([{ date: '2026-10-31' }], ['10-31']);
    expect(isThemeListed(halloweenTheme, after)).toBe(true);
  });
});

/** The theme's shipped stylesheet, read from disk.
 *
 * These tokens used to be parsed out of the theme entry's own css field, a
 * string the module handed to the registry for injection as a <style>
 * element. That delivery is gone: the site's `style-src 'self'` blocked it, so
 * the theme set its attribute and painted nothing. The values now ship in a
 * real stylesheet, which is where the SHIPPED values are -- so that is what
 * the contrast assertions below have to measure. Reading a module constant
 * instead would have gone on passing while nothing reached a browser, which is
 * exactly what happened.
 */
function shippedStylesheet(): string {
  /* Line endings normalised, because git rewrites them on checkout.
   *
   * The generator emits LF. With `core.autocrlf` on -- the Windows default --
   * the committed stylesheet arrives with CRLF, so a raw comparison passes on
   * Linux CI and fails on a Windows checkout. Found exactly that way: this file
   * was authored with LF, the drift guard passed, and the same guard reddened
   * the moment a merge had git re-materialise the file.
   */
  const raw = readFileSync(resolve(process.cwd(), 'src/styles/theme-halloween.css'), 'utf8');
  return raw.split('\r\n').join('\n');
}

describe('the Halloween tints (U6, R18/R19/R20, AE7/AE13)', () => {
  const tokens = shippedTokens(shippedStylesheet());

  it('AE7: restyles the page, not the board alone, in both light and dark', () => {
    for (const [mode, set] of Object.entries(tokens)) {
      for (const token of [
        '--color-bg',
        '--color-surface',
        '--color-text',
        '--color-text-muted',
        '--color-accent',
        '--tile-base',
      ]) {
        expect(set[token], `${mode} is missing ${token}`).toBeTruthy();
      }
    }
  });

  it('R19: the interactive colour moves off the default green', () => {
    // The default accent is a green; Halloween's must not be it, in either mode.
    const DEFAULT_ACCENTS = ['#4a8f3c', '#7cc465'];
    for (const [mode, set] of Object.entries(tokens)) {
      expect(DEFAULT_ACCENTS, mode).not.toContain(set['--color-accent']?.toLowerCase());
    }
  });

  it('light and dark are genuinely different values, not a copy', () => {
    for (const token of ['--color-bg', '--color-surface', '--color-text', '--color-accent']) {
      expect(tokens.light[token], token).not.toBe(tokens.dark[token]);
    }
  });

  it('AE13: every text pair clears 4.5:1, in both light and dark', () => {
    for (const [mode, set] of Object.entries(tokens)) {
      for (const [fg, bg] of TEXT_PAIRS) {
        const a = set[fg];
        const b = set[bg];
        expect(a, `${mode} ${fg}`).toBeTruthy();
        expect(b, `${mode} ${bg}`).toBeTruthy();
        const ratio = contrastRatio(a!, b!);
        expect(
          ratio,
          `${mode}: ${fg} (${a}) on ${bg} (${b}) is ${ratio.toFixed(2)}:1, needs 4.5:1`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('AE13: the hover accent stays a control boundary at 3:1', () => {
    for (const [mode, set] of Object.entries(tokens)) {
      const ratio = contrastRatio(set['--color-accent-strong']!, set['--color-surface']!);
      expect(ratio, `${mode} accent-strong on surface`).toBeGreaterThanOrEqual(3);
    }
  });

  it('the tint block is scoped, so it cannot leak onto another theme', () => {
    const css = shippedStylesheet();
    for (const rule of css.split('}')) {
      if (!rule.includes('--color-')) continue;
      expect(rule).toContain("[data-theme='halloween']");
    }
  });

  it('ships a dark block at all', () => {
    // Named separately so its absence reads as one clear failure.
    expect(shippedStylesheet()).toContain(DARK_QUERY);
    expect(Object.keys(tokens.dark).length, 'the dark block declares no tokens')
      .toBeGreaterThan(0);
  });

  it('the dark values sit INSIDE the prefers-color-scheme block', () => {
    // Structural, because getting this wrong renders light tints on a dark device
    // while every token is present and every contrast pair still passes — the
    // failure is invisible to every other assertion in this file.
    const css = shippedStylesheet();
    const media = css.indexOf(DARK_QUERY);
    expect(media, 'no dark block to place').toBeGreaterThan(-1);
    expect(
      css.indexOf(tokens.dark['--color-bg'] ?? '#14101a'),
      'the dark background must appear after the media query opens',
    ).toBeGreaterThan(media);
  });
});

/* Legibility of the ground states (R23).
 *
 * R23 is NOT asserted in this file, deliberately, and nothing here should be read
 * as having cleared it. Tall grass is the only tile costing two moves and
 * 31 October produces official results that feed streaks and that date's
 * all-player average permanently, so the gate is a real phone under a
 * colour-vision simulation. A byte comparison cannot stand in for that.
 *
 * What IS measured — in the PR, from the shipped PNGs — is that Halloween
 * separates tall grass from mowed by 23 greyscale levels against the default
 * theme's 12, and gives it a distinct hue as the default does. That is evidence
 * for the human check, not a substitute for it.
 *
 * The one thing worth a test here is the export mistake: the same drawing saved
 * to two names makes two tile states identical on screen, and every other test in
 * this file still passes because both files exist and both are declared.
 */
describe('the ground states are three different drawings (R23 groundwork)', () => {
  /** A sprite as a comparable string of its BYTES.
   *
   * Read as bytes, not utf8: a PNG is not valid utf8, and a lossy decode maps
   * different files onto the same replacement characters — which would make the
   * inequality assertions below pass for entirely the wrong reason. */
  function spriteBytes(dir: string, file: string): string {
    const png = readFileSync(resolve(process.cwd(), dir, file));
    expect([...png.slice(1, 4)], file + ' is not a PNG').toEqual([0x50, 0x4e, 0x47]);
    return [...png].join(',');
  }

  const hw = (file: string): string => spriteBytes('public/tiles/halloween', file);

  it('mowed, unmowed and tall grass are three different files', () => {
    const [mowed, unmowed, tall] = ['mowed1.png', 'grass1.png', 'tallgrass1.png'].map(hw);
    expect(mowed).not.toBe(unmowed);
    expect(unmowed).not.toBe(tall);
    expect(mowed).not.toBe(tall);
  });

  it('the three mowed variants are three different drawings', () => {
    // Variant art exists to break up monotony on a large mowed area; three
    // identical exports would declare a count of three and paint one drawing,
    // and every other test in this file would still pass.
    const drawings = new Set(['mowed1.png', 'mowed2.png', 'mowed3.png'].map(hw));
    expect(drawings.size, 'the three mowed drawings must differ').toBe(3);
  });

  it('no Halloween fence is a copy of the default theme', () => {
    // The fences arrived last and are the likeliest to have been exported from
    // the wrong source: the default theme's are the same 16x16 shape at a
    // near-identical file size, so a mix-up would not look wrong in a listing.
    for (const file of ['fence-left.png', 'fence-right.png', 'fence-top.png', 'fence-bottom.png']) {
      expect(hw(file), 'halloween/' + file + ' is byte-identical to the default').not.toBe(
        spriteBytes('public/tiles', file),
      );
    }
  });
});

/* Both entry points reach the theme (U6).
 *
 * Asserted against source, following bench-side-effects.test.ts: this is a
 * property of the module graph, and the runtime consequence is invisible in a
 * unit test because THIS file imports the theme directly. Without these, deleting
 * the import from either entry point leaves every other test in this file green
 * while the theme is absent from the running app — the same shape as a run-phase
 * signal nothing publishes.
 */
describe('the theme is reached from both entry points (U6)', () => {
  const read = (rel: string): string => readFileSync(resolve(process.cwd(), rel), 'utf8');

  /** Source with comments stripped.
   *
   * Every positional assertion below needs this. The comment explaining WHY the
   * theme import precedes `bootTheme()` contains the literal text `bootTheme()`,
   * so an index search over the raw file finds the prose before the code and
   * reports the order backwards — which is exactly what happened when these were
   * first written. Same reason legend.test.tsx strips comments before asking what
   * a stylesheet declares. */
  const readCode = (rel: string): string =>
    read(rel)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');

  it('main.tsx imports it in the production path, not a dev-only branch', () => {
    const main = readCode('src/main.tsx');
    expect(main).toContain("import './styles/theme-halloween'");
    // Not inside the `import.meta.env.DEV` block that carries the test theme:
    // the import must sit at module top level, before that branch opens.
    const importAt = main.indexOf("import './styles/theme-halloween'");
    const devAt = main.indexOf('import.meta.env.DEV');
    expect(importAt, 'the theme import must precede the dev-only branch').toBeLessThan(devAt);
  });

  it('registration happens before boot resolution', () => {
    // Resolution reads the registry, so registering after it would leave an
    // activation date, or a stored 'halloween' choice, resolving to the default
    // on the very first paint.
    const main = readCode('src/main.tsx');
    expect(main.indexOf("import './styles/theme-halloween'")).toBeLessThan(
      main.indexOf('bootTheme()'),
    );
  });

  it('the bench entry imports it too', () => {
    // The bench never imports main.tsx (bench-side-effects.test.ts pins that), so
    // registration does not arrive transitively. It is the production-mode surface
    // someone opens on a phone for the R23 check, so the theme has to be there.
    expect(readCode('src/bench/entry-app.tsx')).toContain("import '../styles/theme-halloween'");
  });
});
