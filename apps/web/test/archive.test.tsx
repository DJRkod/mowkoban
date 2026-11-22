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
import type {
  LeaderboardEntry,
  LeaderboardResponse,
  ResultListEntry,
  RouteUploadRequest,
} from '@mowkoban/api-contract';
import { MAX_ROUTE_UPLOAD_ENTRIES, ROUTE_RECOVERY_END_DATE } from '@mowkoban/api-contract';
import { ArchiveView, SIGNED_IN_TIMEOUT_MS } from '../src/archive/ArchiveView';
import { currentPuzzleDate, isRouteRevealed } from '../src/attempt/date';
import {
  archiveDates,
  archiveMonths,
  FIRST_ARCHIVE_DATE,
  monthKey,
  monthLabel,
} from '../src/archive/dates';
import { resetOverlaysForTest } from '../src/board/overlays';
import { clearJudgedRoutes } from '../src/attempt/routeRecovery';

/* Official-era fixture dates (post-launch; the list floors at 2026-08-17). */
const TODAY = '2026-09-14';
const YESTERDAY = '2026-09-13';

/* A clock standing inside the first official month, for the cases whose
 * subject is the floor itself or a date just above or below it.
 *
 * The view pages a month at a time and opens on the NEWEST month, so under the
 * file's `TODAY` the page is September and 2026-08-17 is simply not on it.
 * These cases pin their own clock into August instead of stepping the pager:
 * they are assertions about the floor and about the beta tag, and routing them
 * through a step control would make a pager regression fail tests that have
 * nothing to do with paging. Same reasoning as U1's per-case clocks below.
 *
 * 2026-08-31 is late enough that the whole official range to date (2026-08-30
 * down to the 2026-08-17 floor) is one page, and no September exists at all. */
const IN_FIRST_MONTH = '2026-08-31T12:00:00';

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
/** What GET /me reports. The archive list works signed out, but the per-row
 * leaderboard control does not — GET /leaderboard requires a session. */
let signedIn: boolean;
/** Per-date GET /leaderboard bodies; any date not listed serves an empty board. */
let boards: Record<string, LeaderboardResponse>;
/** Dates whose GET /leaderboard fails, for the panel's error state. */
let failBoard: Set<string>;
/** Bodies of the fire-and-forget POST /beacon calls (U9's open counter). */
let beaconBodies: { kind: string }[];
/** When set, every POST /beacon rejects: analytics must never affect play. */
let failBeacon: boolean;
/** Bodies of the fire-and-forget POST /routes offers (U5's own-route recovery). */
let routeUploads: RouteUploadRequest[];
/** When set, every POST /routes rejects: recovery must never affect the view. */
let failRouteUpload: boolean;
/** Status for POST /routes. A 500 is a server that ANSWERED and declined to
 * act, which the thrown-network knob above cannot stand in for. */
let routeUploadStatus: number;
/** When set, POST /routes stalls until released (nothing may wait on it). */
let holdRouteUpload: { release: () => void } | null;
/** When set, GET /me never answers - it settles only if the caller aborts it. */
let holdMe: boolean;

function response(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

function stubFetch() {
  fetchCalls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      fetchCalls.push(url);
      if (url.endsWith('/me')) {
        /* Fetch parity for the stalled case: a real request that never
           answers settles only when its signal aborts, and then it REJECTS.
           A stub that ignored `init.signal` would pass a caller that merely
           raced a timer and never cancelled anything. */
        if (holdMe) {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('The operation was aborted.', 'AbortError')),
            );
          });
        }
        return response(200, { signedIn });
      }
      if (url.endsWith('/routes')) {
        // Recorded before the failure and stall branches: what the silence
        // cases need to assert is that an offer was ATTEMPTED and swallowed.
        const body = JSON.parse(String(init?.body)) as RouteUploadRequest;
        routeUploads.push(body);
        if (failRouteUpload) throw new TypeError('network down');
        if (holdRouteUpload) {
          await new Promise<void>((resolve) => {
            holdRouteUpload = { release: resolve };
          });
        }
        if (routeUploadStatus !== 200) {
          return response(routeUploadStatus, {
            code: 'INTERNAL',
            message: 'nope',
            retryable: true,
          });
        }
        return response(200, { attached: body.routes.length });
      }
      if (url.endsWith('/beacon')) {
        // Recorded before the failure branch: a beacon that was ATTEMPTED and
        // then failed is what the swallowing case needs to assert.
        beaconBodies.push(JSON.parse(String(init?.body)) as { kind: string });
        if (failBeacon) throw new TypeError('network down');
        return response(200, { ok: true });
      }
      if (url.includes('/leaderboard')) {
        const date = url.split('date=')[1]!;
        if (failBoard.has(date)) {
          return response(500, { code: 'server-error', message: 'boom', retryable: true });
        }
        return response(200, boards[date] ?? { date, viewerPlayed: true, entries: [] });
      }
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
  // Same reason, one module over: the judged-offers set lives for a page's
  // life, so without this an early case's offer would silently suppress a
  // later case's.
  clearJudgedRoutes();
  window.location.hash = '#/archive';
  listEntries = [];
  failListOnce = false;
  holdList = null;
  signedIn = true;
  boards = {};
  failBoard = new Set();
  beaconBodies = [];
  failBeacon = false;
  routeUploads = [];
  failRouteUpload = false;
  routeUploadStatus = 200;
  holdRouteUpload = null;
  holdMe = false;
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
  /* U6/R12: a row for a run that beat the date's stated optimum. Reachable only
   * on a hand-authored board, whose optimum is carried rather than being a floor
   * the board cannot beat. Unclamped this renders `+-1`. */
  it('clamps a below-optimum row to +0 rather than rendering a negative', async () => {
    listEntries = [
      { date: YESTERDAY, moves: 2, optimalMoves: 3, late: false },
      // The non-vacuity pin: an ordinary row in the same list must still show
      // its real deviation, so a clamp that always returned 0 fails here.
      { date: '2026-09-11', moves: 5, optimalMoves: 2, late: false },
    ];
    const r = renderArchive();
    const list = await r.findByTestId('archive-list');
    const rows = [...list.querySelectorAll('[data-date]')];

    const beaten = rows.find((row) => row.getAttribute('data-date') === YESTERDAY)!;
    expect(beaten.textContent).toContain('+0');
    expect(beaten.textContent).not.toContain('+-');

    const ordinary = rows.find((row) => row.getAttribute('data-date') === '2026-09-11')!;
    expect(ordinary.textContent).toContain('+3');
  });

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
    // In August, so the page the view opens on is the one holding the floor.
    vi.setSystemTime(new Date(IN_FIRST_MONTH));
    listEntries = [];
    const r = renderArchive();
    const list = await r.findByTestId('archive-list');
    const dates = [...list.querySelectorAll('[data-date]')].map((row) => row.getAttribute('data-date'));
    // The range is unbounded below except for the floor, and the calendar
    // carries on past 2026-08-17: without the floor this page would keep
    // listing dates no puzzle exists for. It bottoms at the first official one.
    expect(dates[dates.length - 1]).toBe('2026-08-17');
    expect(dates).not.toContain('2026-08-16');
    expect(dates).not.toContain('2026-08-15');
  });

  it('keeps played Open Beta dates listed while dropping unplayed pre-launch dates', async () => {
    // In August, so the page the view opens on is the one holding the floor
    // and the played beta date just below it.
    vi.setSystemTime(new Date(IN_FIRST_MONTH));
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

/* U1 (R1/R2/R3): the range `archiveDates` covers, now that nothing windows it.
 *
 * Every case here pins its OWN clock, well above the file's `TODAY`. That is
 * load-bearing rather than tidy: `TODAY` (2026-09-14) sits 28 days above the
 * floor, so under it "older than thirty days" is also "below the floor" and a
 * date of that age is absent whether a window exists or not — an assertion
 * written under `TODAY` would be red before AND after this change and would
 * prove nothing about it. The clock is also the real input: the current puzzle
 * date is read from it through `currentPuzzleDate()`, not written out.
 */
describe('archive range (U1)', () => {
  /** Days between two ISO dates, for the age pins below. */
  function daysBetween(fromIso: string, toIso: string): number {
    return (Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000;
  }

  it('R1: lists a never-played date more than thirty days old for a fresh identity', () => {
    vi.setSystemTime(new Date('2026-11-16T12:00:00'));
    const current = currentPuzzleDate();
    expect(current).toBe('2026-11-16');

    const OLD = '2026-10-05';
    /* The clock's meaningfulness, pinned rather than asserted in a comment:
       OLD is older than the deleted window AND above the floor, so its
       presence can only be decided by the window's absence. */
    expect(daysBetween(OLD, current)).toBeGreaterThan(30);
    expect(OLD > FIRST_ARCHIVE_DATE).toBe(true);

    expect(archiveDates(current, [])).toContain(OLD);
  });

  it('R1: the oldest listed date for a fresh identity is the first official puzzle', () => {
    vi.setSystemTime(new Date('2026-11-16T12:00:00'));
    const listed = archiveDates(currentPuzzleDate(), []);
    expect(listed.at(-1)).toBe(FIRST_ARCHIVE_DATE);
    // Non-vacuity: the range really does span the whole official era, not one
    // date that happens to equal the floor.
    expect(listed).toHaveLength(daysBetween(FIRST_ARCHIVE_DATE, '2026-11-16'));
  });

  it('R2: a played pre-floor beta date stays listed, and unplayed pre-floor dates do not appear', () => {
    vi.setSystemTime(new Date('2026-11-16T12:00:00'));
    const PLAYED_BETA = '2026-08-10';
    expect(PLAYED_BETA < FIRST_ARCHIVE_DATE).toBe(true);

    const listed = archiveDates(currentPuzzleDate(), [PLAYED_BETA]);
    expect(listed).toContain(PLAYED_BETA);
    // The exception is per-date, not a lowered floor: its neighbours are not
    // pulled in with it.
    expect(listed).not.toContain('2026-08-11');
    expect(listed).not.toContain('2026-08-09');
    expect(listed.at(-1)).toBe(PLAYED_BETA);
  });

  it('R3: the current puzzle is absent and the list starts at the day before it', () => {
    vi.setSystemTime(new Date('2026-11-16T12:00:00'));
    const current = currentPuzzleDate();
    const listed = archiveDates(current, [current, '2026-11-15']);
    expect(listed).not.toContain(current);
    expect(listed[0]).toBe('2026-11-15');
  });

  it('is strictly descending with no duplicate dates, played dates included', () => {
    vi.setSystemTime(new Date('2026-11-16T12:00:00'));
    const listed = archiveDates(currentPuzzleDate(), [
      '2026-08-10', // pre-floor played, listed by exception
      '2026-10-05', // inside the official range, already listed
      '2026-11-15',
    ]);
    expect(new Set(listed).size).toBe(listed.length);
    for (let i = 1; i < listed.length; i += 1) {
      expect(listed[i]! < listed[i - 1]!, `${listed[i]} must precede ${listed[i - 1]}`).toBe(true);
    }
  });

  it('lists nothing on the first official puzzle date itself', () => {
    vi.setSystemTime(new Date(`${FIRST_ARCHIVE_DATE}T12:00:00`));
    expect(currentPuzzleDate()).toBe(FIRST_ARCHIVE_DATE);
    // Launch day: no official date precedes it, and an unplayed beta date is
    // still no row, so the unbounded range is empty rather than pre-launch.
    expect(archiveDates(currentPuzzleDate(), [])).toEqual([]);
  });

  it('ignores a malformed played date rather than extending the range to it', () => {
    vi.setSystemTime(new Date('2026-11-16T12:00:00'));
    const listed = archiveDates(currentPuzzleDate(), ['2026-8-1', 'yesterday', '']);
    expect(listed).not.toContain('2026-8-1');
    expect(listed.at(-1)).toBe(FIRST_ARCHIVE_DATE);
  });
});

/* U2 month helpers: the archive pages a month at a time, so the list has to
 * partition into months. These call the helpers directly rather than through a
 * render — the partition is the thing being pinned, and a render could only
 * observe it one month at a time.
 *
 * The suite pins TZ to America/Los_Angeles (apps/web/vite.config.ts), which is
 * what makes every case here meaningful: an ISO date is parsed as UTC midnight,
 * which is the previous day west of UTC, so a month read off a parsed Date is a
 * month early on every first-of-month (KTD2). */
describe('archive months (U2)', () => {
  it('R4: groups a descending list into months newest-first, each holding its own dates', () => {
    const months = archiveMonths([
      '2026-09-02',
      '2026-09-01',
      '2026-08-31',
      '2026-08-30',
      '2026-07-31',
    ]);
    expect(months.map((m) => m.key)).toEqual(['2026-09', '2026-08', '2026-07']);
    expect(months[0]!.dates).toEqual(['2026-09-02', '2026-09-01']);
    expect(months[1]!.dates).toEqual(['2026-08-31', '2026-08-30']);
    expect(months[2]!.dates).toEqual(['2026-07-31']);
  });

  it('keys a date from its own text', () => {
    expect(monthKey('2026-09-01')).toBe('2026-09');
    expect(monthKey(FIRST_ARCHIVE_DATE)).toBe('2026-08');
  });

  it('R9: labels a month in words, pinned to UTC', () => {
    expect(monthLabel('2026-09')).toBe('September 2026');
    expect(monthLabel('2026-01')).toBe('January 2026');
    /* The clock's meaningfulness, pinned rather than claimed in a comment: in
       this suite's timezone the parsed first of September is in August, so the
       naive label reads "August 2026" and the case above is not decoration. */
    expect(new Date('2026-09-01').getMonth()).toBe(7);
  });

  it('R8/AE4: the oldest month is the oldest listed date\'s month, not the floor\'s', () => {
    vi.setSystemTime(new Date('2026-11-16T12:00:00'));
    const PLAYED_BETA = '2026-06-20';
    expect(PLAYED_BETA < FIRST_ARCHIVE_DATE).toBe(true);

    const months = archiveMonths(archiveDates(currentPuzzleDate(), [PLAYED_BETA]));
    expect(months.at(-1)!.key).toBe('2026-06');
    expect(months.at(-1)!.dates).toEqual([PLAYED_BETA]);
    /* KTD7, non-vacuously: the floor's own month is still there — it is simply
       no longer the oldest, which is what reading the constant would give. */
    expect(months.map((m) => m.key)).toContain(monthKey(FIRST_ARCHIVE_DATE));
    expect(months.at(-1)!.key < monthKey(FIRST_ARCHIVE_DATE)).toBe(true);
  });

  it('R8: a gap groups into non-contiguous months without inventing the empty one', () => {
    vi.setSystemTime(new Date('2026-09-14T12:00:00'));
    // Played in June, then nothing until the official range opens in August.
    const months = archiveMonths(archiveDates(currentPuzzleDate(), ['2026-06-20']));
    expect(months.map((m) => m.key)).toEqual(['2026-09', '2026-08', '2026-06']);
    // July is absent rather than present-and-empty, and no month is a shell.
    for (const m of months) expect(m.dates.length).toBeGreaterThan(0);
  });

  it('R9: a month counts only its own listed dates that have a result', () => {
    const months = archiveMonths(
      ['2026-09-03', '2026-09-02', '2026-09-01', '2026-08-31', '2026-08-30'],
      ['2026-09-03', '2026-09-01', '2026-07-04'],
    );
    expect(months[0]!.playedCount).toBe(2);
    // Non-vacuity in two directions: a month with no results counts zero, and
    // a played date outside the list counts for no month at all.
    expect(months[1]!.playedCount).toBe(0);
    expect(months.reduce((n, m) => n + m.playedCount, 0)).toBe(2);
    expect(archiveMonths(['2026-09-01'])[0]!.playedCount).toBe(0);
  });

  it('partitions every date into exactly one month, the one the date names (KTD2)', () => {
    /* A descending sweep across several month edges, including both 2026 DST
       transitions in the pinned timezone: 2026-03-08 is 23 hours long and
       2026-11-01 is 25. One assertion about the partition rather than a test
       per month (docs/solutions/best-practices/paired-boundaries-need-an-
       invariant-test.md) — a key computed from a parsed Date files every
       first-of-month, and both transition days, under the month before. */
    const sweep = [
      '2026-12-01',
      '2026-11-30',
      '2026-11-02',
      '2026-11-01', // fall back: 25 hours local
      '2026-10-31',
      '2026-10-01',
      '2026-09-30',
      '2026-03-09',
      '2026-03-08', // spring forward: 23 hours local
      '2026-03-07',
      '2026-03-01',
      '2026-02-28',
      '2026-01-01',
      '2025-12-31',
    ];
    const months = archiveMonths(sweep);

    for (const iso of sweep) {
      // The month the date names, read off the string by other means than the
      // implementation's own slice, so this is a reading and not a copy.
      const named = iso.split('-').slice(0, 2).join('-');
      const holders = months.filter((m) => m.dates.includes(iso));
      expect(holders.map((m) => m.key), `${iso} must land in ${named}, alone`).toEqual([named]);
    }
    // And the months reassemble into the list: nothing dropped, duplicated or
    // reordered, so the grouping is a partition rather than a selection.
    expect(months.flatMap((m) => m.dates)).toEqual(sweep);
    expect(new Set(months.map((m) => m.key)).size).toBe(months.length);
  });

  it('returns no months for an empty list', () => {
    // Launch day: archiveDates lists nothing, so the pager has no month to show.
    expect(archiveMonths([])).toEqual([]);
    expect(archiveMonths([], ['2026-09-01'])).toEqual([]);
  });
});

/* U4: one month per page, with the month read from the route.
 *
 * Every assertion about what is on screen is a SET assertion — the exact
 * `[data-date]` rows, or a count of zero controls. "A row exists" and "a
 * control exists" both pass while paging does nothing at all, and an
 * end-of-range control that is merely disabled still answers a query for the
 * element; only the whole rendered set and an explicit zero can tell those
 * apart (R4, R5/KTD4).
 *
 * The month lives in `location.hash`, so stepping is real hash navigation and
 * the router hears it on the next tick — every step below is awaited rather
 * than read immediately after the click.
 */
describe('archive month pager (U4)', () => {
  /** Descending ISO dates from `from` down to `to`, inclusive.
   *
   * Written out here in UTC day steps instead of being filtered out of
   * `archiveDates`, so each expected set is a reading of the calendar rather
   * than a copy of the code it is checking. */
  function descending(from: string, to: string): string[] {
    const out: string[] = [];
    const end = Date.parse(`${to}T00:00:00Z`);
    for (let ms = Date.parse(`${from}T00:00:00Z`); ms >= end; ms -= 86_400_000) {
      out.push(new Date(ms).toISOString().slice(0, 10));
    }
    return out;
  }

  /** The dates the view is rendering right now, in render order. */
  function renderedDates(container: HTMLElement): string[] {
    return [...container.querySelectorAll('[data-date]')].map(
      (row) => row.getAttribute('data-date')!,
    );
  }

  /* The two step controls, addressed the way a screen-reader user reaches
     them: by the direction their accessible name states. queryAll, not get, so
     an absent control is a count of zero rather than a thrown error. */
  type Rendered = ReturnType<typeof renderArchive>;
  function olderControls(r: Rendered): HTMLElement[] {
    return r.queryAllByRole('button', { name: /^Older month:/ });
  }
  function newerControls(r: Rendered): HTMLElement[] {
    return r.queryAllByRole('button', { name: /^Newer month:/ });
  }

  function resultsCalls(): string[] {
    return fetchCalls.filter((url) => url.includes('/results'));
  }

  /** September 2026 and August 2026 under the file's pinned `TODAY`: the whole
   * reachable range for a fresh identity, with nothing played. */
  const SEPTEMBER = descending('2026-09-13', '2026-09-01');
  const AUGUST = descending('2026-08-31', '2026-08-17');

  it('R4/R6: with no month in the route, the newest month renders and nothing else', async () => {
    const r = renderArchive();
    await r.findByTestId('archive-list');
    expect(renderedDates(r.container)).toEqual(SEPTEMBER);
    expect(r.getByTestId('archive-month').textContent).toBe('September 2026');
    // Non-vacuity: August really is reachable, it is simply not on this page.
    expect(archiveDates(currentPuzzleDate())).toEqual([...SEPTEMBER, ...AUGUST]);
  });

  it('R4/AE1: stepping older replaces the rows with that month, past thirty days back', async () => {
    /* This case pins its OWN clock, 49 days above the floor, for the reason
       U1's cases do: under the file's `TODAY` every date older than thirty
       days is also below the floor, so "the pager reached a date the old
       window could not" would be unobservable. */
    vi.setSystemTime(new Date('2026-10-05T12:00:00'));
    expect(currentPuzzleDate()).toBe('2026-10-05');
    const r = renderArchive();
    await r.findByTestId('archive-list');
    expect(renderedDates(r.container)).toEqual(descending('2026-10-04', '2026-10-01'));

    fireEvent.click(r.getByRole('button', { name: 'Older month: September 2026' }));
    await vi.waitFor(() =>
      expect(renderedDates(r.container)).toEqual(descending('2026-09-30', '2026-09-01')),
    );
    /* The old window reached 2026-09-05 at the earliest. The page now holds a
       month of dates below that, and 2026-09-01 is 34 days back. */
    expect(renderedDates(r.container)).toContain('2026-09-01');
    expect(r.getByTestId('archive-month').textContent).toBe('September 2026');
  });

  it('R5/AE3: on the newest month the next-newer control is absent from the DOM', async () => {
    const r = renderArchive();
    await r.findByTestId('archive-list');
    // Absent, not disabled: zero elements, and nothing inert left behind.
    expect(newerControls(r)).toHaveLength(0);
    expect(r.container.querySelectorAll('button[disabled]')).toHaveLength(0);
    // The other side is present, so the zero above is a decision about this
    // end of the range rather than a pager that rendered no controls at all.
    expect(olderControls(r)).toHaveLength(1);
  });

  it('R5/AE2: on the oldest month the next-older control is absent from the DOM', async () => {
    navigate('#/archive/2026-08');
    const r = renderArchive();
    await r.findByTestId('archive-list');
    expect(renderedDates(r.container)).toEqual(AUGUST);
    expect(olderControls(r)).toHaveLength(0);
    expect(r.container.querySelectorAll('button[disabled]')).toHaveLength(0);
    expect(newerControls(r)).toHaveLength(1);
  });

  it('R5: each step control names its direction and its target month', async () => {
    vi.setSystemTime(new Date('2026-10-05T12:00:00'));
    navigate('#/archive/2026-09');
    const r = renderArchive();
    await r.findByTestId('archive-list');
    // Named for where they GO, not for where they are, and in a wrapper that
    // says what the controls are for.
    expect(olderControls(r)[0]!.getAttribute('aria-label')).toBe('Older month: August 2026');
    expect(newerControls(r)[0]!.getAttribute('aria-label')).toBe('Newer month: October 2026');
    const nav = r.getByRole('navigation', { name: /month/i });
    expect(nav.contains(olderControls(r)[0]!)).toBe(true);
    // The glyph itself says nothing to a screen reader.
    for (const control of [...olderControls(r), ...newerControls(r)]) {
      expect(control.getAttribute('type')).toBe('button');
      expect(control.querySelector('[aria-hidden="true"]')).toBeTruthy();
    }
  });

  it('R9: the page names its month and how many of its dates were played', async () => {
    listEntries = [
      { date: '2026-09-13', moves: 4, optimalMoves: 2, late: false },
      { date: '2026-09-11', moves: 4, optimalMoves: 2, late: false },
      // August, so it must not be counted on September's page.
      { date: '2026-08-20', moves: 4, optimalMoves: 2, late: false },
    ];
    const r = renderArchive();
    await r.findByTestId('archive-list');
    expect(r.getByTestId('archive-month').textContent).toBe('September 2026');
    expect(r.getByTestId('archive-month-played').textContent).toMatch(/\b2\b.*\b13\b/);

    fireEvent.click(r.getByRole('button', { name: 'Older month: August 2026' }));
    await vi.waitFor(() => expect(r.getByTestId('archive-month').textContent).toBe('August 2026'));
    expect(r.getByTestId('archive-month-played').textContent).toMatch(/\b1\b.*\b15\b/);
  });

  it('AE7: an unplayed date in the viewed month renders its Play affordance', async () => {
    listEntries = [{ date: '2026-09-13', moves: 4, optimalMoves: 2, late: false }];
    const r = renderArchive();
    await r.findByTestId('archive-list');
    const unplayed = r.container.querySelector('[data-date="2026-09-12"]')!;
    expect(unplayed.textContent).toMatch(/play/i);
    expect(unplayed.querySelector('.archive__play')).toBeTruthy();
  });

  it('R12/AE8: a month in the route renders cold; garbage and out-of-range fall back', async () => {
    navigate('#/archive/2026-08');
    const cold = renderArchive();
    await cold.findByTestId('archive-list');
    expect(renderedDates(cold.container)).toEqual(AUGUST);
    cleanup();

    // Unparseable: the newest month, not a throw and not an empty list.
    navigate('#/archive/not-a-month');
    const junk = renderArchive();
    await junk.findByTestId('archive-list');
    expect(renderedDates(junk.container)).toEqual(SEPTEMBER);
    cleanup();

    // A well-formed month outside the reachable range, on both sides.
    navigate('#/archive/2026-12');
    const future = renderArchive();
    await future.findByTestId('archive-list');
    expect(renderedDates(future.container)).toEqual(SEPTEMBER);
    cleanup();

    navigate('#/archive/2026-05');
    const ancient = renderArchive();
    await ancient.findByTestId('archive-list');
    expect(renderedDates(ancient.container)).toEqual(SEPTEMBER);
  });

  it('R7: opening a date from a stepped-back month and going Back lands on that month', async () => {
    const r = renderArchive();
    await r.findByTestId('archive-list');
    fireEvent.click(r.getByRole('button', { name: 'Older month: August 2026' }));
    await vi.waitFor(() => expect(renderedDates(r.container)).toEqual(AUGUST));

    /* Driven through the hash and the view's own Back link, not a fresh
       render: the whole point of KTD1 is that the month survives the branch
       switch that unmounts the list and remounts it, and a re-render would
       skip exactly that. */
    navigate('#/archive/2026-08-20');
    await r.findByTestId('attempt-ready');
    const back = r.getByRole('link', { name: /back to/i });
    expect(back.getAttribute('href')).toBe('#/archive/2026-08');

    navigate(back.getAttribute('href')!);
    await r.findByTestId('archive-list');
    expect(renderedDates(r.container)).toEqual(AUGUST);
    expect(r.getByTestId('archive-month').textContent).toBe('August 2026');
  });

  /* R7's SECOND exit. A day view has two ways back to the list: its own "Back
     to archive" link (above) and the recap's "Archive" link, which the recap
     renders for every surface it appears on — including Today, where the
     Archive genuinely has no particular month. Only the first honoured the
     month, so a player who paged back, opened a played date and left by the
     recap landed in the newest month instead of the one they came from.

     Driven through the hash and the recap's own link for the same reason the
     case above is: the subject is the month surviving the branch switch that
     unmounts the list and remounts it. Asserting the href alone would pass a
     link that pointed somewhere the list does not honour. */
  it('R7: the recap’s Archive link lands on the month the date was opened from', async () => {
    listEntries = [{ date: '2026-08-20', moves: 4, optimalMoves: 2, late: false }];
    const r = renderArchive();
    await r.findByTestId('archive-list');
    fireEvent.click(r.getByRole('button', { name: 'Older month: August 2026' }));
    await vi.waitFor(() => expect(renderedDates(r.container)).toEqual(AUGUST));

    navigate('#/archive/2026-08-20');
    const recap = await r.findByTestId('attempt-recap');

    /* Scoped to the recap: the day view's own Back link sits outside it, and
       the two are separate exits that must both work. */
    const exit = [...recap.querySelectorAll('a')].find((a) => a.textContent === 'Archive')!;
    expect(exit, 'precondition: the recap offers an Archive link').toBeTruthy();
    expect(exit).not.toBe(r.getByRole('link', { name: /back to/i }));

    navigate(exit.getAttribute('href')!);
    await r.findByTestId('archive-list');
    expect(r.getByTestId('archive-month').textContent).toBe('August 2026');
    expect(renderedDates(r.container)).toEqual(AUGUST);
  });

  it('R11: /results is fetched once across several month steps', async () => {
    vi.setSystemTime(new Date('2026-10-05T12:00:00'));
    const r = renderArchive();
    await r.findByTestId('archive-list');
    expect(resultsCalls()).toHaveLength(1);

    fireEvent.click(r.getByRole('button', { name: 'Older month: September 2026' }));
    await vi.waitFor(() =>
      expect(r.getByTestId('archive-month').textContent).toBe('September 2026'),
    );
    fireEvent.click(r.getByRole('button', { name: 'Older month: August 2026' }));
    await vi.waitFor(() => expect(r.getByTestId('archive-month').textContent).toBe('August 2026'));
    fireEvent.click(r.getByRole('button', { name: 'Newer month: September 2026' }));
    await vi.waitFor(() =>
      expect(r.getByTestId('archive-month').textContent).toBe('September 2026'),
    );

    /* KTD1's load-bearing assumption: stepping does not remount ArchiveList,
       so it does not reload the history. A remount would refetch here. */
    expect(resultsCalls()).toHaveLength(1);
  });

  it('R13: stepping announces the new month without taking focus off the control', async () => {
    vi.setSystemTime(new Date('2026-10-05T12:00:00'));
    const r = renderArchive();
    await r.findByTestId('archive-list');
    const older = olderControls(r)[0]!;
    older.focus();
    expect(document.activeElement).toBe(older);

    fireEvent.click(older);
    await vi.waitFor(() =>
      expect(r.getByTestId('archive-month').textContent).toBe('September 2026'),
    );

    // Still the same control, still focused: stepping back three months must
    // not cost three Tabs. September is not the end of this range, so KTD5's
    // exception does not apply here.
    expect(olderControls(r)[0]).toBe(older);
    expect(document.activeElement).toBe(older);
    // Announced instead: the month label is a polite live region.
    const live = r.getByTestId('archive-month').closest('[aria-live]')!;
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(live.textContent).toContain('September 2026');
  });

  it('R14/AE9: stepping onto the oldest month moves focus to the month heading', async () => {
    const r = renderArchive();
    await r.findByTestId('archive-list');
    const older = olderControls(r)[0]!;
    older.focus();

    fireEvent.click(older);
    await vi.waitFor(() => expect(olderControls(r)).toHaveLength(0));

    /* The cost of absent-not-disabled: the element that was focused is gone,
       and the browser drops focus to <body> unless somebody moves it. */
    const heading = r.getByTestId('archive-month');
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(heading);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('R10/AE5: a played official row in a stepped-back month discloses its standings in place', async () => {
    signedIn = true;
    listEntries = [{ date: '2026-08-20', moves: 4, optimalMoves: 2, late: false }];
    boards['2026-08-20'] = {
      date: '2026-08-20',
      viewerPlayed: true,
      entries: [
        {
          displayName: 'Wallace',
          you: false,
          late: false,
          result: { moves: 3, optimalMoves: 2, timeMs: 30000 },
        },
      ],
    };
    const r = renderArchive();
    await r.findByTestId('archive-list');
    fireEvent.click(r.getByRole('button', { name: 'Older month: August 2026' }));
    await vi.waitFor(() => expect(renderedDates(r.container)).toEqual(AUGUST));

    const disclose = r.getByRole('button', { name: 'Leaderboard for 2026-08-20' });
    fireEvent.click(disclose);
    await vi.waitFor(() => expect(disclose.getAttribute('aria-expanded')).toBe('true'));
    const panel = r.container.querySelector('#archive-standings-2026-08-20')!;
    // The board is fetched by the toggle, so the standings arrive a tick later.
    await vi.waitFor(() => expect(panel.textContent).toContain('Wallace'));
    // In place: the row is still in the list, and the page is still August.
    expect(disclose.closest('[data-date]')!.getAttribute('data-date')).toBe('2026-08-20');
    expect(r.getByTestId('archive-month').textContent).toBe('August 2026');
    expect(renderedDates(r.container)).toEqual(AUGUST);
  });

  it('closes an open standings panel when the month steps away', async () => {
    signedIn = true;
    listEntries = [{ date: YESTERDAY, moves: 4, optimalMoves: 2, late: false }];
    const r = renderArchive();
    await r.findByTestId('archive-list');
    const disclose = r.getByRole('button', { name: `Leaderboard for ${YESTERDAY}` });
    fireEvent.click(disclose);
    await vi.waitFor(() => expect(disclose.getAttribute('aria-expanded')).toBe('true'));

    /* Stepping unmounts the rows, so the panel and its fetched board go with
       them. Pinned here so the discard is a decision rather than a surprise:
       returning finds the row collapsed again. */
    fireEvent.click(olderControls(r)[0]!);
    await vi.waitFor(() => expect(renderedDates(r.container)).toEqual(AUGUST));
    expect(r.container.querySelector(`#archive-standings-${YESTERDAY}`)).toBeNull();

    fireEvent.click(newerControls(r)[0]!);
    await vi.waitFor(() => expect(renderedDates(r.container)).toEqual(SEPTEMBER));
    const reopened = r.getByRole('button', { name: `Leaderboard for ${YESTERDAY}` });
    expect(reopened.getAttribute('aria-expanded')).toBe('false');
    expect(
      r.container.querySelector(`#archive-standings-${YESTERDAY}`)!.hasAttribute('hidden'),
    ).toBe(true);
  });

  it('KTD6: neither a step control nor a played count exists beside the skeleton', async () => {
    holdList = { resolve: () => {} };
    const r = renderArchive();
    await r.findByTestId('archive-loading');
    expect(olderControls(r)).toHaveLength(0);
    expect(newerControls(r)).toHaveLength(0);
    expect(r.queryByTestId('archive-month')).toBeNull();
    expect(r.queryByTestId('archive-month-played')).toBeNull();
  });

  it('KTD6: neither a step control nor a played count exists beside the error panel', async () => {
    failListOnce = true;
    const r = renderArchive();
    await r.findByTestId('archive-error');
    // A played count of zero here would be a claim the failed load cannot make.
    expect(olderControls(r)).toHaveLength(0);
    expect(newerControls(r)).toHaveLength(0);
    expect(r.queryByTestId('archive-month')).toBeNull();
    expect(r.queryByTestId('archive-month-played')).toBeNull();
  });
});

describe('Open Beta in the archive (U4)', () => {
  it('tags beta rows from the row beta field, beside the late tag', async () => {
    /* The pair is an INVERSION, and both halves have to share one month page
       to both be on screen: an official date carrying `beta` is tagged, and a
       genuine pre-launch date NOT carrying it is not. Together they pin the
       tag to the field rather than to date arithmetic — `isBetaDate(date)`
       alone fails on the first row, and `r.beta || isBetaDate(date)` fails on
       the second. Hence August, and hence 2026-08-11 stays where it is. */
    vi.setSystemTime(new Date(IN_FIRST_MONTH));
    listEntries = [
      { date: '2026-08-20', moves: 4, optimalMoves: 2, late: false, beta: true },
      { date: '2026-08-11', moves: 5, optimalMoves: 2, late: true },
    ];
    const r = renderArchive();
    const list = await r.findByTestId('archive-list');
    const betaRow = list.querySelector('[data-date="2026-08-20"]')!;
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

/* U7: the archive day branch is the ONLY surface the own-route controls can
 * render on, and it is the one branch with no sign-in answer to borrow.
 *
 * `signedIn` lives inside ArchiveList, which is the sibling branch of the same
 * `<Show>` - the two are mutually exclusive, so nothing can be threaded from
 * one to the other. These cases pin that the day branch asks for itself, and
 * that its answer reaches AttemptFlow: the hint is signed-in-only (R16), so it
 * appearing at all is proof the call was made and read.
 *
 * The suite's fixture supplies exactly the state the hint is for: a played
 * date whose /solution carries an optimal route and no ownRoute, and a
 * localStorage with nothing in it. */
describe('archive day: sign-in resolved on the day branch (U7)', () => {
  const PLAYED = YESTERDAY; // 2026-09-13: above the storage floor, window open

  async function openPlayedDay() {
    listEntries = [{ date: PLAYED, moves: 2, optimalMoves: 2, late: false }] as ResultListEntry[];
    window.location.hash = `#/archive/${PLAYED}`;
    const r = render(() => <ArchiveView />);
    await r.findByTestId('attempt-recap');
    await vi.waitFor(() => expect(r.container.querySelector('.board__path--optimal')).toBeTruthy());
    return r;
  }

  it('a signed-in viewer with no route anywhere gets the hint, and no own-route toggle', async () => {
    signedIn = true;
    const r = await openPlayedDay();

    // The day branch made the call itself - the list is not mounted here.
    expect(fetchCalls.filter((u) => u.endsWith('/me'))).toHaveLength(1);
    expect(r.queryByTestId('archive-list'), 'precondition: list branch not mounted').toBeNull();

    expect(r.getByTestId('own-route-hint').textContent).toBe(
      'Your route is saved on the device you played on. Open the Archive there while signed in to bring it across.',
    );
    const controls = r.getByTestId('route-controls');
    expect(controls.textContent).toContain('Optimal route');
    // By role: the hint's own first two words are "Your route", so a substring
    // check on this region cannot tell the toggle from the line replacing it.
    expect(r.queryByRole('checkbox', { name: /your route/i })).toBeNull();
  });

  it('a signed-out viewer on the same day sees no hint, and still sees the optimal toggle', async () => {
    signedIn = false;
    const r = await openPlayedDay();

    expect(r.queryByTestId('own-route-hint')).toBeNull();
    expect(r.getByTestId('route-controls').textContent).toContain('Optimal route');
  });

  /* R21's hold has to END. `undefined` means "still asking" and shuts BOTH the
     toggle and the hint, and `fetchSignedIn` resolves false only on REJECTION
     - so a connection that stalls without ever rejecting is the one failure
     the swallow does not cover, and it would leave the own-route feature
     invisible for the whole visit with nothing on screen saying why.

     The wait is driven, not slept through: the 5s timer is intercepted and
     fired by hand, so this case costs nothing and pins the bound rather than
     the calendar. The stub above rejects the held /me on abort exactly as
     fetch does, so a caller that raced a timer without cancelling the request
     would still hang here. */
  it('R21: a /me that never answers still settles, instead of holding the toggle for the visit', async () => {
    holdMe = true;
    localStorage.setItem(`mowkoban:route:${PLAYED}`, JSON.stringify(['R', 'R']));

    const realSetTimeout = globalThis.setTimeout;
    let fireTimeout: (() => void) | undefined;
    const timeoutSpy = vi
      .spyOn(globalThis, 'setTimeout')
      .mockImplementation(((handler: TimerHandler, ms?: number, ...rest: unknown[]) => {
        if (ms === SIGNED_IN_TIMEOUT_MS) {
          fireTimeout = handler as () => void;
          return 0 as unknown as ReturnType<typeof setTimeout>;
        }
        return (realSetTimeout as (...a: unknown[]) => ReturnType<typeof setTimeout>)(
          handler,
          ms,
          ...rest,
        );
      }) as unknown as typeof setTimeout);

    try {
      const r = await openPlayedDay();

      // Precondition: the answer is genuinely outstanding, and R21 is holding.
      expect(fireTimeout, 'the /me wait is unbounded').toBeTypeOf('function');
      expect(r.queryByRole('checkbox', { name: /your route/i })).toBeNull();
      expect(r.queryByTestId('own-route-hint')).toBeNull();

      fireTimeout!();

      // Terminal: the device's own copy answers, so the toggle appears rather
      // than never arriving.
      await vi.waitFor(() =>
        expect(r.getByRole('checkbox', { name: /your route/i })).toBeTruthy(),
      );
      // An unreachable session endpoint reads as anonymous (R16), not as a
      // third state: no hint alongside the toggle.
      expect(r.queryByTestId('own-route-hint')).toBeNull();
    } finally {
      timeoutSpy.mockRestore();
    }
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

/* U6: the per-row Leaderboard control and the standings it discloses.
 *
 * Geometry is deliberately absent from every case below: this suite runs under
 * jsdom, which performs no layout, so every getBoundingClientRect() reads zero
 * and a "44px hit area" assertion here would pass no matter what the stylesheet
 * said. The measured 44px and the 8px gutter are asserted in the Playwright
 * spec instead; what is testable here is structure, naming and behaviour. */
describe('archive row leaderboards (U6)', () => {
  /** A board entry with the fields the wire type requires but a case rarely
   * cares about (`late` is required and `result` is nullable-by-default). */
  function boardEntry(over: Partial<LeaderboardEntry> & { displayName: string }): LeaderboardEntry {
    return { you: false, result: null, late: false, ...over };
  }

  function played(date: string, over: Partial<ResultListEntry> = {}): ResultListEntry {
    return { date, moves: 4, optimalMoves: 2, late: false, ...over };
  }

  function leaderboardCalls(): string[] {
    return fetchCalls.filter((url) => url.includes('/leaderboard'));
  }

  /* R5, R6 / AE2. */
  it('puts a Leaderboard control on a played row, and none on an unplayed one', async () => {
    listEntries = [played(YESTERDAY)];
    const r = renderArchive();
    await r.findByTestId('archive-list');

    const button = await r.findByRole('button', { name: `Leaderboard for ${YESTERDAY}` });
    expect(button.closest('[data-date]')!.getAttribute('data-date')).toBe(YESTERDAY);
    expect(button.textContent).toMatch(/leaderboard/i);

    // The unplayed neighbour is unchanged: no control, still offering play.
    const unplayed = r.container.querySelector('[data-date="2026-09-12"]')!;
    expect(unplayed.querySelector('button')).toBeNull();
    expect(unplayed.textContent).toMatch(/play/i);
  });

  /* R18. The late-result exclusion that makes a past board trustworthy does not
   * apply on beta dates, so a beta board could rank an archive catch-up run.
   * The control never appears there — played or not. */
  it('offers no control on a played Open Beta date, while a played official date has one', async () => {
    // Both fixtures are August dates — a beta date and its official neighbour
    // only exist side by side there — so the clock stands in August and the
    // page the view opens on is theirs.
    vi.setSystemTime(new Date(IN_FIRST_MONTH));
    listEntries = [played('2026-08-18', { late: true }), played('2026-08-16', { beta: true })];
    const r = renderArchive();
    await r.findByTestId('archive-list');
    await r.findByRole('button', { name: 'Leaderboard for 2026-08-18' });

    // Precondition: the played beta row really is on screen (archiveDates keeps
    // played pre-launch dates), so its missing control is a decision, not an
    // absent row.
    const betaRow = r.container.querySelector('[data-date="2026-08-16"]')!;
    expect(betaRow.textContent).toContain('+2');
    expect(betaRow.querySelector('button')).toBeNull();
  });

  /* R7, R8 / AE7. */
  it('names each control after its own date and follows its own panel with aria-expanded', async () => {
    listEntries = [played(YESTERDAY), played('2026-09-12')];
    const r = renderArchive();
    await r.findByTestId('archive-list');

    const first = await r.findByRole('button', { name: `Leaderboard for ${YESTERDAY}` });
    const second = r.getByRole('button', { name: 'Leaderboard for 2026-09-12' });
    // Two controls, two distinct accessible names — the point of R7.
    expect(first).not.toBe(second);

    expect(first.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(first);
    expect(first.getAttribute('aria-expanded')).toBe('true');
    expect(second.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(first);
    expect(first.getAttribute('aria-expanded')).toBe('false');
  });

  /* R10. The panel opens inside the list, below the row's own content. */
  it('leaves the row date and result visible above the expanded panel', async () => {
    listEntries = [played(YESTERDAY)];
    boards[YESTERDAY] = {
      date: YESTERDAY,
      viewerPlayed: true,
      entries: [
        boardEntry({
          displayName: 'Alice',
          friendId: 'f1',
          result: { moves: 3, optimalMoves: 2, timeMs: 20000 },
        }),
        boardEntry({
          displayName: 'Mo',
          you: true,
          result: { moves: 4, optimalMoves: 2, timeMs: 31000 },
        }),
      ],
    };
    const r = renderArchive();
    await r.findByTestId('archive-list');
    fireEvent.click(await r.findByRole('button', { name: `Leaderboard for ${YESTERDAY}` }));

    const row = r.container.querySelector(`[data-date="${YESTERDAY}"]`)!;
    const panel = await vi.waitFor(() => {
      const el = row.querySelector('[data-testid="archive-standings"]')!;
      expect(el.textContent).toContain('Alice');
      return el;
    });

    expect(panel.hasAttribute('hidden')).toBe(false);
    // The row still says what it said before: its date, and its +N.
    const link = row.querySelector('a.archive__link')!;
    expect(link.querySelector('.archive__date')!.textContent).toBe(YESTERDAY);
    expect(link.querySelector('.archive__result')!.textContent).toContain('+2');
    // ...and it says it ABOVE the panel, not replaced by it.
    expect(link.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Frozen history is not a second place friendships are removed.
    expect(panel.querySelector('.friends__remove')).toBeNull();
  });

  /* R11. */
  it("marks the viewer's own row inside the panel, as the current-day board does", async () => {
    listEntries = [played(YESTERDAY)];
    boards[YESTERDAY] = {
      date: YESTERDAY,
      viewerPlayed: true,
      entries: [
        boardEntry({
          displayName: 'Alice',
          friendId: 'f1',
          result: { moves: 3, optimalMoves: 2, timeMs: 20000 },
        }),
        boardEntry({
          displayName: 'Mo',
          you: true,
          result: { moves: 4, optimalMoves: 2, timeMs: 31000 },
        }),
      ],
    };
    const r = renderArchive();
    await r.findByTestId('archive-list');
    fireEvent.click(await r.findByRole('button', { name: `Leaderboard for ${YESTERDAY}` }));

    const you = await vi.waitFor(() => {
      const el = r.container.querySelector('[data-testid="archive-standings"] .friends__row--you')!;
      expect(el).toBeTruthy();
      return el;
    });
    expect(you.textContent).toContain('Mo');
    // The marker is real markup, not a CSS-only rule a screen reader misses.
    expect(you.querySelector('[data-testid="you-marker"]')).toBeTruthy();
  });

  /* R14 / AE6. A friend who played the date LATE is still an entry on the wire,
   * so this is not simply "the response held only my row" — and the copy has to
   * stay true in that case, which is why it speaks of an ON-TIME result. */
  it('lists friends who simply did not play, rather than falling silent', async () => {
    /* The current-day board shows a friend who has not played as "Not played
       yet". A past board must not quietly drop them: an earlier version keyed
       its render on "does anyone contribute a result or a late marker", so a
       day whose friends all skipped it produced an empty panel that said
       nothing about who was there. */
    listEntries = [played(YESTERDAY)];
    boards[YESTERDAY] = {
      date: YESTERDAY,
      viewerPlayed: true,
      entries: [
        boardEntry({
          displayName: 'Mo',
          you: true,
          result: { moves: 4, optimalMoves: 2, timeMs: 31000 },
        }),
        boardEntry({ displayName: 'Alice', friendId: 'f1' }),
        boardEntry({ displayName: 'Bo', friendId: 'f2' }),
      ],
    };
    const r = renderArchive();
    await r.findByTestId('archive-list');
    fireEvent.click(await r.findByRole('button', { name: `Leaderboard for ${YESTERDAY}` }));

    const panel = await vi.waitFor(() => {
      const el = r.container.querySelector('[data-testid="archive-standings"]')!;
      expect(el.textContent).toMatch(/Alice/);
      return el;
    });
    expect(panel.textContent).toContain('Bo');
    expect(panel.textContent).toMatch(/not played yet/i);
    // The note is still true and still shown: nobody else ranked.
    expect(panel.textContent).toMatch(/on-time result for this day/i);
  });

  it('stays silent about who played when the response predates the late field', async () => {
    /* An API without `late` cannot support the note's claim. Unknown is not
       "did not play", so the panel lists the roster and says nothing about
       on-time results rather than asserting something the server never sent. */
    listEntries = [played(YESTERDAY)];
    boards[YESTERDAY] = {
      date: YESTERDAY,
      viewerPlayed: true,
      entries: [
        { displayName: 'Mo', you: true, result: { moves: 4, optimalMoves: 2, timeMs: 31000 } },
        { displayName: 'Alice', friendId: 'f1', you: false, result: null },
      ] as unknown as LeaderboardEntry[],
    };
    const r = renderArchive();
    await r.findByTestId('archive-list');
    fireEvent.click(await r.findByRole('button', { name: `Leaderboard for ${YESTERDAY}` }));

    const panel = await vi.waitFor(() => {
      const el = r.container.querySelector('[data-testid="archive-standings"]')!;
      expect(el.textContent).toMatch(/Alice/);
      return el;
    });
    expect(panel.textContent).not.toMatch(/on-time result for this day/i);
    expect(panel.textContent).not.toMatch(/not played yet/i);
  });

  it('says nobody ranked, in past-day terms, rather than the invite-a-friend copy', async () => {
    listEntries = [played(YESTERDAY)];
    boards[YESTERDAY] = {
      date: YESTERDAY,
      viewerPlayed: true,
      entries: [
        boardEntry({
          displayName: 'Mo',
          you: true,
          result: { moves: 4, optimalMoves: 2, timeMs: 31000 },
        }),
        boardEntry({ displayName: 'Alice', friendId: 'f1', result: null, late: true }),
      ],
    };
    const r = renderArchive();
    await r.findByTestId('archive-list');
    fireEvent.click(await r.findByRole('button', { name: `Leaderboard for ${YESTERDAY}` }));

    const panel = await vi.waitFor(() => {
      const el = r.container.querySelector('[data-testid="archive-standings"]')!;
      expect(el.textContent).toMatch(/nobody/i);
      return el;
    });
    expect(panel.textContent).toMatch(/on-time result for this day/i);
    // Not the current-day board's onboarding line: it points at an invite link
    // that is nowhere on this screen.
    expect(panel.textContent).not.toMatch(/no friends yet/i);
    expect(panel.textContent).not.toMatch(/invite/i);

    /* The note does NOT replace the rows. Alice caught up from the Archive, so
       R14's claim holds — nobody recorded an ON-TIME result — while R12 still
       requires her listed and marked late rather than hidden or called
       not-played. An earlier version rendered the note INSTEAD of the list and
       satisfied R14 by suppressing exactly the row R12 asks for. */
    expect(panel.textContent).toContain('Alice');
    expect(panel.querySelector('[data-testid="late-marker"]')).not.toBeNull();
    expect(panel.textContent).not.toMatch(/not played yet/i);
  });

  it('fetches the board once: collapsing and reopening the same row refetches nothing', async () => {
    listEntries = [played(YESTERDAY)];
    boards[YESTERDAY] = {
      date: YESTERDAY,
      viewerPlayed: true,
      entries: [
        boardEntry({
          displayName: 'Alice',
          friendId: 'f1',
          result: { moves: 3, optimalMoves: 2, timeMs: 20000 },
        }),
      ],
    };
    const r = renderArchive();
    await r.findByTestId('archive-list');
    const button = await r.findByRole('button', { name: `Leaderboard for ${YESTERDAY}` });

    // Collapsed rows cost nothing: seventeen rows must not be seventeen requests.
    expect(leaderboardCalls()).toHaveLength(0);

    fireEvent.click(button);
    await vi.waitFor(() => expect(r.container.textContent).toContain('Alice'));
    expect(leaderboardCalls()).toHaveLength(1);

    fireEvent.click(button); // collapse
    fireEvent.click(button); // reopen
    await vi.waitFor(() => expect(button.getAttribute('aria-expanded')).toBe('true'));
    expect(
      r.container.querySelector('[data-testid="archive-standings"]')!.textContent,
    ).toContain('Alice');
    expect(leaderboardCalls()).toHaveLength(1);
  });

  it('renders an error inside the panel on a failed board fetch, leaving the list usable', async () => {
    listEntries = [played(YESTERDAY), played('2026-09-12')];
    failBoard.add(YESTERDAY);
    boards['2026-09-12'] = {
      date: '2026-09-12',
      viewerPlayed: true,
      entries: [
        boardEntry({
          displayName: 'Alice',
          friendId: 'f1',
          result: { moves: 3, optimalMoves: 2, timeMs: 20000 },
        }),
      ],
    };
    const r = renderArchive();
    await r.findByTestId('archive-list');
    fireEvent.click(await r.findByRole('button', { name: `Leaderboard for ${YESTERDAY}` }));

    const failedPanel = await vi.waitFor(() => {
      const el = r.container.querySelector(
        `[data-date="${YESTERDAY}"] [data-testid="archive-standings"]`,
      )!;
      expect(el.textContent).toMatch(/couldn.t load/i);
      return el;
    });
    // In-panel retry, not the list-level one: the list itself is fine.
    expect(failedPanel.querySelector('button')).toBeTruthy();
    expect(r.queryByTestId('archive-error')).toBeNull();
    expect(r.getByTestId('archive-list').querySelectorAll('[data-date]').length).toBeGreaterThan(1);

    // The rest of the list still works.
    fireEvent.click(r.getByRole('button', { name: 'Leaderboard for 2026-09-12' }));
    await vi.waitFor(() =>
      expect(
        r.container.querySelector(
          '[data-date="2026-09-12"] [data-testid="archive-standings"]',
        )!.textContent,
      ).toContain('Alice'),
    );

    // Retry inside the failed panel refetches that date and recovers.
    failBoard.delete(YESTERDAY);
    fireEvent.click(failedPanel.querySelector('button')!);
    await vi.waitFor(() => expect(failedPanel.textContent).not.toMatch(/couldn.t load/i));
  });

  /* GET /leaderboard requires a session, so an anonymous player must see no
   * control rather than one that opens straight into a 401. */
  it('offers no control at all to a signed-out viewer holding archive results', async () => {
    signedIn = false;
    listEntries = [played(YESTERDAY), played('2026-09-12')];
    const r = renderArchive();
    const list = await r.findByTestId('archive-list');
    await vi.waitFor(() => expect(fetchCalls.filter((u) => u.endsWith('/me'))).toHaveLength(1));

    expect(list.querySelector(`[data-date="${YESTERDAY}"]`)!.textContent).toContain('+2');
    /* Scoped to the LIST, which is where a disclosure control would be. This
       read "no buttons on the whole page" until the month pager put one beside
       the list: a global count was only ever standing in for "no control",
       and it stood in correctly by luck. Still a count rather than a lookup by
       name, so a control that lost its accessible name is caught too. */
    expect(list.querySelectorAll('button')).toHaveLength(0);
    expect(leaderboardCalls()).toHaveLength(0);
  });

  /* No accordion coordination: rows are independent, so any number may be open. */
  it('leaves an open row open when a second row is expanded, each with its own board', async () => {
    listEntries = [played(YESTERDAY), played('2026-09-12')];
    boards[YESTERDAY] = {
      date: YESTERDAY,
      viewerPlayed: true,
      entries: [
        boardEntry({
          displayName: 'Alice',
          friendId: 'f1',
          result: { moves: 3, optimalMoves: 2, timeMs: 20000 },
        }),
      ],
    };
    boards['2026-09-12'] = {
      date: '2026-09-12',
      viewerPlayed: true,
      entries: [
        boardEntry({
          displayName: 'Bob',
          friendId: 'f2',
          result: { moves: 5, optimalMoves: 2, timeMs: 40000 },
        }),
      ],
    };
    const r = renderArchive();
    await r.findByTestId('archive-list');
    const first = await r.findByRole('button', { name: `Leaderboard for ${YESTERDAY}` });
    fireEvent.click(first);
    await vi.waitFor(() => expect(r.container.textContent).toContain('Alice'));

    fireEvent.click(r.getByRole('button', { name: 'Leaderboard for 2026-09-12' }));
    await vi.waitFor(() => expect(r.container.textContent).toContain('Bob'));

    const panelFor = (date: string) =>
      r.container.querySelector(`[data-date="${date}"] [data-testid="archive-standings"]`)!;
    expect(first.getAttribute('aria-expanded')).toBe('true');
    expect(panelFor(YESTERDAY).hasAttribute('hidden')).toBe(false);
    expect(panelFor(YESTERDAY).textContent).toContain('Alice');
    expect(panelFor(YESTERDAY).textContent).not.toContain('Bob');
    expect(panelFor('2026-09-12').textContent).toContain('Bob');
    expect(panelFor('2026-09-12').textContent).not.toContain('Alice');
  });

  /* R9. A button nested in the row link would be invalid HTML and a tap on it
   * would navigate to the archive day — the list would vanish under the reader
   * exactly when they asked to see more of it. */
  it('renders the control as a sibling of the row link, never inside it', async () => {
    listEntries = [played(YESTERDAY)];
    const r = renderArchive();
    await r.findByTestId('archive-list');
    await r.findByRole('button', { name: `Leaderboard for ${YESTERDAY}` });

    const row = r.container.querySelector(`[data-date="${YESTERDAY}"]`)!;
    const link = row.querySelector('a.archive__link')!;
    const button = row.querySelector('button')!;
    expect(link.contains(button)).toBe(false);
    expect(button.closest('a')).toBeNull();
    expect(button.parentElement).toBe(link.parentElement);
    expect(button.getAttribute('type')).toBe('button');
  });

  /* U9: the panel-open counter.
   *
   * This whole feature rests on one player saying an archived leaderboard
   * "would be nice" — no observed behaviour behind it. The counter is what
   * gives a later decision (keep it, extend it with a rank on the row itself,
   * retire it) something to read, so the cases below pin down exactly what the
   * number means: opens a viewer asked for, not renders and not collapses. */
  describe('panel-open counter (U9)', () => {
    function openBeacons(): { kind: string }[] {
      return beaconBodies.filter((b) => b.kind === 'archive-standings-open');
    }

    it('fires exactly one open beacon when a panel is expanded, and none before', async () => {
      listEntries = [played(YESTERDAY)];
      const r = renderArchive();
      await r.findByTestId('archive-list');
      const button = await r.findByRole('button', { name: `Leaderboard for ${YESTERDAY}` });

      // A rendered control is not an open: seventeen collapsed rows count zero.
      expect(beaconBodies).toEqual([]);

      fireEvent.click(button);
      expect(button.getAttribute('aria-expanded')).toBe('true');
      expect(openBeacons()).toEqual([{ kind: 'archive-standings-open' }]);
      // Nothing beyond the kind: the beacon path sends no identifier of its own.
      expect(beaconBodies).toHaveLength(1);
    });

    it('counts neither a collapse nor a reopen of the retained panel', async () => {
      listEntries = [played(YESTERDAY)];
      boards[YESTERDAY] = {
        date: YESTERDAY,
        viewerPlayed: true,
        entries: [
          boardEntry({
            displayName: 'Alice',
            friendId: 'f1',
            result: { moves: 3, optimalMoves: 2, timeMs: 20000 },
          }),
        ],
      };
      const r = renderArchive();
      await r.findByTestId('archive-list');
      const button = await r.findByRole('button', { name: `Leaderboard for ${YESTERDAY}` });

      fireEvent.click(button); // open
      await vi.waitFor(() => expect(r.container.textContent).toContain('Alice'));
      fireEvent.click(button); // collapse
      fireEvent.click(button); // reopen the panel that never left the DOM
      await vi.waitFor(() => expect(button.getAttribute('aria-expanded')).toBe('true'));

      // Re-revealing a panel that is still mounted is not a new ask, and the
      // count tracks the fetch for exactly that reason.
      expect(openBeacons()).toHaveLength(1);
      expect(leaderboardCalls()).toHaveLength(1);
    });

    it('leaves the panel working when the beacon request fails', async () => {
      failBeacon = true;
      listEntries = [played(YESTERDAY)];
      boards[YESTERDAY] = {
        date: YESTERDAY,
        viewerPlayed: true,
        entries: [
          boardEntry({
            displayName: 'Alice',
            friendId: 'f1',
            result: { moves: 3, optimalMoves: 2, timeMs: 20000 },
          }),
        ],
      };
      const r = renderArchive();
      await r.findByTestId('archive-list');
      const button = await r.findByRole('button', { name: `Leaderboard for ${YESTERDAY}` });

      expect(() => fireEvent.click(button)).not.toThrow();
      expect(openBeacons()).toHaveLength(1); // attempted, then rejected
      const panel = await vi.waitFor(() => {
        const el = r.container.querySelector('[data-testid="archive-standings"]')!;
        expect(el.textContent).toContain('Alice');
        return el;
      });
      expect(panel.hasAttribute('hidden')).toBe(false);
    });
  });
});

/* U5 of the account-linked-own-route plan: the client half of own-route
 * recovery. Routes were device-local before they followed accounts, so a
 * signed-in device offers the server, invisibly, every local route the server
 * says it has no route for — while the shared window is open, and never after.
 *
 * The assertions here are deliberately about the DEVICE as well as the wire:
 * R17 is "performs no recovery scan", and proving no request went out is
 * strictly weaker than proving no route key was ever read. */
describe('own-route recovery (U5: R5, R9, R17, R19, R20, R22)', () => {
  function storeRoute(date: string, directions: string[] = ['R', 'R']) {
    localStorage.setItem(`mowkoban:route:${date}`, JSON.stringify(directions));
  }

  /* `moves` defaults to the length of `storeRoute`'s default route, and every
     case below keeps the two in step, because the offer filter now requires
     them to agree (R6/R13): a row saying 4 moves beside a stored 2-move route
     is a rejection the server would issue, not a candidate. */
  function playedEntry(date: string, hasRoute: boolean, moves = 2): ResultListEntry {
    return { date, moves, optimalMoves: 2, late: false, hasRoute };
  }

  /** Watches the two calls only an enumeration makes: `key(i)` (nothing else
   * in the app walks storage) and any read of a `mowkoban:route:` key. */
  function watchStorage() {
    const keySpy = vi.spyOn(Storage.prototype, 'key');
    const getSpy = vi.spyOn(Storage.prototype, 'getItem');
    return {
      enumerations: () => keySpy.mock.calls.length,
      routeReads: () =>
        getSpy.mock.calls
          .map((call) => String(call[0]))
          .filter((key) => key.startsWith('mowkoban:route:')),
      restore: () => {
        keySpy.mockRestore();
        getSpy.mockRestore();
      },
    };
  }

  /** One turn past the rendered list, so a recovery that was going to fire has
   * fired. Timers are real here (only Date is faked). */
  async function settle() {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  it('AE11/R17: with the window closed, mounting the Archive reads no route key and issues no request', async () => {
    // Past the shared expiry, with everything else set up so recovery WOULD
    // fire: signed in, a local route held, and the server reporting no route.
    vi.setSystemTime(new Date('2026-12-20T12:00:00'));
    expect(ROUTE_RECOVERY_END_DATE < '2026-12-20', 'fixture is past the window').toBe(true);
    signedIn = true;
    listEntries = [playedEntry('2026-12-01', false)];
    storeRoute('2026-12-01');
    const storage = watchStorage();

    const r = renderArchive();
    await r.findByTestId('archive-list');
    await settle();

    // The device was not touched: no walk of the keys, no read of a route.
    expect(storage.enumerations(), 'a closed window still enumerated storage').toBe(0);
    expect(storage.routeReads(), 'a closed window still read a stored route').toEqual([]);
    expect(fetchCalls.filter((u) => u.endsWith('/routes'))).toHaveLength(0);
    expect(routeUploads).toHaveLength(0);
    storage.restore();
  });

  it('with the window open and the player signed out, no scan and no request', async () => {
    signedIn = false;
    listEntries = [playedEntry(YESTERDAY, false)];
    storeRoute(YESTERDAY);
    const storage = watchStorage();

    const r = renderArchive();
    await r.findByTestId('archive-list');
    await settle();

    expect(storage.enumerations()).toBe(0);
    expect(storage.routeReads()).toEqual([]);
    expect(routeUploads).toHaveLength(0);
    storage.restore();
  });

  it('R5/R19: offers only the dates the results list marks as lacking a route', async () => {
    signedIn = true;
    listEntries = [
      playedEntry(YESTERDAY, true),
      playedEntry('2026-09-12', false),
      playedEntry('2026-09-11', false, 1),
    ];
    storeRoute(YESTERDAY, ['U', 'U']);
    storeRoute('2026-09-12', ['R', 'R']);
    storeRoute('2026-09-11', ['L']);

    const r = renderArchive();
    await r.findByTestId('archive-list');
    await vi.waitFor(() => expect(routeUploads).toHaveLength(1));

    // The date the server already holds is absent; newest of the rest first.
    expect(routeUploads[0]!.routes).toEqual([
      { date: '2026-09-12', directions: ['R', 'R'] },
      { date: '2026-09-11', directions: ['L'] },
    ]);
    // R19: the presence answer came from the list the view already fetched.
    expect(fetchCalls.filter((u) => u.includes('/results'))).toHaveLength(1);
  });

  /* The futility case the results list cannot see.
   *
   * The list closes R22 for a date the identity holds no result for, and for a
   * route whose length disagrees with the recorded move count -- both are
   * answerable from data the view already fetched. It cannot answer for a
   * RIGHT-LENGTH route the referee refuses: an illegal replay, or a wasted
   * count that disagrees. `hasRoute` never flips for such a date, so the
   * filter kept passing it and every Archive and Leaderboard mount re-sent it,
   * for the window's entire run. That is the burden recovery was meant to
   * deactivate into, and no test could see it because no test mounted twice.
   *
   * The upload here SUCCEEDS and attaches nothing, which is exactly what a
   * refusal looks like from the client: the response is a bare count and the
   * endpoint deliberately will not say which dates it refused. */
  it('R22: a route the server has already judged is not offered again this session', async () => {
    signedIn = true;
    // Right length for the recorded result, so the length term passes it.
    listEntries = [playedEntry(YESTERDAY, false, 2)];
    storeRoute(YESTERDAY, ['U', 'U']);

    const first = renderArchive();
    await first.findByTestId('archive-list');
    await vi.waitFor(() => expect(routeUploads).toHaveLength(1));
    expect(routeUploads[0]!.routes).toEqual([{ date: YESTERDAY, directions: ['U', 'U'] }]);

    // The server answered and the route still did not attach -- which is all a
    // refusal looks like from here, since the list still reports no route and
    // the response will not say which dates it refused.
    cleanup();
    const second = renderArchive();
    await second.findByTestId('archive-list');
    await settle();

    expect(routeUploads, 'the refused route was offered a second time').toHaveLength(1);
  });

  /* The other half: a FAILED upload was never judged, so those dates must stay
     offerable. Suppressing on send rather than on answer would let one dead
     request strand a recoverable route for the rest of the session -- a
     silent, permanent loss to protect against a merely repeated one. */
  it('R22: a route whose upload failed outright is still offered on the next mount', async () => {
    signedIn = true;
    failRouteUpload = true;
    listEntries = [playedEntry(YESTERDAY, false, 2)];
    storeRoute(YESTERDAY, ['U', 'U']);

    const first = renderArchive();
    await first.findByTestId('archive-list');
    await vi.waitFor(() => expect(routeUploads).toHaveLength(1));

    cleanup();
    failRouteUpload = false;
    const second = renderArchive();
    await second.findByTestId('archive-list');
    await vi.waitFor(() => expect(routeUploads).toHaveLength(2));

    expect(routeUploads[1]!.routes).toEqual([{ date: YESTERDAY, directions: ['U', 'U'] }]);
  });

  /* The mechanism behind the identity-boundary clear that AccountView wires up
     (account.test.tsx pins the wiring). The judged set is keyed by date alone,
     so it says nothing about WHICH account filled it -- clearing it has to put
     the device back to offering, or a second account on the same page would be
     silently skipped for every date the first one sent. */
  it('R22: clearing the judged set puts a date back in the offer', async () => {
    signedIn = true;
    listEntries = [playedEntry(YESTERDAY, false, 2)];
    storeRoute(YESTERDAY, ['U', 'U']);

    const first = renderArchive();
    await first.findByTestId('archive-list');
    await vi.waitFor(() => expect(routeUploads).toHaveLength(1));

    cleanup();
    const second = renderArchive();
    await second.findByTestId('archive-list');
    await settle();
    expect(routeUploads, 'precondition: the date is retired').toHaveLength(1);

    cleanup();
    clearJudgedRoutes();
    const third = renderArchive();
    await third.findByTestId('archive-list');
    await vi.waitFor(() => expect(routeUploads).toHaveLength(2));
    expect(routeUploads[1]!.routes).toEqual([{ date: YESTERDAY, directions: ['U', 'U'] }]);
  });

  /* The other half of "answered". A 5xx IS a response, so nothing throws and
     the swallowing catch never runs -- but the server plainly did not judge
     the offer, and retiring it here would lose a recoverable route to a
     transient outage. This is the branch the thrown-network case cannot
     reach: hard-code the upload to report success and that test stays green
     while this one goes red. */
  it('R22: a route whose upload the server answered with an error is offered again', async () => {
    signedIn = true;
    routeUploadStatus = 500;
    listEntries = [playedEntry(YESTERDAY, false, 2)];
    storeRoute(YESTERDAY, ['U', 'U']);

    const first = renderArchive();
    await first.findByTestId('archive-list');
    await vi.waitFor(() => expect(routeUploads).toHaveLength(1));

    cleanup();
    routeUploadStatus = 200;
    const second = renderArchive();
    await second.findByTestId('archive-list');
    await vi.waitFor(() => expect(routeUploads).toHaveLength(2));

    expect(routeUploads[1]!.routes).toEqual([{ date: YESTERDAY, directions: ['U', 'U'] }]);
  });

  /* R5 on the surface a player actually reaches for their route.
   *
   * The Archive is two components behind one route: ArchiveList for #/archive
   * and ArchiveDay for #/archive/<date>, and Show renders exactly one of them.
   * Recovery has only ever been called from ArchiveList's load, so opening a
   * day DIRECTLY -- a bookmark, a shared link, a reload while a day is open,
   * or simply the browser restoring the last URL -- mounted the one view that
   * shows a player their route while being the one view that could not fetch
   * it. The device drew its local copy and looked fine; every other device the
   * player owned showed nothing, with no way to trigger the transfer from the
   * screen they were staring at.
   *
   * Every other case in this describe mounts the list branch and stops there
   * -- none of them opens a day at all -- so the trigger always fired and this
   * gap was invisible. Opening the hash BEFORE render is the whole point of
   * the test. */
  it('R5: an archive day opened directly still offers this device its routes', async () => {
    signedIn = true;
    listEntries = [playedEntry(YESTERDAY, false, 2)];
    storeRoute(YESTERDAY, ['U', 'U']);

    window.location.hash = `#/archive/${YESTERDAY}`;
    const r = renderArchive();
    await r.findByText(/back to archive/i);

    await vi.waitFor(() => expect(routeUploads).toHaveLength(1));
    expect(routeUploads[0]!.routes).toEqual([{ date: YESTERDAY, directions: ['U', 'U'] }]);
  });

  it('R17/KTD5: a day opened directly while signed OUT still offers nothing', async () => {
    // The control. The day view resolves sign-in for itself, so the new
    // trigger must respect the same gate the list one does.
    signedIn = false;
    listEntries = [playedEntry(YESTERDAY, false, 2)];
    storeRoute(YESTERDAY, ['U', 'U']);

    window.location.hash = `#/archive/${YESTERDAY}`;
    const r = renderArchive();
    await r.findByText(/back to archive/i);
    await settle();

    expect(routeUploads).toHaveLength(0);
  });

  it('AE7/R22: when every local route is already marked present, no request is issued', async () => {
    signedIn = true;
    listEntries = [playedEntry(YESTERDAY, true), playedEntry('2026-09-12', true)];
    storeRoute(YESTERDAY);
    storeRoute('2026-09-12');

    const r = renderArchive();
    await r.findByTestId('archive-list');
    await settle();

    // The step-down needs no stored state: that there is nothing left to offer
    // is recomputed from the list on every mount, so this device stops asking.
    expect(routeUploads, 'nothing left to offer still produced a request').toHaveLength(0);
  });

  /* The offer is an INTERSECTION with the dates the results list reports, not
   * a difference against the ones carrying a route. A route can only attach to
   * a date whose result row exists, and the list is exactly those dates — so
   * offering an unlisted one is not merely wasted, it can never be accepted,
   * which means the offer would never empty and R22's step-down would never
   * fire. The device would re-upload on every mount for the window's full run,
   * which is the opposite of deactivating silently. */
  it('R22: a local route for a date the identity holds no result for is never the reason to send', async () => {
    signedIn = true;
    listEntries = []; // this identity holds no results at all
    storeRoute('2026-09-12');
    storeRoute('2026-09-11');

    const r = renderArchive();
    await r.findByTestId('archive-list');
    await settle();

    expect(routeUploads, 'offered a route for a date with no result row').toHaveLength(0);
  });

  it('R22: an unattachable route is left out of an offer that has real candidates', async () => {
    signedIn = true;
    listEntries = [playedEntry('2026-09-12', false)];
    storeRoute('2026-09-12', ['R', 'R']); // listed, no server route: offered
    storeRoute('2026-09-11', ['L']); // no result row: can never be attached

    const r = renderArchive();
    await r.findByTestId('archive-list');
    await vi.waitFor(() => expect(routeUploads).toHaveLength(1));

    expect(routeUploads[0]!.routes).toEqual([{ date: '2026-09-12', directions: ['R', 'R'] }]);
  });

  /* The length term of the filter, and the non-termination it closes.
     The server replays every offer and refuses one whose move count disagrees
     with the count it recorded (R6), so a mismatched route can never attach,
     `hasRoute` can never flip, and without this term the difference would
     never empty: the device would re-POST on every Archive and Leaderboard
     mount until the window shut. That is the same failure the intersection
     with the listed dates was added to prevent, one step further in - the
     listed-but-rejected case, which a shared browser reaches (storage.ts). */
  it('R22: a local route whose length disagrees with the recorded result is not the reason to send', async () => {
    signedIn = true;
    listEntries = [playedEntry('2026-09-12', false, 5)];
    storeRoute('2026-09-12', ['R', 'R']); // 2 moves against a recorded 5

    const r = renderArchive();
    await r.findByTestId('archive-list');
    await settle();

    expect(
      routeUploads,
      'offered a route the server can only ever refuse, so the offer never empties',
    ).toHaveLength(0);
  });

  it('R22: a length-mismatched route is left out of an offer that has real candidates', async () => {
    signedIn = true;
    listEntries = [playedEntry('2026-09-12', false), playedEntry('2026-09-11', false, 5)];
    storeRoute('2026-09-12', ['R', 'R']); // matches the recorded 2: offered
    storeRoute('2026-09-11', ['L']); // 1 against a recorded 5: never acceptable

    const r = renderArchive();
    await r.findByTestId('archive-list');
    await vi.waitFor(() => expect(routeUploads).toHaveLength(1));

    expect(routeUploads[0]!.routes).toEqual([{ date: '2026-09-12', directions: ['R', 'R'] }]);
  });

  /* Version skew. Every other fixture in this suite pins `hasRoute` to an
     explicit boolean, so the shape an OLDER server actually produces - the key
     absent entirely, which the contract allows (score.ts) - was never
     exercised. Absence has to read as "no server route": reading it as held
     would strand exactly the routes recovery exists for, on any client talking
     to an API older than itself. */
  it('R19: a results row carrying no hasRoute key at all is offered, not treated as held', async () => {
    signedIn = true;
    listEntries = [
      { date: '2026-09-12', moves: 2, optimalMoves: 2, late: false },
      playedEntry('2026-09-11', true),
    ];
    // Precondition: the row really is missing the key, not carrying false.
    expect('hasRoute' in listEntries[0]!, 'the fixture pinned hasRoute after all').toBe(false);
    storeRoute('2026-09-12', ['R', 'R']);
    storeRoute('2026-09-11', ['U', 'U']);

    const r = renderArchive();
    await r.findByTestId('archive-list');
    await vi.waitFor(() => expect(routeUploads).toHaveLength(1));

    expect(routeUploads[0]!.routes).toEqual([{ date: '2026-09-12', directions: ['R', 'R'] }]);
  });

  it('R20: an offer larger than the entry cap is truncated client-side rather than sent and rejected', async () => {
    signedIn = true;
    const dates: string[] = [];
    for (let i = 1; i <= MAX_ROUTE_UPLOAD_ENTRIES + 20; i += 1) {
      const day = new Date(Date.UTC(2026, 8, 13) - i * 86_400_000).toISOString().slice(0, 10);
      dates.push(day);
      storeRoute(day);
    }
    listEntries = dates.map((date) => playedEntry(date, false));

    const r = renderArchive();
    await r.findByTestId('archive-list');
    await vi.waitFor(() => expect(routeUploads).toHaveLength(1));

    expect(routeUploads[0]!.routes).toHaveLength(MAX_ROUTE_UPLOAD_ENTRIES);
    // Newest first, so truncation drops the oldest rather than an arbitrary set.
    expect(routeUploads[0]!.routes.map((route) => route.date)).toEqual(
      dates.slice(0, MAX_ROUTE_UPLOAD_ENTRIES),
    );
  });

  it('R9: an upload failure is silent — the Archive renders exactly as it does with nothing to offer', async () => {
    signedIn = true;
    listEntries = [playedEntry(YESTERDAY, false)];

    // Control: the same view on a device holding no routes at all.
    const control = renderArchive();
    await control.findByTestId('archive-list');
    await settle();
    const controlHtml = control.container.innerHTML;
    cleanup();

    failRouteUpload = true;
    storeRoute(YESTERDAY);
    const r = renderArchive();
    await r.findByTestId('archive-list');
    await vi.waitFor(() => expect(routeUploads).toHaveLength(1)); // attempted, then rejected

    expect(r.container.innerHTML).toBe(controlHtml);
    expect(r.queryByTestId('archive-error')).toBeNull();
    expect(r.queryByRole('alert')).toBeNull();
  });

  it('R9: the rendered list does not wait on the upload', async () => {
    signedIn = true;
    listEntries = [playedEntry(YESTERDAY, false)];
    storeRoute(YESTERDAY);
    holdRouteUpload = { release: () => {} };

    const r = renderArchive();
    // The rows are there while the offer is still in flight, which is the
    // whole of R9's "without visibly interrupting anything".
    const list = await r.findByTestId('archive-list');
    await vi.waitFor(() => expect(routeUploads).toHaveLength(1));
    expect(list.querySelectorAll('[data-date]').length).toBeGreaterThan(0);
    expect(r.queryByTestId('archive-loading')).toBeNull();

    holdRouteUpload!.release();
  });

  it('a failed /results leaves the archive in its own error state and offers nothing', async () => {
    signedIn = true;
    failListOnce = true;
    storeRoute(YESTERDAY);

    const r = renderArchive();
    await r.findByTestId('archive-error');
    await settle();

    // Recovery has no presence answer, so it makes no offer — and the view's
    // honest error state is untouched by it.
    expect(routeUploads).toHaveLength(0);
  });
});
