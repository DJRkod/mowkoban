/* U15 friends view tests: written before implementation (red-first).
 * fetch is stubbed; the hash drives the route (list vs. invite landing). */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@solidjs/testing-library';
import type { FriendsTodayResponse, MeResponse } from '@mowkoban/api-contract';
import { FriendsView } from '../src/friends/FriendsView';

type FetchCall = { url: string; init?: RequestInit };

const TOKEN = 'ab'.repeat(16);

let fetchCalls: FetchCall[];
let meResponse: MeResponse;
let todayResponse: FriendsTodayResponse;
let inviteInfoStatus: number;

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
      if (url.includes('/friends/today')) return jsonResponse(todayResponse);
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
  window.location.hash = '#/friends';
  meResponse = { signedIn: true, user: { displayName: 'Mo Ward' } };
  todayResponse = { date: '2026-08-14', viewerPlayed: true, friends: [] };
  inviteInfoStatus = 200;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = '';
});

function calls(suffix: string): FetchCall[] {
  return fetchCalls.filter((c) => c.url.includes(suffix));
}

describe('FriendsView signed out', () => {
  it('prompts sign-in with a link to the account view', async () => {
    meResponse = { signedIn: false };
    const { findByText, container } = render(() => <FriendsView />);
    await findByText(/sign in/i);
    const link = container.querySelector('a[href="#/account"]');
    expect(link).toBeTruthy();
    expect(calls('/friends/today')).toHaveLength(0);
  });
});

describe('FriendsView zero-friends state', () => {
  it('renders the invite link with a copy button and explainer as primary content, never an empty list', async () => {
    const { findByTestId, queryAllByTestId, getByRole } = render(() => <FriendsView />);
    const link = await findByTestId('invite-link');
    expect(link.textContent).toContain(TOKEN);
    expect(link.textContent).toContain('#/friends/invite/');
    expect(getByRole('button', { name: /copy/i })).toBeTruthy();
    const explainer = await findByTestId('invite-explainer');
    expect(explainer.textContent).toMatch(/friend/i); // short explainer present
    expect(queryAllByTestId('friend-item')).toHaveLength(0);
  });
});

describe('FriendsView populated state', () => {
  beforeEach(() => {
    todayResponse = {
      date: '2026-08-14',
      // The existing suite asserts the ungated view; U2 adds gated coverage.
      viewerPlayed: true,
      friends: [
        {
          friendId: 'sub-a',
          displayName: '<img src=x onerror="window.pwned=1">',
          streak: 2,
          result: { moves: 12, optimalMoves: 10, timeMs: 65_000 },
        },
        { friendId: 'sub-b', displayName: 'Bob', streak: 0, result: null },
      ],
    };
  });

  it('renders an HTML-looking display name inert (text, not markup)', async () => {
    const { findAllByTestId, container } = render(() => <FriendsView />);
    const items = await findAllByTestId('friend-item');
    expect(items).toHaveLength(2);
    const name = items[0]!.querySelector('[data-testid="friend-name"]')!;
    expect(name.textContent).toBe('<img src=x onerror="window.pwned=1">');
    expect(container.querySelector('img')).toBeNull();
    expect((window as unknown as Record<string, unknown>).pwned).toBeUndefined();
  });

  it('shows the played result, the unplayed marker, and the streak flame', async () => {
    const { findAllByTestId } = render(() => <FriendsView />);
    const items = await findAllByTestId('friend-item');
    expect(items[0]!.textContent).toContain('12');
    expect(items[0]!.textContent).toContain('10');
    expect(items[0]!.textContent).toContain('🔥 2');
    expect(items[1]!.textContent).toContain('Not played yet');
  });

  it('unfriend requires the confirm tap: no request on the first activation', async () => {
    const { findAllByTestId, findByRole } = render(() => <FriendsView />);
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
    const { findByTestId, findByRole } = render(() => <FriendsView />);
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
    const { findByText, findByRole } = render(() => <FriendsView />);
    await findByText('Alice');
    expect(calls('/friends/confirm')).toHaveLength(0); // never a GET side effect

    fireEvent.click(await findByRole('button', { name: /add friend/i }));
    await vi.waitFor(() => expect(calls('/friends/confirm')).toHaveLength(1));
    const call = calls('/friends/confirm')[0]!;
    expect(call.init?.method).toBe('POST');
    expect(JSON.parse(String(call.init?.body))).toEqual({ token: TOKEN });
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
    const { findByTestId, container } = render(() => <FriendsView />);
    const name = await findByTestId('inviter-name');
    expect(name.textContent).toContain('<b>Evil</b>');
    expect(container.querySelector('b')).toBeNull();
  });

  it('prompts sign-in first for a signed-out visitor and never fetches invite-info', async () => {
    meResponse = { signedIn: false };
    const { findByText, container } = render(() => <FriendsView />);
    await findByText(/sign in/i);
    expect(container.querySelector('a[href="#/account"]')).toBeTruthy();
    expect(calls('/friends/invite-info')).toHaveLength(0);
    expect(calls('/friends/confirm')).toHaveLength(0);
  });

  it('shows a friendly error for an invalid or regenerated token', async () => {
    inviteInfoStatus = 404;
    const { findByText } = render(() => <FriendsView />);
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
describe('FriendsView pre-result (gated) state', () => {
  const PLAYED_FRIEND = {
    friendId: 'sub-a',
    displayName: 'Alice',
    streak: 4,
    result: null, // the server gated it; the client never sees the numbers
  };

  async function renderGated(over: Partial<FriendsTodayResponse> = {}) {
    todayResponse = {
      date: '2026-08-14',
      viewerPlayed: false,
      friends: [PLAYED_FRIEND],
      ...over,
    };
    const r = render(() => <FriendsView />);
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

  it('shows the friend by name and streak, with no board fields (F1)', async () => {
    const r = await renderGated();
    const row = (await r.findByTestId('friend-item')).textContent ?? '';
    expect(row).toContain('Alice');
    expect(row).toContain('4'); // streak survives the gate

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
    todayResponse = { date: '2026-08-14', viewerPlayed: false, friends: [] };
    const r = render(() => <FriendsView />);
    await r.findByTestId('invite-explainer');
    expect(r.queryByTestId('gated-notice')).toBeNull();
  });

  it('renders normally once the viewer has played (F2)', async () => {
    todayResponse = {
      date: '2026-08-14',
      viewerPlayed: true,
      friends: [
        {
          friendId: 'sub-a',
          displayName: 'Alice',
          streak: 4,
          result: { moves: 12, optimalMoves: 10, timeMs: 60_000 },
        },
      ],
    };
    const r = render(() => <FriendsView />);
    await r.findByTestId('friend-item');
    expect(r.queryByTestId('gated-notice')).toBeNull();
    expect(r.container.textContent).toContain('12 moves');
    expect(r.container.textContent).toContain('best 10');
  });

  it('shows unplayed markers, not the notice, when the viewer HAS played (F3)', async () => {
    // Out-of-window: viewerPlayed is true (it reports the viewer alone) while
    // every result is null. The friends genuinely have no result to show.
    todayResponse = {
      date: '2026-08-14',
      viewerPlayed: true,
      friends: [PLAYED_FRIEND],
    };
    const r = render(() => <FriendsView />);
    await r.findByTestId('friend-item');
    expect(r.queryByTestId('gated-notice')).toBeNull();
    expect(r.container.textContent).toMatch(/not played yet/i);
  });

  it('an absent viewerPlayed hides board fields and stays silent', async () => {
    // The old-API / new-web skew, and the case that decides which rollback
    // order is safe. Absence must fail CLOSED for board fields (or the leak
    // returns) and fail OPEN for the notice (or a player who just finished is
    // told they have not played). One derived signal cannot do both.
    todayResponse = {
      date: '2026-08-14',
      friends: [
        {
          friendId: 'sub-a',
          displayName: 'Alice',
          streak: 4,
          result: { moves: 139, optimalMoves: 137, timeMs: 44_000 },
        },
      ],
    } as unknown as FriendsTodayResponse; // deliberately omits viewerPlayed
    const r = render(() => <FriendsView />);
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
        if (url.includes('/friends/today')) return jsonResponse({}, 500);
        if (url.endsWith('/friends/invite')) return jsonResponse({ token: TOKEN });
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );
    const r = render(() => <FriendsView />);
    await r.findByRole('alert');
    // viewerPlayed never arrived, so the notice must not claim anything...
    expect(r.queryByTestId('gated-notice')).toBeNull();
    // ...and the empty list left behind must not read as "you have no friends".
    expect(r.container.textContent).not.toMatch(/no friends yet/i);
    expect(r.queryAllByTestId('friend-item')).toHaveLength(0);
  });
});
