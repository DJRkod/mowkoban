/* Network interception for the e2e suite: NOTHING beyond the vite-preview
 * origin is real. /puzzles/*.json serves the fixture level; /api/v1/* is a
 * tiny in-test handler map mimicking the @mowkoban/api-contract shapes:
 *   GET  /result      404 until a submit recorded the date, then the result
 *   POST /attempt/*   { ok: true }
 *   POST /score/submit  scores against the fixture optimum, records, returns streak
 *   GET  /results     the configured played-dates list (archive), each row
 *                     carrying `hasRoute` for the server-held own route
 *   GET  /me          the configured session state (default: signed OUT)
 *   GET  /leaderboard the board configured for the requested date
 *   GET  /solution    the fixture's optimal route, plus `ownRoute` when the
 *                     server holds one for the requesting identity
 *   POST /routes      own-route recovery: attaches offered routes, returns a count
 *   POST /beacon      204
 *
 * The response shapes mirror apps/web/dev/mock-api.ts and
 * apps/web/src/bench/fakeBackend.ts (see that file's header): a contract shape
 * that lands in only some of the three makes one of them serve a stale body.
 */
import type { Page } from '@playwright/test';
import type {
  LeaderboardEntry,
  LeaderboardResponse,
  MeResponse,
  MoveDirection,
  ResultListEntry,
  ResultResponse,
  RouteUploadRequest,
  RouteUploadResponse,
  ScoreSubmitRequest,
} from '@mowkoban/api-contract';
// Relative source imports: Playwright's TS loader skips node_modules, so the
// workspace package's .ts entry can't provide runtime values here — types
// above are erased, these are real.
import { isBetaDate } from '../../../../packages/api-contract/src/beta';
import { MAX_ROUTE_UPLOAD_ENTRIES } from '../../../../packages/api-contract/src/routeRecovery';
import { currentPuzzleDate, type Fixture } from './fixture';

export interface MockOptions {
  /** Rows GET /results returns (archive list). Default: empty. */
  resultsList?: ResultListEntry[];
  /** Rows GET /leaderboard returns for ANY date with no per-date override
   * below. Default: empty. */
  leaderboardEntries?: LeaderboardEntry[];
  /** Per-date boards, keyed by ISO date, for surfaces that can request more
   * than one. The archive discloses a board per ROW, so a single response for
   * every date cannot tell "each row fetched its own date" from "one response
   * served them all" — two rows would agree whether or not the request carried
   * the right date. Falls back to `leaderboardEntries` for unlisted dates, so
   * every existing caller keeps the single-board behaviour it had. */
  leaderboardByDate?: Record<string, LeaderboardEntry[]>;
  /** Whether the viewer holds a result for the date; gates board fields. */
  viewerPlayed?: boolean;
  /** What GET /me reports. Default FALSE — signed out, which is what every
   * spec written before this branch got from the unmocked-endpoint 404
   * (fetchSignedIn swallows the failure and renders as signed out). Adding the
   * route therefore changes nothing for them; only a spec that asks for a
   * session gets one. */
  signedIn?: boolean;
  /** Streak returned by a recorded submit. Default: 1. */
  streak?: number;
  /**
   * Routes the server already holds for the viewer, keyed by ISO date — what
   * `/solution` serves as `ownRoute` and what `/results` reports through
   * `hasRoute`. Default: none, and a SIGNED-IN submit adds its own (server
   * parity: only a signed-in row stores a route, score/routes.ts).
   *
   * Seeding the server's answer is not the same thing as seeding the device's:
   * archive.spec.ts still drives the local route through a real play, because
   * that is the half where "when is the route written" can be wrong.
   */
  serverRoutes?: Record<string, MoveDirection[]>;
  /** Wire-side "today" (ISO date) for the late computation. Specs that pin the
   * browser clock (page.clock.setFixedTime) MUST pass the matching date here,
   * otherwise the Node runner's real clock decides `late` and the spec's
   * meaning drifts as the calendar moves. Default: the current puzzle date, matching what the app requests. */
  today?: string;
}

export interface MockHandle {
  /** Results recorded by POST /score/submit, keyed by date. */
  submitted: Map<string, ResultResponse>;
  /**
   * The routes the SERVER holds for the viewer, keyed by date — the store
   * behind `/solution`'s `ownRoute` and `/results`' `hasRoute`.
   *
   * Writable by the spec on purpose. A signed-in submit fills it (server
   * parity, below), so "the server holds the route" needs no seeding at all;
   * deleting from it is how a spec reaches the state where the route exists
   * NOWHERE — the only route state a real play cannot produce for a signed-in
   * player, since playing is what creates one.
   */
  serverRoutes: Map<string, MoveDirection[]>;
  /**
   * Every request that fell through to the unmocked-endpoint 404, as
   * `METHOD /endpoint`. A missed mock is otherwise invisible: the client
   * swallows the failure and the run stays green while the behaviour under
   * test never happens. Specs assert this is empty.
   */
  unmocked: string[];
}

export async function installMocks(
  page: Page,
  fixture: Fixture,
  opts: MockOptions = {},
): Promise<MockHandle> {
  const submitted = new Map<string, ResultResponse>();
  const serverRoutes = new Map<string, MoveDirection[]>(
    Object.entries(opts.serverRoutes ?? {}),
  );
  const unmocked: string[] = [];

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
      // The identity's OWN route rides along when the server holds one (R10).
      // The key is OMITTED when it does not, exactly as the real route does:
      // a date whose route was never recorded must look like one that has none
      // to record (solution/routes.ts).
      const ownRoute = serverRoutes.get(date);
      return result
        ? route.fulfill({
            json: {
              date,
              directions: fixture.directions,
              ...(ownRoute ? { ownRoute } : {}),
            },
          })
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
      /* Server parity, and the reason the signed-out case in archive.spec.ts
       * still holds: ONLY a signed-in row stores the winning route
       * (score/routes.ts `...(anonymous ? {} : { route: directions })`). An
       * anonymous player's route stays on their device, so deleting the local
       * key really does leave nothing anywhere. */
      if (opts.signedIn) serverRoutes.set(body.date, body.directions);
      return route.fulfill({
        json: { ...result, anonId: 'ab'.repeat(16) },
      });
    }
    if (endpoint === '/results' && method === 'GET') {
      // Server parity: every listed row carries an explicit beta boolean
      // derived from its date (KTD2/KTD3), and an explicit `hasRoute` over the
      // viewer's own row (R19) — presence only, never the route itself. A row
      // that pins `hasRoute` keeps its value; the rest read the store, so the
      // flag cannot disagree with what /solution above would serve.
      return route.fulfill({
        json: (opts.resultsList ?? []).map((row) => ({
          ...row,
          beta: isBetaDate(row.date),
          hasRoute: row.hasRoute ?? serverRoutes.has(row.date),
        })),
      });
    }
    if (endpoint === '/routes' && method === 'POST') {
      /* Own-route recovery (R5). Session-gated like the real endpoint (KTD9):
       * a signed-out offer is refused rather than quietly attached, so a spec
       * that reaches here signed out fails on the behaviour instead of on the
       * mock being more permissive than the server. */
      if (!opts.signedIn) {
        return route.fulfill({
          status: 401,
          json: { code: 'unauthenticated', message: 'sign-in required', retryable: false },
        });
      }
      const body = route.request().postDataJSON() as RouteUploadRequest;
      const offered = Array.isArray(body.routes) ? body.routes : [];
      if (offered.length > MAX_ROUTE_UPLOAD_ENTRIES) {
        return route.fulfill({
          status: 400,
          json: { code: 'bad-request', message: 'too many routes', retryable: false },
        });
      }
      let attached = 0;
      for (const offer of offered) {
        // Only a date the identity already holds a result for can carry a
        // route, and an existing route stands (R7) — so a re-send of the same
        // payload returns the same count (KTD4).
        const row = submitted.get(offer.date);
        if (!row) continue;
        /* The referee, as far as a mock can go without replaying the level:
         * the real endpoint accepts an offer only when it replays legally,
         * completes the board, and yields exactly the recorded move AND wasted
         * counts (R6). A mock that attaches whatever it is handed can never
         * return a refusal, so no spec has ever seen one — the same
         * over-permissiveness the signed-out branch above exists to avoid.
         * The move count is held here already, so the cheap half costs
         * nothing; the wasted half would need the level and a replay, so an
         * offer of the right length but the wrong path still attaches here
         * where the server would refuse it. */
        if (offer.directions.length !== row.moves) continue;
        const held = serverRoutes.get(offer.date);
        if (held) {
          // Counts as attached only when the stored route IS the offer --
          // KTD4's per-date idempotency. A DIFFERENT stored route is a skip on
          // the real endpoint, so counting it here would let a resend inflate
          // a number the server holds flat.
          if (held.join('') === offer.directions.join('')) attached += 1;
          continue;
        }
        serverRoutes.set(offer.date, offer.directions);
        attached += 1;
      }
      return route.fulfill({ json: { attached } satisfies RouteUploadResponse });
    }
    if (endpoint === '/me' && method === 'GET') {
      // Annotated for the same reason the leaderboard body below is: a bare
      // literal handed to route.fulfill is checked against nothing.
      const body: MeResponse = opts.signedIn
        ? { signedIn: true, user: { displayName: 'You' } }
        : { signedIn: false };
      return route.fulfill({ json: body });
    }
    if (endpoint === '/leaderboard' && method === 'GET') {
      // Annotated, not a bare literal: `viewerPlayed` is required on the
      // contract, and an un-annotated object literal passed straight to
      // `route.fulfill` gives tsc nothing to check — so the required field
      // bought no protection here and the mock silently served a shape the
      // real server cannot produce.
      const date = url.searchParams.get('date') ?? currentPuzzleDate();
      const body: LeaderboardResponse = {
        date,
        viewerPlayed: opts.viewerPlayed ?? true,
        // Per-date first, then the single-board default. `date` is echoed from
        // the REQUEST, so a spec asserting that two rows show different boards
        // is asserting that each row asked for its own date.
        entries: opts.leaderboardByDate?.[date] ?? opts.leaderboardEntries ?? [],
      };
      return route.fulfill({ json: body });
    }
    if (endpoint === '/beacon' && method === 'POST') {
      return route.fulfill({ status: 204, body: '' });
    }
    unmocked.push(`${method} ${endpoint}`);
    return route.fulfill({
      status: 404,
      json: { code: 'unmocked-endpoint', message: `unmocked: ${method} ${endpoint}`, retryable: false },
    });
  });

  return { submitted, serverRoutes, unmocked };
}
