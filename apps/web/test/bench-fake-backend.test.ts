/* U4: the bench's in-page backend answers the app, and nothing escapes.
 *
 * The load-bearing assertion is the last one in each group: no request the
 * played game makes reaches the network. R10 is the reason the Owner can play
 * the bench without consuming a daily attempt or moving the leaderboard that
 * a hundred other people see.
 */
import { describe, expect, it, afterEach, vi } from 'vitest';
import { API_PREFIX } from '@mowkoban/api-contract';
import {
  BENCH_SIZES,
  DEFAULT_SCENARIO,
  LARGEST_BENCH_SIZE,
  installFakeBackend,
  scenarioFromSearch,
  scenarioToSearch,
} from '../src/bench/fakeBackend';
import { OWNER_PROBE_PATH } from '../src/bench/gate';

/** Replaces window.fetch with a spy, installs the fake over it, and returns
 * both so a test can prove what did and did not escape. */
function withBackend(scenario = DEFAULT_SCENARIO, now = () => Date.parse('2026-09-01T12:00:00Z')) {
  const escaped = vi.fn(async () => new Response('{}', { status: 200 }));
  window.fetch = escaped as unknown as typeof fetch;
  const uninstall = installFakeBackend(scenario, now);
  return { escaped, uninstall };
}

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

const install = (...args: Parameters<typeof withBackend>) => {
  const handle = withBackend(...args);
  cleanup = handle.uninstall;
  return handle;
};

describe('scenario round-trip', () => {
  it('reads a size, a played flag and a signed-in flag out of the query', () => {
    expect(scenarioFromSearch('?size=16&played=1&signedIn=0')).toEqual({
      size: 16,
      played: true,
      signedIn: false,
    });
  });

  it('falls back to the default for an unknown or missing size', () => {
    expect(scenarioFromSearch('?size=99').size).toBe(DEFAULT_SCENARIO.size);
    expect(scenarioFromSearch('').size).toBe(DEFAULT_SCENARIO.size);
  });

  it('survives a round trip through the query string', () => {
    const scenario = { size: LARGEST_BENCH_SIZE, played: true, signedIn: false };
    expect(scenarioFromSearch(scenarioToSearch(scenario))).toEqual(scenario);
  });

  it('offers every board size the calendar can serve', () => {
    expect(BENCH_SIZES).toEqual([6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
    expect(LARGEST_BENCH_SIZE).toBe(16);
  });
});

describe('serving the board', () => {
  it('serves the scenario size, not whatever the calendar would give', async () => {
    install({ size: LARGEST_BENCH_SIZE, played: false, signedIn: true });
    const level = await (await fetch('/puzzles/2026-09-01.json')).json();
    expect(level.size).toEqual({ rows: 16, cols: 16 });
  });

  it('hands over only the stripped level — no optimum, no route', async () => {
    install();
    const level = await (await fetch('/puzzles/2026-09-01.json')).json();
    expect(Object.keys(level).sort()).toEqual(['fences', 'grid', 'size', 'start']);
    expect(JSON.stringify(level)).not.toContain('optimalMoves');
    expect(JSON.stringify(level)).not.toContain('directions');
  });
});

describe('result lifecycle', () => {
  it('has no result for an unplayed day', async () => {
    install();
    expect((await fetch(`${API_PREFIX}/result?date=2026-09-01`)).status).toBe(404);
  });

  it('records a submitted run and then reports it', async () => {
    install();
    const submit = await fetch(`${API_PREFIX}/score/submit`, {
      method: 'POST',
      body: JSON.stringify({ date: '2026-09-01', directions: Array(40).fill('U'), clientElapsedMs: 61_000 }),
    });
    const scored = await submit.json();
    expect(scored.moves).toBe(40);
    expect(scored.optimalMoves).toBeGreaterThan(0);
    expect(scored.wasted).toBe(Math.max(0, 40 - scored.optimalMoves));

    const result = await (await fetch(`${API_PREFIX}/result?date=2026-09-01`)).json();
    expect(result.moves).toBe(40);
  });

  it('starts on the recap when the scenario asks for a finished day', async () => {
    install({ size: 6, played: true, signedIn: true });
    const result = await (await fetch(`${API_PREFIX}/result?date=2026-09-01`)).json();
    expect(result.moves).toBe(result.optimalMoves + 4);
    expect(result.wasted).toBe(4);
  });

  it('gives the recap to whatever date the app asks about', async () => {
    /* The bug this replaced: the recap was seeded against a date this module
     * computed, and the app asks about a different one -- a puzzle date turns
     * over at midnight US Central while the view's date follows the viewer, so
     * west of Central they disagree every evening. The symptom was a blank
     * Ready screen, not an error. Answering the question actually asked cannot
     * drift, whatever date that is. */
    install({ size: 6, played: true, signedIn: true });
    const result = await (await fetch(`${API_PREFIX}/result?date=2027-03-14`)).json();
    expect(result.date).toBe('2027-03-14');
    expect(result.wasted).toBe(4);
  });

  it('gives the recap to exactly one date, not to every date asked', async () => {
    install({ size: 6, played: true, signedIn: true });
    expect((await fetch(`${API_PREFIX}/result?date=2026-09-01`)).status).toBe(200);
    // A second, different date is genuinely unplayed.
    expect((await fetch(`${API_PREFIX}/result?date=2026-08-20`)).status).toBe(404);
  });

  it('does not invent a recap when the scenario did not ask for one', async () => {
    install({ size: 6, played: false, signedIn: true });
    expect((await fetch(`${API_PREFIX}/result?date=2026-09-01`)).status).toBe(404);
  });

  it('lists played dates for the archive', async () => {
    install({ size: 6, played: true, signedIn: true });
    await fetch(`${API_PREFIX}/result?date=2026-09-01`);
    const list = await (await fetch(`${API_PREFIX}/results`)).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ date: '2026-09-01', late: false });
  });
});

describe('the rest of the app', () => {
  it('answers the session probe according to the scenario', async () => {
    install({ size: 6, played: false, signedIn: true });
    expect(await (await fetch(`${API_PREFIX}/me`)).json()).toMatchObject({ signedIn: true });
    cleanup?.();
    install({ size: 6, played: false, signedIn: false });
    expect(await (await fetch(`${API_PREFIX}/me`)).json()).toEqual({ signedIn: false });
  });

  it('returns well-formed stats', async () => {
    install({ size: 6, played: true, signedIn: true });
    await fetch(`${API_PREFIX}/result?date=2026-09-01`);
    const stats = await (await fetch(`${API_PREFIX}/stats`)).json();
    expect(stats.gamesPlayed).toBe(1);
    expect(stats.distribution).toHaveLength(6);
    expect(stats.best).toBe(4);
  });

  it('gates the leaderboard on whether the viewer played, like the real one', async () => {
    install({ size: 6, played: false, signedIn: true });
    const unplayed = await (await fetch(`${API_PREFIX}/leaderboard?date=2026-09-01`)).json();
    expect(unplayed.viewerPlayed).toBe(false);
    expect(unplayed.entries).toEqual([]);

    cleanup?.();
    install({ size: 6, played: true, signedIn: true });
    await fetch(`${API_PREFIX}/result?date=2026-09-01`);
    const played = await (await fetch(`${API_PREFIX}/leaderboard?date=2026-09-01`)).json();
    expect(played.viewerPlayed).toBe(true);
    expect(played.entries.filter((e: { you: boolean }) => e.you)).toHaveLength(1);
  });

  it('accepts attempt pings and the visit beacon', async () => {
    install();
    expect((await fetch(`${API_PREFIX}/attempt/start`, { method: 'POST' })).status).toBe(200);
    expect((await fetch(`${API_PREFIX}/beacon`, { method: 'POST' })).status).toBe(204);
  });

  it('names an endpoint nobody anticipated instead of letting it escape', async () => {
    const { escaped } = install();
    const res = await fetch(`${API_PREFIX}/something/new`);
    expect(res.status).toBe(404);
    expect((await res.json()).code).toBe('unmocked-endpoint');
    expect(escaped).not.toHaveBeenCalled();
  });
});

describe('what reaches the network', () => {
  it('lets the gate probe through — it is the one call that must be real', async () => {
    const { escaped } = install();
    await fetch(OWNER_PROBE_PATH);
    expect(escaped).toHaveBeenCalledOnce();
  });

  it('lets nothing the game does reach the network', async () => {
    const { escaped } = install({ size: 6, played: true, signedIn: true });
    await fetch('/puzzles/2026-09-01.json');
    await fetch(`${API_PREFIX}/me`);
    await fetch(`${API_PREFIX}/result?date=2026-09-01`);
    await fetch(`${API_PREFIX}/results`);
    await fetch(`${API_PREFIX}/stats`);
    await fetch(`${API_PREFIX}/leaderboard?date=2026-09-01`);
    await fetch(`${API_PREFIX}/solution?date=2026-09-01`);
    await fetch(`${API_PREFIX}/attempt/start`, { method: 'POST' });
    await fetch(`${API_PREFIX}/beacon`, { method: 'POST' });
    await fetch(`${API_PREFIX}/score/submit`, {
      method: 'POST',
      body: JSON.stringify({ date: '2026-09-01', directions: ['U'], clientElapsedMs: 1 }),
    });
    // R10, stated as one assertion: the live API and its data are untouched.
    expect(escaped).not.toHaveBeenCalled();
  });

  it('restores the original fetch when uninstalled', async () => {
    const { escaped, uninstall } = withBackend();
    uninstall();
    await fetch('/puzzles/2026-09-01.json');
    expect(escaped).toHaveBeenCalledOnce();
  });
});
