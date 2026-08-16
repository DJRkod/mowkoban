/* Network interception for the e2e suite: NOTHING beyond the vite-preview
 * origin is real. /puzzles/*.json serves the fixture level; /api/v1/* is a
 * tiny in-test handler map mimicking the @mowkoban/api-contract shapes:
 *   GET  /result      404 until a submit recorded the date, then the result
 *   POST /attempt/*   { ok: true }
 *   POST /score/submit  scores against the fixture par, records, returns streak
 *   GET  /results     the configured played-dates list (archive)
 *   GET  /friends/today  the configured friends list
 *   POST /beacon      204
 */
import type { Page } from '@playwright/test';
import type {
  FriendTodayEntry,
  ResultListEntry,
  ResultResponse,
  ScoreSubmitRequest,
} from '@mowkoban/api-contract';
// Relative source import: Playwright's TS loader skips node_modules, so the
// workspace package's .ts entry can't provide runtime values here — types
// above are erased, this one is real.
import { isBetaDate } from '../../../../packages/api-contract/src/beta';
import { localToday, type Fixture } from './fixture';

export interface MockOptions {
  /** Rows GET /results returns (archive list). Default: empty. */
  resultsList?: ResultListEntry[];
  /** Rows GET /friends/today returns. Default: empty. */
  friendsToday?: FriendTodayEntry[];
  /** Streak returned by a recorded submit. Default: 1. */
  streak?: number;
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
        late: body.date < localToday(), // archive submissions record late (R17)
        // Beta parity with the server: flag beta-date results and OMIT streak
        // (the request date is authoritative — a pinned browser clock changes
        // the date the app submits, not this Node-side computation).
        ...(isBetaDate(body.date) ? { beta: true } : { streak: opts.streak ?? 1 }),
      };
      submitted.set(body.date, result);
      return route.fulfill({
        json: { ...result, anonId: 'ab'.repeat(16) },
      });
    }
    if (endpoint === '/results' && method === 'GET') {
      return route.fulfill({ json: opts.resultsList ?? [] });
    }
    if (endpoint === '/friends/today' && method === 'GET') {
      return route.fulfill({
        json: { date: url.searchParams.get('date') ?? localToday(), friends: opts.friendsToday ?? [] },
      });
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
