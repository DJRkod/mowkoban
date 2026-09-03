/* U1: the bench is a second build target that cannot collide with the live one.
 *
 * These assert the target resolution and the two bench documents. The
 * assertions that need a real artifact -- that no generator code reaches the
 * bench bundle, that no bench module reaches the live bundle -- belong to the
 * bundle guard (U9) and the bench e2e harness (U10), which have builds to
 * inspect.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BENCH_MODE, buildTargetFor, isBenchMode } from '../build-modes';

const read = (rel: string): string => readFileSync(resolve(process.cwd(), rel), 'utf8');

describe('build target resolution', () => {
  it('sends the bench to its own directory under the /test base', () => {
    const bench = buildTargetFor(BENCH_MODE);
    expect(bench.base).toBe('/test/');
    expect(bench.outDir).toBe('dist-bench');
  });

  it('leaves the live target at the site root', () => {
    const live = buildTargetFor('production');
    expect(live.base).toBe('/');
    expect(live.outDir).toBe('dist');
  });

  it('gives the two targets different output directories', () => {
    // The whole point of R15: neither build can overwrite the other's files.
    expect(buildTargetFor(BENCH_MODE).outDir).not.toBe(buildTargetFor('production').outDir);
  });

  it('builds both bench documents and no service worker', () => {
    const input = buildTargetFor(BENCH_MODE).input;
    expect(Object.keys(input).sort()).toEqual(['app', 'bench']);
    // A bench service-worker entry would be the first step toward the bench
    // registering one, which R9 forbids.
    expect(Object.values(input).some((entry) => entry.includes('sw'))).toBe(false);
  });

  it('still builds the live app and its service worker', () => {
    const input = buildTargetFor('production').input;
    expect(input['main']).toBe('index.html');
    expect(input['sw']).toBe('src/sw.ts');
  });

  it('treats every mode except bench as the live target', () => {
    for (const mode of ['production', 'development', 'test', 'benchmark', '']) {
      expect(isBenchMode(mode)).toBe(false);
      expect(buildTargetFor(mode).outDir).toBe('dist');
    }
    expect(isBenchMode(BENCH_MODE)).toBe(true);
  });
});

describe('bench documents', () => {
  /* R4: the bench must stay out of search results. There is no robots.txt in
   * this repo, so the meta tag is the whole mechanism -- the same one the
   * owner-stats page uses (services/api/src/counters/routes.ts). */
  for (const doc of ['bench.html', 'app.html']) {
    it(`${doc} asks not to be indexed`, () => {
      expect(read(doc)).toMatch(/<meta\s+name="robots"\s+content="noindex"/);
    });
  }

  it('gives the framed app the same viewport declaration as the live shell', () => {
    // The frame's dimensions are what the app's media queries and dynamic
    // viewport units resolve against (R5). A missing or different viewport
    // meta would make the presets show something a real device would not.
    const live = read('index.html');
    const framed = read('app.html');
    const viewport = /<meta name="viewport" content="([^"]+)"/;
    expect(framed.match(viewport)?.[1]).toBe(live.match(viewport)?.[1]);
  });

  it('does not register the live PWA manifest on the bench', () => {
    expect(read('app.html')).not.toContain('manifest.webmanifest');
    expect(read('bench.html')).not.toContain('manifest.webmanifest');
  });
});
