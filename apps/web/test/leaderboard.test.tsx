/* U15 friends view tests: written before implementation (red-first).
 * fetch is stubbed; the hash drives the route (list vs. invite landing). */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@solidjs/testing-library';
import type {
  LeaderboardEntry,
  LeaderboardResponse,
  MeResponse,
  ResultListEntry,
  RouteUploadRequest,
} from '@mowkoban/api-contract';
import { LeaderboardView } from '../src/leaderboard/LeaderboardView';
import { clearJudgedRoutes } from '../src/attempt/routeRecovery';
import { LeaderboardRow } from '../src/leaderboard/LeaderboardRow';

type FetchCall = { url: string; init?: RequestInit };

const TOKEN = 'ab'.repeat(16);

let fetchCalls: FetchCall[];
let meResponse: MeResponse;
let boardResponse: LeaderboardResponse;
let inviteInfoStatus: number;
/** GET /results, the own-route presence list (U5). */
let listEntries: ResultListEntry[];
/** When set, GET /results rejects — as it does for real, by design. */
let failResults: boolean;
/** Bodies of the fire-and-forget POST /routes offers (U5). */
let routeUploads: RouteUploadRequest[];

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function stubFetch() {
  fetchCalls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      fetchCalls.push({ url, ...(init ? { init } : {}) });
      if (url.endsWith('/me')) return jsonResponse(meResponse);
      /* U5 own-route recovery: the Leaderboard is the second surface that knows
         the player is signed in, so it makes the same offer the Archive does —
         reading the presence list itself, having no other use for it. */
      if (url.endsWith('/routes')) {
        const body = JSON.parse(String(init?.body)) as RouteUploadRequest;
        routeUploads.push(body);
        return jsonResponse({ attached: body.routes.length });
      }
      if (url.includes('/results')) {
        if (failResults) throw new TypeError('network down');
        return jsonResponse(listEntries);
      }
      if (url.endsWith('/friends/invite')) return jsonResponse({ token: TOKEN });
      if (url.endsWith('/friends/invite/regenerate')) {
        return jsonResponse({ token: 'cd'.repeat(16) });
      }
      if (url.includes('/friends/invite-info')) {
        if (inviteInfoStatus !== 200) {
          return jsonResponse(
            { code: 'not-found', message: 'invite not found', retryable: false },
            inviteInfoStatus,
          );
        }
        return jsonResponse({ displayName: 'Alice' });
      }
      if (url.includes('/leaderboard')) return jsonResponse(boardResponse);
      if (url.endsWith('/friends/confirm')) {
        return jsonResponse({ friend: { friendId: 'sub-a', displayName: 'Alice' } });
      }
      if (url.endsWith('/friends/remove')) return jsonResponse({ removed: true });
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
}

beforeEach(() => {
  stubFetch();
  // Own-route recovery reads storage on mount, so a route left behind by one
  // case must not become the next one's offer. The judged-offers set is module
  // state rather than storage, so clearing storage alone would not reach it.
  localStorage.clear();
  clearJudgedRoutes();
  window.location.hash = '#/friends';
  meResponse = { signedIn: true, user: { displayName: 'Mo Ward' } };
  boardResponse = { date: '2026-08-14', viewerPlayed: true, entries: [] };
  inviteInfoStatus = 200;
  listEntries = [];
  failResults = false;
  routeUploads = [];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = '';
});

function calls(suffix: string): FetchCall[] {
  return fetchCalls.filter((c) => c.url.includes(suffix));
}

describe('LeaderboardView signed out', () => {
  it('prompts sign-in with a link to the account view', async () => {
    meResponse = { signedIn: false };
    const { findByText, container } = render(() => <LeaderboardView />);
    await findByText(/sign in/i);
    const link = container.querySelector('a[href="#/account"]');
    expect(link).toBeTruthy();
    // The URL the view ACTUALLY calls. This asserted '/friends/today' after
    // the rename, so it was permanently empty and passed regardless of what
    // the component did.
    expect(calls('/leaderboard')).toHaveLength(0);
  });
});

describe('LeaderboardView zero-friends state', () => {
  it('renders the invite link with a copy button and explainer as primary content, never an empty list', async () => {
    const { findByTestId, queryAllByTestId, getByRole } = render(() => <LeaderboardView />);
    const link = await findByTestId('invite-link');
    expect(link.textContent).toContain(TOKEN);
    // The CANONICAL path. Old `#/friends/invite/` links still resolve — that is
    // the alias's job — but minting new ones there kept refilling the
    // population the alias exists to serve, so it could never be retired.
    expect(link.textContent).toContain('#/leaderboard/invite/');
    expect(link.textContent).not.toContain('#/friends/');
    expect(getByRole('button', { name: /copy/i })).toBeTruthy();
    const explainer = await findByTestId('invite-explainer');
    expect(explainer.textContent).toMatch(/friend/i); // short explainer present
    // The explainer is the one place a player is told what confirming an
    // invite hands over, so it tracks the grant. U8 removed the current-puzzle
    // conjunct from `GET /leaderboard`, widening that grant to every date the
    // two of them have both played, and the old copy ("each other's daily
    // leaderboard. Nothing more.") understated it. Both halves are asserted:
    // the scope must be named, and the word that scoped it to one day must be
    // gone — a rewrite that added "past" while leaving "daily" in place would
    // still be telling players something false.
    expect(explainer.textContent).toMatch(/past/i);
    expect(explainer.textContent).not.toMatch(/daily/i);
    expect(queryAllByTestId('friend-item')).toHaveLength(0);
  });
});

describe('LeaderboardView populated state', () => {
  beforeEach(() => {
    boardResponse = {
      date: '2026-08-14',
      // The existing suite asserts the ungated view; U2 adds gated coverage.
      viewerPlayed: true,
      entries: [
        {
          friendId: 'sub-a',
          displayName: '<img src=x onerror="window.pwned=1">',
          you: false,
          late: false,
          result: { moves: 12, optimalMoves: 10, timeMs: 65_000 },
        },
        { friendId: 'sub-b', displayName: 'Bob', you: false, late: false, result: null },
      ],
    };
  });

  it('renders an HTML-looking display name inert (text, not markup)', async () => {
    const { findAllByTestId, container } = render(() => <LeaderboardView />);
    const items = await findAllByTestId('friend-item');
    expect(items).toHaveLength(2);
    const name = items[0]!.querySelector('[data-testid="friend-name"]')!;
    expect(name.textContent).toBe('<img src=x onerror="window.pwned=1">');
    expect(container.querySelector('img')).toBeNull();
    expect((window as unknown as Record<string, unknown>).pwned).toBeUndefined();
  });

  it('shows the played result and the unplayed marker, and no streak', async () => {
    // The streak flame assertion this test used to carry is superseded by R8,
    // not lost: a leaderboard ranks one day's play. Its absence is now pinned
    // below rather than merely un-asserted.
    const { findAllByTestId, container } = render(() => <LeaderboardView />);
    const items = await findAllByTestId('friend-item');
    expect(items[0]!.textContent).toContain('12');
    expect(items[0]!.textContent).toContain('10');
    expect(items[1]!.textContent).toContain('Not played yet');
    expect(container.textContent).not.toContain('🔥');
  });

  it('unfriend requires the confirm tap: no request on the first activation', async () => {
    const { findAllByTestId, findByRole } = render(() => <LeaderboardView />);
    const items = await findAllByTestId('friend-item');
    const removeBtn = items[1]!.querySelector('button')!;
    fireEvent.click(removeBtn);
    expect(calls('/friends/remove')).toHaveLength(0);

    const confirm = await findByRole('button', { name: /confirm/i });
    fireEvent.click(confirm);
    await vi.waitFor(() => expect(calls('/friends/remove')).toHaveLength(1));
    const call = calls('/friends/remove')[0]!;
    expect(call.init?.method).toBe('POST');
    expect(JSON.parse(String(call.init?.body))).toEqual({ friendId: 'sub-b' });
  });

  it('still offers the invite link and a regenerate action at the bottom', async () => {
    const { findByTestId, findByRole } = render(() => <LeaderboardView />);
    await findByTestId('invite-link');
    const regen = await findByRole('button', { name: /regenerate/i });
    fireEvent.click(regen);
    await vi.waitFor(() => expect(calls('/friends/invite/regenerate')).toHaveLength(1));
    const link = await findByTestId('invite-link');
    await vi.waitFor(() => expect(link.textContent).toContain('cd'.repeat(16)));
  });
});

describe('invite landing (#/friends/invite/<token>)', () => {
  beforeEach(() => {
    window.location.hash = `#/friends/invite/${TOKEN}`;
  });

  it('shows the inviter display name and only confirms on the explicit button press', async () => {
    const { findByText, findByRole } = render(() => <LeaderboardView />);
    await findByText('Alice');
    expect(calls('/friends/confirm')).toHaveLength(0); // never a GET side effect

    fireEvent.click(await findByRole('button', { name: /add friend/i }));
    await vi.waitFor(() => expect(calls('/friends/confirm')).toHaveLength(1));
    const call = calls('/friends/confirm')[0]!;
    expect(call.init?.method).toBe('POST');
    expect(JSON.parse(String(call.init?.body))).toEqual({ token: TOKEN });
  });

  it('states the widened grant on the screen where consent is actually given (AE8)', async () => {
    // The explainer tells the INVITER what they are handing out; this sentence
    // is what the invitee reads immediately before pressing "Add friend", so it
    // is the one that has to be true at the moment of consent. It carried the
    // same "daily leaderboard" understatement and moves with U8.
    const { findByText, container } = render(() => <LeaderboardView />);
    await findByText('Alice');
    const prompt = [...container.querySelectorAll('p')].find((p) =>
      /invited you to be friends/i.test(p.textContent ?? ''),
    )!;
    expect(prompt.textContent).toMatch(/past/i);
    expect(prompt.textContent).not.toMatch(/daily/i);
  });

  it('renders the display name as text even if it contains HTML', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        fetchCalls.push({ url, ...(init ? { init } : {}) });
        if (url.endsWith('/me')) return jsonResponse(meResponse);
        if (url.includes('/friends/invite-info')) {
          return jsonResponse({ displayName: '<b>Evil</b>' });
        }
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );
    const { findByTestId, container } = render(() => <LeaderboardView />);
    const name = await findByTestId('inviter-name');
    expect(name.textContent).toContain('<b>Evil</b>');
    expect(container.querySelector('b')).toBeNull();
  });

  it('prompts sign-in first for a signed-out visitor and never fetches invite-info', async () => {
    meResponse = { signedIn: false };
    const { findByText, container } = render(() => <LeaderboardView />);
    await findByText(/sign in/i);
    expect(container.querySelector('a[href="#/account"]')).toBeTruthy();
    expect(calls('/friends/invite-info')).toHaveLength(0);
    expect(calls('/friends/confirm')).toHaveLength(0);
  });

  it('shows a friendly error for an invalid or regenerated token', async () => {
    inviteInfoStatus = 404;
    const { findByText } = render(() => <LeaderboardView />);
    await findByText(/no longer valid|not valid|invalid/i);
    expect(calls('/friends/confirm')).toHaveLength(0);
  });
});

/* The pre-result state (U2 / R4, F1-F3, F5, AE4).
 *
 * The server withholds every board field from a viewer who has not played the
 * date (see services/api/src/friends/routes.ts). These assert the client tells
 * that apart from "your friends haven't played" — the two want different copy,
 * and `result: null` alone cannot distinguish them.
 */
describe('LeaderboardView pre-result (gated) state', () => {
  const PLAYED_FRIEND = {
    friendId: 'sub-a',
    displayName: 'Alice',
    you: false,
    // Gated, so `late` is false regardless of what Alice actually did — the
    // server withholds it with the board fields rather than telling an
    // unplayed viewer who played and when.
    late: false,
    result: null, // the server gated it; the client never sees the numbers
  };

  async function renderGated(over: Partial<LeaderboardResponse> = {}) {
    boardResponse = {
      date: '2026-08-14',
      viewerPlayed: false,
      entries: [PLAYED_FRIEND],
      ...over,
    };
    const r = render(() => <LeaderboardView />);
    await r.findByTestId('friend-item');
    return r;
  }

  it('renders the notice with the committed copy and a link to the puzzle', async () => {
    const r = await renderGated();
    const notice = await r.findByTestId('gated-notice');
    // "Current puzzle", not "Today": CONCEPTS.md retires unqualified "Today"
    // because west of Central the puzzle arrives during the previous evening,
    // and AGENTS.md makes those terms binding on user-facing wording.
    expect(notice.textContent).toContain("Results for the current puzzle unlock once you've played.");
    const link = notice.querySelector('a')!;
    expect(link.textContent).toBe('Play the current puzzle');
    expect(link.getAttribute('href')).toBe('#/');
  });

  it('announces the notice when it replaces the loading state', async () => {
    const r = await renderGated();
    expect((await r.findByTestId('gated-notice')).getAttribute('role')).toBe('status');
  });

  it('shows the friend by name, with no board fields (F1)', async () => {
    const r = await renderGated();
    const row = (await r.findByTestId('friend-item')).textContent ?? '';
    expect(row).toContain('Alice');

    // Word-bounded on purpose: textContent concatenates across elements, so a
    // bare /moves/i matches "Remove" + "Share" -> "RemoveShare". A guard that
    // fails for the wrong reason gets weakened by the next person to see it.
    expect(row).not.toMatch(/\bmoves\b/i);
    expect(row).not.toMatch(/\boptimal\b/i);
    expect(row).not.toMatch(/\bbest\b/i);
  });

  it('does NOT render the not-played-yet marker for a friend who has played', async () => {
    // The marker asserts something about the FRIEND. In the gated state we do
    // not know whether they played, so claiming they have not is a lie.
    const r = await renderGated();
    expect(r.container.textContent).not.toMatch(/not played yet/i);
  });

  it('keeps the remove control usable while gated (R3)', async () => {
    const r = await renderGated();
    fireEvent.click(r.getByRole('button', { name: /^remove$/i }));
    expect(await r.findByRole('button', { name: /confirm remove/i })).toBeTruthy();
  });

  it('suppresses the notice when there are no friends at all (AE4)', async () => {
    boardResponse = { date: '2026-08-14', viewerPlayed: false, entries: [] };
    const r = render(() => <LeaderboardView />);
    await r.findByTestId('invite-explainer');
    expect(r.queryByTestId('gated-notice')).toBeNull();
  });

  it('renders normally once the viewer has played (F2)', async () => {
    boardResponse = {
      date: '2026-08-14',
      viewerPlayed: true,
      entries: [
        {
          friendId: 'sub-a',
          displayName: 'Alice',
          you: false,
          late: false,
          result: { moves: 12, optimalMoves: 10, timeMs: 60_000 },
        },
      ],
    };
    const r = render(() => <LeaderboardView />);
    await r.findByTestId('friend-item');
    expect(r.queryByTestId('gated-notice')).toBeNull();
    expect(r.container.textContent).toContain('12 moves');
    expect(r.container.textContent).toContain('best 10');
  });

  it('shows unplayed markers, not the notice, when the viewer HAS played (F3)', async () => {
    // Out-of-window: viewerPlayed is true (it reports the viewer alone) while
    // every result is null. The friends genuinely have no result to show.
    boardResponse = {
      date: '2026-08-14',
      viewerPlayed: true,
      entries: [PLAYED_FRIEND],
    };
    const r = render(() => <LeaderboardView />);
    await r.findByTestId('friend-item');
    expect(r.queryByTestId('gated-notice')).toBeNull();
    expect(r.container.textContent).toMatch(/not played yet/i);
  });

  it('an absent viewerPlayed hides board fields and stays silent', async () => {
    // The old-API / new-web skew, and the case that decides which rollback
    // order is safe. Absence must fail CLOSED for board fields (or the leak
    // returns) and fail OPEN for the notice (or a player who just finished is
    // told they have not played). One derived signal cannot do both.
    boardResponse = {
      date: '2026-08-14',
      entries: [
        {
          friendId: 'sub-a',
          displayName: 'Alice',
          you: false,
          result: { moves: 139, optimalMoves: 137, timeMs: 44_000 },
        },
      ],
    } as unknown as LeaderboardResponse; // deliberately omits viewerPlayed
    const r = render(() => <LeaderboardView />);
    await r.findByTestId('friend-item');

    expect(r.container.innerHTML).not.toContain('137');
    expect(r.container.innerHTML).not.toContain('139');
    expect(r.queryByTestId('gated-notice')).toBeNull();
  });

  it('a failed load shows an error line, not the notice and not onboarding (F5)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/me')) return jsonResponse(meResponse);
        if (url.includes('/leaderboard')) return jsonResponse({}, 500);
        if (url.endsWith('/friends/invite')) return jsonResponse({ token: TOKEN });
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );
    const r = render(() => <LeaderboardView />);
    await r.findByRole('alert');
    // viewerPlayed never arrived, so the notice must not claim anything...
    expect(r.queryByTestId('gated-notice')).toBeNull();
    // ...and the empty list left behind must not read as "you have no friends".
    expect(r.container.textContent).not.toMatch(/no friends yet/i);
    expect(r.queryAllByTestId('friend-item')).toHaveLength(0);
  });
});

/* The leaderboard reshape (U3 / R3, R7, R8; AE1, AE4; KTD2, KTD5, KTD6, KTD14). */
describe('LeaderboardView ranking', () => {
  const ranked = (over: Partial<LeaderboardResponse> = {}): LeaderboardResponse => ({
    date: '2026-08-14',
    viewerPlayed: true,
    entries: [
      { friendId: 'sub-b', displayName: 'Bo', you: false, late: false, result: { moves: 10, optimalMoves: 9, timeMs: 30_000 } },
      { displayName: 'You', you: true, late: false, result: { moves: 12, optimalMoves: 9, timeMs: 40_000 } },
      { friendId: 'sub-c', displayName: 'Cy', you: false, late: false, result: { moves: 14, optimalMoves: 9, timeMs: 50_000 } },
      { friendId: 'sub-d', displayName: 'Di', you: false, late: false, result: null },
    ],
    ...over,
  });

  it('renders entries in the order received and marks the viewer (AE1 / R7)', async () => {
    boardResponse = ranked();
    const r = render(() => <LeaderboardView />);
    const items = await r.findAllByTestId('friend-item');
    expect(items.map((i) => i.querySelector('[data-testid="friend-name"]')!.textContent)).toEqual([
      'Bo',
      'You',
      'Cy',
      'Di',
    ]);
    const marked = items.filter((i) => i.className.includes('friends__row--you'));
    expect(marked).toHaveLength(1);
    expect(marked[0]!.textContent).toContain('You');
    // The class alone proved nothing: leaderboard.css had no `--you` rule at
    // all, so R7 rendered identically to every other row while this test was
    // green. Assert a marker that exists in the DOM regardless of styling.
    expect(marked[0]!.querySelector('[data-testid="you-marker"]')).toBeTruthy();
    expect(marked[0]!.textContent).toContain('(you)');
    for (const other of items.filter((i) => i !== marked[0])) {
      expect(other.querySelector('[data-testid="you-marker"]')).toBeNull();
    }
  });

  it('does not re-sort: a deliberately out-of-rank payload renders as sent (KTD2)', async () => {
    // The server owns ordering. A client that re-sorts would disagree with
    // another client on the tie rule, which is arbitrary and easy to
    // implement differently twice.
    boardResponse = ranked({
      entries: [
        { friendId: 'sub-c', displayName: 'Cy', you: false, late: false, result: { moves: 99, optimalMoves: 9, timeMs: 50_000 } },
        { friendId: 'sub-b', displayName: 'Bo', you: false, late: false, result: { moves: 10, optimalMoves: 9, timeMs: 30_000 } },
      ],
    });
    const r = render(() => <LeaderboardView />);
    const items = await r.findAllByTestId('friend-item');
    expect(items.map((i) => i.querySelector('[data-testid="friend-name"]')!.textContent)).toEqual([
      'Cy',
      'Bo',
    ]);
  });

  it('renders no rank numerals (KTD5)', async () => {
    // Position is the product. A numeral invites "1st of 3" screenshots that
    // read as an achievement when the pool is a handful of friends.
    boardResponse = ranked();
    const r = render(() => <LeaderboardView />);
    const items = await r.findAllByTestId('friend-item');
    for (const item of items) {
      expect(item.textContent).not.toMatch(/^\s*[1-9]\./);
      expect(item.textContent).not.toMatch(/\b(1st|2nd|3rd|4th)\b/i);
    }
  });

  it('gives the viewer no remove control, friends one each (KTD11)', async () => {
    boardResponse = ranked();
    const r = render(() => <LeaderboardView />);
    const items = await r.findAllByTestId('friend-item');
    const you = items.find((i) => i.className.includes('friends__row--you'))!;
    expect(you.querySelector('button')).toBeNull();
    for (const item of items.filter((i) => i !== you)) {
      expect(item.querySelector('button')).toBeTruthy();
    }
  });

  it('carries no streak anywhere on the surface (AE4 / R8)', async () => {
    boardResponse = ranked();
    const r = render(() => <LeaderboardView />);
    await r.findAllByTestId('friend-item');
    expect(r.container.textContent).not.toMatch(/streak/i);
    expect(r.container.textContent).not.toContain('🔥');
  });

  it('renders the invite state, not a one-row ranking, when alone (KTD6 / KTD14)', async () => {
    boardResponse = ranked({
      entries: [{ displayName: 'You', you: true, late: false, result: { moves: 12, optimalMoves: 9, timeMs: 40_000 } }],
    });
    const r = render(() => <LeaderboardView />);
    await r.findByTestId('invite-explainer');
    expect(r.queryAllByTestId('friend-item')).toHaveLength(0);
  });

  it('exposes the renamed testid and heading, and names nothing "Friends"', async () => {
    boardResponse = ranked();
    const r = render(() => <LeaderboardView />);
    await r.findAllByTestId('friend-item'); // settle before asserting on copy
    expect(r.getByTestId('view-leaderboard')).toBeTruthy();
    expect(r.container.querySelector('h2')!.textContent).toBe('Leaderboard');
  });
});

/* The row extracted into its own module (U4), with the Remove control made
 * opt-out. Nothing above this block changed: the extraction is meant to be
 * invisible to the current-day board, and these tests pin BOTH halves of that
 * — the board keeps unfriending, and a reuse site can decline it without
 * becoming a second place the social graph is edited. */
describe('LeaderboardRow reuse', () => {
  const FRIEND = {
    friendId: 'sub-a',
    displayName: 'Alice',
    you: false,
    late: false,
    result: { moves: 12, optimalMoves: 10, timeMs: 65_000 },
  };
  const VIEWER = {
    displayName: 'You',
    you: true,
    late: false,
    result: { moves: 14, optimalMoves: 10, timeMs: 70_000 },
  };

  it('keeps Remove on every friend row of the current-day board, and never on the viewer own row', async () => {
    boardResponse = {
      date: '2026-08-14',
      viewerPlayed: true,
      entries: [FRIEND, VIEWER, { ...FRIEND, friendId: 'sub-b', displayName: 'Bob' }],
    };
    const r = render(() => <LeaderboardView />);
    const items = await r.findAllByTestId('friend-item');
    const you = items.find((i) => i.className.includes('friends__row--you'))!;
    for (const item of items.filter((i) => i !== you)) {
      expect(item.querySelector('button.friends__remove')).toBeTruthy();
      expect(item.querySelector('button.friends__remove')!.textContent).toBe('Remove');
    }
    expect(you.querySelector('.friends__remove')).toBeNull();
  });

  it('renders no Remove control at all when it is suppressed, leaving the rest of the row intact', () => {
    // Not "no button for the viewer" — no button for a FRIEND either, which is
    // the only row that would otherwise carry one. A reuse site that opts out
    // must not be able to remove a friendship by any path on the row.
    const r = render(() => <LeaderboardRow entry={FRIEND} gated={false} removable={false} />);
    const item = r.getByTestId('friend-item');
    expect(item.querySelector('button')).toBeNull();
    expect(item.querySelector('.friends__remove')).toBeNull();
    expect(r.getByTestId('friend-name').textContent).toBe('Alice');
    expect(item.textContent).toContain('12 moves');
    expect(item.textContent).toContain('best 10');
    expect(r.queryByTestId('you-marker')).toBeNull();
  });

  it('still marks the viewer own row, accent and all, with the control suppressed', () => {
    const r = render(() => <LeaderboardRow entry={VIEWER} gated={false} removable={false} />);
    const item = r.getByTestId('friend-item');
    // Both halves of the marker: the class carries the accent treatment, and
    // the "(you)" span is the part a screen reader can reach. The class alone
    // once proved nothing here (leaderboard.css had no `--you` rule at all).
    expect(item.className).toContain('friends__row--you');
    expect(r.getByTestId('you-marker').textContent).toBe('(you)');
    expect(item.querySelector('button')).toBeNull();
  });
});

/* The late marker (U5 / R12, R13; AE4, AE5).
 *
 * `LeaderboardEntry.result` is null for three reasons: never played, gated,
 * and played late. The row used to turn every null into "Not played yet" for a
 * friend and into NOTHING for the viewer, so on an archive date — where late
 * is the common case — a friend who genuinely played was labelled as not
 * having played, and the viewer's own row was blank beside friends with
 * scores. These pin all four states of the three-way apart. */
describe('LeaderboardRow late marker', () => {
  /* Two factories rather than one with a `friendId: undefined` override: the
     viewer's row carries no `friendId` at all (KTD11), and under
     exactOptionalPropertyTypes an explicit undefined is not the same thing. */
  const entry = (over: Partial<LeaderboardEntry> = {}): LeaderboardEntry => ({
    friendId: 'sub-a',
    displayName: 'Alice',
    you: false,
    late: false,
    result: null,
    ...over,
  });
  const viewerEntry = (over: Partial<LeaderboardEntry> = {}): LeaderboardEntry => ({
    displayName: 'You',
    you: true,
    late: false,
    result: null,
    ...over,
  });

  it('marks a friend who played late, and never calls them unplayed (R12 / AE4)', () => {
    const r = render(() => (
      <LeaderboardRow entry={entry({ late: true })} gated={false} removable={false} />
    ));
    expect(r.getByTestId('late-marker').textContent).toBe('late');
    // The whole point: the false claim must be gone, not merely joined.
    expect(r.container.textContent).not.toMatch(/not played yet/i);
  });

  it("marks the viewer's own late row rather than leaving it blank (R13 / AE5)", () => {
    const r = render(() => (
      <LeaderboardRow entry={viewerEntry({ late: true })} gated={false} removable={false} />
    ));
    const item = r.getByTestId('friend-item');
    expect(item.className).toContain('friends__row--you');
    expect(r.getByTestId('late-marker').textContent).toBe('late');
    // Still no "Not played yet" on the viewer's own row — the suppression that
    // left the blank stays; the marker is what fills it.
    expect(item.textContent).not.toMatch(/not played yet/i);
  });

  it('renders BOTH the marker and the score when the server sends both (beta date)', () => {
    /* The one shape where `late` and `result` coexist. `displayableResult`
       withholds board fields from a late row on an official date, but an Open
       Beta date displays them — beta results are excluded from COUNTING, never
       from display — so the server deliberately sends a scored, late row.
       An earlier version checked `late` first and threw those numbers away:
       the client does not get to withhold what the server chose to send.

       Unreachable in production today (beta ended, and no surface offers a
       beta board), which is exactly why it needs a test — nothing else would
       notice the client and the contract disagreeing. */
    const r = render(() => (
      <LeaderboardRow
        entry={entry({ late: true, result: { moves: 15, optimalMoves: 10, timeMs: 60_000 } })}
        gated={false}
        removable={false}
      />
    ));
    expect(r.getByTestId('late-marker').textContent).toBe('late');
    expect(r.container.textContent).toContain('15 moves');
    expect(r.container.textContent).not.toMatch(/not played yet/i);
  });

  it('keeps the existing unplayed behaviour when late is explicitly false', () => {
    const friend = render(() => <LeaderboardRow entry={entry()} gated={false} removable={false} />);
    expect(friend.container.textContent).toMatch(/not played yet/i);
    expect(friend.container.querySelector('[data-testid="late-marker"]')).toBeNull();

    // Container-scoped, not the bound queries: both renders live in the same
    // document.body, so a body-wide query would read the friend row above.
    const viewer = render(() => (
      <LeaderboardRow entry={viewerEntry()} gated={false} removable={false} />
    ));
    expect(viewer.container.textContent).not.toMatch(/not played yet/i);
    expect(viewer.container.querySelector('[data-testid="late-marker"]')).toBeNull();
  });

  it('treats an absent late as unknown: no marker, and no claim they did not play', () => {
    // An API that predates the field serves this route. Absence is UNKNOWN, so
    // both statements are unavailable — silence is the only honest render.
    const noField = { friendId: 'sub-a', displayName: 'Alice', you: false, result: null };
    const r = render(() => (
      <LeaderboardRow
        entry={noField as unknown as LeaderboardEntry}
        gated={false}
        removable={false}
      />
    ));
    expect(r.queryByTestId('late-marker')).toBeNull();
    expect(r.container.textContent).not.toMatch(/not played yet/i);
    expect(r.getByTestId('friend-name').textContent).toBe('Alice'); // the row still renders
  });

  it('renders neither marker nor unplayed string while gated', () => {
    // `late` travels with the board fields the server withholds, so a gated
    // row must not spend it — the fail-closed guard covers both branches.
    const r = render(() => (
      <LeaderboardRow entry={entry({ late: true })} gated={true} removable={false} />
    ));
    expect(r.queryByTestId('late-marker')).toBeNull();
    expect(r.container.textContent).not.toMatch(/not played yet/i);
    expect(r.getByTestId('friend-name').textContent).toBe('Alice');
  });
});

/* U5 of the account-linked-own-route plan. The Leaderboard is the second of the
 * two surfaces that already know whether the player is signed in (KTD5), so it
 * runs the identical recovery — with one difference that matters: it has no
 * results list of its own, so it reads one, and `fetchResults` throws by design.
 * That throw lands outside this view's try block, which is why the whole
 * recovery path carries its own catch. */
describe('LeaderboardView own-route recovery (U5: R5, R9, R17)', () => {
  beforeEach(() => {
    /* Pinned inside the open window so the expiry, not the calendar, decides
       what this suite asserts. Only Date is faked; Testing Library's async
       helpers keep real timers. */
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-14T12:00:00'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function storeRoute(date: string, directions: string[] = ['R', 'R']) {
    localStorage.setItem(`mowkoban:route:${date}`, JSON.stringify(directions));
  }

  async function settle() {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  it('mounting the Leaderboard offers the local routes the server reports no route for', async () => {
    /* `moves` matches each stored route's length: the offer filter requires
       the two to agree (R6/R13), so a mismatched fixture would exclude the
       candidate for a reason this case is not about. */
    listEntries = [
      { date: '2026-09-13', moves: 1, optimalMoves: 1, late: false, hasRoute: true },
      { date: '2026-09-12', moves: 2, optimalMoves: 2, late: false, hasRoute: false },
    ];
    storeRoute('2026-09-13', ['U']);
    storeRoute('2026-09-12', ['R', 'R']);

    const r = render(() => <LeaderboardView />);
    await r.findByTestId('invite-link');
    await vi.waitFor(() => expect(routeUploads).toHaveLength(1));

    expect(routeUploads[0]!.routes).toEqual([{ date: '2026-09-12', directions: ['R', 'R'] }]);
  });

  /* The invite landing is deliberately NOT a trigger -- it is a confirmation
     step, not the board, and the reasoning is written at the call site in
     LeaderboardView.tsx. This case exists to make that a decision rather than
     an omission.

     LeaderboardView is the same shape that produced the PR #48 defect: one
     route, two mutually exclusive components, and the only recovery trigger
     inside one of them. There the asymmetry was an accident and nothing failed
     when it was missed, because every test navigated in through the sibling
     that carried the trigger. Until now nothing distinguished this exclusion
     from that one. An invite link is by definition a URL opened cold on
     whatever device read the message, which makes it the likeliest direct
     entry in the app -- so if the exclusion is ever revisited, it should be
     because someone changed this assertion, not because nobody noticed.

     Falsified by adding recoverOwnRoutes to InviteLanding's onMount: this
     turns red, the sibling case above stays green. */
  it('R5/KTD5: the invite landing deliberately offers nothing', async () => {
    listEntries = [{ date: '2026-09-12', moves: 2, optimalMoves: 2, late: false, hasRoute: false }];
    storeRoute('2026-09-12', ['R', 'R']);
    window.location.hash = `#/friends/invite/${TOKEN}`;

    const r = render(() => <LeaderboardView />);
    await r.findByText('Alice');
    await settle();

    expect(routeUploads).toHaveLength(0);
    // And the offer really was available to make -- otherwise this passes for
    // the wrong reason on any tree where the window is shut or the fixture is
    // empty, which is the failure mode this whole file is about.
    expect(localStorage.getItem('mowkoban:route:2026-09-12')).not.toBeNull();
  });

  /* R22's cost half, and it only bites HERE. The Archive hands recovery the
     results list it already fetched to render; the Leaderboard has no use for
     that list and makes recovery fetch it -- a full paginated read on every
     mount. So the judged set has to be consulted BEFORE that fetch, not inside
     the offer filter after it.

     Asserted on /results calls, not on uploads: the upload already stops once
     a date is judged, which is exactly why the wasted round trip went
     unnoticed. (An earlier version of this test sat in the Archive suite,
     where recovery never calls fetchResults at all, and so could not fail.) */
  it('R22: a second mount with every date judged fetches no results list', async () => {
    listEntries = [{ date: '2026-09-12', moves: 2, optimalMoves: 2, late: false, hasRoute: false }];
    storeRoute('2026-09-12', ['R', 'R']);

    const first = render(() => <LeaderboardView />);
    await first.findByTestId('invite-link');
    await vi.waitFor(() => expect(routeUploads).toHaveLength(1));
    const before = calls('/results').length;
    expect(before).toBeGreaterThan(0);

    cleanup();
    const second = render(() => <LeaderboardView />);
    await second.findByTestId('invite-link');
    await settle();

    // Nothing left to offer, so nothing to look up: no second round trip.
    expect(calls('/results').length).toBe(before);
    expect(routeUploads).toHaveLength(1);
  });

  it('R17: with the window closed, mounting the Leaderboard issues no offer', async () => {
    vi.setSystemTime(new Date('2026-12-20T12:00:00'));
    storeRoute('2026-12-01');

    const r = render(() => <LeaderboardView />);
    await r.findByTestId('invite-link');
    await settle();

    expect(routeUploads).toHaveLength(0);
    expect(calls('/results')).toHaveLength(0);
  });

  it('a signed-out visitor offers nothing', async () => {
    meResponse = { signedIn: false };
    storeRoute('2026-09-12');

    const r = render(() => <LeaderboardView />);
    await r.findByText(/sign in/i);
    await settle();

    expect(routeUploads).toHaveLength(0);
    expect(calls('/results')).toHaveLength(0);
  });

  it('R9: the view renders identically when the recovery read of /results fails', async () => {
    // Control: nothing to offer, so recovery never reads /results at all.
    const control = render(() => <LeaderboardView />);
    await control.findByTestId('invite-link');
    await settle();
    const controlHtml = control.container.innerHTML;
    cleanup();

    failResults = true;
    storeRoute('2026-09-12');
    const r = render(() => <LeaderboardView />);
    await r.findByTestId('invite-link');
    await vi.waitFor(() => expect(calls('/results').length).toBeGreaterThan(0));
    await settle();

    // The throw that would have taken this view's own handler down is caught
    // inside recovery: same markup, no error line, no offer.
    expect(r.container.innerHTML).toBe(controlHtml);
    expect(r.queryByRole('alert')).toBeNull();
    expect(routeUploads).toHaveLength(0);
  });
});
