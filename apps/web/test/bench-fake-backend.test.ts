/* U4: the bench's in-page backend answers the app, and nothing escapes.
 *
 * The load-bearing assertion is the last one in each group: no request the
 * played game makes reaches the network. R10 is the reason the Owner can play
 * the bench without consuming a daily attempt or moving the leaderboard that
 * a hundred other people see.
 */
import { describe, expect, it, afterEach, vi } from 'vitest';
import { API_PREFIX, isBetaDate, type LeaderboardResponse } from '@mowkoban/api-contract';
import { currentPuzzleDate } from '../src/attempt/date';
import { archiveDates, monthKey } from '../src/archive/dates';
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
  it('reads a size, a played flag, a signed-in flag and an archive flag out of the query', () => {
    expect(scenarioFromSearch('?size=16&played=1&signedIn=0&archive=1')).toEqual({
      size: 16,
      played: true,
      signedIn: false,
      archive: true,
    });
  });

  it('leaves the archive empty unless the query asks for it', () => {
    // The bench's default view is the one most changes are vetted against, so
    // a new toggle must not quietly change what opening the bench shows.
    expect(DEFAULT_SCENARIO.archive).toBe(false);
    expect(scenarioFromSearch('?size=6').archive).toBe(false);
  });

  it('falls back to the default for an unknown or missing size', () => {
    expect(scenarioFromSearch('?size=99').size).toBe(DEFAULT_SCENARIO.size);
    expect(scenarioFromSearch('').size).toBe(DEFAULT_SCENARIO.size);
  });

  it('survives a round trip through the query string', () => {
    const scenario = { size: LARGEST_BENCH_SIZE, played: true, signedIn: false, archive: true };
    expect(scenarioFromSearch(scenarioToSearch(scenario))).toEqual(scenario);
  });

  it('offers every board size the calendar can serve', () => {
    expect(BENCH_SIZES).toEqual([6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
    expect(LARGEST_BENCH_SIZE).toBe(16);
  });
});

describe('serving the board', () => {
  it('serves the scenario size, not whatever the calendar would give', async () => {
    install({ size: LARGEST_BENCH_SIZE, played: false, signedIn: true, archive: false });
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
    install({ size: 6, played: true, signedIn: true, archive: false });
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
    install({ size: 6, played: true, signedIn: true, archive: false });
    const result = await (await fetch(`${API_PREFIX}/result?date=2027-03-14`)).json();
    expect(result.date).toBe('2027-03-14');
    expect(result.wasted).toBe(4);
  });

  it('gives the recap to exactly one date, not to every date asked', async () => {
    install({ size: 6, played: true, signedIn: true, archive: false });
    expect((await fetch(`${API_PREFIX}/result?date=2026-09-01`)).status).toBe(200);
    // A second, different date is genuinely unplayed.
    expect((await fetch(`${API_PREFIX}/result?date=2026-08-20`)).status).toBe(404);
  });

  it('does not invent a recap when the scenario did not ask for one', async () => {
    install({ size: 6, played: false, signedIn: true, archive: false });
    expect((await fetch(`${API_PREFIX}/result?date=2026-09-01`)).status).toBe(404);
  });

  it('lists played dates for the archive', async () => {
    install({ size: 6, played: true, signedIn: true, archive: false });
    await fetch(`${API_PREFIX}/result?date=2026-09-01`);
    const list = await (await fetch(`${API_PREFIX}/results`)).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ date: '2026-09-01', late: false });
  });
});

/* U8: the own-route shapes, which have to match the other three fakes or the
 * bench renders a board the live app cannot produce. */
describe('the own route', () => {
  const PLAYED = '2026-08-30'; // archived relative to the pinned 2026-09-01
  const submit = async (directions: string[]) =>
    fetch(`${API_PREFIX}/score/submit`, {
      method: 'POST',
      body: JSON.stringify({ date: PLAYED, directions, clientElapsedMs: 1000 }),
    });

  it('serves the route a signed-in submit recorded, and says the date carries one', async () => {
    install({ size: 6, played: false, signedIn: true, archive: false });
    await submit(['U', 'D', 'L']);

    const solution = await (await fetch(`${API_PREFIX}/solution?date=${PLAYED}`)).json();
    expect(solution.ownRoute).toEqual(['U', 'D', 'L']);
    const list = await (await fetch(`${API_PREFIX}/results`)).json();
    expect(list.find((r: { date: string }) => r.date === PLAYED).hasRoute).toBe(true);
  });

  it('stores nothing for an anonymous submit, and OMITS the key rather than sending an empty one', async () => {
    // Server parity (score/routes.ts): an anonymous row carries no route, so
    // the bench must not invent one — the signed-out own-route behaviour is
    // exactly what an Owner would be vetting here.
    install({ size: 6, played: false, signedIn: false, archive: false });
    await submit(['U', 'D', 'L']);

    const solution = await (await fetch(`${API_PREFIX}/solution?date=${PLAYED}`)).json();
    expect(Object.keys(solution)).toEqual(['date', 'directions']);
    const list = await (await fetch(`${API_PREFIX}/results`)).json();
    expect(list.find((r: { date: string }) => r.date === PLAYED).hasRoute).toBe(false);
  });

  it('refuses an offer when nobody is signed in', async () => {
    /* Server parity (KTD9): POST /routes requires a SESSION, never an anon id
       -- an anonymous identity has no account for a route to follow, so there
       is nothing an upload could attach to. The bench was the one backend that
       accepted the offer anyway, which meant this branch had never been seen
       on the screen an Owner vets changes against. */
    install({ size: 6, played: false, signedIn: false, archive: false });
    await submit(['U', 'D', 'L']);

    const res = await fetch(`${API_PREFIX}/routes`, {
      method: 'POST',
      body: JSON.stringify({ routes: [{ date: PLAYED, directions: ['U', 'D', 'L'] }] }),
    });

    expect(res.status).toBe(401);
    const solution = await (await fetch(`${API_PREFIX}/solution?date=${PLAYED}`)).json();
    expect(solution.ownRoute).toBeUndefined();
  });

  it('attaches an offered route only to a date that already holds a result', async () => {
    /* Signed in, against the SEEDED archive: those dates hold a result and no
       route, which is the only state in which a fresh attach can happen -- a
       signed-in submit stores its own route on the way past. */
    install({ size: 6, played: false, signedIn: true, archive: true });
    const list = (await (await fetch(`${API_PREFIX}/results`)).json()) as {
      date: string;
      moves: number;
      hasRoute: boolean;
    }[];
    const target = list.find((r) => !r.hasRoute)!;
    expect(target, 'fixture: the archive seed should hold a route-less result').toBeDefined();

    // Length must equal the recorded move count or the referee refuses it.
    const directions = Array.from({ length: target.moves }, () => 'U');
    const res = await fetch(`${API_PREFIX}/routes`, {
      method: 'POST',
      body: JSON.stringify({
        routes: [
          { date: target.date, directions },
          { date: '2026-08-01', directions: ['R'] }, // never played here
        ],
      }),
    });
    expect(await res.json()).toEqual({ attached: 1 });

    const solution = await (
      await fetch(`${API_PREFIX}/solution?date=${target.date}`)
    ).json();
    expect(solution.ownRoute).toEqual(directions);

    // KTD4: re-sending the identical payload returns the identical count.
    const again = await fetch(`${API_PREFIX}/routes`, {
      method: 'POST',
      body: JSON.stringify({ routes: [{ date: target.date, directions }] }),
    });
    expect(await again.json()).toEqual({ attached: 1 });
  });

  it('refuses an offer whose length disagrees with the recorded result', async () => {
    /* The cheap half of the referee (R6). Without it the mock attached
       whatever it was handed, so no bench run could ever show a refusal. */
    install({ size: 6, played: false, signedIn: true, archive: true });
    const list = (await (await fetch(`${API_PREFIX}/results`)).json()) as {
      date: string;
      moves: number;
      hasRoute: boolean;
    }[];
    const target = list.find((r) => !r.hasRoute)!;

    const res = await fetch(`${API_PREFIX}/routes`, {
      method: 'POST',
      body: JSON.stringify({
        routes: [{ date: target.date, directions: Array.from({ length: target.moves + 1 }, () => 'U') }],
      }),
    });

    expect(await res.json()).toEqual({ attached: 0 });
    const solution = await (
      await fetch(`${API_PREFIX}/solution?date=${target.date}`)
    ).json();
    expect(solution.ownRoute).toBeUndefined();
  });

  it('leaves the seeded archive days route-less, so the archived board renders unchanged', async () => {
    // The seeded results were never played here, so any route for them would
    // be fabricated — and its length would have to track the wasted moves the
    // seed chose, or the recap would silently refuse to draw it.
    install({ size: 6, played: false, signedIn: true, archive: true });
    const list = (await (await fetch(`${API_PREFIX}/results`)).json()) as {
      date: string;
      hasRoute: boolean;
    }[];
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((entry) => entry.hasRoute === false)).toBe(true);
    for (const entry of list) {
      const solution = await (await fetch(`${API_PREFIX}/solution?date=${entry.date}`)).json();
      expect(solution).not.toHaveProperty('ownRoute');
    }
  });
});

describe('the archive scenario', () => {
  const CURRENT = '2026-09-01';
  const archived = { size: 6, played: false, signedIn: true, archive: true };

  const results = async (): Promise<{ date: string; beta?: boolean }[]> =>
    (await fetch(`${API_PREFIX}/results`)).json();
  const boardFor = async (date: string): Promise<LeaderboardResponse> =>
    (await fetch(`${API_PREFIX}/leaderboard?date=${date}`)).json();

  it('seeds nothing when the scenario did not ask for a history', async () => {
    install();
    expect(await results()).toEqual([]);
  });

  it('seeds days the archive list actually lists, and never the current puzzle', async () => {
    /* Asserted against the app's OWN range function rather than against dates
     * written out here. A seeded day the list does not show is a row the Owner
     * cannot click, and it would fail silently -- the archive would simply look
     * the way it does with the toggle off. */
    install(archived);
    const dates = (await results()).map((r) => r.date);
    expect(dates.length).toBeGreaterThanOrEqual(3);
    const listed = archiveDates(CURRENT, dates);
    for (const date of dates) {
      expect(date < CURRENT, `${date} must be in the past`).toBe(true);
      expect(listed, `${date} must be listed`).toContain(date);
      // R18: the control never appears on a beta date, so a beta seed would be
      // a played row that silently has nothing to open.
      expect(isBetaDate(date), `${date} must be official`).toBe(false);
    }
  });

  /** The newest date the Archive lists at `clockMs`: the day before the
   * current puzzle, whose month is the page the view opens on (the current
   * puzzle itself never appears -- it lives in Today). */
  const opensOnMonth = (clockMs: number): string => {
    const [y, m, d] = currentPuzzleDate(new Date(clockMs)).split('-').map(Number);
    return monthKey(new Date(Date.UTC(y!, m! - 1, d!) - 86_400_000).toISOString().slice(0, 10));
  };

  it('keeps every seeded day on the month page the archive opens on', async () => {
    /* The Archive pages by month, so "is this date listed" is no longer enough
     * -- the test above asserts against `archiveDates`, which has no month
     * filter, and would pass with the history split across two pages.
     *
     * Both clocks here sit EARLY in a month, which is the only place the fault
     * lives: offsets counted blindly back from the clock cross the month
     * boundary, and the Owner then lands on a page holding some of the seeded
     * history and not the rest. The suite's usual 2026-09-01 clock cannot see
     * it (its opening page is August, a full month behind the clock).
     *
     * 2026-09-05 has room for the seeds' own spacing; 2026-09-04 has room only
     * for the set, so it exercises the squeeze to consecutive days. */
    for (const clock of ['2026-09-05T12:00:00Z', '2026-09-04T12:00:00Z']) {
      cleanup?.();
      const at = Date.parse(clock);
      install(archived, () => at);
      const dates = (await results()).map((r) => r.date);
      const page = opensOnMonth(at);
      expect(dates.length, clock).toBeGreaterThanOrEqual(3);
      expect(new Set(dates).size, `${clock}: seeded days must be distinct`).toBe(dates.length);
      for (const date of dates) {
        expect(monthKey(date), `${clock}: ${date} is not on the ${page} page`).toBe(page);
      }
    }
  });

  it('keeps them on ONE page even when the opening month cannot hold them', async () => {
    /* At 2026-09-03 the Archive opens on September and that page lists two
     * dates, 09-02 and 09-01, for three seeded days. No seed can put the set on
     * the opening page, so it moves the whole set back a month instead of
     * splitting it: three rows one step away beats two here and one there. */
    install(archived, () => Date.parse('2026-09-03T12:00:00Z'));
    const dates = (await results()).map((r) => r.date);
    expect(dates.length).toBeGreaterThanOrEqual(3);
    expect(new Set(dates.map(monthKey)).size, `split across pages: ${dates.join(', ')}`).toBe(1);
  });

  it('gives every seeded day a board of its own, not a copy of the current one', async () => {
    install(archived);
    const dates = (await results()).map((r) => r.date);
    const boards = await Promise.all(dates.map(boardFor));
    for (const board of boards) {
      expect(board.viewerPlayed).toBe(true);
      expect(board.entries.filter((e) => e.you)).toHaveLength(1);
      // Every entry carries `late`; a client reads absence as UNKNOWN and
      // suppresses the very note one of these days exists to show.
      for (const entry of board.entries) expect(typeof entry.late).toBe('boolean');
    }
    const shapes = boards.map((b) => JSON.stringify(b.entries.map((e) => [e.late, e.result !== null])));
    expect(new Set(shapes).size).toBe(shapes.length);
  });

  it('covers the ranking, the late marker and the nobody-ranked note', async () => {
    /* The three states ArchiveStandings can render. If a seed stops producing
     * one of them, the bench stops being able to show it -- which is the whole
     * point of the toggle. */
    install(archived);
    const boards = await Promise.all((await results()).map((r) => boardFor(r.date)));
    const others = (b: LeaderboardResponse) => b.entries.filter((e) => !e.you);

    expect(boards.some((b) => others(b).every((e) => e.result !== null))).toBe(true);
    expect(
      boards.some((b) => others(b).some((e) => e.late && e.result === null) && others(b).some((e) => e.result !== null)),
    ).toBe(true);
    expect(boards.some((b) => others(b).length > 0 && others(b).every((e) => e.result === null))).toBe(true);
  });

  it('still serves today its own board', async () => {
    install({ size: 6, played: true, signedIn: true, archive: true });
    await fetch(`${API_PREFIX}/result?date=${CURRENT}`);
    const today = await boardFor(CURRENT);
    expect(today.viewerPlayed).toBe(true);
    expect(today.entries.map((e) => e.displayName)).toEqual(['Bench Owner', 'A Neighbour']);
  });
});

describe('the rest of the app', () => {
  it('answers the session probe according to the scenario', async () => {
    install({ size: 6, played: false, signedIn: true, archive: false });
    expect(await (await fetch(`${API_PREFIX}/me`)).json()).toMatchObject({ signedIn: true });
    cleanup?.();
    install({ size: 6, played: false, signedIn: false, archive: false });
    expect(await (await fetch(`${API_PREFIX}/me`)).json()).toEqual({ signedIn: false });
  });

  it('returns well-formed stats', async () => {
    install({ size: 6, played: true, signedIn: true, archive: false });
    await fetch(`${API_PREFIX}/result?date=2026-09-01`);
    const stats = await (await fetch(`${API_PREFIX}/stats`)).json();
    expect(stats.gamesPlayed).toBe(1);
    expect(stats.distribution).toHaveLength(6);
    expect(stats.best).toBe(4);
  });

  it('gates the leaderboard on whether the viewer played, like the real one', async () => {
    install({ size: 6, played: false, signedIn: true, archive: false });
    const unplayed = await (await fetch(`${API_PREFIX}/leaderboard?date=2026-09-01`)).json();
    expect(unplayed.viewerPlayed).toBe(false);
    expect(unplayed.entries).toEqual([]);

    cleanup?.();
    install({ size: 6, played: true, signedIn: true, archive: false });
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
    const { escaped } = install({ size: 6, played: true, signedIn: true, archive: false });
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
    /* Own-route recovery offers on every Archive and Leaderboard mount, so
     * this is a request the bench meets on the way to screens the Owner is
     * vetting. Unhandled, it would be the one call that escaped. */
    await fetch(`${API_PREFIX}/routes`, {
      method: 'POST',
      body: JSON.stringify({ routes: [{ date: '2026-09-01', directions: ['U'] }] }),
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
