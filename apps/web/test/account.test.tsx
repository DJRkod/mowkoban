/* U11 account view tests: written before implementation (red-first).
 * fetch and the GIS global are stubbed; no network, no real Google. */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@solidjs/testing-library';
import type { MeResponse } from '@mowkoban/api-contract';
import { AccountView } from '../src/account/AccountView';
import { ANON_KEY as ANON_ID_STORAGE_KEY } from '../src/attempt/storage';
import { clearJudgedRoutes } from '../src/attempt/routeRecovery';

/* Own-route recovery keeps a page-lifetime set of dates the server has already
   judged, keyed by DATE alone -- local route keys are device-wide, so the set
   says nothing about which account filled it. Sign-out refreshes rather than
   reloading, so the module survives an account switch and would silently
   suppress the next account's offers. These tests pin the wiring, not the
   mechanism: the clear itself is exercised by the recovery suites. */
vi.mock('../src/attempt/routeRecovery', () => ({
  clearJudgedRoutes: vi.fn(),
  recoverOwnRoutes: vi.fn(),
}));
const clearJudged = vi.mocked(clearJudgedRoutes);

type FetchCall = { url: string; init?: RequestInit };

let fetchCalls: FetchCall[];
let meResponse: MeResponse;
let claimFails = false;
let claimedCount = 1;
let meFails = false;

function jsonResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as unknown as Response;
}

function stubFetch() {
  fetchCalls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      fetchCalls.push({ url, ...(init ? { init } : {}) });
      if (url.endsWith('/me')) {
        if (meFails) throw new TypeError('network down');
        return jsonResponse(meResponse);
      }
      if (url.endsWith('/auth/google')) {
        meResponse = { signedIn: true, user: { displayName: 'Mo Ward' } };
        return jsonResponse({ user: { displayName: 'Mo Ward' } });
      }
      if (url.endsWith('/auth/logout')) {
        meResponse = { signedIn: false };
        return jsonResponse({ signedOut: true });
      }
      if (url.endsWith('/account/name')) {
        const body = JSON.parse(String(init?.body)) as { displayName: string };
        meResponse = { signedIn: true, user: { displayName: body.displayName } };
        return jsonResponse({ user: { displayName: body.displayName } });
      }
      if (url.endsWith('/claim')) {
        if (claimFails) return { ok: false, status: 500, json: async () => ({}) } as Response;
        return jsonResponse({ claimed: claimedCount });
      }
      if (url.endsWith('/account/delete')) {
        meResponse = { signedIn: false };
        return jsonResponse({ deleted: true });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
}

const renderButton = vi.fn();
const initialize = vi.fn();

beforeEach(() => {
  stubFetch();
  claimFails = false;
  claimedCount = 1;
  meFails = false;
  localStorage.removeItem(ANON_ID_STORAGE_KEY);
  renderButton.mockClear();
  initialize.mockClear();
  (window as unknown as Record<string, unknown>).google = {
    accounts: { id: { initialize, renderButton } },
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (window as unknown as Record<string, unknown>).google;
});

function deleteCalls(): FetchCall[] {
  return fetchCalls.filter((c) => c.url.endsWith('/account/delete'));
}

describe('AccountView signed out', () => {
  beforeEach(() => {
    meResponse = { signedIn: false };
  });

  it('renders the GIS button container and initializes GIS', async () => {
    const { findByTestId } = render(() => <AccountView />);
    const container = await findByTestId('gis-button');
    expect(container).toBeTruthy();
    // GIS initialized with a client id and the official button rendered.
    await vi.waitFor(() => expect(renderButton).toHaveBeenCalled());
    expect(initialize).toHaveBeenCalledWith(
      expect.objectContaining({ client_id: expect.any(String), callback: expect.any(Function) }),
    );
  });

  it('hides GIS fallback markup whenever present, including re-renders (no giant-G flash)', async () => {
    // Mimic the real renderButton's worst cases: markup injected
    // ASYNCHRONOUSLY after renderButton returns, and injected AGAIN after the
    // first swap (the personalized-button re-render that defeated a one-shot
    // reveal in production).
    const makeFallback = () => {
      const el = document.createElement('div');
      el.setAttribute('role', 'button');
      return el;
    };
    let fallback: HTMLElement;
    let parentEl: HTMLElement;
    renderButton.mockImplementation((parent: HTMLElement) => {
      parentEl = parent;
      setTimeout(() => {
        fallback = makeFallback();
        parent.appendChild(fallback);
        parent.appendChild(document.createElement('iframe'));
      }, 0);
    });
    const { findByTestId } = render(() => <AccountView />);
    const container = await findByTestId('gis-button');
    await vi.waitFor(() => expect(renderButton).toHaveBeenCalled());
    // Async injection: the instant fallback markup exists, it must be hidden.
    await vi.waitFor(() => expect(container.querySelector('iframe')).toBeTruthy());
    expect(container.classList.contains('gis-button--pending')).toBe(true);
    // GIS swaps in the real button by removing the fallback: reveal.
    parentEl!.removeChild(fallback!);
    await vi.waitFor(() =>
      expect(container.classList.contains('gis-button--pending')).toBe(false),
    );
    // Personalized-path re-render injects fresh fallback markup: re-hide.
    fallback = makeFallback();
    parentEl!.appendChild(fallback);
    await vi.waitFor(() =>
      expect(container.classList.contains('gis-button--pending')).toBe(true),
    );
    // Second swap: reveal again.
    parentEl!.removeChild(fallback);
    await vi.waitFor(() =>
      expect(container.classList.contains('gis-button--pending')).toBe(false),
    );
  });

  it('renders the full "Sign in with Google" text button, never the bare icon', async () => {
    const { findByTestId } = render(() => <AccountView />);
    await findByTestId('gis-button');
    await vi.waitFor(() => expect(renderButton).toHaveBeenCalled());
    // An explicit width + signin_with text keep GIS from collapsing to the
    // icon-only button when the container is measured before layout.
    expect(renderButton).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({
        type: 'standard',
        text: 'signin_with',
        width: expect.any(Number),
      }),
    );
  });

  it('posts the credential to /auth/google when GIS calls back', async () => {
    const { findByTestId } = render(() => <AccountView />);
    await findByTestId('gis-button');
    await vi.waitFor(() => expect(initialize).toHaveBeenCalled());
    const callback = initialize.mock.calls[0]![0].callback as (r: { credential: string }) => void;
    callback({ credential: 'tok-abc' });
    await vi.waitFor(() => {
      expect(fetchCalls.some((c) => c.url.endsWith('/auth/google'))).toBe(true);
    });
    const call = fetchCalls.find((c) => c.url.endsWith('/auth/google'))!;
    expect(call.init?.method).toBe('POST');
    expect(JSON.parse(String(call.init?.body))).toEqual({ credential: 'tok-abc' });
  });
});

describe('AccountView claim-on-sign-in (U12)', () => {
  beforeEach(() => {
    meResponse = { signedIn: false };
  });

  async function completeSignIn() {
    const { findByTestId } = render(() => <AccountView />);
    await findByTestId('gis-button');
    await vi.waitFor(() => expect(initialize).toHaveBeenCalled());
    const callback = initialize.mock.calls[0]![0].callback as (r: { credential: string }) => void;
    callback({ credential: 'tok-abc' });
  }

  it('POSTs the stored anonId to /claim after sign-in and clears it on success', async () => {
    localStorage.setItem(ANON_ID_STORAGE_KEY, 'a'.repeat(32));
    await completeSignIn();
    await vi.waitFor(() => {
      expect(fetchCalls.some((c) => c.url.endsWith('/claim'))).toBe(true);
    });
    const call = fetchCalls.find((c) => c.url.endsWith('/claim'))!;
    expect(call.init?.method).toBe('POST');
    expect(JSON.parse(String(call.init?.body))).toEqual({ anonId: 'a'.repeat(32) });
    await vi.waitFor(() => expect(localStorage.getItem(ANON_ID_STORAGE_KEY)).toBeNull());
  });

  it('does not call /claim when no anonId is stored', async () => {
    await completeSignIn();
    await vi.waitFor(() => {
      expect(fetchCalls.some((c) => c.url.endsWith('/auth/google'))).toBe(true);
    });
    await vi.waitFor(() => {
      // sign-in settled (the /me refresh ran) without any claim call
      expect(fetchCalls.filter((c) => c.url.endsWith('/me')).length).toBeGreaterThan(1);
    });
    expect(fetchCalls.some((c) => c.url.endsWith('/claim'))).toBe(false);
  });

  it('keeps the stored anonId when the claim fails, so a later sign-in retries', async () => {
    claimFails = true;
    localStorage.setItem(ANON_ID_STORAGE_KEY, 'b'.repeat(32));
    await completeSignIn();
    await vi.waitFor(() => {
      expect(fetchCalls.some((c) => c.url.endsWith('/claim'))).toBe(true);
    });
    // Sign-in still completes and the credential survives for a retry.
    await vi.waitFor(() => {
      expect(fetchCalls.filter((c) => c.url.endsWith('/me')).length).toBeGreaterThan(1);
    });
    expect(localStorage.getItem(ANON_ID_STORAGE_KEY)).toBe('b'.repeat(32));
  });

  it('does NOT show "Sign-in failed" when sign-in succeeds but the /me refresh fails', async () => {
    const { findByTestId } = render(() => <AccountView />);
    await findByTestId('gis-button'); // initial mount /me succeeded
    await vi.waitFor(() => expect(initialize).toHaveBeenCalled());
    // Every /me from here on fails: the post-sign-in refresh hits a
    // transient network failure while sign-in itself succeeds.
    meFails = true;
    const callback = initialize.mock.calls[0]![0].callback as (r: { credential: string }) => void;
    callback({ credential: 'tok-abc' });
    await vi.waitFor(() => {
      expect(fetchCalls.some((c) => c.url.endsWith('/auth/google'))).toBe(true);
    });
    await vi.waitFor(() => {
      // refresh attempted (a /me call beyond the initial mount one)
      expect(fetchCalls.filter((c) => c.url.endsWith('/me')).length).toBeGreaterThan(1);
    });
    // No sign-in error: refresh falls back to signed-out instead.
    expect(document.body.textContent).not.toMatch(/sign-in failed/i);
  });
});

describe('claim copy during Open Beta (U4)', () => {
  beforeEach(() => {
    meResponse = { signedIn: false };
  });

  async function signInWithToday(today: string) {
    const r = render(() => <AccountView today={today} />);
    await r.findByTestId('gis-button');
    await vi.waitFor(() => expect(initialize).toHaveBeenCalled());
    const callback = initialize.mock.calls[0]![0].callback as (r: { credential: string }) => void;
    callback({ credential: 'tok-abc' });
    return r;
  }

  it('notes that carried-over beta results don\'t count when a claim lands during beta', async () => {
    localStorage.setItem(ANON_ID_STORAGE_KEY, 'a'.repeat(32));
    const r = await signInWithToday('2026-08-16');
    await vi.waitFor(() =>
      expect(r.container.textContent).toMatch(
        /Beta results carried over\. They don't count toward streaks or history\./,
      ),
    );
  });

  it('shows no beta note from the first official date on', async () => {
    localStorage.setItem(ANON_ID_STORAGE_KEY, 'a'.repeat(32));
    const r = await signInWithToday('2026-08-17');
    await vi.waitFor(() => {
      expect(fetchCalls.some((c) => c.url.endsWith('/claim'))).toBe(true);
    });
    await vi.waitFor(() => {
      expect(fetchCalls.filter((c) => c.url.endsWith('/me')).length).toBeGreaterThan(1);
    });
    expect(r.container.textContent).not.toMatch(/carried over/i);
  });

  it('shows no beta note when nothing was claimed (no stored anonId)', async () => {
    const r = await signInWithToday('2026-08-16');
    await vi.waitFor(() => {
      expect(fetchCalls.filter((c) => c.url.endsWith('/me')).length).toBeGreaterThan(1);
    });
    expect(fetchCalls.some((c) => c.url.endsWith('/claim'))).toBe(false);
    expect(r.container.textContent).not.toMatch(/carried over/i);
  });

  it('shows no beta note when the claim failed (it retries next sign-in)', async () => {
    claimFails = true;
    localStorage.setItem(ANON_ID_STORAGE_KEY, 'b'.repeat(32));
    const r = await signInWithToday('2026-08-16');
    await vi.waitFor(() => {
      expect(fetchCalls.filter((c) => c.url.endsWith('/me')).length).toBeGreaterThan(1);
    });
    expect(r.container.textContent).not.toMatch(/carried over/i);
  });

  it('shows no beta note when the claim succeeds but transfers nothing (claimed: 0)', async () => {
    claimedCount = 0;
    localStorage.setItem(ANON_ID_STORAGE_KEY, 'c'.repeat(32));
    const r = await signInWithToday('2026-08-16');
    await vi.waitFor(() => {
      expect(fetchCalls.some((c) => c.url.endsWith('/claim'))).toBe(true);
    });
    await vi.waitFor(() => {
      expect(fetchCalls.filter((c) => c.url.endsWith('/me')).length).toBeGreaterThan(1);
    });
    expect(r.container.textContent).not.toMatch(/carried over/i);
  });
});

describe('AccountView signed in', () => {
  beforeEach(() => {
    meResponse = { signedIn: true, user: { displayName: 'Mo Ward' } };
  });

  it('shows the display name and a what-friends-see note', async () => {
    const { findByText, getByText } = render(() => <AccountView />);
    await findByText('Mo Ward');
    expect(getByText(/friends/i)).toBeTruthy();
  });

  it('saves an edited display name via POST /account/name', async () => {
    const { findByLabelText, getByRole, findByText } = render(() => <AccountView />);
    const input = (await findByLabelText(/display name/i)) as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'Turf Boss' } });
    fireEvent.click(getByRole('button', { name: /save/i }));
    await findByText('Turf Boss');
    const call = fetchCalls.find((c) => c.url.endsWith('/account/name'))!;
    expect(call.init?.method).toBe('POST');
    expect(JSON.parse(String(call.init?.body))).toEqual({ displayName: 'Turf Boss' });
  });

  it('signs out via POST /auth/logout', async () => {
    const { findByRole, findByTestId } = render(() => <AccountView />);
    fireEvent.click(await findByRole('button', { name: /sign out/i }));
    await findByTestId('gis-button'); // back to signed-out state
    const call = fetchCalls.find((c) => c.url.endsWith('/auth/logout'))!;
    expect(call.init?.method).toBe('POST');
  });

  it('forgets judged recovery dates on sign-out', async () => {
    clearJudged.mockClear();
    const { findByRole, findByTestId } = render(() => <AccountView />);
    fireEvent.click(await findByRole('button', { name: /sign out/i }));
    await findByTestId('gis-button');

    expect(clearJudged).toHaveBeenCalled();
  });

  it('forgets judged recovery dates when a new identity signs in', async () => {
    clearJudged.mockClear();
    meResponse = { signedIn: false };
    const { findByTestId } = render(() => <AccountView />);
    await findByTestId('gis-button');
    await vi.waitFor(() => expect(initialize).toHaveBeenCalled());
    const callback = initialize.mock.calls[0]![0].callback as (r: { credential: string }) => void;
    callback({ credential: 'tok-abc' });

    await vi.waitFor(() => expect(clearJudged).toHaveBeenCalled());
  });

  it('does NOT call the delete endpoint on first activation of Delete account', async () => {
    const { findByRole } = render(() => <AccountView />);
    fireEvent.click(await findByRole('button', { name: /delete account/i }));
    expect(deleteCalls()).toHaveLength(0);
  });

  it('deletes only after the explicit type-to-confirm step', async () => {
    const { findByRole, findByLabelText, findByTestId } = render(() => <AccountView />);
    fireEvent.click(await findByRole('button', { name: /delete account/i }));

    // Confirm button is disabled until the exact word is typed.
    const confirm = (await findByRole('button', {
      name: /permanently delete/i,
    })) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(confirm);
    expect(deleteCalls()).toHaveLength(0);

    const input = (await findByLabelText(/type delete/i)) as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'DELETE' } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);

    await findByTestId('gis-button'); // deletion signs the user out
    expect(deleteCalls()).toHaveLength(1);
    expect(deleteCalls()[0]!.init?.method).toBe('POST');
  });

  it('cancelling the dialog never calls the endpoint', async () => {
    const { findByRole } = render(() => <AccountView />);
    fireEvent.click(await findByRole('button', { name: /delete account/i }));
    fireEvent.click(await findByRole('button', { name: /cancel/i }));
    expect(deleteCalls()).toHaveLength(0);
  });
});

describe('AccountView privacy note (R8)', () => {
  beforeEach(() => {
    meResponse = { signedIn: true, user: { displayName: 'Mo Ward' } };
  });

  it('states what friends can actually see right now, streak excluded', async () => {
    // The one screen where the app states what is shared, so it must match the
    // API as deployed. U4 retired `GET /friends/today` — the last route that
    // served another player's streak — so the note no longer promises one, and
    // this assertion is the U4 side of a deliberate inversion: it read
    // `.toMatch(/streak/i)` for exactly as long as that route was registered.
    // The pairing is what stops the copy and the payload drifting apart, so if
    // a friend's streak is ever served again, this flips back in that commit.
    //
    // Name the other half, because this assertion cannot observe it: the
    // payload side is pinned at services/api/test/leaderboard.test.ts by
    // 'carries no streak anywhere (AE4 / R8)'. This check is a static string
    // assertion and would stay green forever no matter what the API served, so
    // that test is the one actually forcing the copy back into sync. If it is
    // ever relaxed, this must flip in the same commit.
    const { container, findByText } = render(() => <AccountView />);
    await findByText(/what friends see/i);
    const note = [...container.querySelectorAll('.account__note')].find((p) =>
      /what friends see/i.test(p.textContent ?? ''),
    )!;
    expect(note.textContent).toContain('your display name');
    expect(note.textContent).toContain('moves and time');
    expect(note.textContent).not.toMatch(/streak/i);
    // The adjacent standing promise must survive every edit to this note.
    expect(note.textContent).toContain('No email is ever stored');
    // The same pairing in the widening direction, and the reason this one is
    // POSITIVE. Every assertion above is either an exact substring or an
    // absence, so a rewording that quietly narrowed the note back to one day
    // would pass all of them — an understated privacy claim reads as
    // conservative and nothing would catch it. U8 dropped the current-puzzle
    // conjunct from `GET /leaderboard`: a friend now sees your result for ANY
    // date they hold one for, so the note has to say past days out loud and a
    // test has to require that it does.
    expect(note.textContent).toMatch(/past day/i);
  });
});
