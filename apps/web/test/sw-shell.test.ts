/* U7: the precache list, enforced against the theme registry.
 *
 * The list in `sw-shell.ts` is hand-maintained on purpose (KTD9): the worker is a
 * separate Rollup entry registered as a CLASSIC worker, so importing the registry
 * into it would make Rollup emit an `import` into `sw.js`, registration would fail
 * with a SyntaxError, and `main.tsx` only `console.warn`s that — offline support
 * would die silently, which is the failure R16 exists to prevent.
 *
 * So the drift is closed from the APP's side instead. This file runs in the app's
 * module graph, where the registry is populated, and asserts the two agree. That
 * is the one assertion R16 rests on: without it, adding a theme and forgetting the
 * list ships art that is never precached, and nothing says so until someone opens
 * the app offline on 31 October.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CACHE_VERSION, SHELL_URLS } from '../src/sw-shell';
import { allThemeSpriteUrls, themeList } from '../src/styles/themes';

/* Eager-glob EVERY production theme module into this suite's graph. Theme
 * registration is an import side effect, so the union can only vouch for themes
 * actually loaded — without this, a theme file nobody here imports would be
 * invisible and its sprites could be missing from the list without failing
 * anything. Same device as tiles.test.tsx, and the count is asserted below so a
 * silent zero-match cannot quietly restore the blind spot. */
const themeModules = import.meta.glob('../src/styles/theme-*.ts', { eager: true });

/** Only the tile sprites; the list also carries the shell's own documents. */
const shellTiles = SHELL_URLS.filter((url) => url.startsWith('/tiles/'));

describe('the precache list covers every registered theme (U7, R16)', () => {
  it('loaded at least one theme module, so the assertions below are not vacuous', () => {
    expect(Object.keys(themeModules).length).toBeGreaterThanOrEqual(1);
    // The dev-only theme reuses the default's sprite URLs, so it adds nothing to
    // the union; Halloween is the one that must actually be listed.
    expect(themeList().map((t) => t.id)).toContain('halloween');
  });

  it('every sprite of every registered theme is in the list', () => {
    // THE guard. Add a theme, forget the list, and this reddens naming the file.
    for (const url of allThemeSpriteUrls()) {
      expect(shellTiles, `${url} is registered but never precached`).toContain(url);
    }
  });

  it('lists no tile the registry does not carry', () => {
    // The other direction, and it has a real failure mode of its own: a path left
    // behind after art is renamed 404s, and `cache.addAll` is atomic — one bad
    // entry discards the WHOLE update, leaving every client on the old worker and
    // the old cache with nothing logged anywhere.
    const union = allThemeSpriteUrls();
    for (const url of shellTiles) {
      expect(union, `${url} is precached but no registered theme declares it`).toContain(url);
    }
  });

  it('contains no duplicates, since two themes may share a sprite', () => {
    expect(SHELL_URLS.length).toBe(new Set(SHELL_URLS).size);
  });

  it('every listed tile exists on disk, because installation is atomic', () => {
    // The execution note's point, and the one the unexported fence sprites made
    // concrete: a single missing file discards the entire install.
    for (const url of shellTiles) {
      const bytes = readFileSync(resolve(process.cwd(), 'public', url.replace(/^\//, '')));
      expect([...bytes.slice(1, 4)], `${url} is not a readable PNG`).toEqual([0x50, 0x4e, 0x47]);
    }
  });

  it('still carries the shell documents, not only tiles', () => {
    for (const url of ['/', '/index.html', '/manifest.webmanifest', '/icon.svg']) {
      expect(SHELL_URLS).toContain(url);
    }
  });
});

describe('the cache version moves with the list (U7, KTD9)', () => {
  it('is past the v4 that shipped before the Halloween art', () => {
    // Without a bump an installed client keeps serving its existing cache and
    // never fetches the new art, so it is offline on 31 October with sprites it
    // was never given. The name is the only thing that invalidates.
    expect(CACHE_VERSION).not.toBe('v4');
    expect(CACHE_VERSION).toMatch(/^v\d+$/);
    expect(Number(CACHE_VERSION.slice(1))).toBeGreaterThan(4);
  });
});

describe('the worker stays a classic worker (U7, KTD9)', () => {
  const read = (rel: string): string => readFileSync(resolve(process.cwd(), rel), 'utf8');

  it('sw-shell.ts imports nothing at all', () => {
    // The whole reason the list is a literal rather than derived. An import here
    // becomes an `import` in the emitted sw.js, registration throws a SyntaxError,
    // and main.tsx only warns — R16 dies with no error surfaced to anyone.
    const src = read('src/sw-shell.ts').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(src).not.toMatch(/^\s*import\s/m);
    expect(src).not.toMatch(/\brequire\s*\(/);
  });

  it('the worker imports only dependency-free modules', () => {
    const src = read('src/sw.ts').replace(/\/\*[\s\S]*?\*\//g, '');
    const imports = [...src.matchAll(/^\s*import\s[^;]*?from\s+'([^']+)'/gm)].map((m) => m[1]!);
    expect(imports.length).toBeGreaterThan(0);
    for (const spec of imports) {
      expect(spec, 'the worker may only import local literal modules').toMatch(/^\.\//);
      const dep = read(`src/${spec.replace('./', '')}.ts`).replace(/\/\*[\s\S]*?\*\//g, '');
      expect(dep, `${spec} must import nothing`).not.toMatch(/^\s*import\s/m);
    }
  });
});
