/* U2: only an Owner reaches the bench, and everything else is denied.
 *
 * The load-bearing property is deny-by-default. A gate that admits on an
 * unexpected status, or on a failure to reach the API at all, is worse than no
 * gate -- it would open the page in exactly the conditions nobody anticipated.
 * So every non-200 path gets its own case rather than one "not ok" assertion.
 */
import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, cleanup } from '@solidjs/testing-library';
import { API_PREFIX } from '@mowkoban/api-contract';
import { checkOwnerAccess, OWNER_PROBE_PATH } from '../src/bench/gate';
import { Denied } from '../src/bench/Denied';

afterEach(cleanup);

/** A fetch stub that resolves with the given status and body. */
const respondWith = (status: number, body = ''): typeof fetch =>
  vi.fn(async () => new Response(body, { status })) as unknown as typeof fetch;

describe('owner gate', () => {
  it('admits a 200', async () => {
    await expect(checkOwnerAccess(respondWith(200, '{}'))).resolves.toBe('admitted');
  });

  it('denies a signed-out visitor', async () => {
    await expect(checkOwnerAccess(respondWith(401))).resolves.toBe('denied');
  });

  it('denies a signed-in visitor who is not an Owner', async () => {
    await expect(checkOwnerAccess(respondWith(403))).resolves.toBe('denied');
  });

  it('denies on an unexpected server error', async () => {
    await expect(checkOwnerAccess(respondWith(500))).resolves.toBe('denied');
  });

  it('denies when the API cannot be reached at all', async () => {
    const failing = vi.fn(async () => {
      throw new TypeError('network down');
    }) as unknown as typeof fetch;
    await expect(checkOwnerAccess(failing)).resolves.toBe('denied');
  });

  it('denies when the request hangs instead of failing', async () => {
    /* The failure deny-by-default does NOT cover: a promise that never
     * settles. Both entries await this before rendering, so an unbounded hang
     * leaves the page blank -- not even the denied surface. */
    const hanging = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    ) as unknown as typeof fetch;
    await expect(checkOwnerAccess(hanging, 10)).resolves.toBe('denied');
  });

  it('probes the owner endpoint with the session cookie attached', async () => {
    const spy = vi.fn(async () => new Response('{}', { status: 200 }));
    await checkOwnerAccess(spy as unknown as typeof fetch);
    const [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${API_PREFIX}/owner/stats`);
    // Same-origin credentials are the whole mechanism: the __Host- session
    // cookie is what identifies the visitor, and it only travels same-origin.
    expect(init.credentials).toBe('same-origin');
    expect(init.method ?? 'GET').toBe('GET');
  });

  it('asks for JSON so the endpoint does not return its HTML page', async () => {
    const spy = vi.fn(async () => new Response('{}', { status: 200 }));
    await checkOwnerAccess(spy as unknown as typeof fetch);
    const [, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
    const headers = new Headers(init.headers);
    expect(headers.get('accept')).toBe('application/json');
  });

  it('reads the probe path from the shared API contract', () => {
    // A hardcoded prefix would desynchronize silently if the contract moved,
    // and the gate would then deny everyone.
    expect(OWNER_PROBE_PATH.startsWith(API_PREFIX)).toBe(true);
  });
});

describe('denied surface', () => {
  it('says the page is restricted without naming what is behind it', () => {
    const { getByTestId } = render(() => <Denied />);
    const text = getByTestId('bench-denied').textContent ?? '';
    expect(text).toContain('Access denied');
    for (const leak of ['bench', 'test page', 'preview', 'staging', 'unreleased']) {
      expect(text.toLowerCase()).not.toContain(leak);
    }
  });

  it('tells a visitor where to sign in', () => {
    const { getByTestId } = render(() => <Denied />);
    expect((getByTestId('bench-denied').textContent ?? '').toLowerCase()).toContain('sign in');
  });

  it('renders nothing else — no controls, no frame, no navigation', () => {
    const { getByTestId } = render(() => <Denied />);
    const el = getByTestId('bench-denied');
    expect(el.querySelector('iframe')).toBeNull();
    expect(el.querySelector('button')).toBeNull();
    expect(el.querySelector('nav')).toBeNull();
  });
});
