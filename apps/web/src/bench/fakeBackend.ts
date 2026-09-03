/* U4: the bench's backend, running inside the page.
 *
 * The app is not modified to run on the bench. It makes exactly the requests
 * it always makes; this module answers them. That is what lets the success
 * criterion hold -- what the Owner vets is the same bundle that later goes
 * live, differing only in what is behind it.
 *
 * One request is deliberately NOT answered here: the gate's probe of
 * /owner/stats. That call has to reach the real API, because the real API is
 * the only thing that knows who the visitor is. Everything else is local.
 *
 * The response shapes mirror apps/web/dev/mock-api.ts and
 * apps/web/e2e/support/mocks.ts, which implement the same surface for the dev
 * server and the e2e suite. Three copies is one too many; if a contract shape
 * changes and only two are updated, the bench renders a stale shape and vets
 * the wrong thing. Keeping the handler map and field names aligned with those
 * two is what makes that drift visible in review.
 */
import {
  API_PREFIX,
  isBetaDate,
  isRouteRevealed,
  type ConfirmFriendResponse,
  type InviteInfoResponse,
  type InviteLinkResponse,
  type LeaderboardResponse,
  type MeResponse,
  type RemoveFriendResponse,
  type ResultListEntry,
  type ResultResponse,
  type StatsResponse,
} from '@mowkoban/api-contract';
import { OWNER_PROBE_PATH } from './gate';
import fixtures from './fixtures.generated.json';

interface FixtureBoard {
  seed: number;
  level: unknown;
  optimalMoves: number;
  directions: string[];
}

const BOARDS = fixtures.boards as unknown as Record<string, FixtureBoard>;

/** Every board size the fixture set carries, ascending. */
export const BENCH_SIZES: readonly number[] = Object.keys(BOARDS)
  .map(Number)
  .sort((a, b) => a - b);

/** The largest board the calendar can ever serve — a fifth Sunday. */
export const LARGEST_BENCH_SIZE = BENCH_SIZES[BENCH_SIZES.length - 1]!;

/** What state the bench puts the game in. */
export interface Scenario {
  /** Which board to serve, in tiles per side. */
  size: number;
  /** Whether today already has a recorded result — the recap, versus a fresh board. */
  played: boolean;
  /** Whether the viewer reads as signed in. */
  signedIn: boolean;
}

export const DEFAULT_SCENARIO: Scenario = { size: 6, played: false, signedIn: true };

/**
 * Reads a scenario out of a URL's query string, falling back to the default
 * for anything missing or unrecognized.
 *
 * The shell passes the scenario by reloading the frame with it in the URL,
 * because the app boots from its data — there is no in-place way to hand it a
 * different board.
 */
export function scenarioFromSearch(search: string): Scenario {
  const params = new URLSearchParams(search);
  const size = Number(params.get('size'));
  return {
    size: BENCH_SIZES.includes(size) ? size : DEFAULT_SCENARIO.size,
    played: params.get('played') === '1',
    signedIn: params.get('signedIn') !== '0',
  };
}

/** The query string that selects a scenario. Inverse of `scenarioFromSearch`. */
export function scenarioToSearch(scenario: Scenario): string {
  const params = new URLSearchParams({
    size: String(scenario.size),
    played: scenario.played ? '1' : '0',
    signedIn: scenario.signedIn ? '1' : '0',
  });
  return `?${params.toString()}`;
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const notFound = (message: string): Response =>
  json({ code: 'not-found', message, retryable: false }, 404);

/** Resolve whatever `fetch` was called with into a URL and a method. */
function describeRequest(input: RequestInfo | URL, init?: RequestInit): { url: URL; method: string } {
  const raw =
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
  return { url: new URL(raw, window.location.origin), method };
}

/**
 * Installs the fake backend over `window.fetch` and returns a function that
 * removes it again. Call before the app boots.
 */
export function installFakeBackend(scenario: Scenario, now: () => number = Date.now): () => void {
  const board = BOARDS[String(scenario.size)] ?? BOARDS[String(DEFAULT_SCENARIO.size)]!;
  const realFetch = window.fetch.bind(window);

  /** Results this session has recorded, keyed by date. */
  const submitted = new Map<string, ResultResponse>();

  /** Whether the `played` scenario still owes a recap. See the /result case. */
  let pendingPlayed = scenario.played;

  const recordResult = (date: string, moves: number, timeMs: number): ResultResponse => {
    const beta = isBetaDate(date);
    const result: ResultResponse = {
      date,
      moves,
      optimalMoves: board.optimalMoves,
      wasted: Math.max(0, moves - board.optimalMoves),
      timeMs,
      late: false,
      beta,
      // Same rule as the real server: beta results carry no streak claim.
      ...(beta ? {} : { streak: 1 }),
    };
    submitted.set(date, result);
    return result;
  };

  const handle = async (url: URL, method: string, init?: RequestInit): Promise<Response | null> => {
    const path = url.pathname;

    if (/^\/puzzles\/[0-9-]+\.json$/.test(path)) {
      /* Only the stripped level. The fixture's optimal count and route stay in
       * this module, exactly as the real server keeps them. */
      return json(board.level);
    }

    if (!path.startsWith(`${API_PREFIX}/`)) return null;
    const endpoint = path.slice(API_PREFIX.length);
    const date = url.searchParams.get('date') ?? '';

    if (method === 'GET') {
      switch (endpoint) {
        case '/me':
          return json(
            scenario.signedIn
              ? ({ signedIn: true, user: { displayName: 'Bench Owner' } } satisfies MeResponse)
              : ({ signedIn: false } satisfies MeResponse),
          );
        case '/result': {
          /* The `played` scenario is satisfied HERE, against whatever date the
           * app asks about, rather than against a date this module computes.
           *
           * Computing it here would mean two independent date rules that have
           * to agree: the app's and the fake's. They do not — a puzzle date
           * turns over at midnight US Central while the view's date follows
           * the viewer, so west of Central they disagree every evening. Seeding
           * eagerly produced a recap for 2026-09-02 while the app asked for
           * 2026-09-01, which presents as a blank Ready screen rather than as
           * an error. Answering the question actually asked cannot drift. */
          if (pendingPlayed && date && !submitted.has(date)) {
            pendingPlayed = false;
            recordResult(date, board.optimalMoves + 4, 137_000);
          }
          const result = submitted.get(date);
          return result ? json(result) : notFound('no result');
        }
        case '/results':
          return json([...submitted.values()].map(toListEntry) satisfies ResultListEntry[]);
        case '/solution':
          /* The same two gates the real API applies: the date's successor must
           * have been released AND this identity must hold a result for it. */
          if (!isRouteRevealed(date, now()) || !submitted.has(date)) {
            return notFound('no solution');
          }
          return json({ date, directions: board.directions });
        case '/stats':
          return json(statsFrom([...submitted.values()]));
        case '/friends/invite-info':
          return json({ displayName: 'A Neighbour' } satisfies InviteInfoResponse);
        case '/leaderboard':
          return json({
            date,
            viewerPlayed: submitted.has(date),
            entries: submitted.has(date)
              ? [
                  {
                    displayName: 'Bench Owner',
                    you: true,
                    late: false,
                    result: {
                      moves: submitted.get(date)!.moves,
                      optimalMoves: board.optimalMoves,
                      timeMs: submitted.get(date)!.timeMs,
                    },
                  },
                  {
                    displayName: 'A Neighbour',
                    you: false,
                    friendId: 'bench-friend-1',
                    late: false,
                    result: { moves: board.optimalMoves + 4, optimalMoves: board.optimalMoves, timeMs: 92_000 },
                  },
                ]
              : [],
          } satisfies LeaderboardResponse);
      }
    }

    if (method === 'POST') {
      if (endpoint.startsWith('/attempt/')) return json({ ok: true });
      if (endpoint === '/beacon') return new Response(null, { status: 204 });
      if (endpoint === '/score/submit') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          date: string;
          directions: string[];
          clientElapsedMs: number;
        };
        const result = recordResult(body.date, body.directions.length, body.clientElapsedMs);
        return json({ ...result, anonId: 'ab'.repeat(16) });
      }
      if (endpoint === '/auth/logout') return json({ signedOut: true });
      if (endpoint === '/account/name') return json({ user: { displayName: 'Bench Owner' } });
      if (endpoint === '/account/delete') return json({ deleted: true });
      if (endpoint === '/claim') return json({ claimed: 0 });

      /* Per-endpoint rather than a `/friends/*` catch-all returning {ok:true}.
       * The invite surface reads `token` off the response, so the catch-all
       * rendered an invite link containing "undefined" -- a broken screen that
       * looks like a real bug when the Owner is vetting something else. */
      if (endpoint === '/friends/invite' || endpoint === '/friends/invite/regenerate') {
        return json({ token: 'ab'.repeat(16) } satisfies InviteLinkResponse);
      }
      if (endpoint === '/friends/confirm') {
        return json({
          friend: { friendId: 'bench-friend-1', displayName: 'A Neighbour' },
        } satisfies ConfirmFriendResponse);
      }
      if (endpoint === '/friends/remove') {
        return json({ removed: true } satisfies RemoveFriendResponse);
      }
      if (endpoint === '/auth/google') return json({ user: { displayName: 'Bench Owner' } });
    }

    /* An endpoint nobody anticipated. Answer it the way the dev mock does --
     * a named 404 -- rather than letting it escape to the live API. */
    return json(
      { code: 'unmocked-endpoint', message: `unmocked: ${method} ${endpoint}`, retryable: false },
      404,
    );
  };

  const patched: typeof fetch = async (input, init) => {
    const { url, method } = describeRequest(input, init);

    /* The gate's probe is the one call that must reach the real API. It is the
     * only thing on this page that knows whether the visitor is an Owner, and
     * answering it locally would mean the bench let itself in. */
    if (url.pathname === OWNER_PROBE_PATH && url.origin === window.location.origin) {
      return realFetch(input as RequestInfo, init);
    }

    const response = await handle(url, method, init);
    return response ?? realFetch(input as RequestInfo, init);
  };

  window.fetch = patched;

  return () => {
    window.fetch = realFetch;
  };
}

function toListEntry(result: ResultResponse): ResultListEntry {
  return {
    date: result.date,
    moves: result.moves,
    optimalMoves: result.optimalMoves,
    late: result.late,
    ...(result.beta === undefined ? {} : { beta: result.beta }),
  };
}

/** Stats aggregated the way the real endpoint does: official results only. */
function statsFrom(results: ResultResponse[]): StatsResponse {
  const official = results.filter((r) => !r.late && !r.beta);
  const distribution = [0, 0, 0, 0, 0, 0];
  for (const r of official) distribution[Math.min(5, r.moves - r.optimalMoves)]! += 1;
  if (official.length === 0) {
    return { gamesPlayed: 0, averageOverOptimal: null, best: null, distribution, streak: 0 };
  }
  const overs = official.map((r) => r.moves - r.optimalMoves);
  return {
    gamesPlayed: official.length,
    averageOverOptimal: overs.reduce((a, b) => a + b, 0) / overs.length,
    best: Math.min(...overs),
    distribution,
    streak: 1,
  };
}
