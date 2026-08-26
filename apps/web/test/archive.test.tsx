/* U14 archive tests: written before implementation (red-first).
 *
 * The archive lists past dates (descending, today absent), shows played
 * results (+N with a late tag where late) merged from GET /api/v1/results,
 * and mounts AttemptFlow for a selected past date — behind AttemptFlow's own
 * Ready screen when unplayed, straight to its recap when a result exists.
 *
 * "Today" is pinned by faking only the Date object (timers stay real so
 * Testing Library's async utilities work untouched).
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@solidjs/testing-library';
import type { Level } from '@mowkoban/game-core/engine';
import type { ResultListEntry } from '@mowkoban/api-contract';
import { ArchiveView } from '../src/archive/ArchiveView';
import { currentPuzzleDate, isRouteRevealed } from '../src/attempt/date';
import { archiveDates } from '../src/archive/dates';
import { resetOverlaysForTest } from '../src/board/overlays';

/* Official-era fixture dates (post-launch; the list floors at 2026-08-17). */
const TODAY = '2026-09-14';
const YESTERDAY = '2026-09-13';

/* 1x3 fixture; solution R, R. */
function fixtureLevel(): Level {
  return {
    size: { rows: 1, cols: 3 },
    grid: [['Mowed', 'Grass', 'Grass']],
    start: { row: 0, col: 0 },
    fences: [],
  };
}

let listEntries: ResultListEntry[];
/** When set, the next GET /results rejects (network failure) once. */
let failListOnce: boolean;
/** When set, GET /results stalls until resolved (for the loading state). */
let holdList: { resolve: () => void } | null;
let fetchCalls: string[];

function response(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

function stubFetch() {
  fetchCalls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      fetchCalls.push(url);
      if (url.includes('/results')) {
        if (failListOnce) {
          failListOnce = false;
          throw new TypeError('network down');
        }
        if (holdList) {
          await new Promise<void>((resolve) => {
            holdList = { resolve };
          });
        }
        return response(200, listEntries);
      }
      if (url.startsWith('/puzzles/')) return response(200, fixtureLevel());
      if (url.includes('/result?date=')) {
        const date = url.split('date=')[1]!;
        const entry = listEntries.find((e) => e.date === date);
        return entry
          ? response(200, {
              date,
              moves: entry.moves,
              optimalMoves: entry.optimalMoves,
              wasted: 0,
              timeMs: 30000,
              late: entry.late,
            })
          : response(404, { code: 'not-found', message: 'no result', retryable: false });
      }
      if (url.includes('/solution?date=')) {
        // Mirrors the real gate: the route exists once the date's successor has
        // been released AND this identity holds a result for it.
        const date = url.split('date=')[1]!;
        const held = listEntries.some((e) => e.date === date);
        return held && isRouteRevealed(date, Date.now())
          ? response(200, { date, directions: ['R', 'R'] })
          : response(404, { code: 'not-found', message: 'no solution', retryable: false });
      }
      if (url.includes('/attempt/')) return response(200, { ok: true });
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00`));
  localStorage.clear();
  // Module state, so clearing storage alone would let one case's toggle reach
  // the next — and the route-reveal suite below depends on the default.
  resetOverlaysForTest();
  window.location.hash = '#/archive';
  listEntries = [];
  failListOnce = false;
  holdList = null;
  stubFetch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.location.hash = '';
});

function renderArchive() {
  return render(() => <ArchiveView />);
}

function navigate(hash: string) {
  window.location.hash = hash;
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

describe('archive list', () => {
  it('renders played rows with +N (late tagged) and unplayed rows, descending, today absent', async () => {
    listEntries = [
      { date: YESTERDAY, moves: 4, optimalMoves: 2, late: false },
      { date: '2026-09-11', moves: 5, optimalMoves: 2, late: true },
    ];
    const r = renderArchive();
    const list = await r.findByTestId('archive-list');
    const rows = [...list.querySelectorAll('[data-date]')];
    const dates = rows.map((row) => row.getAttribute('data-date'));

    // Today never appears; yesterday leads; strictly descending.
    expect(dates).not.toContain(TODAY);
    expect(dates[0]).toBe(YESTERDAY);
    expect([...dates].sort().reverse()).toEqual(dates);

    // Played rows show the deviation; late results carry a late tag.
    const played = rows.find((row) => row.getAttribute('data-date') === YESTERDAY)!;
    expect(played.textContent).toContain('+2');
    expect(played.textContent).not.toMatch(/late/i);
    const late = rows.find((row) => row.getAttribute('data-date') === '2026-09-11')!;
    expect(late.textContent).toContain('+3');
    expect(late.textContent).toMatch(/late/i);

    // Unplayed rows offer a play affordance.
    const unplayed = rows.find((row) => row.getAttribute('data-date') === '2026-09-12')!;
    expect(unplayed.textContent).toMatch(/play/i);
  });

  it('never lists dates before the first official puzzle for a fresh identity', async () => {
    listEntries = [];
    const r = renderArchive();
    const list = await r.findByTestId('archive-list');
    const dates = [...list.querySelectorAll('[data-date]')].map((row) => row.getAttribute('data-date'));
    // The default window (30 days back from 2026-09-14) would reach 2026-08-15,
    // but no puzzle exists before launch: the list bottoms at 2026-08-17.
    expect(dates[dates.length - 1]).toBe('2026-08-17');
    expect(dates).not.toContain('2026-08-16');
    expect(dates).not.toContain('2026-08-15');
  });

  it('keeps played Open Beta dates listed while dropping unplayed pre-launch dates', async () => {
    listEntries = [{ date: '2026-08-16', moves: 3, optimalMoves: 2, late: false, beta: true }];
    const r = renderArchive();
    const list = await r.findByTestId('archive-list');
    const dates = [...list.querySelectorAll('[data-date]')].map((row) => row.getAttribute('data-date'));
    // The played beta date stays (R20/AE7: a recorded game never vanishes)...
    expect(dates[dates.length - 1]).toBe('2026-08-16');
    // ...but its unplayed pre-launch neighbor is not offered.
    expect(dates).not.toContain('2026-08-15');
    // The contiguous unplayed range still bottoms at the first official date.
    expect(dates).toContain('2026-08-17');
  });

  it('shows skeleton rows while the results fetch is in flight', async () => {
    holdList = { resolve: () => {} };
    const r = renderArchive();
    expect(await r.findByTestId('archive-loading')).toBeTruthy();
    expect(r.queryByTestId('archive-list')).toBeNull();
  });

  it('shows an error message with a retry button on fetch failure; retry refetches', async () => {
    failListOnce = true;
    listEntries = [{ date: YESTERDAY, moves: 4, optimalMoves: 2, late: false }];
    const r = renderArchive();
    const error = await r.findByTestId('archive-error');
    expect(error.textContent).toMatch(/couldn.t load|failed/i);

    fireEvent.click(r.getByRole('button', { name: /retry|try again/i }));
    const list = await r.findByTestId('archive-list');
    expect(list.querySelector(`[data-date="${YESTERDAY}"]`)!.textContent).toContain('+2');
  });
});

describe('Open Beta in the archive (U4)', () => {
  it('tags beta rows from the row beta field, beside the late tag', async () => {
    listEntries = [
      { date: YESTERDAY, moves: 4, optimalMoves: 2, late: false, beta: true },
      { date: '2026-08-11', moves: 5, optimalMoves: 2, late: true },
    ];
    const r = renderArchive();
    const list = await r.findByTestId('archive-list');
    const betaRow = list.querySelector(`[data-date="${YESTERDAY}"]`)!;
    expect(betaRow.querySelector('.archive__beta')).toBeTruthy();
    expect(betaRow.textContent).toMatch(/beta/i);
    const plainRow = list.querySelector('[data-date="2026-08-11"]')!;
    expect(plainRow.querySelector('.archive__beta')).toBeNull();
    expect(plainRow.textContent).not.toMatch(/beta/i);
  });

  it('the day banner for a beta date says results don\'t count, without asserting lateness', async () => {
    listEntries = [];
    const r = renderArchive();
    await r.findByTestId('archive-list');
    navigate('#/archive/2026-08-16'); // < OPEN_BETA_END_DATE
    await r.findByTestId('attempt-ready');
    expect(r.container.textContent).toMatch(/don't count toward streaks or history/i);
  });

  /* R1. The archive-play banner is gone. It warned a player about to START an
   * archive run, but the same view is what a player revisiting a weeks-old
   * result sees, where the warning is moot.
   *
   * The lateness CLAIM is not gone, only this pre-emptive statement of it: the
   * result screen still reports "counts as late" (attempt.test.tsx) and the
   * archive list still tags the row (e2e/archive.spec.ts). This assertion is the
   * official-date branch — the only one that ever carried the banner — so it
   * fails if the banner is reinstated. */
  it('the day banner makes no lateness claim on a genuinely archived official date', async () => {
    vi.setSystemTime(new Date('2026-08-20T12:00:00'));
    listEntries = [];
    const r = renderArchive();
    await r.findByTestId('archive-list');
    navigate('#/archive/2026-08-18'); // official, archived
    await r.findByTestId('attempt-ready');
    expect(r.container.textContent).not.toMatch(/record as late|count as official/i);
  });
});

describe('archive day selection', () => {
  it('clicking an unplayed date mounts AttemptFlow behind its Ready screen for that date', async () => {
    listEntries = [];
    const r = renderArchive();
    await r.findByTestId('archive-list');

    const row = r.container.querySelector(`[data-date="${YESTERDAY}"] a`)!;
    navigate(row.getAttribute('href')!);

    const ready = await r.findByTestId('attempt-ready');
    expect(ready.textContent).toContain(YESTERDAY);
  });

  it('a played date shows its recap (result short-circuits AttemptFlow)', async () => {
    listEntries = [{ date: YESTERDAY, moves: 4, optimalMoves: 2, late: true }];
    const r = renderArchive();
    await r.findByTestId('archive-list');

    const row = r.container.querySelector(`[data-date="${YESTERDAY}"] a`)!;
    navigate(row.getAttribute('href')!);

    const recap = await r.findByTestId('attempt-recap');
    expect(recap.textContent).toContain(YESTERDAY);
    expect(recap.textContent).toContain('+2');
    // Late labeling is the server's: the recap context carries the late marker.
    expect(recap.textContent).toMatch(/late/i);
  });

  it('back navigation returns from a day to the list', async () => {
    listEntries = [];
    const r = renderArchive();
    await r.findByTestId('archive-list');
    navigate(`#/archive/${YESTERDAY}`);
    await r.findByTestId('attempt-ready');

    const back = r.getByRole('link', { name: /back|archive/i });
    navigate(back.getAttribute('href')!);
    expect(await r.findByTestId('archive-list')).toBeTruthy();
  });
});

/* R8 / AE8: the defect this whole change exists to remove.
 *
 * On 2026-08-18 the archive held a date with a recorded result and no route:
 * the client archived at local midnight while the server would not reveal for
 * another 61 hours. Both boundaries are now the successor's release instant,
 * so the state should be unreachable. Asserting it at the RENDERING level
 * matters — the pure-logic version of this check is close to true by
 * construction, because archiveDates and isRouteRevealed cut at the same place.
 */
describe('archive route reveal (R8/AE8)', () => {
  /** Every archived date in the fixture renders its optimal route, and none
   * renders a waiting state — because no waiting state exists. */
  async function expectEveryArchivedDateShowsItsRoute(dates: string[]) {
    for (const date of dates) {
      cleanup();
      window.location.hash = `#/archive/${date}`;
      const r = render(() => <ArchiveView />);
      const recap = await r.findByTestId('attempt-recap');
      expect(recap.textContent, `${date} recap`).toContain(date);
      await vi.waitFor(() =>
        // Depends on the optimal-route flag defaulting on, which the file's
        // beforeEach restores. Without that reset an earlier case's toggle
        // would fail this for a reason unrelated to route reveal.
        expect(r.container.querySelector('.board__path--optimal'), `${date} route`).toBeTruthy(),
      );
      expect(r.container.textContent, `${date} unlock copy`).not.toMatch(/unlock|not yet|coming/i);
    }
  }

  it('shows the route for every played archived date', async () => {
    const dates = ['2026-09-13', '2026-09-12', '2026-09-11'];
    listEntries = dates.map((date) => ({
      date,
      moves: 4,
      optimalMoves: 2,
      late: false,
    })) as ResultListEntry[];

    // Precondition: the list really does contain these, and none is current.
    const listed = archiveDates(currentPuzzleDate(), dates);
    for (const date of dates) expect(listed).toContain(date);
    expect(listed).not.toContain(currentPuzzleDate());

    await expectEveryArchivedDateShowsItsRoute(dates);
  });

  // The 25-hour day. A reveal defined as "release + 24h" rather than "the
  // successor's release" would still be hiding 2026-11-01's route here.
  it('shows the route across the fall-back DST transition', async () => {
    vi.setSystemTime(new Date('2026-11-03T12:00:00Z'));
    const dates = ['2026-11-01', '2026-11-02'];
    listEntries = dates.map((date) => ({
      date,
      moves: 3,
      optimalMoves: 2,
      late: false,
    })) as ResultListEntry[];

    expect(currentPuzzleDate()).toBe('2026-11-03');
    await expectEveryArchivedDateShowsItsRoute(dates);
  });

  // The complement: the current puzzle is not in the archive and its route is
  // not fetchable, so "no route" and "in the archive" never coincide.
  it('does not reveal the current puzzle route', async () => {
    listEntries = [{ date: TODAY, moves: 4, optimalMoves: 2, late: false }] as ResultListEntry[];
    expect(archiveDates(currentPuzzleDate(), [TODAY])).not.toContain(TODAY);
    expect(isRouteRevealed(TODAY, Date.now())).toBe(false);
  });
});
