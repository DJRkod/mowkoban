/* The hidden-optimal invariant, view half.
 *
 * Companion to services/api/test/hidden-optimal.test.ts. That one sweeps API
 * response bodies; this one sweeps rendered views, because R5 is one property
 * across both and half a guard is what let the original bug through.
 *
 * WHY NOT A CONTAINER ASSERTION INSIDE EACH VIEW'S OWN SUITE. That is exactly
 * the shape of apps/web/test/attempt.test.tsx's hidden-par test: correct,
 * scoped to the attempt flow's own container, and structurally unable to see
 * FriendsView — which is where the optimal was being published. A per-view
 * assertion cannot catch the view nobody thought to write one for.
 *
 * WHY THE CORPUS COMES FROM VIEW_NAMES. Same reason the API half reads the
 * router: a hand-written list only covers what someone remembered. Every view
 * the app can route to must be classified here as MOUNTED or EXEMPT-with-a-
 * reason, so adding one fails this suite until somebody decides which it is.
 *
 * WHY EACH MOUNTED VIEW DECLARES A `ready` MARKER. The first version of this
 * file waited only for the container to be non-empty, which a "Loading…"
 * placeholder satisfies immediately — so it asserted against a spinner and
 * passed with BOTH gates reverted. Waiting for the view's own loaded marker is
 * what makes the sweep capable of failing at all.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup } from '@solidjs/testing-library';
import type { Component } from 'solid-js';
import { VIEW_NAMES, type ViewName } from '../src/router';
import { ArchiveView } from '../src/archive/ArchiveView';
import { FriendsView } from '../src/friends/FriendsView';
import { TodayView } from '../src/attempt/TodayView';

/** The date under test. The viewing identity holds NO result for it. */
const D = '2026-08-14';

/**
 * Distinctive three-digit values, same reasoning as the API half: the sweep
 * asserts on serialized DOM, and a small optimal collides with incidental
 * digits (dates, streaks, times) — which makes the guard fail for the wrong
 * reason, and the natural repair is to weaken it.
 */
const OPTIMAL = 137;
const MOVES = 139;

/**
 * Views that can render a date's board result, so they must be swept. `ready`
 * is the testid proving the view finished loading — see the header note.
 */
const MOUNTED: Partial<Record<ViewName, { view: Component; ready: string }>> = {
  today: { view: TodayView, ready: 'view-today' },
  archive: { view: ArchiveView, ready: 'view-archive' },
  friends: { view: FriendsView, ready: 'friend-item' },
};

/**
 * Views excluded from the sweep, with the reason. A view here is a decision,
 * not an omission — that is the point of forcing classification.
 */
const EXEMPT: Partial<Record<ViewName, string>> = {
  tutorial:
    'the tutorial board belongs to no date and carries no result to spoil, so ' +
    'CONCEPTS.md permits it to show its optimal freely',
  stats: "aggregates over the viewer's OWN games; never a specific date's optimal",
  account: 'identity and settings; renders no board data',
  about: 'static copy',
  privacy: 'static copy',
};

/**
 * Every network call answers as "this identity has played nothing". The
 * friends payload carries a friend who HAS played with the board fields
 * withheld — the exact configuration that produced the production bug.
 */
function stubEmptyIdentity() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const json = (body: unknown, status = 200) =>
        ({
          ok: status >= 200 && status < 300,
          status,
          json: async () => body,
        }) as unknown as Response;

      if (url.endsWith('/me')) return json({ signedIn: true, user: { displayName: 'Mo' } });
      if (url.includes('/result?')) return json({ code: 'not-found', retryable: false }, 404);
      if (url.endsWith('/results')) return json([]);
      if (url.includes('/solution')) return json({ code: 'not-found', retryable: false }, 404);
      if (url.includes('/streak')) return json({ streak: 0 });
      if (url.includes('/friends/today')) {
        return json({
          date: D,
          viewerPlayed: false,
          friends: [{ friendId: 'sub-a', displayName: 'Alice', streak: 3, result: null }],
        });
      }
      if (url.endsWith('/friends/invite')) return json({ token: 'ab'.repeat(16) });
      if (url.includes('/puzzles/')) return json({ code: 'not-found' }, 404);
      return json({}, 404);
    }),
  );
}

/** Serialized DOM, not textContent: catches a value in an attribute or title. */
function serialized(container: HTMLElement): string {
  return container.innerHTML;
}

beforeEach(() => {
  stubEmptyIdentity();
  window.location.hash = '#/';
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = '';
});

describe('hidden-optimal (views): corpus completeness', () => {
  it('every routable view is classified as mounted or exempt', () => {
    const classified = new Set<string>([...Object.keys(MOUNTED), ...Object.keys(EXEMPT)]);
    const unclassified = VIEW_NAMES.filter((v) => !classified.has(v));
    expect(
      unclassified,
      'New view(s) in VIEW_NAMES with no hidden-optimal classification. Add each ' +
        'to MOUNTED (if it can render a date optimal) or to EXEMPT with a reason.',
    ).toEqual([]);
  });

  it('no view is exempt without a stated reason', () => {
    for (const [view, reason] of Object.entries(EXEMPT)) {
      expect(reason.trim().length, `${view} has an empty exemption reason`).toBeGreaterThan(0);
    }
  });

  it('classification does not drift from the router', () => {
    const routable = new Set<string>(VIEW_NAMES);
    const stale = [...Object.keys(MOUNTED), ...Object.keys(EXEMPT)].filter((v) => !routable.has(v));
    expect(stale, 'classified views that are no longer routable').toEqual([]);
  });
});

describe('hidden-optimal (views): no view reveals an optimal pre-result', () => {
  for (const [name, entry] of Object.entries(MOUNTED)) {
    const View = entry.view;
    it(`${name} shows no optimal to an identity with no result`, async () => {
      const r = render(() => <View />);
      // Wait for the view's OWN loaded marker. Asserting before this is how a
      // sweep like this goes vacuous — a spinner contains no optimal either.
      expect(await r.findByTestId(entry.ready), `${name} never loaded`).toBeTruthy();

      const dom = serialized(r.container);
      expect(dom, `${name} rendered D's optimal count`).not.toContain(String(OPTIMAL));
      expect(dom, `${name} rendered a move count for an unplayed board`).not.toContain(
        String(MOVES),
      );
      // The friends surface labels the optimal "best", not "optimal" — an
      // /optimal/i check alone would have missed the original bug entirely.
      expect(dom).not.toMatch(/\boptimal\b/i);
      expect(dom).not.toMatch(/\bbest\b/i);
    });
  }
});
