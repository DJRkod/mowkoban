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
