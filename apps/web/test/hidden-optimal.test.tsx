/* The hidden-optimal invariant, view half.
 *
 * Companion to services/api/test/hidden-optimal.test.ts. That one sweeps API
 * response bodies; this one sweeps rendered views, because R5 is one property
 * across both and half a guard is what let the original bug through.
 *
 * WHY NOT A CONTAINER ASSERTION INSIDE EACH VIEW'S OWN SUITE. That is exactly
 * the shape of apps/web/test/attempt.test.tsx's hidden-par test: correct,
 * scoped to the attempt flow's own container, and structurally unable to see
 * LeaderboardView — which is where the optimal was being published. A per-view
 * assertion cannot catch the view nobody thought to write one for.
 *
 * WHY THE CORPUS COMES FROM THE SHELL'S OWN REGISTRY. A hand-written list only
 * covers what someone remembered. `DEFAULT_VIEWS` in app.tsx is the map the
 * shell actually mounts and is exhaustive by type over ViewName, so this file
 * reads components from there rather than re-associating names to components
 * by hand. Classifying a view is a decision recorded here; which component a
 * name resolves to is not this file's to restate. 2026-08-20-002 points two
 * names at one component — exactly when a hand table drifts unnoticed.
 *
 * TWO EARLIER VERSIONS OF THIS FILE COULD NOT FAIL, IN DIFFERENT WAYS.
 *   1. It waited only for a non-empty container, which "Loading…" satisfies,
 *      so it asserted against a spinner.
 *   2. Its fixture returned `result: null`, so the payload held no optimal to
 *      leak — deleting the client gate left it green anyway.
 * The second matters most: this half guards the CLIENT, so its fixture must
 * carry board fields the client is responsible for suppressing. Hence the
 * deliberately un-gated payload below, and the positive control.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup } from '@solidjs/testing-library';
import { VIEW_NAMES, type ViewName } from '../src/router';
import { DEFAULT_VIEWS } from '../src/app';

/** The date under test. The viewing identity holds NO result for it. */
const D = '2026-08-14';

/**
 * Distinctive three-digit values: the sweep asserts on serialized DOM, and a
 * small optimal collides with incidental digits (dates, streaks, times), which
 * makes the guard fail for the wrong reason — and the natural repair to a
 * wrong-reason failure is to weaken the guard.
 */
const OPTIMAL = 137;
const MOVES = 139;
const TIME_MS = 443_000;

/**
 * Views swept by this file, with the testid proving the view finished loading.
 * A static wrapper testid is NOT a valid marker — each is asserted absent on
 * first synchronous render below.
 */
const MOUNTED: Partial<Record<ViewName, { ready: string }>> = {
  leaderboard: { ready: 'friend-item' },
  // The alias resolves to the same component, but it is swept in its own
  // right: a future change could point the two names at different components,
  // and a guard that assumes they are identical would not notice.
  friends: { ready: 'friend-item' },
};

/**
 * Views excluded from the sweep, with the reason. An exemption is a decision,
 * not an omission — that is the point of forcing classification.
 */
const EXEMPT: Partial<Record<ViewName, string>> = {
  today:
    "renders AttemptFlow, which shows only the VIEWER'S OWN attempt — it never " +
    "receives another identity's board data, and its pre-result optimal-hiding " +
    'is covered by attempt.test.tsx "hidden par before the result". Mounting it ' +
    'here against a stub that 404s /result and /puzzles would assert on an error ' +
    'state and prove nothing.',
  archive:
    'same as today — the day view mounts that same AttemptFlow over the viewer\'s ' +
    'own result, and the list view renders dates, not board fields.',
  tutorial:
    'the tutorial board belongs to no date and carries no result to spoil, so ' +
    'CONCEPTS.md permits it to show its optimal freely',
  stats: "aggregates over the viewer's OWN games; never a specific date's optimal",
  account: 'identity and settings; renders no board data',
  about: 'static copy',
  privacy: 'static copy',
};

/**
 * The friends payload is deliberately UN-GATED when `viewerPlayed` is false:
 * that combination is what a pre-fix server sent, and the API half proves the
 * current server never sends it. Here it makes the client's own suppression
 * the only thing between the fixture and the DOM.
 */
function stubFriends(viewerPlayed: boolean) {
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
      if (url.endsWith('/friends/invite')) return json({ token: 'ab'.repeat(16) });
      if (url.includes('/leaderboard')) {
        return json({
          date: D,
          viewerPlayed,
          entries: [
            {
              friendId: 'sub-a',
              displayName: 'Alice',
              you: false,
              result: { moves: MOVES, optimalMoves: OPTIMAL, timeMs: TIME_MS },
            },
          ],
        });
      }
      return json({}, 404);
    }),
  );
}

/** Serialized DOM, not textContent: catches a value in an attribute or title. */
function serialized(container: HTMLElement): string {
  return container.innerHTML;
}

beforeEach(() => {
  window.location.hash = '#/';
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = '';
});

describe('hidden-optimal (views): corpus completeness', () => {
  it('every routable view is classified as swept or exempt', () => {
    const classified = new Set<string>([...Object.keys(MOUNTED), ...Object.keys(EXEMPT)]);
    const unclassified = VIEW_NAMES.filter((v) => !classified.has(v));
    expect(
      unclassified,
      'New view(s) in VIEW_NAMES with no hidden-optimal classification. Add each to ' +
        "MOUNTED (if it can render another identity's board data) or to EXEMPT with a reason.",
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

  it('every swept view resolves through the shell registry', () => {
    for (const name of Object.keys(MOUNTED) as ViewName[]) {
      expect(DEFAULT_VIEWS[name], `${name} has no component in DEFAULT_VIEWS`).toBeTruthy();
    }
  });
});

describe('hidden-optimal (views): no view reveals an optimal pre-result', () => {
  for (const [name, entry] of Object.entries(MOUNTED)) {
    const View = DEFAULT_VIEWS[name as ViewName]!;

    it(`${name}'s ready marker is genuinely post-load`, () => {
      // Guards the guard: a static wrapper testid resolves on first render, so
      // the sweep below would assert against an unsettled DOM.
      stubFriends(false);
      const r = render(() => <View />);
      expect(
        r.queryByTestId(entry.ready),
        `${entry.ready} is present on first synchronous render — it is a wrapper, not a ` +
          'loaded-state marker, so the sweep would assert against a spinner',
      ).toBeNull();
    });

    it(`${name} suppresses board fields when the viewer has not played`, async () => {
      stubFriends(false);
      const r = render(() => <View />);
      expect(await r.findByTestId(entry.ready), `${name} never loaded`).toBeTruthy();

      const dom = serialized(r.container);
      expect(dom, `${name} rendered D's optimal count`).not.toContain(String(OPTIMAL));
      expect(dom, `${name} rendered a move count for an unplayed board`).not.toContain(
        String(MOVES),
      );
      expect(dom, `${name} rendered a time for an unplayed board`).not.toContain(String(TIME_MS));
      // The friends surface labels the optimal "best", not "optimal" — an
      // /optimal/i check alone would have missed the original bug entirely.
      expect(dom).not.toMatch(/\boptimal\b/i);
      expect(dom).not.toMatch(/\bbest\b/i);
    });

    it(`${name} DOES render them once the viewer has played (positive control)`, async () => {
      // Without this, a fixture that stops carrying an optimal makes the test
      // above unfalsifiable and nothing notices.
      stubFriends(true);
      const r = render(() => <View />);
      expect(await r.findByTestId(entry.ready)).toBeTruthy();

      const dom = serialized(r.container);
      expect(dom, `${name} withheld the optimal from an identity that HAS played`).toContain(
        String(OPTIMAL),
      );
      expect(dom).toContain(String(MOVES));
    });
  }
});
