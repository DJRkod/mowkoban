/* U4: a session already open when the boundary passes (AE8).
 *
 * Separate from season.test.ts, which drives the resolver directly. The claim
 * here is about the WIRING — that something is actually subscribed to a clock,
 * and that it is subscribed at the shell rather than on an attempt screen. A
 * resolver test cannot make that claim: it calls resolveTheme itself.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, cleanup } from '@solidjs/testing-library';
import { releaseInstantMs } from '@mowkoban/api-contract';
import { App } from '../src/app';
import {
  activeThemeId,
  registerTheme,
  resetThemesForTest,
  type Theme,
  type ThemeSeason,
} from '../src/styles/themes';
import { resolveTheme, resetSeasonForTest } from '../src/styles/season';
import { resetRunPhaseForTest } from '../src/attempt/runPhase';
import { isSeasonEarned, noteFinishedDates, resetUnlockForTest } from '../src/styles/unlock';

const SEASON: ThemeSeason = {
  activation: '10-31',
  firstListed: '2026-10-31',
  policy: 'override',
};

function spookyTheme(): Theme {
  const sprites = {
    mowed1: '/tiles/spooky/mowed1.png',
    grass1: '/tiles/spooky/grass1.png',
    tallgrass1: '/tiles/spooky/tallgrass1.png',
    rock1: '/tiles/spooky/rock1.png',
    mowrioU: '/tiles/spooky/mowrio-u.png',
    mowrioD: '/tiles/spooky/mowrio-d.png',
    mowrioL: '/tiles/spooky/mowrio-l.png',
    mowrioR: '/tiles/spooky/mowrio-r.png',
    fenceLeft: '/tiles/spooky/fence-left.png',
    fenceRight: '/tiles/spooky/fence-right.png',
    fenceTop: '/tiles/spooky/fence-top.png',
    fenceBottom: '/tiles/spooky/fence-bottom.png',
  };
  return {
    id: 'spooky',
    name: 'SPOOKY',
    thumbnail: sprites.mowrioD,
    variants: { rock: 1, mowed: 1, grass: 1, tallgrass: 1 },
    sprites,
    season: SEASON,
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetThemesForTest();
  resetUnlockForTest();
  resetRunPhaseForTest();
  resetSeasonForTest();
  localStorage.clear();
  window.location.hash = '';
});

describe('a session open across the boundary (U4, AE8/R4)', () => {
  it('repaints without a reload, on a view with no attempt mounted', () => {
    // #/about deliberately: every existing `useNowTick` caller is an attempt
    // surface, so if the subscription lived there a player sitting on About,
    // Archive or Leaderboard at midnight would have no subscriber at all and
    // would stay on yesterday's art until they navigated.
    const boundary = releaseInstantMs('2026-10-31');
    vi.useFakeTimers();
    vi.setSystemTime(boundary - 5000);

    registerTheme(spookyTheme());
    resolveTheme(); // boot, as main.tsx does before first render
    window.location.hash = '#/about';

    render(() => <App />);
    expect(activeThemeId(), 'before the boundary').toBe('ph');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);

    // The clock moves and the shell's one-second tick fires.
    vi.setSystemTime(boundary + 1000);
    vi.advanceTimersByTime(1000);

    expect(activeThemeId(), 'after the boundary, no reload').toBe('spooky');
    expect(document.documentElement.getAttribute('data-theme')).toBe('spooky');
  });

  it('keeps repainting after the shell has been open a while', () => {
    // Guards against a subscription that fires once. An interval cleared after
    // its first callback would satisfy the test above and fail here.
    const boundary = releaseInstantMs('2026-10-31');
    vi.useFakeTimers();
    vi.setSystemTime(boundary - 5000);
    registerTheme(spookyTheme());
    resolveTheme();
    window.location.hash = '#/about';
    render(() => <App />);

    vi.advanceTimersByTime(3000);
    expect(activeThemeId(), 'still before the boundary').toBe('ph');

    vi.setSystemTime(boundary + 1000);
    vi.advanceTimersByTime(1000);
    expect(activeThemeId()).toBe('spooky');
  });
});

describe('the shell confirms the unlock against the account (U9, R26)', () => {
  /** Answer /results with these rows, and report whether it was asked. */
  function stubResults(rows: { date: string }[]) {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        if (url.includes('/results')) {
          return new Response(JSON.stringify(rows), { status: 200 });
        }
        return new Response('{}', { status: 200 });
      }),
    );
    return { resultsAsked: () => calls.filter((u) => u.includes('/results')).length };
  }

  it('earns the theme from the account, which is what carries it to a new device', async () => {
    // The device record is absent here, exactly as it is on a second phone.
    const { resultsAsked } = stubResults([{ date: '2026-10-31' }]);
    vi.useFakeTimers();
    vi.setSystemTime(releaseInstantMs('2026-11-05'));
    registerTheme(spookyTheme());
    window.location.hash = '#/about';

    render(() => <App />);
    await vi.waitFor(() => expect(isSeasonEarned('10-31')).toBe(true));
    expect(resultsAsked()).toBeGreaterThan(0);
  });

  it('does not ask before the theme could be offered at all', async () => {
    // Nothing to ask about in the weeks between shipping the art and revealing
    // it, so those sessions carry no extra request.
    const { resultsAsked } = stubResults([{ date: '2026-10-31' }]);
    vi.useFakeTimers();
    vi.setSystemTime(releaseInstantMs('2026-10-20'));
    registerTheme(spookyTheme());
    window.location.hash = '#/about';

    render(() => <App />);
    await vi.advanceTimersByTimeAsync(50);
    expect(resultsAsked()).toBe(0);
  });

  it('does not ask when the device already knows the theme is earned', async () => {
    const { resultsAsked } = stubResults([{ date: '2026-10-31' }]);
    vi.useFakeTimers();
    vi.setSystemTime(releaseInstantMs('2026-11-05'));
    registerTheme(spookyTheme());
    noteFinishedDates([{ date: '2026-10-31' }], ['10-31']);
    window.location.hash = '#/about';

    render(() => <App />);
    await vi.advanceTimersByTimeAsync(50);
    expect(resultsAsked()).toBe(0);
  });

  it('a refused request leaves the app working and the theme simply unearned', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('nope', { status: 500 })),
    );
    vi.useFakeTimers();
    vi.setSystemTime(releaseInstantMs('2026-11-05'));
    registerTheme(spookyTheme());
    window.location.hash = '#/about';

    const { getByRole } = render(() => <App />);
    await vi.advanceTimersByTimeAsync(50);
    expect(getByRole('heading', { name: 'Mowkoban' })).toBeTruthy();
    expect(isSeasonEarned('10-31')).toBe(false);
  });
});
