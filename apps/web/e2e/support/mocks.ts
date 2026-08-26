/* Network interception for the e2e suite: NOTHING beyond the vite-preview
 * origin is real. /puzzles/*.json serves the fixture level; /api/v1/* is a
 * tiny in-test handler map mimicking the @mowkoban/api-contract shapes:
 *   GET  /result      404 until a submit recorded the date, then the result
 *   POST /attempt/*   { ok: true }
 *   POST /score/submit  scores against the fixture optimum, records, returns streak
 *   GET  /results     the configured played-dates list (archive)
 *   POST /beacon      204
 */
import type { Page } from '@playwright/test';
import type {
  LeaderboardEntry,
  LeaderboardResponse,
  ResultListEntry,
  ResultResponse,
  ScoreSubmitRequest,
} from '@mowkoban/api-contract';
// Relative source import: Playwright's TS loader skips node_modules, so the
// workspace package's .ts entry can't provide runtime values here — types
// above are erased, this one is real.
import { isBetaDate } from '../../../../packages/api-contract/src/beta';
import { currentPuzzleDate, type Fixture } from './fixture';

export interface MockOptions {
  /** Rows GET /results returns (archive list). Default: empty. */
  resultsList?: ResultListEntry[];
  /** Rows the daily list returns. Default: empty. */
  leaderboardEntries?: LeaderboardEntry[];
  /** Whether the viewer holds a result for the date; gates board fields. */
  viewerPlayed?: boolean;
  /** Streak returned by a recorded submit. Default: 1. */
  streak?: number;
  /** Wire-side "today" (ISO date) for the late computation. Specs that pin the
   * browser clock (page.clock.setFixedTime) MUST pass the matching date here,
   * otherwise the Node runner's real clock decides `late` and the spec's
   * meaning drifts as the calendar moves. Default: the current puzzle date, matching what the app requests. */
  today?: string;
}

export interface MockHandle {
  /** Results recorded by POST /score/submit, keyed by date. */
  submitted: Map<string, ResultResponse>;
}

export async function installMocks(
  page: Page,
  fixture: Fixture,
  opts: MockOptions = {},
): Promise<MockHandle> {
  const submitted = new Map<string, ResultResponse>();

  await page.route('**/puzzles/*.json', (route) =>
    route.fulfill({ json: fixture.level }),
  );

  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    const endpoint = url.pathname.replace(/^\/api\/v1/, '');
    const method = route.request().method();

    if (endpoint === '/result' && method === 'GET') {
      const date = url.searchParams.get('date') ?? '';
      const result = submitted.get(date);
      return result
        ? route.fulfill({ json: result })
        : route.fulfill({
            status: 404,
            json: { code: 'not-found', message: 'no result', retryable: false },
          });
    }
    if (endpoint === '/solution' && method === 'GET') {
      const date = url.searchParams.get('date') ?? '';
      // Server parity for the hidden-optimal rule: the route is served only to
      // an identity that already holds a result for the date. The client gates
      // its own request on the reveal instant, so anything arriving here has
      // cleared that half already.
      const result = submitted.get(date);
      return result
        ? route.fulfill({ json: { date, directions: fixture.directions } })
        : route.fulfill({
            status: 404,
            json: { code: 'not-found', message: 'no route', retryable: false },
          });
    }
    if ((endpoint === '/attempt/start' || endpoint === '/attempt/moves') && method === 'POST') {
      return route.fulfill({ json: { ok: true } });
    }
    if (endpoint === '/score/submit' && method === 'POST') {
      const body = route.request().postDataJSON() as ScoreSubmitRequest;
      const result: ResultResponse = {
        date: body.date,
        moves: body.directions.length,
        optimalMoves: fixture.optimalMoves,
        wasted: Math.max(0, body.directions.length - fixture.optimalMoves),
        timeMs: body.clientElapsedMs,
        // Archive submissions record late (R17); opts.today keeps this in
        // step with a pinned browser clock.
        late: body.date < (opts.today ?? currentPuzzleDate()),
        // Beta parity with the server: beta is ALWAYS an explicit boolean
        // derived from the request date (the request date is authoritative —
        // a pinned browser clock changes the date the app submits, not this
        // Node-side computation); streak is OMITTED on beta results.
        beta: isBetaDate(body.date),
        ...(isBetaDate(body.date) ? {} : { streak: opts.streak ?? 1 }),
      };
      submitted.set(body.date, result);
      return route.fulfill({
        json: { ...result, anonId: 'ab'.repeat(16) },
      });
    }
    if (endpoint === '/results' && method === 'GET') {
      // Server parity: every listed row carries an explicit beta boolean
      // derived from its date (KTD2/KTD3).
      return route.fulfill({
        json: (opts.resultsList ?? []).map((row) => ({
          ...row,
          beta: isBetaDate(row.date),
        })),
      });
    }
    if (endpoint === '/leaderboard' && method === 'GET') {
      // Annotated, not a bare literal: `viewerPlayed` is required on the
      // contract, and an un-annotated object literal passed straight to
      // `route.fulfill` gives tsc nothing to check — so the required field
      // bought no protection here and the mock silently served a shape the
      // real server cannot produce.
      const body: LeaderboardResponse = {
        date: url.searchParams.get('date') ?? currentPuzzleDate(),
        viewerPlayed: opts.viewerPlayed ?? true,
        entries: opts.leaderboardEntries ?? [],
      };
      return route.fulfill({ json: body });
    }
    if (endpoint === '/beacon' && method === 'POST') {
      return route.fulfill({ status: 204, body: '' });
    }
    return route.fulfill({
      status: 404,
      json: { code: 'unmocked-endpoint', message: `unmocked: ${method} ${endpoint}`, retryable: false },
    });
  });

  return { submitted };
}
