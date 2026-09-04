/* U17 web-side analytics tests: written before implementation (red-first).
 *
 * The share link carries a source marker (?s=share); boot detects it, fires
 * the share-tap beacon, cleans the URL, and always fires the visit beacon —
 * all fire-and-forget with errors swallowed (KTD11).
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { shareCardText } from '../src/attempt/share';
import { reportArchiveStandingsOpen, reportBoot } from '../src/analytics';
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

/* R9: removing FRIENDS' streaks (R8, U4) leaves the viewer's OWN streak
 * untouched, on the share card among other surfaces.
 *
 * U4's test scenarios say the share card "had no covering gate". That is wrong,
 * and so was this comment's first attempt at correcting it. Two integration
 * tests already drive the real flow and assert the exact clipboard string:
 * `attempt.test.tsx:793` with `streak: 4` (flame present) and
 * `attempt.test.tsx:779` with a beta submit whose response carries no `streak`
 * key at all (flame absent). Between them the present and undefined cases are
 * covered end to end, and better than a unit test could.
 *
 * What neither reaches is `0` — a known value that a falsy check silently
 * swallows, which `typeof === 'number'` is specifically written to admit. That
 * one case is this block's whole job; the undefined test beside it is kept only
 * as its paired control, because "0 renders" means little without "undefined
 * does not" asserted the same way. */
describe('share card streak boundaries (R9)', () => {
  it('omits the flame segment entirely when no streak is known', () => {
    // The control for the 0 case below. attempt.test.tsx:779 covers this same
    // state end to end through a beta submit.
    const text = shareCardText('2026-08-14', 2, 65_000, undefined);
    expect(text).not.toContain('🔥');
    expect(text.split('\n')[1]).toBe('+2 (1:05)');
  });

  it('renders a zero streak as a number rather than dropping the segment', () => {
    // 0 is a known value, not an absent one; `typeof === 'number'` is what
    // keeps this distinct from the undefined case above.
    expect(shareCardText('2026-08-14', 2, 65_000, 0)).toContain('🔥 0');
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

/* U9: the archive panel-open signal rides the same beacon path — one kind, the
 * anon id the API calls already carry, and nothing else. The server decides
 * what a day's opens mean; the client only says that one happened. */
describe('reportArchiveStandingsOpen', () => {
  it('posts the panel-open kind and nothing beyond it', () => {
    stubFetch();
    localStorage.setItem(ANON_KEY, 'c'.repeat(32));
    reportArchiveStandingsOpen();
    const beacons = beaconCalls();
    expect(beacons).toHaveLength(1);
    expect(beacons[0]!.body).toEqual({ kind: 'archive-standings-open' });
    // The same identity header the score routes already send, no more: the
    // beacon carries no date, no row, no per-user browsing trail.
    expect(beacons[0]!.headers['x-anon-id']).toBe('c'.repeat(32));
  });

  it('swallows network errors, so a panel never fails to open on analytics', async () => {
    stubFetch(() => Promise.reject(new Error('offline')));
    expect(() => reportArchiveStandingsOpen()).not.toThrow();
    await Promise.resolve();
  });
});
