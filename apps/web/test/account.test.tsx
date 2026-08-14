/* U11 account view tests: written before implementation (red-first).
 * fetch and the GIS global are stubbed; no network, no real Google. */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@solidjs/testing-library';
import type { MeResponse } from '@mowkoban/api-contract';
import { AccountView } from '../src/account/AccountView';

type FetchCall = { url: string; init?: RequestInit };

let fetchCalls: FetchCall[];
let meResponse: MeResponse;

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
      if (url.endsWith('/me')) return jsonResponse(meResponse);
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
