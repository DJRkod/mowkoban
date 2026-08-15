/* U7 tile art system tests: written before implementation (red-first). */
import { describe, expect, it } from 'vitest';
import { render } from '@solidjs/testing-library';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { vi } from 'vitest';
import { preloadTileArt, TILE_SPRITE_URLS, TILE_STATES, tileClass } from '../src/styles/tiles';
import { allThemeSpriteUrls, themeCssBlocks } from '../src/styles/themes';

// vitest runs with the package root (apps/web) as cwd
const css = readFileSync(resolve(process.cwd(), 'src/styles/tiles.css'), 'utf8');

describe('placeholder tile classes', () => {
  it('covers all four tile states', () => {
    expect([...TILE_STATES].sort()).toEqual(['grass', 'mowed', 'rock', 'tallgrass']);
  });

  it('applies a base class and a state class to a rendered tile', () => {
    for (const state of TILE_STATES) {
      const { container } = render(() => <div class={tileClass(state)} />);
      const div = container.querySelector('div');
      expect(div?.classList.contains('tile')).toBe(true);
      expect(div?.classList.contains(`tile--${state}`)).toBe(true);
    }
  });

  it('defines a CSS rule for every state in tiles.css', () => {
    for (const state of TILE_STATES) {
      expect(css).toContain(`.tile--${state}`);
    }
  });

  it('gives every state its own sprite, scaled as pixel art', () => {
    for (const state of TILE_STATES) {
      const rule = css.split(`.tile--${state} `)[1]?.split('}')[0] ?? '';
      expect(rule, `${state} should carry a sprite`).toMatch(/url\('\/tiles\//);
    }
    // Chunky scaling: the base tile rule must opt out of smoothing.
    const base = css.split(/\.tile\s*\{/)[1]?.split('}')[0] ?? '';
    expect(base).toContain('image-rendering: pixelated');
  });

  it('preloads every sprite the CSS references, exactly once', () => {
    // Regression (timer-before-art bug): background-images only fetch when an
    // element first renders, which is AFTER Start stamps the clock — the
    // Ready screen must warm every sprite beforehand.
    const created: string[] = [];
    vi.stubGlobal(
      'Image',
      class {
        set src(url: string) {
          created.push(url);
        }
      },
    );
    preloadTileArt();
    preloadTileArt(); // idempotent — no double fetch
    vi.unstubAllGlobals();
    expect(created).toEqual([...TILE_SPRITE_URLS]);
    // Every url('/tiles/...') in the CSS files is covered by the preload list.
    const boardCss = readFileSync(resolve(process.cwd(), 'src/board/board.css'), 'utf8');
    const referenced = new Set(
      [...(css + boardCss).matchAll(/url\('(\/tiles\/[^']+)'\)/g)].map((m) => m[1]!),
    );
    for (const url of referenced) {
      expect(TILE_SPRITE_URLS, `missing preload for ${url}`).toContain(url);
    }
  });

  it('preloads an explicit URL list exactly once, deduplicated', async () => {
    // Fresh module: the shared once-flag from the test above must not leak in.
    vi.resetModules();
    const fresh = await import('../src/styles/tiles');
    const created: string[] = [];
    vi.stubGlobal(
      'Image',
      class {
        set src(url: string) {
          created.push(url);
        }
      },
    );
    fresh.preloadTileArt(['/tiles/a.png', '/tiles/b.png', '/tiles/a.png']);
    fresh.preloadTileArt(['/tiles/c.png']); // once-flag: no second fetch pass
    vi.unstubAllGlobals();
    expect(created).toEqual(['/tiles/a.png', '/tiles/b.png']);
  });

  it('registers PH before any preload can run (union non-empty at import time)', () => {
    // Ordering pin: importing themes.ts must have registered PH already, so a
    // Ready-screen preloadAllThemeArt() always has at least the 16 PH sprites.
    expect(allThemeSpriteUrls().length).toBeGreaterThanOrEqual(16);
    for (const url of TILE_SPRITE_URLS) {
      expect(allThemeSpriteUrls()).toContain(url);
    }
  });

  it('covers every CSS-referenced sprite with the registry union manifest', () => {
    // Union completeness: every url('/tiles/…') in tiles.css + board.css AND
    // in any registered theme's contributed css must be in the preload union.
    const boardCss = readFileSync(resolve(process.cwd(), 'src/board/board.css'), 'utf8');
    const allCss = css + boardCss + themeCssBlocks().join('\n');
    const referenced = new Set(
      [...allCss.matchAll(/url\('(\/tiles\/[^']+)'\)/g)].map((m) => m[1]!),
    );
    const union = allThemeSpriteUrls();
    for (const url of referenced) {
      expect(union, `missing union preload for ${url}`).toContain(url);
    }
  });

  it('exposes the variant class for multi-sprite states', () => {
    expect(tileClass('mowed', 3)).toBe('tile tile--mowed tile--mowed-3');
    expect(tileClass('mowed', 1)).toBe('tile tile--mowed'); // variant 1 is the base art
    expect(css).toContain('.tile--mowed-4');
    expect(css).toContain('.tile--rock-2');
  });
});
