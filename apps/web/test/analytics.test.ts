/* U17 web-side analytics tests: written before implementation (red-first).
 *
 * The share link carries a source marker (?s=share); boot detects it, fires
 * the share-tap beacon, cleans the URL, and always fires the visit beacon —
 * all fire-and-forget with errors swallowed (KTD11).
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { shareCardText } from '../src/attempt/share';
import { reportBoot } from '../src/analytics';
import { ANON_KEY } from '../src/attempt/storage';

type FetchCall = { url: string; init?: RequestInit };

let fetchCalls: FetchCall[];

function stubFetch(impl?: () => Promise<Response>) {
  fetchCalls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      fetchCalls.push({ url, ...(init ? { init } : {}) });
      if (impl) return impl();
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as unknown as Response;
    }),
  );
}

function beaconCalls(): { url: string; body: unknown; headers: Record<string, string> }[] {
  return fetchCalls
    .filter((c) => c.url.endsWith('/beacon'))
    .map((c) => ({
      url: c.url,
      body: JSON.parse(String(c.init?.body)),
      headers: (c.init?.headers ?? {}) as Record<string, string>,
    }));
}

beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, '', '/');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('share card link', () => {
  it("ends with the source-marked URL 'https://mowkoban.com/?s=share'", () => {
    const text = shareCardText('2026-08-14', 2, 65_000, 3);
    expect(text.endsWith('https://mowkoban.com/?s=share')).toBe(true);
  });
});

describe('reportBoot', () => {
  it('always fires the visit beacon (plain boot: visit only, URL untouched)', () => {
    stubFetch();
    reportBoot();
    const beacons = beaconCalls();
    expect(beacons).toHaveLength(1);
    expect(beacons[0]!.body).toEqual({ kind: 'visit' });
    expect(location.search).toBe('');
  });

  it('landing with ?s=share fires the share-tap beacon and cleans the URL', () => {
    stubFetch();
    history.replaceState(null, '', '/?s=share');
    reportBoot();
    const kinds = beaconCalls().map((b) => (b.body as { kind: string }).kind);
    expect(kinds).toContain('share-tap');
    expect(kinds).toContain('visit');
    expect(location.search).toBe(''); // history.replaceState cleaned the marker
    expect(location.pathname).toBe('/');
  });

  it('preserves unrelated query params while removing only the marker', () => {
    stubFetch();
    history.replaceState(null, '', '/?foo=bar&s=share');
    reportBoot();
    expect(location.search).toBe('?foo=bar');
  });

  it('sends the stored anonymous id header so the server can detect day-2', () => {
    stubFetch();
    localStorage.setItem(ANON_KEY, 'b'.repeat(32));
    reportBoot();
    const visit = beaconCalls().find((b) => (b.body as { kind: string }).kind === 'visit');
    expect(visit!.headers['x-anon-id']).toBe('b'.repeat(32));
  });

  it('swallows network errors (fire-and-forget)', async () => {
    stubFetch(() => Promise.reject(new Error('offline')));
    expect(() => reportBoot()).not.toThrow();
    await Promise.resolve(); // let the rejected promises settle
  });
});
