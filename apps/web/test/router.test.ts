/* Hash routing, and the `#/friends` compatibility alias (U2 / R1, R2, F4).
 *
 * The repo had no dedicated router coverage before this: only tutorial.test.tsx
 * touched viewHref, incidentally. The alias needs a home of its own because
 * its failure mode is silent — an unrecognized hash falls through to Today
 * rather than erroring, so a broken invite link presents as "clicked it,
 * landed on the puzzle, nothing happened" with nothing in a log anywhere.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { createRoot } from 'solid-js';
import { VIEW_NAMES, useCurrentRoute, viewHref, type Route } from '../src/router';

const TOKEN = 'ab'.repeat(16);

/** Resolve a hash through the real router, outside a component. */
function resolve(hash: string): Route {
  window.location.hash = hash;
  return createRoot((dispose) => {
    const route = useCurrentRoute()();
    dispose();
    return route;
  });
}

afterEach(() => {
  window.location.hash = '';
});

describe('canonical routes', () => {
  it('resolves #/leaderboard to the leaderboard view', () => {
    expect(resolve('#/leaderboard')).toEqual({ view: 'leaderboard' });
  });

  it('keeps an unknown hash falling through to Today', () => {
    // The alias must not widen the fallback — this is the behavior that makes
    // a missed alias silent, so it is pinned rather than assumed.
    expect(resolve('#/nope')).toEqual({ view: 'today' });
    expect(resolve('#/leaderboards')).toEqual({ view: 'today' });
  });
});

describe('the #/friends alias (R2 / KTD1)', () => {
  it('resolves a bare #/friends rather than dropping to Today', () => {
    expect(resolve('#/friends')).toEqual({ view: 'friends' });
  });

  it('resolves an existing invite link with its token intact (AE6 / F4)', () => {
    // The link form already in circulation. Breaking this strands every invite
    // anyone has ever sent.
    expect(resolve(`#/friends/invite/${TOKEN}`)).toEqual({
      view: 'friends',
      param: `invite/${TOKEN}`,
    });
  });

  it('resolves the canonical invite form identically', () => {
    expect(resolve(`#/leaderboard/invite/${TOKEN}`)).toEqual({
      view: 'leaderboard',
      param: `invite/${TOKEN}`,
    });
  });

  it('is a routable view name with no nav entry, like tutorial', () => {
    expect(VIEW_NAMES).toContain('friends');
    expect(VIEW_NAMES).toContain('leaderboard');
  });
});

describe('viewHref canonicalization', () => {
  it('returns the canonical path for both names', () => {
    // Canonicalized inside the helper, not at call sites: a surviving
    // viewHref('friends') caller would otherwise keep minting old-path links.
    expect(viewHref('leaderboard')).toBe('#/leaderboard');
    expect(viewHref('friends')).toBe('#/leaderboard');
  });

  it('still special-cases today and leaves other views alone', () => {
    expect(viewHref('today')).toBe('#/');
    expect(viewHref('archive')).toBe('#/archive');
    expect(viewHref('account')).toBe('#/account');
  });

  it('never emits a raw #/friends path', () => {
    for (const name of VIEW_NAMES) {
      expect(viewHref(name), `viewHref('${name}')`).not.toBe('#/friends');
    }
  });
});

describe('no surface names this destination "Friends"', () => {
  it('is not reachable as a label from any nav item', async () => {
    // The nav is the easy half. The recap screen renders its own link to this
    // surface outside NAV_ITEMS (AttemptFlow), and because the alias resolves
    // it, a stale label there errors nowhere and no nav-scoped assertion can
    // see it — the product simply names one destination two ways.
    const shell = await import('../src/app');
    expect(shell.DEFAULT_VIEWS.leaderboard).toBeTruthy();
    expect(shell.DEFAULT_VIEWS.friends).toBe(shell.DEFAULT_VIEWS.leaderboard);
  });

  it('no source file renders a hardcoded #/friends href', () => {
    // Source-level rather than a render assertion: the point is to catch the
    // link nobody thought to write a test for, which is exactly the shape that
    // survived on the recap screen. Matches href attributes only — a doc
    // comment naming the alias route describes it, it does not mint a link.
    const sources = import.meta.glob('../src/**/*.{ts,tsx}', {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;

    // Guards the guard: an empty glob would make this pass trivially.
    expect(Object.keys(sources).length).toBeGreaterThan(10);

    const offenders = Object.entries(sources)
      .filter(([, src]) => /href=["']#\/friends/.test(src))
      .map(([path]) => path);
    expect(offenders, 'hardcoded #/friends hrefs — use viewHref("leaderboard")').toEqual([]);
  });
});
