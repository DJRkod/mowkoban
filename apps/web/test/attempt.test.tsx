/* U9 daily attempt flow tests: written before implementation (red-first).
 *
 * fetch is stubbed; localStorage is jsdom-native; the level is a tiny fixed
 * fixture whose known solution is R, R. The flow under test is AttemptFlow
 * (reusable, parameterized by date) — TodayView is just AttemptFlow wrapped
 * with currentPuzzleDate().
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import type { Direction, Level } from '@mowkoban/game-core/engine';
import type { ApiError, ResultResponse, ScoreSubmitResponse } from '@mowkoban/api-contract';
import { ROUTE_RECOVERY_END_DATE, isRouteRecoveryOpen } from '@mowkoban/api-contract';
import { AttemptFlow } from '../src/attempt/AttemptFlow';
import { isRunActive, resetRunPhaseForTest } from '../src/attempt/runPhase';
import { isSeasonEarned, resetUnlockForTest } from '../src/styles/unlock';
import { registerTheme, resetThemesForTest, type Theme } from '../src/styles/themes';
import { TodayView } from '../src/attempt/TodayView';
import {
  currentPuzzleDate,
  isRouteRevealed,
  localCalendarDate,
  releaseInstantMs,
} from '../src/attempt/date';
import { archiveDates } from '../src/archive/dates';
import { ANON_KEY, scanOwnRoutes } from '../src/attempt/storage';
import { resetOverlaysForTest, showOptimalRoute } from '../src/board/overlays';
import { preloadAllThemeArt } from '../src/styles/themes';

// Spy-wrap preloadAllThemeArt so calls stay observable even after the tiles
// module's once-flag has been consumed by an earlier render in this file.
vi.mock('../src/styles/themes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/styles/themes')>();
  return { ...actual, preloadAllThemeArt: vi.fn(actual.preloadAllThemeArt) };
});

const DATE = '2026-08-14';
const ATTEMPT_KEY = `mowkoban:attempt:${DATE}`;
const ROUTE_KEY = `mowkoban:route:${DATE}`;
const HOWTO_KEY = 'mowkoban:howto-seen';

/* 1x3 fixture; start (0,0) is Mowed; solution: R, R (2 moves, optimal 2). */
function fixtureLevel(): Level {
  return {
    size: { rows: 1, cols: 3 },
    grid: [['Mowed', 'Grass', 'Grass']],
    start: { row: 0, col: 0 },
    fences: [],
  };
}

type FetchCall = { url: string; init?: RequestInit };

let fetchCalls: FetchCall[];
/** null → 404 (no stored result). */
let resultResponse: ResultResponse | null;
/** null → 404 (no revealed solution; DATE is archived relative to today). */
let solutionResponse: Direction[] | null;
/** U6: the identity's OWN route as the server holds it, ridden back on the
 * same response. null → the field is absent, which is what every date the
 * server holds no route for looks like on the wire. */
let solutionOwnRoute: Direction[] | null;
/** U6: `/solution` throws instead of answering — the failure fetchSolution
 * folds into the same null as a 404, and the one R21 is written for. */
let solutionNetworkDown: boolean;
/** Queue of submit outcomes; the last entry repeats forever. */
let submitOutcomes: Array<
  | { kind: 'ok'; body: ScoreSubmitResponse }
  | { kind: 'error'; status: number; body: ApiError }
  | { kind: 'network' }
>;

function response(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function submitCalls(): FetchCall[] {
  return fetchCalls.filter((c) => c.url.includes('/score/submit'));
}

/** A promise a test can hold open and release on demand. */
function defer(): { promise: Promise<void>; release: () => void } {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

/** When armed, `/score/submit` waits on this before answering — the only way
 * to dispose the flow with a submission genuinely in flight. */
let holdSubmit: ReturnType<typeof defer> | null = null;

/** True once a held `/score/submit` has actually answered.
 *
 * Tests must synchronise on THIS, not on `fetchCalls`: the stub logs the call
 * at the top of the handler, before awaiting the hold, so a `waitFor` on
 * `fetchCalls.length` is already satisfied the moment it runs and asserts
 * before `trySubmit` has taken a branch. Two guards shipped green that way. */
let submitAnswered = false;

/** Same, for `/solution`. Needed only to observe the board WHILE the route is
 * in flight: `findByTestId` already yields to the microtask queue, so without
 * a hold there is no such moment to assert against. */
let holdSolution: ReturnType<typeof defer> | null = null;

function stubFetch() {
  fetchCalls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      fetchCalls.push({ url, ...(init ? { init } : {}) });
      if (url.startsWith('/puzzles/')) return response(200, fixtureLevel());
      if (url.includes('/result?date=')) {
        return resultResponse
          ? response(200, resultResponse)
          : response(404, { code: 'not-found', message: 'no result', retryable: false });
      }
      if (url.includes('/attempt/start') || url.includes('/attempt/moves')) {
        return response(200, { ok: true });
      }
      if (url.includes('/solution?date=')) {
        if (holdSolution) await holdSolution.promise;
        if (solutionNetworkDown) throw new TypeError('network down');
        return solutionResponse
          ? response(200, {
              date: DATE,
              directions: solutionResponse,
              ...(solutionOwnRoute ? { ownRoute: solutionOwnRoute } : {}),
            })
          : response(404, { code: 'not-found', message: 'no solution', retryable: false });
      }
      if (url.includes('/score/submit')) {
        if (holdSubmit) await holdSubmit.promise;
        submitAnswered = true;
        const outcome = submitOutcomes.length > 1 ? submitOutcomes.shift()! : submitOutcomes[0]!;
        if (outcome.kind === 'network') throw new TypeError('network down');
        if (outcome.kind === 'error') return response(outcome.status, outcome.body);
        return response(200, outcome.body);
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
}

const okSubmit: ScoreSubmitResponse = {
  moves: 2,
  optimalMoves: 2,
  wasted: 0,
  timeMs: 65000,
  late: false,
};

let clipboardWrites: string[];

beforeEach(() => {
  localStorage.clear();
  // The overlay flags live in module state, so clearing storage is not enough
  // to stop one case's toggle from reaching the next.
  resetOverlaysForTest();
  holdSubmit = null;
  holdSolution = null;
  submitAnswered = false;
  resultResponse = null;
  solutionResponse = null;
  solutionOwnRoute = null;
  solutionNetworkDown = false;
  submitOutcomes = [{ kind: 'ok', body: okSubmit }];
  stubFetch();
  clipboardWrites = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: vi.fn(async (text: string) => {
        clipboardWrites.push(text);
      }),
    },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetRunPhaseForTest();
  resetUnlockForTest();
  resetThemesForTest();
});

function renderFlow() {
  return render(() => <AttemptFlow date={DATE} />);
}

async function startAttempt(r: ReturnType<typeof renderFlow>) {
  const start = await r.findByRole('button', { name: /start/i });
  fireEvent.click(start);
  return r.findByRole('grid');
}

/** Two ArrowRight presses solve the fixture (keyboard listener is window-scoped). */
function solve() {
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  fireEvent.keyDown(window, { key: 'ArrowRight' });
}

describe('happy path: unplayed day through to the result', () => {
  it('Ready → Start → moves → submit → result with +N and time; share card copies the exact text', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    const r = renderFlow();

    // Ready screen: date visible, board hidden.
    await r.findByRole('button', { name: /start/i });
    expect(r.container.textContent).toContain(DATE);
    expect(r.queryByRole('grid')).toBeNull();

    await startAttempt(r);
    solve();

    // Completion → submit → result.
    const result = await r.findByTestId('attempt-result');
    expect(result.textContent).toContain('+0');
    expect(result.textContent).toContain('1:05');
    // The one scored attempt was submitted exactly once with the move list.
    expect(submitCalls()).toHaveLength(1);
    const body = JSON.parse(String(submitCalls()[0]!.init?.body)) as {
      date: string;
      attemptId: string;
      directions: string[];
      clientElapsedMs: number;
    };
    expect(body.date).toBe(DATE);
    expect(body.attemptId).toMatch(/^[0-9a-f]{32}$/);
    expect(body.directions).toEqual(['R', 'R']);
    expect(body.clientElapsedMs).toBeGreaterThanOrEqual(0);
    // localStorage attempt cleared once the result is recorded.
    expect(localStorage.getItem(ATTEMPT_KEY)).toBeNull();

    // Share card: exact format, no streak segment when the field is absent.
    fireEvent.click(r.getByRole('button', { name: /copy/i }));
    await vi.waitFor(() => expect(clipboardWrites).toHaveLength(1));
    expect(clipboardWrites[0]).toBe(`Mowkoban ${DATE}\n+0 (1:05)\nhttps://mowkoban.com/?s=share`);
  });

  it('persists every applied move to localStorage and fires attempt/start at Start', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    const r = renderFlow();
    await startAttempt(r);

    await vi.waitFor(() => {
      expect(fetchCalls.some((c) => c.url.includes('/attempt/start'))).toBe(true);
    });

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    const stored = JSON.parse(localStorage.getItem(ATTEMPT_KEY)!) as {
      date: string;
      attemptId: string;
      moves: string[];
      startedAtEpochMs: number;
    };
    expect(stored.date).toBe(DATE);
    expect(stored.moves).toEqual(['R']);
    expect(stored.attemptId).toMatch(/^[0-9a-f]{32}$/);
    expect(stored.startedAtEpochMs).toBeGreaterThan(0);
  });
});

describe('Ready screen (R7, R28)', () => {
  it('keeps the board out of the DOM before Start and starts the clock only at Start', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    const r = renderFlow();
    await r.findByRole('button', { name: /start/i });
    expect(r.queryByRole('grid')).toBeNull();
    // No running clock on the Ready screen.
    expect(r.queryByTestId('attempt-clock')).toBeNull();

    await startAttempt(r);
    const clock = r.getByTestId('attempt-clock');
    expect(clock.textContent).toMatch(/^00?:00$/);
  });

  it('auto-expands how-to-play on a browser first-ever visit, collapsed afterwards', async () => {
    const first = renderFlow();
    await first.findByRole('button', { name: /start/i });
    const details = first.container.querySelector('details');
    expect(details).toBeTruthy();
    expect(details!.open).toBe(true);
    // The rules are reachable and the clock has not started.
    expect(first.container.textContent).toMatch(/tall grass/i);
    expect(first.queryByTestId('attempt-clock')).toBeNull();
    cleanup();

    // Second visit: the flag is set, the section no longer auto-expands.
    const second = renderFlow();
    await second.findByRole('button', { name: /start/i });
    expect(second.container.querySelector('details')!.open).toBe(false);
  });

  it('shows each rule that names a board element beside a picture of it', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    const r = renderFlow();
    await r.findByRole('button', { name: /start/i });
    const howto = r.container.querySelector('.attempt__howto')!;

    // The rules that name something on the lawn point at it, in the active
    // theme's art. Theme pass-through itself is legend.test.tsx's claim; this
    // one is that the Ready screen is where the pictures landed.
    for (const id of ['grass', 'tallgrass', 'rock', 'fence']) {
      expect(howto.querySelector(`.attempt__howto-art [data-legend="${id}"]`)).toBeTruthy();
    }

    // The release rule has no art, and pictures never carry the meaning.
    expect(howto.textContent).toMatch(/new puzzle at midnight central time every day/i);
    for (const swatch of howto.querySelectorAll('[data-legend]')) {
      expect(swatch.getAttribute('aria-hidden')).toBe('true');
    }
  });
});

describe('resume (R26 / AE8)', () => {
  it('restores board position and move count, with the clock including the closed interval', async () => {
    const startedAt = Date.now() - 10 * 60 * 1000; // interrupted 10 minutes ago
    localStorage.setItem(
      ATTEMPT_KEY,
      JSON.stringify({
        date: DATE,
        attemptId: 'ab'.repeat(16),
        moves: ['R'],
        startedAtEpochMs: startedAt,
        lastSavedAt: startedAt + 5000,
      }),
    );
    const r = renderFlow();

    // Straight to the active board — no Ready screen.
    const grid = await r.findByRole('grid');
    expect(grid).toBeTruthy();
    expect(r.queryByRole('button', { name: /start/i })).toBeNull();
    // Player restored to (0,1) after the persisted 'R'.
    const cell = r.container.querySelector('[role="gridcell"][data-row="0"][data-col="1"]');
    expect(cell!.getAttribute('aria-label')).toContain('player');
    // Move count restored.
    expect(r.getByTestId('attempt-moves').textContent).toContain('1');
    // Wall-clock elapsed includes the gap: at least 10 minutes.
    const clock = r.getByTestId('attempt-clock').textContent!;
    const [m, s] = clock.split(':').map(Number);
    expect(m! * 60 + s!).toBeGreaterThanOrEqual(600);

    // The attempt continues and submits with all moves, old and new.
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await r.findByTestId('attempt-result');
    const body = JSON.parse(String(submitCalls()[0]!.init?.body)) as {
      directions: string[];
      clientElapsedMs: number;
      attemptId: string;
    };
    expect(body.directions).toEqual(['R', 'R']);
    expect(body.attemptId).toBe('ab'.repeat(16));
    expect(body.clientElapsedMs).toBeGreaterThanOrEqual(10 * 60 * 1000);
  });

  it('warms the theme sprite union on mount even though resume skips the Ready screen (R9)', async () => {
    localStorage.setItem(
      ATTEMPT_KEY,
      JSON.stringify({
        date: DATE,
        attemptId: 'ab'.repeat(16),
        moves: ['R'],
        startedAtEpochMs: Date.now() - 5000,
        lastSavedAt: Date.now(),
      }),
    );
    vi.mocked(preloadAllThemeArt).mockClear();
    const r = renderFlow();

    // Resumed session: straight to the active board, no Ready screen…
    await r.findByRole('grid');
    expect(r.queryByRole('button', { name: /start/i })).toBeNull();
    // …yet the union preload still ran, so a mid-attempt theme switch never
    // fetches cold sprites while the clock is running.
    expect(preloadAllThemeArt).toHaveBeenCalled();
  });
});

describe('already-played landing (F6)', () => {
  it('a stored result short-circuits to the recap — never Ready, even with a stale local attempt', async () => {
    resultResponse = { date: DATE, moves: 3, optimalMoves: 2, wasted: 1, timeMs: 130000, late: false };
    // A leftover local attempt must NOT resurrect the day (completed-day check first).
    localStorage.setItem(
      ATTEMPT_KEY,
      JSON.stringify({
        date: DATE,
        attemptId: 'cd'.repeat(16),
        moves: ['R'],
        startedAtEpochMs: Date.now() - 1000,
        lastSavedAt: Date.now(),
      }),
    );
    const r = renderFlow();

    const recap = await r.findByTestId('attempt-recap');
    expect(recap.textContent).toContain('+1');
    expect(recap.textContent).toContain('2:10');
    expect(r.queryByRole('button', { name: /start/i })).toBeNull();
    // Share card available from the recap too.
    fireEvent.click(r.getByRole('button', { name: /copy/i }));
    await vi.waitFor(() => expect(clipboardWrites).toHaveLength(1));
    expect(clipboardWrites[0]).toBe(`Mowkoban ${DATE}\n+1 (2:10)\nhttps://mowkoban.com/?s=share`);
    // Entry into replay exists.
    expect(r.getByRole('button', { name: /replay/i })).toBeTruthy();
    /* R5. This assertion used to read "only mowed and rock tiles" — the day
     * shown COMPLETED. DATE is archived relative to the test clock, so its
     * route is revealed, and a revealed board now shows the lawn as it was
     * SET rather than as it was left. The fixture's two Grass tiles come back.
     *
     * The mowed-lawn recap is not gone; it moved to the dates that still have
     * nothing to annotate. See the current-puzzle case below (AE1). */
    const tileClasses = Array.from(r.container.querySelectorAll('.tile')).map((t) => t.className);
    expect(tileClasses.some((c) => /tile--grass/.test(c)), 'the archived lawn is still flat').toBe(
      true,
    );
    // No stored FinalPose in this scenario → mower falls back to the start.
    expect(r.container.querySelector('[data-row="0"][data-col="0"]')?.getAttribute('aria-label')).toContain('player');
  });

  /* R5/R6/KTD3/KTD4: which lawn a completed board shows.
   *
   * The gate is `revealed()` — the synchronous date/clock predicate — and not
   * `solution()`, the fetched route. Gating tiles on the fetch would render
   * the mowed lawn first and visibly flip it to grass a moment later; gating
   * on the predicate means only the gold line arrives late.
   */
  describe('the lawn under a completed board (R5, R6)', () => {
    it('AE1: a date with no revealed route keeps the mowed lawn', async () => {
      const future = '2099-01-01';
      resultResponse = {
        date: future, moves: 3, optimalMoves: 2, wasted: 1, timeMs: 70000, late: false,
      };
      const r = render(() => <AttemptFlow date={future} today={future} />);
      await r.findByTestId('attempt-recap');

      for (const tile of Array.from(r.container.querySelectorAll('.tile'))) {
        expect(tile.className).toMatch(/tile--(mowed|rock)/);
      }
    });

    it('a revealed date shows the lawn as it was set', async () => {
      resultResponse = {
        date: DATE, moves: 3, optimalMoves: 2, wasted: 1, timeMs: 70000, late: false,
      };
      solutionResponse = ['R', 'R'];
      const r = renderFlow();
      await r.findByTestId('attempt-recap');

      const classes = Array.from(r.container.querySelectorAll('.tile')).map((t) => t.className);
      // The fixture is ['Mowed', 'Grass', 'Grass'].
      expect(classes.filter((c) => /tile--grass/.test(c))).toHaveLength(2);
      expect(classes.filter((c) => /tile--mowed/.test(c))).toHaveLength(1);
    });

    /* This was one test, and it could not fail. It snapshotted the tiles after
     * `findByTestId` had already let the fetch land, so its "before" was not
     * before anything — only the trivial second half proved anything, and the
     * test above it already proved that.
     *
     * Split in two, because the two halves need opposite setups. The mutation
     * guard needs NO route at all; the byte-identity check needs one held. */
    it('the lawn is original even when no route is ever served', async () => {
      // solutionResponse stays null, so the stub 404s and solution() is pinned
      // at null for the test's lifetime. A lawn re-gated on solution() would
      // therefore stay mowed forever — no timing, no window, just red.
      resultResponse = {
        date: DATE, moves: 3, optimalMoves: 2, wasted: 1, timeMs: 70000, late: false,
      };
      const r = renderFlow();
      await r.findByTestId('attempt-recap');

      const classes = Array.from(r.container.querySelectorAll('.tile')).map((t) => t.className);
      expect(classes.filter((c) => /tile--grass/.test(c)), 'the lawn waited on a route').toHaveLength(2);
      expect(r.container.querySelector('.board__path')).toBeNull();
    });

    it('the route arriving does not disturb the tiles', async () => {
      resultResponse = {
        date: DATE, moves: 3, optimalMoves: 2, wasted: 1, timeMs: 70000, late: false,
      };
      solutionResponse = ['R', 'R'];
      holdSolution = defer();
      const r = renderFlow();
      await r.findByTestId('attempt-recap');

      // A real in-flight window, because the fetch is held open.
      const before = Array.from(r.container.querySelectorAll('.tile')).map((t) => t.className);
      expect(before.filter((c) => /tile--grass/.test(c))).toHaveLength(2);
      expect(r.container.querySelector('.board__path'), 'precondition: route not in yet').toBeNull();

      holdSolution.release();
      await vi.waitFor(() => expect(r.container.querySelector('.board__path')).toBeTruthy());

      const after = Array.from(r.container.querySelectorAll('.tile')).map((t) => t.className);
      expect(after, 'the tiles moved when the route landed').toEqual(before);
    });

    it('R7: the mower keeps its stored finishing pose on the original lawn', async () => {
      localStorage.setItem(
        `mowkoban:final:${DATE}`,
        JSON.stringify({ row: 0, col: 2, facing: 'R' }),
      );
      resultResponse = {
        date: DATE, moves: 3, optimalMoves: 2, wasted: 1, timeMs: 70000, late: false,
      };
      const r = renderFlow();
      await r.findByTestId('attempt-recap');

      expect(
        r.container.querySelector('[data-row="0"][data-col="2"]')?.getAttribute('aria-label'),
      ).toContain('player');
    });
  });

  it('an archived recap draws the optimal-path line; Replay never shows annotations', async () => {
    // DATE (2026-08-14) is archived relative to the test clock, so the
    // solution endpoint may reveal the route once a result exists.
    resultResponse = { date: DATE, moves: 3, optimalMoves: 2, wasted: 1, timeMs: 70000, late: false };
    solutionResponse = ['R', 'R'];
    const r = renderFlow();
    await r.findByTestId('attempt-recap');

    await vi.waitFor(() => expect(r.container.querySelector('.board__path')).toBeTruthy());
    // Wording, not a commitment: the note's job is to caption the annotation.
    // "One optimal route" replaces "the optimal route" because a level can have
    // several minimal routes and the line only ever draws one of them.
    expect(r.container.textContent).toMatch(/one optimal route is shown/i);

    // Replay: the same day, the same solution available — and NO annotations.
    fireEvent.click(r.getByRole('button', { name: /replay/i }));
    await r.findByTestId('attempt-replay');
    expect(r.container.querySelector('.board__path')).toBeNull();
  });

  // Covers R6. The client's reveal predicate is the server's, so a request the
  // server is guaranteed to 404 is never made. Asserting on the fetch mock
  // rather than the rendered output is deliberate: a wasted request renders
  // identically to no request, so only the call log can catch a regression.
  //
  // What this can and cannot catch: it fails if the gate is removed entirely,
  // but it cannot distinguish the new predicate from the old `date < current`
  // one. That is not a weakness in the test — under this rule a date is past
  // exactly when its route is revealed, so no date exists that the two
  // predicates disagree about. A future date is the only probe available.
  it('never asks for a route before its reveal instant', async () => {
    const future = '2099-01-01';
    resultResponse = { date: future, moves: 3, optimalMoves: 2, wasted: 1, timeMs: 70000, late: false };
    solutionResponse = ['R', 'R'];
    const r = render(() => <AttemptFlow date={future} today={future} />);
    await r.findByTestId('attempt-recap');

    expect(fetchCalls.some((c) => c.url.includes('/solution?date='))).toBe(false);
    expect(r.container.querySelector('.board__path')).toBeNull();
    // And no half-state: nothing tells the player a route is pending, because
    // under this rule there is no such state to be in.
    expect(r.container.textContent).not.toMatch(/unlock|later|not yet/i);
  });

  // Covers R8, AE8 at the logic level; archive.test.tsx covers it at the
  // rendering level. Pinned to a fixed instant: reading the wall clock made
  // this fail whenever it ran before FIRST_ARCHIVE_DATE had any predecessors,
  // and made its coverage depend on the day it happened to run.
  //
  // On its own this is close to true by construction, since archiveDates cuts
  // at the same boundary isRouteRevealed does. It earns its place by pinning
  // that the two cuts stay the same one — the bug it replaces was precisely
  // two boundaries drifting apart.
  it('lists no archive date whose route is still hidden', () => {
    const at = Date.parse('2026-09-14T12:00:00Z');
    const current = currentPuzzleDate(new Date(at));
    expect(current).toBe('2026-09-14');
    const listed = archiveDates(current, []);
    expect(listed.length).toBeGreaterThan(20);
    expect(listed).not.toContain(current);
    for (const date of listed) {
      expect(isRouteRevealed(date, at), `${date} is listed but not revealed`).toBe(true);
    }
  });

  it('the recap mower holds the finishing position and facing from the stored FinalPose', async () => {
    resultResponse = { date: DATE, moves: 2, optimalMoves: 2, wasted: 0, timeMs: 65000, late: false };
    localStorage.setItem(
      `mowkoban:final:${DATE}`,
      JSON.stringify({ row: 0, col: 2, facing: 'R' }),
    );
    const r = renderFlow();
    await r.findByTestId('attempt-recap');

    // Mower on the cell where the completing move ended, facing that move.
    expect(r.container.querySelector('[data-row="0"][data-col="2"]')?.getAttribute('aria-label')).toContain('player');
    expect(r.container.querySelector('.board__player--r')).toBeTruthy();
  });
});

describe('submission retry (R30)', () => {
  it('a retryable failure shows the saving state and retries without discarding the run', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    submitOutcomes = [
      { kind: 'error', status: 503, body: { code: 'unavailable', message: 'try later', retryable: true } },
      { kind: 'network' },
      { kind: 'ok', body: okSubmit },
    ];
    const r = renderFlow();
    await startAttempt(r);

    vi.useFakeTimers();
    solve();

    // Visible saving state the moment the attempt completes.
    expect(r.container.textContent).toMatch(/saving your run/i);
    expect(localStorage.getItem(ATTEMPT_KEY)).not.toBeNull(); // run never discarded

    // Backoff elapses → retry (network error) → backoff → retry succeeds.
    await vi.advanceTimersByTimeAsync(60000);
    await vi.advanceTimersByTimeAsync(60000);
    vi.useRealTimers();
    await r.findByTestId('attempt-result');
    expect(submitCalls().length).toBeGreaterThanOrEqual(3);
    expect(localStorage.getItem(ATTEMPT_KEY)).toBeNull();
  });

  it('a 409 already-played rejection fetches the stored result and shows the recap, not "no official result"', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    submitOutcomes = [
      {
        kind: 'error',
        status: 409,
        body: { code: 'already-played', message: 'a result is already recorded', retryable: false },
      },
    ];
    const r = renderFlow();
    await startAttempt(r);
    // The server holds a stored result the recap must show after the 409.
    resultResponse = { date: DATE, moves: 4, optimalMoves: 2, wasted: 2, timeMs: 90000, late: false };
    solve();

    const recap = await r.findByTestId('attempt-recap');
    expect(recap.textContent).toContain('+2');
    expect(recap.textContent).toContain('1:30');
    // Truthful: a stored result exists, so no "no official result" claim.
    expect(r.container.textContent).not.toMatch(/no official result/i);
    expect(r.queryByTestId('attempt-rejected')).toBeNull();
    expect(localStorage.getItem(ATTEMPT_KEY)).toBeNull();
    expect(submitCalls()).toHaveLength(1);
  });

  it('a non-retryable rejection enters Rejected: honest message, free play open, attempt cleared', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    submitOutcomes = [
      { kind: 'error', status: 422, body: { code: 'invalid-run', message: 'replay failed', retryable: false } },
    ];
    const r = renderFlow();
    await startAttempt(r);
    solve();

    const rejected = await r.findByTestId('attempt-rejected');
    expect(rejected.textContent).toMatch(/couldn't be recorded/i);
    // No result screen; the day has no official result.
    expect(r.queryByTestId('attempt-result')).toBeNull();
    // Board immediately available for replay (its "not scored" notice lives
    // in the top bar's mode slot, outside this component's container).
    expect(r.getByTestId('attempt-replay')).toBeTruthy();
    expect(await r.findByRole('grid')).toBeTruthy();
    // Terminal: the localStorage attempt is cleared and submit is not retried.
    expect(localStorage.getItem(ATTEMPT_KEY)).toBeNull();
    expect(submitCalls()).toHaveLength(1);

    // Completing the replay still shows the info card — but with NO par:
    // the day has no recorded result, so the optimal count stays hidden.
    solve();
    const card = await r.findByTestId('replay-complete');
    expect(card.textContent).toMatch(/lawn complete/i);
    expect(card.textContent).not.toMatch(/\bpar\b|optimal/i);
  });
});

describe('replay (R8 / AE7)', () => {
  it('the finished lawn stays on screen with the score as an overlay', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    const r = renderFlow();
    await startAttempt(r);
    solve();
    await r.findByTestId('attempt-result');

    // The board did NOT disappear on finish: grid still rendered under the card.
    expect(r.getByRole('grid')).toBeTruthy();
    // The finishing pose was persisted for later completed-board views.
    expect(JSON.parse(localStorage.getItem(`mowkoban:final:${DATE}`)!)).toEqual({
      row: 0,
      col: 2,
      facing: 'R',
    });
  });

  it('View board (or a backdrop click) hides the overlay; Show result restores it', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    const r = renderFlow();
    await startAttempt(r);
    solve();
    await r.findByTestId('attempt-result');

    // The button.
    fireEvent.click(r.getByRole('button', { name: /view board/i }));
    expect(r.queryByTestId('attempt-result')).toBeNull();
    expect(r.getByRole('grid')).toBeTruthy();
    fireEvent.click(r.getByRole('button', { name: /show result/i }));
    expect(r.getByTestId('attempt-result')).toBeTruthy();

    // The backdrop: clicking outside the card dismisses too...
    fireEvent.click(r.container.querySelector('.attempt__overlay')!);
    expect(r.queryByTestId('attempt-result')).toBeNull();
    fireEvent.click(r.getByRole('button', { name: /show result/i }));
    // ...but a click INSIDE the card does not.
    fireEvent.click(r.getByTestId('attempt-result'));
    expect(r.getByTestId('attempt-result')).toBeTruthy();
  });

  it('completing the lawn in replay shows an unscored completion card with par info', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    const r = renderFlow();
    await startAttempt(r);
    solve();
    await r.findByTestId('attempt-result');
    fireEvent.click(r.getByRole('button', { name: /replay/i }));

    // Drop the official run's pose so the replay's own completion must
    // provide it (mirrors days recorded before FinalPose existed).
    localStorage.removeItem(`mowkoban:final:${DATE}`);

    solve(); // the optimal 2-move route
    const card = await r.findByTestId('replay-complete');
    expect(card.textContent).toMatch(/Lawn complete in 2 moves/i);
    expect(card.textContent).toMatch(/optimal route/i); // par known post-result
    expect(card.textContent).toMatch(/not scored/i);
    // The replay completion recorded the pose...
    expect(JSON.parse(localStorage.getItem(`mowkoban:final:${DATE}`)!)).toEqual({
      row: 0,
      col: 2,
      facing: 'R',
    });
    // ...so Back to result keeps the mower on the finishing cell.
    fireEvent.click(r.getByRole('button', { name: /back to result/i }));
    await r.findByTestId('attempt-result');
    expect(
      r.container.querySelector('[data-row="0"][data-col="2"]')?.getAttribute('aria-label'),
    ).toContain('player');
    fireEvent.click(r.getByRole('button', { name: /replay/i }));
    solve(); // fresh replay instance: complete it again to bring the card back

    // View board dismisses the card; Z-undo reopens play and hides it for good.
    fireEvent.click(r.getByRole('button', { name: /view board/i }));
    expect(r.queryByTestId('replay-complete')).toBeNull();
    fireEvent.keyDown(window, { key: 'z' });
    expect(r.container.textContent).toMatch(/1 move(?!s)/);
    expect(r.queryByTestId('replay-complete')).toBeNull();
  });

  it('after the result, replay is visibly unscored, has undo, and never calls submit again', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    // The shell's top-bar mode slot, which Replay fills while mounted.
    const modeSlot = document.createElement('span');
    modeSlot.setAttribute('data-slot', 'mode');
    document.body.appendChild(modeSlot);

    const r = renderFlow();
    await startAttempt(r);
    solve();
    await r.findByTestId('attempt-result');
    expect(modeSlot.textContent).toBe('');

    fireEvent.click(r.getByRole('button', { name: /replay/i }));
    expect(modeSlot.textContent).toMatch(/replay \(not scored\)/i);
    const grid = await r.findByRole('grid');
    expect(grid).toBeTruthy();

    // Undo: one move on, then back off via the button, then again via Z.
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(r.container.textContent).toMatch(/1 move(?!s)/);
    fireEvent.click(r.getByRole('button', { name: /undo/i }));
    expect(r.container.textContent).toMatch(/0 moves/);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'z' });
    expect(r.container.textContent).toMatch(/0 moves/);

    // Solve it again in replay: no new submission, no persistence.
    solve();
    expect(submitCalls()).toHaveLength(1);
    expect(localStorage.getItem(ATTEMPT_KEY)).toBeNull();
    // Still no second submit even after restart.
    fireEvent.click(r.getByRole('button', { name: /restart/i }));
    solve();
    expect(submitCalls()).toHaveLength(1);

    // Back to result restores the overlay view and clears the mode badge.
    fireEvent.click(r.getByRole('button', { name: /back to result/i }));
    expect(r.getByTestId('attempt-result')).toBeTruthy();
    expect(modeSlot.textContent).toBe('');
    modeSlot.remove();
  });
});

describe('hidden par before the result', () => {
  it('pre-result UI never contains optimal-count or par language', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    const r = renderFlow();
    await r.findByRole('button', { name: /start/i });
    expect(r.container.textContent).not.toMatch(/optimal/i);
    expect(r.container.textContent).not.toMatch(/\bpar\b/i);

    await startAttempt(r);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(r.container.textContent).not.toMatch(/optimal/i);
    expect(r.container.textContent).not.toMatch(/\bpar\b/i);
  });
});

describe('client-minted anonId (no duplicate identity on retry)', () => {
  function submitBody(call: FetchCall): { anonId?: string } {
    return JSON.parse(String(call.init?.body)) as { anonId?: string };
  }

  it('a first-ever submit sends a client-minted 32-hex anonId, stored before the request', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    expect(localStorage.getItem(ANON_KEY)).toBeNull();
    const r = renderFlow();
    await startAttempt(r);
    solve();
    await r.findByTestId('attempt-result');

    expect(submitCalls()).toHaveLength(1);
    const sent = submitBody(submitCalls()[0]!).anonId;
    expect(sent).toMatch(/^[0-9a-f]{32}$/);
    // The minted id was persisted, so any later submit reuses it.
    expect(localStorage.getItem(ANON_KEY)).toBe(sent);
  });

  it('a retried submit after a lost response sends the SAME anonId', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    submitOutcomes = [{ kind: 'network' }, { kind: 'ok', body: okSubmit }];
    const r = renderFlow();
    await startAttempt(r);

    vi.useFakeTimers();
    solve();
    await vi.advanceTimersByTimeAsync(60000);
    vi.useRealTimers();
    await r.findByTestId('attempt-result');

    expect(submitCalls().length).toBeGreaterThanOrEqual(2);
    const first = submitBody(submitCalls()[0]!).anonId;
    const retried = submitBody(submitCalls()[1]!).anonId;
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(retried).toBe(first);
  });

  it('a server-returned anonId overwrites the client-minted one (server minting stays a fallback)', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    submitOutcomes = [{ kind: 'ok', body: { ...okSubmit, anonId: 'f'.repeat(32) } }];
    const r = renderFlow();
    await startAttempt(r);
    solve();
    await r.findByTestId('attempt-result');
    expect(localStorage.getItem(ANON_KEY)).toBe('f'.repeat(32));
  });
});

describe('Open Beta surfaces (U4)', () => {
  const BETA_TODAY = '2026-08-16'; // client-local date inside the beta
  const OFFICIAL_TODAY = '2026-08-17'; // first official date

  it('Ready screen shows the beta sentence only while the client date is in beta', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    const beta = render(() => <AttemptFlow date={DATE} today={BETA_TODAY} />);
    await beta.findByRole('button', { name: /start/i });
    expect(beta.container.textContent).toMatch(
      /Open Beta\. Results before Monday 17 Aug don't count toward streaks or history\./,
    );
    cleanup();

    const official = render(() => <AttemptFlow date={DATE} today={OFFICIAL_TODAY} />);
    await official.findByRole('button', { name: /start/i });
    expect(official.container.textContent).not.toMatch(/open beta/i);
  });

  it('a recorded beta result shows the beta note from the wire field, never a clock', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    submitOutcomes = [{ kind: 'ok', body: { ...okSubmit, beta: true } }];
    // Client clock says the beta is over — the note must STILL render, because
    // recorded-outcome messaging comes only from the server's beta field.
    const r = render(() => <AttemptFlow date={DATE} today={OFFICIAL_TODAY} />);
    await startAttempt(r);
    solve();
    const result = await r.findByTestId('attempt-result');
    expect(result.textContent).toMatch(
      /Beta result\. It won't count toward streaks or history\./,
    );
  });

  it('a result without the beta wire field shows no beta note even during beta', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    const r = render(() => <AttemptFlow date={DATE} today={BETA_TODAY} />);
    await startAttempt(r);
    solve();
    const result = await r.findByTestId('attempt-result');
    expect(result.textContent).not.toMatch(/won't count toward streaks/i);
  });

  it('late + beta shows the beta note and suppresses the late note', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    submitOutcomes = [{ kind: 'ok', body: { ...okSubmit, late: true, beta: true } }];
    const r = renderFlow();
    await startAttempt(r);
    solve();
    const result = await r.findByTestId('attempt-result');
    expect(result.textContent).toMatch(/won't count toward streaks or history/i);
    expect(result.textContent).not.toMatch(/recorded late/i);
  });

  /* The lateness commitment, which until now had only a NEGATIVE guard: the
   * beta test above proves the note is suppressed, and nothing proved it ever
   * appears. That was survivable while the archive view warned up front; R1
   * removed that banner, so this line and the archive list's row tag are the
   * whole of what tells a player their result did not count.
   *
   * Matched at commitment level, not pinned to the sentence: what must hold is
   * that the screen says the result is late and outside the window, however it
   * is phrased (docs/solutions/best-practices/user-facing-copy-is-a-tested-contract.md). */
  it('a late result says so on the result screen', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    submitOutcomes = [{ kind: 'ok', body: { ...okSubmit, late: true } }];
    const r = renderFlow();
    await startAttempt(r);
    solve();
    const result = await r.findByTestId('attempt-result');
    expect(result.querySelector('.attempt__late'), 'the late note never rendered').toBeTruthy();
    expect(result.textContent).toMatch(/late/i);
    expect(result.textContent).toMatch(/outside the daily window/i);
  });

  it('the recap renders the beta note from the stored result', async () => {
    resultResponse = {
      date: DATE,
      moves: 3,
      optimalMoves: 2,
      wasted: 1,
      timeMs: 130000,
      late: false,
      beta: true,
    };
    const r = renderFlow();
    const recap = await r.findByTestId('attempt-recap');
    expect(recap.textContent).toMatch(/won't count toward streaks or history/i);
  });

  it('a beta result (server omits streak) shows no streak and no share-card flame', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    submitOutcomes = [{ kind: 'ok', body: { ...okSubmit, beta: true } }];
    const r = renderFlow();
    await startAttempt(r);
    solve();
    const result = await r.findByTestId('attempt-result');
    expect(result.textContent).not.toContain('🔥');
    expect(result.querySelector('[data-slot="streak"]')!.textContent).toBe('');
    fireEvent.click(r.getByRole('button', { name: /copy/i }));
    await vi.waitFor(() => expect(clipboardWrites).toHaveLength(1));
    expect(clipboardWrites[0]).toBe(`Mowkoban ${DATE}\n+0 (1:05)\nhttps://mowkoban.com/?s=share`);
  });

  it('a streak-bearing (non-beta) result still fills the streak slot and share flame', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    submitOutcomes = [{ kind: 'ok', body: { ...okSubmit, streak: 4 } }];
    const r = renderFlow();
    await startAttempt(r);
    solve();
    const result = await r.findByTestId('attempt-result');
    expect(result.textContent).toContain('🔥 4');
    fireEvent.click(r.getByRole('button', { name: /copy/i }));
    await vi.waitFor(() => expect(clipboardWrites).toHaveLength(1));
    expect(clipboardWrites[0]).toBe(
      `Mowkoban ${DATE}\n+0 (1:05) 🔥 4\nhttps://mowkoban.com/?s=share`,
    );
  });
});

describe('TodayView date rollover (R1)', () => {
  // Every instant here is an explicit UTC offset from a real release, never a
  // locally-constructed Date. The previous version built local times and jumped
  // 23:30 -> 00:05, which only lands past a release instant if the runner sits
  // in US Central; it passed on a Central machine and failed on a UTC one.
  const RELEASE = releaseInstantMs('2026-08-15'); // 2026-08-15T05:00:00Z

  it('re-checks on visibilitychange when a suspended tab wakes past the release', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(RELEASE - 30 * 60_000));

    const r = render(() => <TodayView />);
    await r.findByRole('button', { name: /start/i });
    expect(r.container.textContent).toContain('2026-08-14');

    // Overnight suspend: the clock crosses the release, then the tab wakes.
    vi.setSystemTime(new Date(RELEASE + 5 * 60_000));
    document.dispatchEvent(new Event('visibilitychange'));

    await vi.waitFor(() => expect(r.container.textContent).toContain('2026-08-15'));
    expect(r.container.textContent).not.toContain('2026-08-14');
    // The new day is unplayed: its Ready screen is offered.
    await r.findByRole('button', { name: /start/i });
  });

  // The armed timer is the whole reason TodayView gained one: a watched tab
  // fires no visibility or focus event, so before this it could sit on a stale
  // puzzle indefinitely. Advancing timers WITHOUT dispatching any event is the
  // only way to prove that path works.
  it('rolls over on its own armed timer, with no visibility or focus event', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    vi.useFakeTimers();
    vi.setSystemTime(new Date(RELEASE - 60_000));

    const r = render(() => <TodayView />);
    await vi.waitFor(() => expect(r.container.textContent).toContain('2026-08-14'));

    await vi.advanceTimersByTimeAsync(61_000 + 1000);

    await vi.waitFor(() => expect(r.container.textContent).toContain('2026-08-15'));
    expect(r.container.textContent).not.toContain('2026-08-14');
  });
});

describe('localCalendarDate', () => {
  it('formats the viewer local calendar date as YYYY-MM-DD', () => {
    const d = new Date(2026, 0, 5, 23, 59); // Jan 5, local time
    expect(localCalendarDate(d)).toBe('2026-01-05');
  });
});

describe('currentPuzzleDate', () => {
  // Covers R1. The boundary is an instant, not a local midnight.
  it('rolls over at the release instant', () => {
    expect(currentPuzzleDate(new Date('2026-08-26T04:59:59Z'))).toBe('2026-08-25');
    expect(currentPuzzleDate(new Date('2026-08-26T05:00:00Z'))).toBe('2026-08-26');
  });

  // Covers R4. The same instant yields the same puzzle everywhere, even where
  // the viewer's own calendar still says the day before. The suite pins TZ to
  // America/Los_Angeles (vite.config.ts) precisely so this divergence is a
  // fixed, assertable fact rather than a property of whoever runs the tests.
  it('is timezone-independent, and diverges from the local date west of Central', () => {
    const instant = new Date('2026-08-26T05:00:00Z'); // 22:00 Aug 25 in Los Angeles
    expect(currentPuzzleDate(instant)).toBe('2026-08-26');
    expect(localCalendarDate(instant)).toBe('2026-08-25');
    expect(currentPuzzleDate(instant)).not.toBe(localCalendarDate(instant));
  });
});

/* U7 wired into the flow, not just the components in isolation. The
 * isCurrentPuzzle gates around the countdown and the closing warning are the
 * part that decides whether an archive board shows a clock it has nothing to
 * do with, and none of them were exercised. */
describe('countdown and closing warning, mounted in the flow', () => {
  const CURRENT = '2026-09-14';
  const PAST = '2026-09-10';

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-14T12:00:00Z'));
    localStorage.setItem(HOWTO_KEY, '1');
  });

  it('shows the countdown on the current puzzle Ready screen', async () => {
    const r = render(() => <AttemptFlow date={CURRENT} />);
    await r.findByTestId('attempt-ready');
    expect(r.getByTestId('next-puzzle').textContent).toMatch(/Next puzzle in \d+:\d{2}:\d{2}/);
  });

  // Covers KTD8 and U7's own scenario. The archive mounts this same component.
  it('shows no countdown on an archived board', async () => {
    resultResponse = { date: PAST, moves: 3, optimalMoves: 2, wasted: 1, timeMs: 70000, late: false };
    const r = render(() => <AttemptFlow date={PAST} />);
    await r.findByTestId('attempt-recap');
    expect(r.queryByTestId('next-puzzle')).toBeNull();
  });

  it('shows no closing warning on an archived board, however near a boundary', async () => {
    vi.setSystemTime(new Date(releaseInstantMs('2026-09-15') - 60_000));
    resultResponse = { date: PAST, moves: 3, optimalMoves: 2, wasted: 1, timeMs: 70000, late: false };
    const r = render(() => <AttemptFlow date={PAST} />);
    await r.findByTestId('attempt-recap');
    expect(r.queryByTestId('closing-soon')).toBeNull();
  });

  /* The recap's Archive link rides the SAME isCurrentPuzzle gate, so it
     belongs here. The month-carrying half is driven end to end through the
     real archive round trip (archive.test.tsx, R7); what cannot be driven
     there is this half — ArchiveView refuses day mode for the current puzzle,
     so only a direct mount reaches a current-puzzle recap. Both halves matter:
     the recap is one component on two surfaces, and Today has no month page
     to send anyone to. */
  function recapArchiveHref(r: ReturnType<typeof renderFlow>): string | null {
    const recap = r.getByTestId('attempt-recap');
    const link = [...recap.querySelectorAll('a')].find((a) => a.textContent === 'Archive')!;
    return link.getAttribute('href');
  }

  it('carries no month on the current puzzle’s recap Archive link', async () => {
    resultResponse = {
      date: CURRENT, moves: 3, optimalMoves: 2, wasted: 1, timeMs: 70000, late: false,
    };
    const r = render(() => <AttemptFlow date={CURRENT} />);
    await r.findByTestId('attempt-recap');
    expect(recapArchiveHref(r)).toBe('#/archive');
  });

  it('carries the date’s own month on an archived recap’s Archive link', async () => {
    resultResponse = { date: PAST, moves: 3, optimalMoves: 2, wasted: 1, timeMs: 70000, late: false };
    const r = render(() => <AttemptFlow date={PAST} />);
    await r.findByTestId('attempt-recap');
    expect(recapArchiveHref(r)).toBe('#/archive/2026-09');
  });
});

/* The regression the rollover timer introduced. Before it, neither rollover
 * seam could fire mid-run: an actively-played focused tab emits no visibility
 * or focus event. The timer removed that accident, so a player mid-move at the
 * release instant would have had the board replaced by the next Ready screen. */
describe('rollover does not interrupt a run in progress', () => {
  it('holds the date swap while an attempt is active, then applies it', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    vi.useFakeTimers();
    const release = releaseInstantMs('2026-09-15');
    vi.setSystemTime(new Date(release - 60_000));

    const r = render(() => <TodayView />);
    const start = await r.findByRole('button', { name: /start/i });
    fireEvent.click(start);
    await r.findByTestId('attempt-active');

    // Cross the release with the run live: the board must survive.
    await vi.advanceTimersByTimeAsync(61_000 + 1500);
    expect(r.queryByTestId('attempt-active')).toBeTruthy();
    expect(r.container.textContent).toContain('2026-09-14');

    // Finishing the run releases the hold and the deferred rollover applies.
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await vi.waitFor(() => expect(r.container.textContent).toContain('2026-09-15'));
  });
});

/* R1/R9/KTD1: a finished view holds ONE reveal state for its whole life.
 *
 * `revealed()` is re-derived from a 1s tick; TodayView arms its rollover at
 * nextReleaseMs + 1000. A daily recap on screen at midnight therefore sat in a
 * window where its own reveal predicate had flipped but nothing had swapped it
 * out yet — it repainted to the original lawn and grew route controls for about
 * a second. These mount AttemptFlow directly so the sampling is tested on its
 * own, without TodayView's rollover racing it.
 */
describe('the reveal state a finished view was opened with (R1, R9)', () => {
  /** Successor of DAILY is 2026-09-15, so DAILY reveals at that release. */
  const DAILY = '2026-09-14';
  const RELEASE_OF_SUCCESSOR = releaseInstantMs('2026-09-15');

  function mountRecapBeforeReveal() {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date(RELEASE_OF_SUCCESSOR - 60_000));
    resultResponse = {
      date: DAILY, moves: 3, optimalMoves: 2, wasted: 1, timeMs: 70000, late: false,
    };
    solutionResponse = ['R', 'R'];
    return render(() => <AttemptFlow date={DAILY} />);
  }

  it('AE1: a recap opened before the reveal keeps its mowed lawn across the instant', async () => {
    const r = mountRecapBeforeReveal();
    await r.findByTestId('attempt-recap');
    const before = Array.from(r.container.querySelectorAll('.tile')).map((t) => t.className);
    expect(before.every((c) => /tile--(mowed|rock)/.test(c)), 'precondition: opened mowed').toBe(true);

    await vi.advanceTimersByTimeAsync(61_000 + 2_000);

    const after = Array.from(r.container.querySelectorAll('.tile')).map((t) => t.className);
    expect(after, 'the lawn repainted under a player already looking at it').toEqual(before);
  });

  it('AE6: that recap grows no route line and no controls across the instant', async () => {
    const r = mountRecapBeforeReveal();
    await r.findByTestId('attempt-recap');
    expect(r.queryByTestId('route-controls'), 'precondition: opened without controls').toBeNull();

    await vi.advanceTimersByTimeAsync(61_000 + 2_000);

    // Both overlay flags default ON, so a live gate here would not just add a
    // toggle — it would paint route lines across the mowed board.
    expect(r.container.querySelector('.board__path'), 'a route was drawn on a mowed lawn').toBeNull();
    expect(r.queryByTestId('route-controls')).toBeNull();
  });

  it('AE1: an archived date opened after its reveal shows the original lawn and its controls', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date(RELEASE_OF_SUCCESSOR + 60_000));
    resultResponse = {
      date: DAILY, moves: 2, optimalMoves: 2, wasted: 0, timeMs: 70000, late: false,
    };
    solutionResponse = ['R', 'R'];
    const r = render(() => <AttemptFlow date={DAILY} />);
    await r.findByTestId('attempt-recap');

    const classes = Array.from(r.container.querySelectorAll('.tile')).map((t) => t.className);
    expect(classes.filter((c) => /tile--grass/.test(c))).toHaveLength(2);
    expect(r.queryByTestId('route-controls')).toBeTruthy();
    await vi.waitFor(() => expect(r.container.querySelector('.board__path--optimal')).toBeTruthy());
  });

  it('R7: the mower keeps its stored pose across the reveal instant', async () => {
    localStorage.setItem(`mowkoban:final:${DAILY}`, JSON.stringify({ row: 0, col: 2, facing: 'R' }));
    const r = mountRecapBeforeReveal();
    await r.findByTestId('attempt-recap');
    await vi.advanceTimersByTimeAsync(61_000 + 2_000);

    expect(
      r.container.querySelector('[data-row="0"][data-col="2"]')?.getAttribute('aria-label'),
    ).toContain('player');
  });
});

/* ---- 003 U3: the all-player average on result and recap ----------------- */

/**
 * The ResultSummary DOM as it rendered BEFORE this feature existed, captured
 * from the pre-change code and pasted here verbatim.
 *
 * This is the point of the fixture (AE6/R7). Asserting against a baseline
 * generated AFTER the change would compare the new code with itself and could
 * not detect the failure it exists to catch: an always-rendered wrapper (the
 * shape the streak slot uses) emitting a new empty element on every date that
 * has no average — which is every date before this deploys.
 *
 * ONE byte has been edited since the capture, deliberately: the month-paged
 * archive made the recap's Archive href carry the month when the recap is an
 * archive run's, and `DATE` is archived relative to the real clock this case
 * runs under. The edit is recorded here rather than left to drift because what
 * the fixture catches is the ELEMENT SET, and an attribute whose change was
 * intended is not evidence of the defect above. Nothing else may be
 * regenerated from the current output.
 */
const PRE_CHANGE_RECAP_DOM =
  '<section class="attempt__result" data-testid="attempt-recap">' +
  '<p class="attempt__date">2026-08-14</p>' +
  '<p class="attempt__score"><strong>+1</strong> 3<!----> moves · optimal 2</p>' +
  '<p>Time 2:10</p>' +
  '<span data-slot="streak"></span>' +
  '<div class="actions">' +
  '<button type="button">Copy share card</button>' +
  '<button type="button">Replay</button>' +
  '<button type="button">View board</button>' +
  '</div>' +
  '<p class="attempt__links"><a href="#/archive/2026-08">Archive</a> <a href="#/leaderboard">Leaderboard</a></p>' +
  '</section>';

/* U3/KTD1: WHEN the player's own route is stored.
 *
 * The obvious site is finish(), beside saveFinalPose, where the move list is
 * complete and legal. That is the wrong site. A completed run whose submission
 * comes back `already-played` never becomes this date's result -- the recap
 * that renders belongs to an earlier run, quite possibly from another device
 * with a different move count. Storing at completion would leave that recap
 * drawing a route the score beside it contradicts.
 *
 * recorded() is the only site where the stored result and the move list are
 * known to be the same run, so these tests pin the negative cases as hard as
 * the positive one.
 */
/* U6: the annotation controls on a completed board. */
describe('route overlays and their toggles (R8-R11, R14)', () => {
  const REVEALED = {
    date: DATE, moves: 2, optimalMoves: 2, wasted: 0, timeMs: 70000, late: false,
  } satisfies ResultResponse;

  /* U6: two two-move routes over the 1x3 fixture that stay in bounds and draw
   * differently. Both satisfy the length check against REVEALED.moves, so only
   * the SHAPE of the drawn line can say which source won — a presence check
   * could not tell these two apart. */
  const SERVER_ROUTE: Direction[] = ['R', 'R'];
  const DEVICE_ROUTE: Direction[] = ['R', 'L']; // out and back: ends where it started
  const SERVER_CELLS: Array<[number, number]> = [
    [0, 0],
    [0, 1],
    [0, 2],
  ];
  const DEVICE_CELLS: Array<[number, number]> = [
    [0, 0],
    [0, 1],
    [0, 0],
  ];

  /** The cells the own-route overlay actually walked, recovered from the drawn
   * polyline. The `own` variant sits at a constant offset from the cell
   * centres (RoutePath), so the offset comes back off before comparing;
   * rounding absorbs the floating-point noise that offset introduces. */
  function drawnOwnCells(container: HTMLElement): Array<[number, number]> {
    const line = container.querySelector('.board__path--own .board__path-over');
    if (!line) return [];
    return line
      .getAttribute('points')!
      .split(' ')
      .map((point) => {
        const [x, y] = point.split(',').map(Number);
        return [Math.round(y! - 0.61), Math.round(x! - 0.61)] as [number, number];
      });
  }

  /** Land on an archived recap with a revealed route.
   *
   * `signedIn` defaults to false, which is what every case here meant before
   * routes could come from the server: the answer can only come from this
   * device, so it is settled the moment the recap paints (R21). Cases that
   * deliberately introduce the server source pass it. */
  async function recapWithRoute(
    ownRoute?: Direction[],
    opts: { signedIn?: boolean; serverRoute?: Direction[] } = {},
  ) {
    if (ownRoute) localStorage.setItem(ROUTE_KEY, JSON.stringify(ownRoute));
    resultResponse = REVEALED;
    solutionResponse = ['R', 'R'];
    if (opts.serverRoute) solutionOwnRoute = opts.serverRoute;
    const r = render(() => <AttemptFlow date={DATE} signedIn={opts.signedIn ?? false} />);
    await r.findByTestId('attempt-recap');
    await vi.waitFor(() => expect(r.container.querySelector('.board__path--optimal')).toBeTruthy());
    return r;
  }

  it('R11: both routes draw by default when this device holds one', async () => {
    const r = await recapWithRoute(['R', 'R']);
    expect(r.container.querySelector('.board__path--optimal')).toBeTruthy();
    expect(r.container.querySelector('.board__path--own')).toBeTruthy();
  });

  it('AE2: with no stored route the own toggle is absent, not disabled', async () => {
    const r = await recapWithRoute();
    const controls = r.getByTestId('route-controls');
    expect(controls.textContent).toContain('Optimal route');
    /* By ROLE, here and everywhere below. U7's absence hint stands in this same
       region and two of its three states open with the words "Your route", so a
       substring check on the region cannot tell the control from the line that
       replaces it. R14 is about the control. */
    expect(
      r.queryByRole('checkbox', { name: /your route/i }),
      'a toggle the player cannot act on',
    ).toBeNull();
    expect(controls.querySelectorAll('input')).toHaveLength(1);
    expect(r.container.querySelector('.board__path--own')).toBeNull();
  });

  /* KTD2. The stored route is three moves; the recorded result is two. They
   * are not the same run, so drawing it would put a three-step line beside a
   * two-move score. A presence check would render it. */
  it('KTD2: a route whose length disagrees with the result is refused', async () => {
    const r = await recapWithRoute(['R', 'R', 'D']);
    expect(r.container.querySelector('.board__path--own')).toBeNull();
    expect(r.queryByRole('checkbox', { name: /your route/i })).toBeNull();
  });

  it('AE4: switching a route off removes only that route', async () => {
    const r = await recapWithRoute(['R', 'R']);
    const optimal = r.getByRole('checkbox', { name: /optimal route/i });
    fireEvent.click(optimal);

    expect(r.container.querySelector('.board__path--optimal')).toBeNull();
    expect(r.container.querySelector('.board__path--own'), 'the own route went too').toBeTruthy();
    // The caption goes with the line it captions.
    expect(r.container.textContent).not.toMatch(/one optimal route is shown/i);
  });

  it('R12: the choice carries to the next date opened', async () => {
    const r = await recapWithRoute(['R', 'R']);
    fireEvent.click(r.getByRole('checkbox', { name: /optimal route/i }));
    expect(showOptimalRoute()).toBe(false);
    cleanup();

    // A different archived date, mounted fresh.
    const other = '2026-08-13';
    resultResponse = { ...REVEALED, date: other };
    solutionResponse = ['R', 'R'];
    const second = render(() => <AttemptFlow date={other} />);
    await second.findByTestId('attempt-recap');
    expect(
      (second.getByRole('checkbox', { name: /optimal route/i }) as HTMLInputElement).checked,
    ).toBe(false);
    expect(second.container.querySelector('.board__path--optimal')).toBeNull();
  });

  it('R5/R6: toggling a route off leaves the lawn alone', async () => {
    const r = await recapWithRoute(['R', 'R']);
    const before = Array.from(r.container.querySelectorAll('.tile')).map((t) => t.className);
    fireEvent.click(r.getByRole('checkbox', { name: /optimal route/i }));
    const after = Array.from(r.container.querySelectorAll('.tile')).map((t) => t.className);
    expect(after).toEqual(before);
  });

  it('R6: a date with no revealed route shows no controls at all', async () => {
    const future = '2099-01-01';
    resultResponse = { ...REVEALED, date: future };
    const r = render(() => <AttemptFlow date={future} today={future} />);
    await r.findByTestId('attempt-recap');
    expect(r.queryByTestId('route-controls'), 'dead switches on an unannotated board').toBeNull();
  });

  it('AE5: Replay shows neither route nor controls', async () => {
    const r = await recapWithRoute(['R', 'R']);
    fireEvent.click(r.getByRole('button', { name: /replay/i }));
    await r.findByTestId('attempt-replay');
    expect(r.container.querySelector('.board__path')).toBeNull();
    expect(r.queryByTestId('route-controls')).toBeNull();
  });

  it('the toggles are labelled and reachable as checkboxes', async () => {
    const r = await recapWithRoute(['R', 'R']);
    expect((r.getByRole('checkbox', { name: /optimal route/i }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect((r.getByRole('checkbox', { name: /your route/i }) as HTMLInputElement).checked).toBe(
      true,
    );
  });

  /* U6: the route now has two possible sources and one of them is a round
   * trip. Every case below is about which source answers and WHEN it is
   * allowed to. */

  it('R10 (AE5 of the own-route plan): the server route wins over a different one on this device', async () => {
    const r = await recapWithRoute(DEVICE_ROUTE, { signedIn: true, serverRoute: SERVER_ROUTE });
    expect(drawnOwnCells(r.container)).toEqual(SERVER_CELLS);
  });

  it('R10: the server route draws on a device that holds none', async () => {
    const r = await recapWithRoute(undefined, { signedIn: true, serverRoute: SERVER_ROUTE });
    expect(r.getByRole('checkbox', { name: /your route/i })).toBeTruthy();
    expect(drawnOwnCells(r.container)).toEqual(SERVER_CELLS);
  });

  it('R10: with no server route the device copy still draws, as it always did', async () => {
    const r = await recapWithRoute(DEVICE_ROUTE, { signedIn: true });
    expect(drawnOwnCells(r.container)).toEqual(DEVICE_CELLS);
  });

  it('R21/AE14: a signed-in viewer gets no own toggle until the request settles', async () => {
    holdSolution = defer();
    localStorage.setItem(ROUTE_KEY, JSON.stringify(DEVICE_ROUTE));
    resultResponse = REVEALED;
    solutionResponse = ['R', 'R'];
    solutionOwnRoute = SERVER_ROUTE;

    const r = render(() => <AttemptFlow date={DATE} signedIn={true} />);
    await r.findByTestId('attempt-recap');
    // The device's route is sitting in localStorage and is deliberately NOT
    // drawn: drawing it now means flipping to the server's a moment later.
    expect(r.queryByRole('checkbox', { name: /your route/i })).toBeNull();
    expect(r.container.querySelector('.board__path--own')).toBeNull();

    holdSolution.release();
    await vi.waitFor(() => expect(r.container.querySelector('.board__path--own')).toBeTruthy());
    // And it opens onto the server's answer, not the local one — so the gate
    // is a gate, not a permanent hide.
    expect(drawnOwnCells(r.container)).toEqual(SERVER_CELLS);
  });

  /* AE18, and the reason "settled" is not "resolved". fetchSolution folds a
   * dead network into the same null as a genuine absence, and the flow
   * un-latches on null to retry — so a gate that waited for a route would wait
   * for ever here, hiding a local route that needs no network at all. */
  it('R21/AE18: a failing solution request settles the answer and the device route draws', async () => {
    solutionNetworkDown = true;
    localStorage.setItem(ROUTE_KEY, JSON.stringify(DEVICE_ROUTE));
    resultResponse = REVEALED;

    const r = render(() => <AttemptFlow date={DATE} signedIn={true} />);
    await r.findByTestId('attempt-recap');
    await vi.waitFor(() => expect(r.container.querySelector('.board__path--own')).toBeTruthy());
    expect(drawnOwnCells(r.container)).toEqual(DEVICE_CELLS);
    // The request really did fail: nothing came back to draw the gold line.
    expect(r.container.querySelector('.board__path--optimal')).toBeNull();
  });

  /* CONCEPTS.md, Recap: "Deciding at first paint rather than tracking the
   * reveal instant live is what keeps a recap stable: a view already on screen
   * when its date reveals keeps the board it opened with, along with its
   * annotations and their controls, until the next puzzle replaces it." The
   * own route is one of those annotations. The retry armed by a failed fetch
   * is the one path that can deliver a second, different answer to a mount
   * that has already drawn one — so it is the path that pins the latch. */
  it('a late retry does not replace the route already drawn for this mount', async () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
    });
    // Past DATE's reveal (the successor's release), so the recap is annotated.
    vi.setSystemTime(new Date(releaseInstantMs('2026-08-15') + 60_000));
    solutionNetworkDown = true;
    localStorage.setItem(ROUTE_KEY, JSON.stringify(DEVICE_ROUTE));
    resultResponse = REVEALED;

    const r = render(() => <AttemptFlow date={DATE} signedIn={true} />);
    await r.findByTestId('attempt-recap');
    await vi.waitFor(() => expect(r.container.querySelector('.board__path--own')).toBeTruthy());
    expect(drawnOwnCells(r.container), 'precondition: the device answered').toEqual(DEVICE_CELLS);

    // The network returns, and the server holds a DIFFERENT route for the day.
    solutionNetworkDown = false;
    solutionResponse = ['R', 'R'];
    solutionOwnRoute = SERVER_ROUTE;
    await vi.advanceTimersByTimeAsync(3_000);

    // The retry really did land — the gold line proves the response arrived...
    await vi.waitFor(() => expect(r.container.querySelector('.board__path--optimal')).toBeTruthy());
    // ...and the line the player has been reading is exactly where it was.
    expect(drawnOwnCells(r.container), 'the route changed under the player').toEqual(DEVICE_CELLS);
  });

  it('R21: an anonymous viewer never waits on the network for a device route', async () => {
    holdSolution = defer();
    localStorage.setItem(ROUTE_KEY, JSON.stringify(DEVICE_ROUTE));
    resultResponse = REVEALED;
    solutionResponse = ['R', 'R'];

    const r = render(() => <AttemptFlow date={DATE} signedIn={false} />);
    await r.findByTestId('attempt-recap');
    expect(drawnOwnCells(r.container)).toEqual(DEVICE_CELLS);
    expect(
      r.container.querySelector('.board__path--optimal'),
      'the solution request is still in flight',
    ).toBeNull();
    holdSolution.release();
  });

  it('R21: an undefined sign-in state holds the toggle rather than guessing', async () => {
    localStorage.setItem(ROUTE_KEY, JSON.stringify(DEVICE_ROUTE));
    resultResponse = REVEALED;
    solutionResponse = ['R', 'R'];
    const [signedIn, setSignedIn] = createSignal<boolean | undefined>(undefined);

    const r = render(() => <AttemptFlow date={DATE} signedIn={signedIn()} />);
    await r.findByTestId('attempt-recap');
    // The server half has settled — the optimal line proves it — and the
    // answer is still held, because the CALLER's half has not.
    await vi.waitFor(() => expect(r.container.querySelector('.board__path--optimal')).toBeTruthy());
    expect(r.queryByRole('checkbox', { name: /your route/i })).toBeNull();
    expect(r.container.querySelector('.board__path--own')).toBeNull();

    setSignedIn(false);
    await vi.waitFor(() => expect(r.container.querySelector('.board__path--own')).toBeTruthy());
    expect(drawnOwnCells(r.container)).toEqual(DEVICE_CELLS);
  });

  /* AE17. R17 governs RECOVERY — the scan and the upload. Reading a route this
   * device already holds, to draw it on a board, is not recovery and does not
   * end with the window. */
  it('AE17: a closed recovery window still draws a local route', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${ROUTE_RECOVERY_END_DATE}T12:00:00Z`));
    expect(isRouteRecoveryOpen(currentPuzzleDate()), 'the window must be shut').toBe(false);

    const r = await recapWithRoute(DEVICE_ROUTE, { signedIn: true });
    expect(r.getByRole('checkbox', { name: /your route/i })).toBeTruthy();
    expect(drawnOwnCells(r.container)).toEqual(DEVICE_CELLS);
  });

  /* R13/AE10, on the newly reachable source. The server's copy is a claim
   * about a run this screen is showing a score for, and is checked exactly as
   * the device's is — the check follows the route, not its origin. */
  it('AE10: a server route whose length disagrees with the result is refused', async () => {
    const r = await recapWithRoute(undefined, { signedIn: true, serverRoute: ['R', 'R', 'D'] });
    expect(r.container.querySelector('.board__path--own')).toBeNull();
    /* By ROLE. This case is signed in with the answer settled and no route, so
       it is the one case in this suite that renders U7's absence hint - and two
       of that hint's three states open with the words "Your route". A substring
       check on this region therefore reads the hint as the toggle. It passes
       today only because DATE sits below the local-storage floor, so the state
       that renders here happens to be the one worded differently; move the
       fixture date up and the guard reports a regression that is not one. What
       R14 is about is the CONTROL, so the control is what is asked for. */
    expect(r.queryByRole('checkbox', { name: /your route/i })).toBeNull();
  });

  it('a solution response with no own-route field renders exactly as today', async () => {
    const r = await recapWithRoute(['R', 'R'], { signedIn: true });
    expect(solutionOwnRoute, 'the server offered nothing').toBeNull();
    expect(r.getByTestId('route-controls').querySelectorAll('input')).toHaveLength(2);
    expect(r.container.querySelector('.board__path--own')).toBeTruthy();
    expect(r.container.querySelector('.board__path--optimal')).toBeTruthy();
  });
});

/* U7: the absence hint (R14, R15, R16, R21).
 *
 * Every case below is the same board state - signed in or not, revealed, with
 * a recorded result and NO route from either source - and differs only in the
 * two facts that pick the wording: whether the date is old enough for any
 * device to hold a route, and whether recovery is still open.
 *
 * The strings are typed out here rather than imported from AttemptFlow. An
 * assertion against the constant the component renders is an assertion that
 * the component equals itself; what is being pinned is the promise the player
 * reads, and specifically WHICH of the three they read
 * (user-facing-copy-is-a-tested-contract.md). */
describe('the own-route absence hint (R14-R16, R21)', () => {
  /* Above LOCAL_ROUTE_STORAGE_START (2026-08-26), so a device somewhere could
     still be holding this date's route. DATE, used by the suites above, sits
     BELOW that floor - which is why the third state gets it. */
  const ABOVE_FLOOR = '2026-09-01';
  /* One minute past ABOVE_FLOOR's reveal (its successor's release), and well
     inside the recovery window. */
  const OPEN_WINDOW_MS = releaseInstantMs('2026-09-02') + 60_000;
  const CLOSED_WINDOW_MS = new Date(`${ROUTE_RECOVERY_END_DATE}T12:00:00Z`).getTime();

  const HINT_NEVER_STORED = "Routes weren't saved yet when you played this one.";
  const HINT_RECOVERABLE =
    'Your route is saved on the device you played on. Open the Archive there while signed in to bring it across.';
  const HINT_STRANDED = 'Your route is saved on the device you played on.';

  /** An archived recap for `date` at `nowMs`, with a result, a revealed
   * optimal route, and nothing offering an own route unless a case put one in
   * localStorage first. */
  async function recapWithNoRoute(
    date: string,
    nowMs: number,
    opts: { signedIn?: boolean | undefined; late?: boolean } = {},
  ) {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(nowMs));
    resultResponse = {
      date,
      moves: 2,
      optimalMoves: 2,
      wasted: 0,
      timeMs: 70000,
      late: opts.late ?? false,
    };
    solutionResponse = ['R', 'R'];
    const r = render(() => (
      <AttemptFlow date={date} signedIn={'signedIn' in opts ? opts.signedIn : true} />
    ));
    await r.findByTestId('attempt-recap');
    // The server half of the answer has landed, so R21's gate is open and
    // whatever is going to render has rendered.
    await vi.waitFor(() => expect(r.container.querySelector('.board__path--optimal')).toBeTruthy());
    return r;
  }

  /** The controls region never disappears: the optimal toggle is always there,
   * and in this suite it is the ONLY toggle (R14 - the own one is absent, not
   * disabled). */
  function expectOptimalToggleAlone(r: Awaited<ReturnType<typeof recapWithNoRoute>>) {
    const controls = r.getByTestId('route-controls');
    expect(controls.textContent, 'the controls region vanished').toContain('Optimal route');
    /* By ROLE, not by substring. Two of the three hint states open with the
       words "Your route", so a `not.toContain('Your route')` on this region
       reports the toggle as present whenever the hint renders - which is
       exactly when it is absent. The control is what R14 is about, so the
       control is what is asked for. */
    expect(
      r.queryByRole('checkbox', { name: /your route/i }),
      'a toggle the player cannot act on',
    ).toBeNull();
    expect(controls.querySelectorAll('input')).toHaveLength(1);
  }

  it('AE6: signed in, window open, above the floor - the hint points at the other device', async () => {
    const r = await recapWithNoRoute(ABOVE_FLOOR, OPEN_WINDOW_MS);
    expect(isRouteRecoveryOpen(currentPuzzleDate()), 'precondition: the window is open').toBe(true);

    expect(r.getByTestId('own-route-hint').textContent).toBe(HINT_RECOVERABLE);
    expectOptimalToggleAlone(r);
  });

  it('AE12: with the window closed the same board drops the instruction', async () => {
    const r = await recapWithNoRoute(ABOVE_FLOOR, CLOSED_WINDOW_MS);
    expect(isRouteRecoveryOpen(currentPuzzleDate()), 'precondition: the window is shut').toBe(false);

    // The fact survives; the advice does not, because R17 has switched off the
    // mechanism the advice describes.
    expect(r.getByTestId('own-route-hint').textContent).toBe(HINT_STRANDED);
    expect(r.getByTestId('own-route-hint').textContent).not.toMatch(/open the archive/i);
    expectOptimalToggleAlone(r);
  });

  it('AE16: below the storage floor the hint names no device, open window or not', async () => {
    // DATE is 2026-08-14; local route storage began 2026-08-26. No browser on
    // earth holds this date's route, so sending the player to look for one
    // would be an errand that cannot succeed.
    const r = await recapWithNoRoute(DATE, releaseInstantMs('2026-08-15') + 60_000);
    expect(isRouteRecoveryOpen(currentPuzzleDate()), 'precondition: the window is open').toBe(true);

    expect(r.getByTestId('own-route-hint').textContent).toBe(HINT_NEVER_STORED);
    expect(r.getByTestId('own-route-hint').textContent).not.toMatch(/device/i);
    expectOptimalToggleAlone(r);
  });

  /* The other half of AE16's claim, and the missing cell of the 2x2. AE16 says
     the pre-floor state holds "open window or not", but the pre-floor date was
     only ever exercised with the window OPEN - so a floor check that quietly
     deferred to the window would have passed every case in this file. This is
     the one board where the two conditions disagree about what to say, and the
     floor has to win: no browser on earth holds this date's route, so pointing
     the player at another device is an errand that cannot succeed whether or
     not the machinery to complete it is still running. */
  it('AE16: below the storage floor the same line survives the window closing', async () => {
    const r = await recapWithNoRoute(DATE, CLOSED_WINDOW_MS);
    expect(isRouteRecoveryOpen(currentPuzzleDate()), 'precondition: the window is shut').toBe(
      false,
    );

    expect(r.getByTestId('own-route-hint').textContent).toBe(HINT_NEVER_STORED);
    // Not the closed-window wording for a later date, which names the device.
    expect(r.getByTestId('own-route-hint').textContent).not.toBe(HINT_STRANDED);
    expect(r.getByTestId('own-route-hint').textContent).not.toMatch(/device/i);
    expectOptimalToggleAlone(r);
  });

  /* The floor is a fact about WHEN THE RESULT WAS RECORDED, and the board's
     date is not that. The two agree for an on-time result -- recorded inside
     its own window by definition -- and diverge for a LATE one, which is an
     archive run played on some later day that may be well after local route
     storage shipped.

     Both floor cases above seed `late: false`, so a check keyed on the date
     alone passed every cell of the matrix while telling a whole class of
     players their route was never saved -- with the route sitting in the
     localStorage of the browser they were asking from. This is the cell that
     distinguishes the two readings, and the asymmetry is why it matters: the
     recoverable wording costs a wrong reader one look at another device, while
     this wording tells them to stop looking for something they still have. */
  it('AE16: a LATE pre-floor result is an archive run, so the floor does not claim it', async () => {
    const r = await recapWithNoRoute(DATE, releaseInstantMs('2026-08-15') + 60_000, {
      late: true,
    });
    expect(isRouteRecoveryOpen(currentPuzzleDate()), 'precondition: the window is open').toBe(true);

    const hint = r.getByTestId('own-route-hint').textContent;
    expect(hint).not.toBe(HINT_NEVER_STORED);
    expect(hint).toBe(HINT_RECOVERABLE);
    expectOptimalToggleAlone(r);
  });

  it('AE16: an ON-TIME pre-floor result still gets the floor wording', async () => {
    // The control for the case above: same date, same instant, lateness the
    // only difference -- so a fix that simply retired the floor would fail here.
    const r = await recapWithNoRoute(DATE, releaseInstantMs('2026-08-15') + 60_000, {
      late: false,
    });

    expect(r.getByTestId('own-route-hint').textContent).toBe(HINT_NEVER_STORED);
    expectOptimalToggleAlone(r);
  });

  it('AE6/R16: an anonymous viewer with no route is told nothing', async () => {
    const r = await recapWithNoRoute(ABOVE_FLOOR, OPEN_WINDOW_MS, { signedIn: false });
    expect(r.queryByTestId('own-route-hint')).toBeNull();
    expectOptimalToggleAlone(r);
  });

  it('R21: an unresolved sign-in state shows neither toggle nor hint', async () => {
    const r = await recapWithNoRoute(ABOVE_FLOOR, OPEN_WINDOW_MS, { signedIn: undefined });
    expect(r.queryByTestId('own-route-hint')).toBeNull();
    expectOptimalToggleAlone(r);
  });

  it('with a route to draw there is a toggle and no hint', async () => {
    localStorage.setItem(`mowkoban:route:${ABOVE_FLOOR}`, JSON.stringify(['R', 'R']));
    const r = await recapWithNoRoute(ABOVE_FLOOR, OPEN_WINDOW_MS);
    expect(r.getByRole('checkbox', { name: /your route/i })).toBeTruthy();
    expect(r.queryByTestId('own-route-hint'), 'told where a route is while drawing it').toBeNull();
  });

  it('an unrevealed board has no controls, and no hint either', async () => {
    const future = '2099-01-01';
    resultResponse = {
      date: future, moves: 2, optimalMoves: 2, wasted: 0, timeMs: 70000, late: false,
    };
    const r = render(() => <AttemptFlow date={future} today={future} signedIn={true} />);
    await r.findByTestId('attempt-recap');
    expect(r.queryByTestId('route-controls'), 'precondition: nothing to annotate').toBeNull();
    expect(r.queryByTestId('own-route-hint')).toBeNull();
  });

  /* The three states are chosen by two independent conditions, and each case
     above pins only one of them: with the floor check stuck at `false` every
     board reads as recoverable, and with it stuck at `true` every board reads
     as never-stored - and in both worlds two of the three cases above still
     pass. This one puts all three in a row so they cannot collapse: the same
     board, moved only in time, has to read differently. */
  it('the three states really are three: one board, three windows, three lines', async () => {
    const seen: string[] = [];
    const cases: Array<[string, number]> = [
      [DATE, releaseInstantMs('2026-08-15') + 60_000],
      [ABOVE_FLOOR, OPEN_WINDOW_MS],
      [ABOVE_FLOOR, CLOSED_WINDOW_MS],
    ];
    for (const [date, nowMs] of cases) {
      const r = await recapWithNoRoute(date, nowMs);
      seen.push(r.getByTestId('own-route-hint').textContent ?? '');
      cleanup();
      vi.useRealTimers();
    }
    expect(seen).toEqual([HINT_NEVER_STORED, HINT_RECOVERABLE, HINT_STRANDED]);
    expect(new Set(seen).size, 'two of the three states collapsed into one').toBe(3);
  });
});

describe('own route capture (R13 / KTD1)', () => {
  it('a recorded submission stores the run that produced the result', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    const r = renderFlow();
    await startAttempt(r);
    solve();
    await r.findByTestId('attempt-result');

    expect(JSON.parse(localStorage.getItem(ROUTE_KEY)!)).toEqual(['R', 'R']);
    // Stored under its own key, so clearing the attempt in the same handler
    // does not take it with it.
    expect(localStorage.getItem(ATTEMPT_KEY)).toBeNull();
  });

  it('an already-played rejection stores nothing, though the lawn was completed', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    submitOutcomes = [
      {
        kind: 'error',
        status: 409,
        body: { code: 'already-played', message: 'already recorded', retryable: false },
      },
    ];
    const r = renderFlow();
    await startAttempt(r);
    // Set AFTER the landing check: a result present at mount short-circuits
    // straight to the recap and the date can never be played at all. The
    // race being modelled is the other one -- a result recorded elsewhere
    // while this device was mid-run. It is a DIFFERENT run, 4 moves, not this
    // device's 2, so storing this device's route would draw a two-step line
    // beside a four-move score.
    resultResponse = { date: DATE, moves: 4, optimalMoves: 2, wasted: 2, timeMs: 90000, late: true };
    solve();
    await r.findByTestId('attempt-recap');

    expect(localStorage.getItem(ROUTE_KEY), 'a route was stored for a run that never recorded').toBeNull();
  });

  it('a terminal rejection stores nothing', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    submitOutcomes = [
      {
        kind: 'error',
        status: 422,
        body: { code: 'illegal-route', message: 'not legal', retryable: false },
      },
    ];
    const r = renderFlow();
    await startAttempt(r);
    solve();
    await r.findByTestId('attempt-rejected');

    expect(localStorage.getItem(ROUTE_KEY)).toBeNull();
  });

  /* R3/R10. `trySubmit` returned on `disposed` before `recorded()` ran, so a
   * component that unmounted between the request and its response lost the
   * route for a run the server DID record — reachable by navigating off an
   * archive day while a submit is backing off. */
  it('AE2/AE7: a submission that records after disposal still stores the route and clears the attempt', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    holdSubmit = defer();
    const r = renderFlow();
    await startAttempt(r);
    solve();
    await vi.waitFor(() => expect(submitCalls()).toHaveLength(1));
    expect(localStorage.getItem(ATTEMPT_KEY), 'precondition: an attempt was persisted').toBeTruthy();

    cleanup(); // the player navigates away with the request in flight
    holdSubmit.release();

    await vi.waitFor(() =>
      expect(localStorage.getItem(ROUTE_KEY), 'the route was lost on disposal').toBeTruthy(),
    );
    expect(JSON.parse(localStorage.getItem(ROUTE_KEY)!)).toEqual(['R', 'R']);
    // clearAttempt travels with the route write: a stored route beside a
    // resumable attempt is a state this codebase has never produced, and a
    // resumed run would overwrite the FinalPose the route is drawn against.
    expect(localStorage.getItem(ATTEMPT_KEY), 'a resumable attempt survived alongside the route').toBeNull();
  });

  it('AE3: an already-played rejection after disposal still stores nothing', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    holdSubmit = defer();
    submitOutcomes = [
      {
        kind: 'error',
        status: 409,
        body: { code: 'already-played', message: 'already recorded', retryable: false },
      },
    ];
    const r = renderFlow();
    await startAttempt(r);
    solve();
    await vi.waitFor(() => expect(submitCalls()).toHaveLength(1));

    cleanup();
    holdSubmit.release();
    // Wait for the response to exist, then yield one macrotask so the whole
    // submitScore -> trySubmit microtask chain drains and a branch is taken.
    await vi.waitFor(() => expect(submitAnswered).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(localStorage.getItem(ROUTE_KEY)).toBeNull();
  });

  it('a terminal rejection after disposal stores nothing', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    holdSubmit = defer();
    submitOutcomes = [
      {
        kind: 'error',
        status: 422,
        body: { code: 'illegal-route', message: 'not legal', retryable: false },
      },
    ];
    const r = renderFlow();
    await startAttempt(r);
    solve();
    await vi.waitFor(() => expect(submitCalls()).toHaveLength(1));

    cleanup();
    holdSubmit.release();
    // Wait for the response to exist, then yield one macrotask so the whole
    // submitScore -> trySubmit microtask chain drains and a branch is taken.
    await vi.waitFor(() => expect(submitAnswered).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(localStorage.getItem(ROUTE_KEY)).toBeNull();
  });

  /* Counted, not read back. Both call sites wrote the same key with the same
   * JSON, so a duplicate write is byte-invisible in the stored value — an
   * assertion on `getItem` would pass whether or not the duplicate was
   * removed, which is the dead-guard shape this PR exists to stop shipping. */
  it('a recorded submission writes the route exactly once', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    const keysWritten: string[] = [];
    const realSetItem = Storage.prototype.setItem;
    const spy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(function (this: Storage, key: string, value: string) {
        keysWritten.push(key);
        realSetItem.call(this, key, value);
      });

    try {
      const r = renderFlow();
      await startAttempt(r);
      solve();
      await r.findByTestId('attempt-result');
      expect(keysWritten.filter((k) => k === ROUTE_KEY)).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('a run still in progress stores nothing', async () => {
    localStorage.setItem(HOWTO_KEY, '1');
    const r = renderFlow();
    await startAttempt(r);
    fireEvent.keyDown(window, { key: 'ArrowRight' }); // one move: lawn incomplete
    expect(localStorage.getItem(ROUTE_KEY)).toBeNull();
  });
});

/* ---- U7: "perfect" leaves the product ----------------------------------- */

describe('a matched optimum is never called perfect (R7, R8, R9)', () => {
  it('the replay overlay names the optimal route without claiming perfection', async () => {
    resultResponse = { date: DATE, moves: 2, optimalMoves: 2, wasted: 0, timeMs: 130000, late: false };
    const r = renderFlow();
    await r.findByTestId('attempt-recap');
    fireEvent.click(r.getByRole('button', { name: /replay/i }));

    solve();
    const card = await r.findByTestId('replay-complete');
    // The claim that would be false on a board with no perfect route.
    expect(card.textContent).not.toMatch(/perfect/i);
    // The true part stays, and so does the trophy.
    expect(card.textContent).toMatch(/optimal route/i);
    expect(card.textContent).toContain('🏆');
  });

  /* R7: the same score reads the same on a board with a perfect route and one
   * without. `wasted` is the only wire field that distinguishes them, so the
   * test drives both values through the same result and compares the rendered
   * recap. Identical output is the requirement; the reason it holds is that
   * nothing reads the field, and this is what would notice if something did. */
  it('renders a matched optimum identically whether or not the board had a perfect route', async () => {
    const rendered: string[] = [];
    for (const wasted of [0, 8]) {
      resultResponse = { date: DATE, moves: 3, optimalMoves: 3, wasted, timeMs: 130000, late: false };
      const r = renderFlow();
      const recap = await r.findByTestId('attempt-recap');
      rendered.push(recap.outerHTML);
      cleanup();
    }
    // Byte-identical output IS the proof that the wasted count never reaches
    // the DOM: the two results differ in nothing else.
    expect(rendered[0]).toBe(rendered[1]);
  });

  /* The recap, not the archive row — the name used to say "archive row" and this
   * renders AttemptFlow, so it never touched ArchiveView. The archive row is
   * safe for a structural reason instead: `ResultListEntry` carries no `wasted`
   * field at all, so there is nothing for that row to render. If the field is
   * ever added to that type, this test will not catch it. */
  it('never names a wasted or retraced step on the recap', async () => {
    resultResponse = { date: DATE, moves: 3, optimalMoves: 3, wasted: 8, timeMs: 130000, late: false };
    const r = renderFlow();
    const recap = await r.findByTestId('attempt-recap');
    expect(recap.textContent).not.toMatch(/wasted|retrace/i);
  });
});

/* ---- U6: a run that came in below the day's stated optimum -------------- */

/**
 * Reachable only on a hand-authored board, whose optimum is carried from an
 * external solver rather than being a floor the board cannot beat. The raw
 * figures render as a contradiction -- `+-1  2 moves · optimal 3` -- so both
 * are clamped together (see shownScore in src/attempt/share).
 */
describe('a score below the stated optimum (R12, KTD7)', () => {
  const beaten = { date: DATE, moves: 2, optimalMoves: 3, wasted: 0, timeMs: 130000, late: false };

  it('shows +0 and brings the stated best down to the player\'s own count', async () => {
    resultResponse = beaten;
    const r = renderFlow();
    const recap = await r.findByTestId('attempt-recap');
    const score = recap.querySelector('.attempt__score')!;

    expect(score.textContent).toContain('+0');
    expect(score.textContent).not.toContain('+-');
    // The real move count is never clamped -- it is the one figure that is theirs.
    expect(score.textContent).toMatch(/2\s*moves/);
    expect(score.textContent).toMatch(/optimal\s*2/);
    // The stated 3 must not appear beside a 2-move run.
    expect(score.textContent).not.toContain('3');
  });

  /* The non-vacuity pin. Without it, clamps that returned 0 and the player's
   * own moves unconditionally would satisfy every assertion above. */
  it('leaves an ordinary result alone', async () => {
    resultResponse = { date: DATE, moves: 3, optimalMoves: 2, wasted: 1, timeMs: 130000, late: false };
    const r = renderFlow();
    const recap = await r.findByTestId('attempt-recap');
    const score = recap.querySelector('.attempt__score')!;

    expect(score.textContent).toContain('+1');
    expect(score.textContent).toMatch(/3\s*moves/);
    expect(score.textContent).toMatch(/optimal\s*2/);
  });

  it('clamps the share card as well as the screen', async () => {
    resultResponse = beaten;
    const r = renderFlow();
    await r.findByTestId('attempt-recap');
    fireEvent.click(r.getByRole('button', { name: /copy share card/i }));
    await vi.waitFor(() => expect(clipboardWrites).toHaveLength(1));
    expect(clipboardWrites[0]).toBe(`Mowkoban ${DATE}\n+0 (2:10)\nhttps://mowkoban.com/?s=share`);
  });

  /* The replay overlay needed its BRANCH changed, not just its numbers, and it
   * is the more reachable surface of the two: undo and restart are allowed
   * here, so this is where a player hunting a shorter route actually finds one.
   * With the old `===` a 2-move practice run against a stated 3 fell to the
   * else-branch and read `+-1 over optimal 3`. */
  it('treats a practice run under the stated optimum as the optimal route', async () => {
    resultResponse = { date: DATE, moves: 3, optimalMoves: 3, wasted: 1, timeMs: 130000, late: false };
    const r = renderFlow();
    await r.findByTestId('attempt-recap');
    fireEvent.click(r.getByRole('button', { name: /replay/i }));

    solve(); // two moves on the 1x3 board, under the stated three
    const card = await r.findByTestId('replay-complete');
    expect(card.textContent).toMatch(/optimal route/i);
    expect(card.textContent).not.toContain('+-');
    expect(card.textContent).not.toMatch(/over optimal/i);
  });

  /* The pin that `<=` did not become always-true. */
  it('still reports a practice run above the stated optimum as over it', async () => {
    resultResponse = { date: DATE, moves: 1, optimalMoves: 1, wasted: 0, timeMs: 130000, late: false };
    const r = renderFlow();
    await r.findByTestId('attempt-recap');
    fireEvent.click(r.getByRole('button', { name: /replay/i }));

    solve(); // two moves against a stated one
    const card = await r.findByTestId('replay-complete');
    expect(card.textContent).toMatch(/over optimal/i);
    expect(card.textContent).toContain('+1');
  });
});

describe('all-player average (003 U3)', () => {
  it('R7/AE6: a date with no average renders byte-identically to before this shipped', async () => {
    resultResponse = { date: DATE, moves: 3, optimalMoves: 2, wasted: 1, timeMs: 130000, late: false };
    const r = renderFlow();
    const recap = await r.findByTestId('attempt-recap');
    expect(recap.outerHTML).toBe(PRE_CHANGE_RECAP_DOM);
  });

  it('F3: the field arrives through the FETCH path and renders on the recap', async () => {
    // Driven through fetchResult rather than a hand-built displayResult, so
    // the test exercises the mapping site. This is the scenario that fails if
    // only one of the three construction sites carries the field — and the
    // recap site is the one a renderer-only change misses.
    resultResponse = {
      date: DATE,
      moves: 3,
      optimalMoves: 2,
      wasted: 1,
      timeMs: 130000,
      late: false,
      allPlayersAverage: 0.5,
    };
    const r = renderFlow();
    const recap = await r.findByTestId('attempt-recap');
    const line = recap.querySelector('[data-slot="all-players-average"]');
    expect(line, 'the recap never received the field — check the mapping sites').toBeTruthy();
    expect(line!.textContent).toContain('+0.5');
  });

  it('R6/KTD10: the figure is signed, one-decimal, and never renders bare', async () => {
    resultResponse = {
      date: DATE, moves: 3, optimalMoves: 2, wasted: 1, timeMs: 130000, late: false,
      allPlayersAverage: 1.5,
    };
    const r = renderFlow();
    const recap = await r.findByTestId('attempt-recap');
    const line = recap.querySelector('[data-slot="all-players-average"]')!;
    expect(line.textContent).toContain('+1.5');
    // The surviving commitment: the figure is LABELLED. Without any label a
    // bare +1.5 beside the player's own +1 reads as a second personal
    // statistic, which is the misreading KTD10 exists to prevent. Matched at
    // commitment level rather than pinned to the sentence
    // (docs/solutions/best-practices/user-facing-copy-is-a-tested-contract.md).
    expect(line.textContent, 'the figure must not render bare').toMatch(/average/i);
    // R8, wording: the settled label, pinned literally. Nothing else did.
    expect(line.textContent).toContain('Average above optimal');
    /* R7, commitment: the population guard, restored in the loosened form the
     * settled copy allows. The deleted `/everyone/i` and `/on time/i` asserted
     * what the label SAYS about its population; this asserts what it must not
     * say. "Everyone who played" — the phrasing that shipped green once while
     * making a false claim — fails this, and so does any revival of it. */
    expect(
      line.textContent,
      'the label reintroduced a population claim the figure does not support',
    ).not.toMatch(/everyone|all players|who played/i);
    // The banned term stays pinned. CONCEPTS.md retires unqualified "today"
    // because the current puzzle and the viewer's local date diverge every
    // evening west of Central — and this component is what the archive mounts
    // for past dates, so "Everyone today" captioned puzzles from weeks ago.
    expect(line.textContent, 'CONCEPTS.md retires unqualified "today"').not.toMatch(/\btoday\b/i);
    /* Two commitments this test used to pin were REMOVED on 2026-08-25, by
     * decision and not by accident — recorded here because the label's history
     * is the only reason a future reader would think to restore them:
     *
     *   /everyone/i  — the label named the population as the group.
     *   /on time/i   — the label named the on-time restriction, added after
     *                  "Everyone who played" shipped green while making that
     *                  claim falsely.
     *
     * "Average above optimal" is silent on population rather than wrong about
     * it: late finishers still contribute nothing to the figure, the label
     * just no longer says so. CONCEPTS.md "All-player average" remains the
     * definition of record. Restoring either assertion means changing the
     * copy, not tightening the test. */
  });

  it('a value of exactly 0 RENDERS as +0.0 rather than vanishing', async () => {
    // The falsy-zero trap. 0 is legitimate — every on-time finisher hit
    // optimal — and a `Show when={r().allPlayersAverage}` would hide it while
    // every other scenario here still passed.
    resultResponse = {
      date: DATE, moves: 3, optimalMoves: 2, wasted: 1, timeMs: 130000, late: false,
      allPlayersAverage: 0,
    };
    const r = renderFlow();
    const recap = await r.findByTestId('attempt-recap');
    const line = recap.querySelector('[data-slot="all-players-average"]');
    expect(line, 'a real 0 was treated as absent').toBeTruthy();
    expect(line!.textContent).toContain('+0.0');
  });

  it('a whole number keeps its decimal place, so it never reads as one player’s score', async () => {
    resultResponse = {
      date: DATE, moves: 3, optimalMoves: 2, wasted: 1, timeMs: 130000, late: false,
      allPlayersAverage: 1,
    };
    const r = renderFlow();
    const recap = await r.findByTestId('attempt-recap');
    expect(recap.querySelector('[data-slot="all-players-average"]')!.textContent).toContain('+1.0');
  });

  it('F1: the FRESH-SUBMIT path renders the figure on the result screen', async () => {
    // The headline journey — finish a puzzle, see how everyone did — and the
    // construction site none of the recap-driven tests reach. Deleting
    // `...averageOf(result)` from the fresh-submit handler previously left all
    // 231 web tests green; this is the test that now fails for it.
    localStorage.setItem(HOWTO_KEY, '1');
    submitOutcomes = [{ kind: 'ok', body: { ...okSubmit, allPlayersAverage: 0.5 } }];
    const r = renderFlow();
    await startAttempt(r);
    solve();

    const result = await r.findByTestId('attempt-result');
    const line = result.querySelector('[data-slot="all-players-average"]');
    expect(line, 'the fresh-submit mapping site dropped the field').toBeTruthy();
    expect(line!.textContent).toContain('+0.5');
  });

  it('the already-played (409) fallback path also carries the figure', async () => {
    // The third construction site. Same failure mode as F1: a literal mapping
    // that silently drops any field it does not name.
    localStorage.setItem(HOWTO_KEY, '1');
    submitOutcomes = [
      {
        kind: 'error',
        status: 409,
        body: { code: 'already-played', message: 'a result is already recorded', retryable: false },
      },
    ];
    const r = renderFlow();
    await startAttempt(r);
    resultResponse = {
      date: DATE, moves: 4, optimalMoves: 2, wasted: 2, timeMs: 90000, late: false,
      allPlayersAverage: 1.5,
    };
    solve();

    const recap = await r.findByTestId('attempt-recap');
    const line = recap.querySelector('[data-slot="all-players-average"]');
    expect(line, 'the already-played fallback dropped the field').toBeTruthy();
    expect(line!.textContent).toContain('+1.5');
  });

  it('R7: the figure does not displace the controls below it', async () => {
    // Compares the WHOLE ResultSummary child sequence, not just `.actions`
    // button labels. The earlier version compared labels inside `.actions`,
    // but the average line renders OUTSIDE that block — so the compared value
    // could not move and the assertion held even with the feature deleted.
    const shape = async (avg?: number) => {
      resultResponse = {
        date: DATE, moves: 3, optimalMoves: 2, wasted: 1, timeMs: 130000, late: false,
        ...(avg !== undefined ? { allPlayersAverage: avg } : {}),
      };
      const r = renderFlow();
      const recap = await r.findByTestId('attempt-recap');
      const children = [...recap.children].map((c) => c.tagName + '.' + (c.className || '-'));
      const actionsIndex = children.findIndex((c) => c.includes('actions'));
      cleanup();
      return { children, actionsIndex };
    };
    const withAvg = await shape(0.5);
    const without = await shape(undefined);

    // The feature adds exactly one element, and it goes BEFORE the controls.
    expect(withAvg.children).toHaveLength(without.children.length + 1);
    expect(withAvg.actionsIndex).toBe(without.actionsIndex + 1);
    // Everything from the controls onward is unchanged.
    expect(withAvg.children.slice(withAvg.actionsIndex)).toEqual(
      without.children.slice(without.actionsIndex),
    );
  });
});

/* U5 of the account-linked-own-route plan. Reading a route needs only its date;
 * recovery has to ENUMERATE them, which nothing could do before. */
describe('scanOwnRoutes (own-route recovery, R5)', () => {
  it('returns every stored route, newest date first, and ignores other keys', () => {
    localStorage.setItem('mowkoban:route:2026-09-01', JSON.stringify(['R', 'R']));
    localStorage.setItem('mowkoban:route:2026-09-03', JSON.stringify(['U', 'D']));
    localStorage.setItem('mowkoban:route:2026-09-02', JSON.stringify(['L']));
    // Neighbours under the same namespace that are emphatically not routes.
    localStorage.setItem('mowkoban:attempt:2026-09-04', JSON.stringify({ date: '2026-09-04' }));
    localStorage.setItem('mowkoban:final:2026-09-04', JSON.stringify({ row: 0, col: 0, facing: 'R' }));
    localStorage.setItem(ANON_KEY, 'abc');

    // Newest first so a truncated offer keeps the dates most likely to be
    // opened, and so the order does not depend on the browser's key order.
    expect(scanOwnRoutes()).toEqual([
      { date: '2026-09-03', directions: ['U', 'D'] },
      { date: '2026-09-02', directions: ['L'] },
      { date: '2026-09-01', directions: ['R', 'R'] },
    ]);
  });

  it('drops every malformed entry rather than offering it', () => {
    localStorage.setItem('mowkoban:route:2026-09-01', JSON.stringify(['R', 'R'])); // the only good one
    localStorage.setItem('mowkoban:route:2026-09-02', '{not json');
    localStorage.setItem('mowkoban:route:2026-09-03', JSON.stringify([])); // no run has zero moves
    localStorage.setItem('mowkoban:route:2026-09-04', JSON.stringify(['R', 'X']));
    localStorage.setItem('mowkoban:route:2026-09-05', JSON.stringify(['R', 3]));
    localStorage.setItem('mowkoban:route:2026-09-06', JSON.stringify({ directions: ['R'] }));
    localStorage.setItem('mowkoban:route:not-a-date', JSON.stringify(['R']));

    // Same shape rule as the drawing path (loadOwnRoute): an entry that would
    // not be drawn must not be offered either.
    expect(scanOwnRoutes()).toEqual([{ date: '2026-09-01', directions: ['R', 'R'] }]);
  });

  it('is empty on a device holding no routes', () => {
    expect(scanOwnRoutes()).toEqual([]);
  });
});

describe('the run phase this flow publishes (U4, KTD4)', () => {
  it('is true only while the run is actually being played', async () => {
    // The theme resolver holds a calendar change while this is true, so nothing
    // repaints the lawn under a player mid-move. Without this test the flow could
    // stop publishing altogether and every other test would still pass — the hold
    // would simply never engage, which is invisible until a 31 October midnight.
    //
    // Note this flow is mounted with NO onBusyChange, which is exactly how
    // ArchiveView mounts it. So this also covers the claim that an archive run is
    // held the same as a today run: publishing reaches the resolver whichever
    // parent mounted the flow.
    const r = renderFlow();
    await r.findByRole('button', { name: /start/i });
    expect(isRunActive(), 'on the Ready screen').toBe(false);

    await startAttempt(r);
    expect(isRunActive(), 'playing').toBe(true);

    solve();
    await r.findByTestId('attempt-result');
    expect(isRunActive(), 'after the result is recorded').toBe(false);
  });

  it('is false again once the flow unmounts mid-run', async () => {
    // A player who navigates away mid-run must not leave the resolver held for
    // the rest of the session.
    const r = renderFlow();
    await startAttempt(r);
    expect(isRunActive()).toBe(true);
    r.unmount();
    expect(isRunActive()).toBe(false);
  });
});

describe('finishing the puzzle earns its seasonal theme (U9/F4, R24)', () => {
  /** A seasonal theme whose activation month-day is the fixture date's. */
  function seasonalForFixtureDate(): Theme {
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
      season: {
        activation: DATE.slice(5),
        // Listable from the fixture date itself, so this run is on the season.
        firstListed: DATE,
        policy: 'override',
      },
    };
  }

  it('a recorded result earns the season for that date', async () => {
    // Without this wiring the theme would only appear after the next boot's server
    // read — so an archive run finished months later would silently grant nothing
    // until a reload, and nothing offline would grant it at all.
    registerTheme(seasonalForFixtureDate());
    expect(isSeasonEarned(DATE.slice(5))).toBe(false);

    const r = renderFlow();
    await startAttempt(r);
    solve();
    await r.findByTestId('attempt-result');

    expect(isSeasonEarned(DATE.slice(5))).toBe(true);
  });

  it('earns nothing for a date no registered theme claims', async () => {
    // The season list is what bounds this: an ordinary day must not become a
    // durable earned-season entry just because it was finished.
    const r = renderFlow();
    await startAttempt(r);
    solve();
    await r.findByTestId('attempt-result');
    expect(isSeasonEarned(DATE.slice(5))).toBe(false);
  });
});
