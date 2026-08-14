/* U13 stats page tests: written before implementation (red-first).
 * fetch is stubbed; the view renders aggregates or the zero-games prompt. */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup } from '@solidjs/testing-library';
import type { StatsResponse } from '@mowkoban/api-contract';
import { StatsView } from '../src/stats/StatsView';
import { App } from '../src/app';

let fetchCalls: { url: string; init?: RequestInit }[];
let statsResponse: StatsResponse | null;

function stubFetch() {
  fetchCalls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      fetchCalls.push({ url, ...(init ? { init } : {}) });
      if (url.includes('/stats')) {
        if (!statsResponse) return { ok: false, status: 500, json: async () => ({}) } as Response;
        return { ok: true, status: 200, json: async () => statsResponse } as unknown as Response;
      }
      // The App-registration test renders the shell; ignore any other calls.
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    }),
  );
}

const FIXTURE: StatsResponse = {
  gamesPlayed: 12,
  averageOverOptimal: 1.75,
  best: 0,
  distribution: [4, 3, 2, 1, 0, 2],
  streak: 5,
};

beforeEach(() => {
  stubFetch();
  statsResponse = FIXTURE;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = '';
  localStorage.clear();
});

describe('StatsView with history', () => {
  it('renders games played, average (+N.N), best, and streak from /stats', async () => {
    const { findByTestId } = render(() => <StatsView />);
    const games = await findByTestId('stats-games');
    expect(games.textContent).toContain('12');
    expect((await findByTestId('stats-average')).textContent).toContain('+1.8');
    expect((await findByTestId('stats-best')).textContent).toContain('+0');
    expect((await findByTestId('stats-streak')).textContent).toContain('5');
    expect(fetchCalls.some((c) => c.url.endsWith('/api/v1/stats'))).toBe(true);
  });

  it('renders the distribution as one bar row per bucket with its count', async () => {
    const { findAllByTestId } = render(() => <StatsView />);
    const rows = await findAllByTestId('stats-bucket');
    expect(rows).toHaveLength(6);
    expect(rows[0]!.textContent).toContain('+0');
    expect(rows[0]!.textContent).toContain('4');
    expect(rows[5]!.textContent).toContain('+5');
    expect(rows[5]!.textContent).toContain('2');
    // Bars are CSS-only widths proportional to the max bucket.
    const bar = rows[0]!.querySelector('.stats__bar') as HTMLElement;
    expect(bar).toBeTruthy();
    expect(bar.style.width).toBe('100%');
  });

  it('sends the stored anonymous identity header when present', async () => {
    localStorage.setItem('mowkoban:anon-id', 'a'.repeat(32));
    const { findByTestId } = render(() => <StatsView />);
    await findByTestId('stats-games');
    const statsCall = fetchCalls.find((c) => c.url.endsWith('/api/v1/stats'));
    expect((statsCall?.init?.headers as Record<string, string>)['x-anon-id']).toBe('a'.repeat(32));
  });
});

describe('StatsView zero-games state', () => {
  it('shows the first-puzzle prompt instead of aggregates below one completed game', async () => {
    statsResponse = {
      gamesPlayed: 0,
      averageOverOptimal: null,
      best: null,
      distribution: [0, 0, 0, 0, 0, 0],
      streak: 0,
    };
    const { findByTestId, queryByTestId } = render(() => <StatsView />);
    const empty = await findByTestId('stats-empty');
    expect(empty.textContent).toMatch(/first puzzle/i);
    const link = empty.querySelector('a')!;
    expect(link.getAttribute('href')).toBe('#/');
    expect(queryByTestId('stats-games')).toBeNull();
    expect(queryByTestId('stats-bucket')).toBeNull();
  });

  it('falls back to the prompt when the stats fetch fails', async () => {
    statsResponse = null;
    const { findByTestId } = render(() => <StatsView />);
    expect(await findByTestId('stats-empty')).toBeTruthy();
  });
});

describe('registration in the app shell', () => {
  it("mounts the real StatsView as the 'stats' view", async () => {
    const { findByTestId } = render(() => <App />);
    window.location.hash = '#/stats';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    const view = await findByTestId('view-stats');
    expect(view).toBeTruthy();
    expect(await findByTestId('stats-games')).toBeTruthy(); // not the placeholder
  });
});
