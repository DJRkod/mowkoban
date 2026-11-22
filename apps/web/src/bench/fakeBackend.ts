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
  type LeaderboardEntry,
  type LeaderboardResponse,
  type MeResponse,
  type RemoveFriendResponse,
  MAX_ROUTE_UPLOAD_ENTRIES,
  type MoveDirection,
  type ResultListEntry,
  type ResultResponse,
  type RouteUploadRequest,
  type RouteUploadResponse,
  type StatsResponse,
} from '@mowkoban/api-contract';
/* The archive list's own date source, imported rather than reimplemented. The
 * `archive` scenario seeds past dates, and a second rule for "which day is it"
 * is exactly the drift the /result case below is written about. */
import { currentPuzzleDate } from '../attempt/date';
import { OWNER_PROBE_PATH } from './gate';
import fixtures from './fixtures.generated.json';

const DAY_MS = 86_400_000;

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
  /**
   * Whether the identity has a HISTORY: results on several past days, so the
   * Archive lists played rows rather than an unbroken column of Play links.
   *
   * Separate from `played`, which is about today. Only a past date can carry
   * the Archive's Leaderboard control — the current puzzle never appears in
   * the list at all (archive/dates.ts) — so `played` alone leaves that whole
   * surface unreachable on the bench.
   */
  archive: boolean;
}

export const DEFAULT_SCENARIO: Scenario = {
  size: 6,
  played: false,
  signedIn: true,
  /* Off by default: the bench opens on a fresh board and an empty archive,
   * which is the state most changes are vetted against. */
  archive: false,
};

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
    archive: params.get('archive') === '1',
  };
}

/** The query string that selects a scenario. Inverse of `scenarioFromSearch`. */
export function scenarioToSearch(scenario: Scenario): string {
  const params = new URLSearchParams({
    size: String(scenario.size),
    played: scenario.played ? '1' : '0',
    signedIn: scenario.signedIn ? '1' : '0',
    archive: scenario.archive ? '1' : '0',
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

  /* The routes the SERVER holds, keyed by date — behind /solution's `ownRoute`
   * and /results' `hasRoute`.
   *
   * Only a submit made THROUGH the bench fills it, and only when the scenario
   * is signed in (the real submit path stores no route on an anonymous row,
   * score/routes.ts). The dates `seedArchive` invents are deliberately left
   * out: their results were never played here, so a route for them would be
   * fabricated, and its length would have to be kept in step with the wasted
   * moves the seed chose or the recap would silently refuse to draw it. What
   * the Owner sees on a seeded archived day is therefore unchanged — the
   * optimal route, and U7's absence hint beside it. */
  const serverRoutes = new Map<string, MoveDirection[]>();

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

  /** Standings for the days the `archive` scenario seeded, keyed by date. */
  const archiveBoards = new Map<string, LeaderboardEntry[]>();

  /**
   * Give the identity a past to browse: results on a few days that are already
   * in the Archive's range, each with a board behind it.
   *
   * These are the only dates this module invents, and the /result case below
   * says why that normally goes wrong. The rule it records is that a date
   * computed HERE must never have to agree with a date computed by the APP;
   * two rules over two clocks disagree, and the failure is silent. This seeding
   * does not have to agree. The dates come from `currentPuzzleDate` — the same
   * function the Archive list calls — and they are offsets strictly BACK from
   * it, so a rollover between install and first paint only pushes them further
   * into the past, where `archiveDates` still lists them: the range is
   * unbounded above its launch floor, so there is no boundary at which a
   * seeded day can fall out of the list.
   *
   * It can fall off the PAGE, though, which is why the offsets are held inside
   * one calendar month below — the list being unbounded says nothing about
   * which month the view is showing.
   *
   * Open Beta dates are SKIPPED rather than nudged: the Leaderboard control
   * deliberately never appears on them (R18, ArchiveView's `disclosable`), so a
   * beta date seeded here would show a played row with no control and read as
   * the feature being broken rather than as the rule being kept.
   */
  function seedArchive(): void {
    const [y, m, d] = currentPuzzleDate(new Date(now())).split('-').map(Number);
    const currentMs = Date.UTC(y!, m! - 1, d!);
    const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

    const friend = (
      displayName: string,
      friendId: string,
      standing: { wasted: number; timeMs: number } | null,
      late = false,
    ): LeaderboardEntry => ({
      displayName,
      you: false,
      friendId,
      late,
      result: standing
        ? {
            moves: board.optimalMoves + standing.wasted,
            optimalMoves: board.optimalMoves,
            timeMs: standing.timeMs,
          }
        : null,
    });

    /* One day per state the panel can be in, so every branch of
     * ArchiveStandings is reachable by expanding a row rather than by editing
     * this file. `viewerRank` is where the Owner's own row lands once it is
     * built from the recorded result — the real board is server-ordered, and a
     * viewer pinned to the top of every board is not a ranking. */
    const seeds = [
      {
        // A plain ranking, the Owner in the middle of it.
        rank: 0,
        wasted: 2,
        timeMs: 96_000,
        viewerRank: 1,
        friends: [
          friend('A Neighbour', 'bench-friend-1', { wasted: 1, timeMs: 88_000 }),
          friend('Sam Down The Road', 'bench-friend-2', { wasted: 5, timeMs: 140_000 }),
        ],
      },
      {
        // A ranking WITH a late row in it: R12's marker beside real standings.
        // A late result carries no board fields, so `result` is null while
        // `late` is true — the pair the row needs to say "played, but after the
        // day" instead of "never played".
        rank: 1,
        wasted: 7,
        timeMs: 210_000,
        viewerRank: 1,
        friends: [
          friend('A Neighbour', 'bench-friend-1', { wasted: 3, timeMs: 104_000 }),
          friend('Sam Down The Road', 'bench-friend-2', null, true),
        ],
      },
      {
        /* Nobody but the Owner ranked, and the one friend listed is the reason:
         * they caught up from the archive. This is the case ArchiveStandings
         * documents as a real bug when the note and the row are treated as
         * alternatives — both must render — so it is worth being able to look
         * at rather than only to read about. */
        rank: 3,
        wasted: 1,
        timeMs: 74_000,
        viewerRank: 0,
        friends: [friend('Sam Down The Road', 'bench-friend-2', null, true)],
      },
    ];

    /* Hold the whole set on ONE month page.
     *
     * The Archive pages by month and opens on the newest page, which is the
     * month of the day before the current puzzle. Offsets counted blindly back
     * from the clock cross that boundary whenever the clock sits early in a
     * month, and the scenario then paints with part of its history on a page
     * the Owner has to go looking for — which reads as the Archive being
     * broken rather than as the bench being thin.
     *
     * So a seed carries a `rank`, a position back from the newest listed date,
     * rather than a date: the spacing is kept when the opening month has room
     * for it, squeezed to consecutive days when it has room only for the set
     * itself, and the whole set drops to the previous month when it has not
     * even that — a full month always has room, and three rows one step away
     * beat two rows here and one somewhere else. Every date still moves only
     * BACKWARD from the clock, so the rollover argument above still holds. */
    const newest = new Date(currentMs - DAY_MS);
    /** Archive dates the opening month lists: every day of that month before
     * the current puzzle, which is the newest listed date's day of the month. */
    const room = newest.getUTCDate();
    const widest = Math.max(...seeds.map((seed) => seed.rank)) + 1;
    const fits = room >= seeds.length;
    const anchorMs = fits
      ? newest.getTime()
      : // Day zero of the opening month: the last day of the one before it.
        Date.UTC(newest.getUTCFullYear(), newest.getUTCMonth(), 0);
    const spaced = !fits || room >= widest;

    for (const [index, seed] of seeds.entries()) {
      const date = isoDay(anchorMs - (spaced ? seed.rank : index) * DAY_MS);
      if (isBetaDate(date)) continue;
      const mine = recordResult(date, board.optimalMoves + seed.wasted, seed.timeMs);
      const entries = [...seed.friends];
      entries.splice(seed.viewerRank, 0, {
        displayName: 'Bench Owner',
        you: true,
        late: false,
        result: { moves: mine.moves, optimalMoves: board.optimalMoves, timeMs: mine.timeMs },
      });
      archiveBoards.set(date, entries);
    }
  }

  if (scenario.archive) seedArchive();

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
          return json(
            [...submitted.values()].map((result) =>
              toListEntry(result, serverRoutes.has(result.date)),
            ) satisfies ResultListEntry[],
          );
        case '/solution': {
          /* The same two gates the real API applies: the date's successor must
           * have been released AND this identity must hold a result for it. */
          if (!isRouteRevealed(date, now()) || !submitted.has(date)) {
            return notFound('no solution');
          }
          /* `ownRoute` rides along when one is held (R10), and the key is
           * OMITTED otherwise rather than sent as null or [] — absence must
           * look the same as never-recorded. */
          const ownRoute = serverRoutes.get(date);
          return json({ date, directions: board.directions, ...(ownRoute ? { ownRoute } : {}) });
        }
        case '/stats':
          return json(statsFrom([...submitted.values()]));
        case '/friends/invite-info':
          return json({ displayName: 'A Neighbour' } satisfies InviteInfoResponse);
        case '/leaderboard': {
          /* A seeded day answers with its own board, and it has to be asked
           * FIRST: the generic branch below keys only on "is there a result",
           * which a seeded day also satisfies, so it would serve today's two
           * rows for every day in the archive and every panel would look
           * identical. */
          const seeded = archiveBoards.get(date);
          if (seeded) {
            return json({ date, viewerPlayed: true, entries: seeded } satisfies LeaderboardResponse);
          }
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
        // Server parity: the winning route is stored on a SIGNED-IN row only.
        if (scenario.signedIn) serverRoutes.set(body.date, body.directions as MoveDirection[]);
        return json({ ...result, anonId: 'ab'.repeat(16) });
      }
      if (endpoint === '/routes') {
        /* Own-route recovery (R5). The Archive and the Leaderboard both offer
         * on mount, so the bench meets this endpoint on the way to any screen
         * the Owner is actually vetting; without it the offer would be the one
         * request that escaped to the live API. Acceptance mirrors the real
         * rule: only a date already holding a result takes a route, an
         * existing route stands (R7), and the reply is a bare count. */
        // Server parity: the endpoint requires a SESSION (KTD9), never an
        // anon id -- an anonymous identity has no account for a route to
        // follow. Without this the bench was the one backend that would
        // accept an offer nobody was signed in to make.
        if (!scenario.signedIn) {
          return json(
            { code: 'unauthenticated', message: 'sign-in required', retryable: false },
            401,
          );
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as RouteUploadRequest;
        const offered = Array.isArray(body.routes) ? body.routes : [];
        if (offered.length > MAX_ROUTE_UPLOAD_ENTRIES) {
          return json(
            { code: 'bad-request', message: 'too many routes', retryable: false },
            400,
          );
        }
        let attached = 0;
        for (const offer of offered) {
          const row = submitted.get(offer.date);
        /* The referee, as far as a mock can go without replaying the level:
         * the real endpoint accepts an offer only when it replays legally,
         * completes the board, and yields exactly the recorded move AND wasted
         * counts (R6). The move count is held here already, so the cheap half
         * costs nothing; the wasted half would need the level and a replay, so
         * an offer of the right length but the wrong path still attaches here
         * where the server would refuse it.
         *
         * A mock that attaches whatever it is handed can never return a
         * refusal, so no test built on it has ever seen one. */
          if (!row || offer.directions.length !== row.moves) continue;
          const held = serverRoutes.get(offer.date);
          if (held) {
            // An existing route stands (R7), and counts as attached only when
            // it IS the offer (KTD4's per-date idempotency). A different
            // stored route is a skip.
            if (held.join('') === offer.directions.join('')) attached += 1;
            continue;
          }
          serverRoutes.set(offer.date, offer.directions);
          attached += 1;
        }
        return json({ attached } satisfies RouteUploadResponse);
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

function toListEntry(result: ResultResponse, hasRoute: boolean): ResultListEntry {
  return {
    date: result.date,
    moves: result.moves,
    optimalMoves: result.optimalMoves,
    late: result.late,
    ...(result.beta === undefined ? {} : { beta: result.beta }),
    /* Presence only, never the route itself (R19/KTD2) — and ALWAYS present,
     * unlike `beta` above, because the real list always sends it and a client
     * reading absence as "no server route" would re-offer a route the bench
     * already holds on every Archive mount. */
    hasRoute,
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
