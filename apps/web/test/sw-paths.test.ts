/* U7: the live service worker declines everything under /test.
 *
 * The worker registers at the site root, so it controls every path on this
 * origin for anyone who has ever loaded mowkoban.com -- including the bench.
 * Its navigation strategy is network-first with a fall back to the cached live
 * shell, so one network hiccup at the bench URL would serve the Owner the LIVE
 * app while they believed they were looking at an unreleased build. A bench
 * that can quietly show the wrong build returns confident wrong answers, which
 * is worse than having no bench at all.
 *
 * The predicate lives in its own module so it can be tested without
 * instantiating a worker.
 */
import { describe, expect, it } from 'vitest';
import { isBenchPath } from '../src/sw-paths';

describe('paths the worker declines', () => {
  it('declines the bench root, with and without a trailing slash', () => {
    expect(isBenchPath('/test')).toBe(true);
    expect(isBenchPath('/test/')).toBe(true);
  });

  it('declines everything the bench serves', () => {
    expect(isBenchPath('/test/app.html')).toBe(true);
    expect(isBenchPath('/test/assets/bench-abc123.js')).toBe(true);
    expect(isBenchPath('/test/assets/app-def456.css')).toBe(true);
  });

  it('matches the path segment, not the prefix string', () => {
    // The whole class of bug this guards against: a startsWith('/test') would
    // capture live paths that merely begin with those letters, and the worker
    // would stop caching them for no reason.
    expect(isBenchPath('/testing-page')).toBe(false);
    expect(isBenchPath('/tests')).toBe(false);
    expect(isBenchPath('/test-drive')).toBe(false);
    expect(isBenchPath('/testimonials/2026')).toBe(false);
  });

  it('leaves the live app alone', () => {
    for (const path of ['/', '/index.html', '/sw.js', '/manifest.webmanifest', '/icon.svg']) {
      expect(isBenchPath(path)).toBe(false);
    }
    expect(isBenchPath('/puzzles/2026-09-01.json')).toBe(false);
    expect(isBenchPath('/api/v1/result')).toBe(false);
    expect(isBenchPath('/tiles/grass1.png')).toBe(false);
  });

  it('does not treat a nested /test as the bench', () => {
    // Only the top-level prefix is the bench; a /test deeper in a path is an
    // ordinary live URL.
    expect(isBenchPath('/puzzles/test/x.json')).toBe(false);
    expect(isBenchPath('/tiles/test.png')).toBe(false);
  });
});
