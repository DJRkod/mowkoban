/* Dev-only mock backend (vite serve, never bundled): makes `pnpm dev` fully
 * playable with no AWS behind it. Mirrors the e2e mock surface
 * (e2e/support/mocks.ts) but lives in the dev server as middleware:
 *   GET  /puzzles/<date>.json  a generated level (fixed seed, fences included)
 *   GET  /api/v1/result        404 until a submit recorded that date
 *   POST /api/v1/attempt/*     { ok: true }
 *   POST /api/v1/score/submit  scores against the generated optimum
 *   GET  /api/v1/results       recorded dates (archive)
 *   GET  /api/v1/friends/today empty friends list
 *   POST /api/v1/beacon        204
 * The solution stays server-side; only the stripped level is served (the
 * hidden-par rule holds even in dev).
 */
import type { Plugin } from 'vite';
/* Pregenerated with game-core's generateLevel — see dev/generate-fixture.ts.
 * (The config loader runs in plain Node, which can't import game-core's TS
 * source directly, so the level is baked to JSON.) */
import fixture from './fixture.json';
/* Relative source import (not the '@mowkoban/api-contract' bare specifier):
 * the vite config loader bundles relative TS with esbuild, but bare workspace
 * imports resolve at plain-Node runtime, which can't load the package's .ts
 * entry (same constraint as the game-core note above). */
import type { FriendsTodayResponse } from '../../../packages/api-contract/src/friends';
import { isBetaDate } from '../../../packages/api-contract/src/beta';
import { currentPuzzleDate, isRouteRevealed } from '../../../packages/api-contract/src/release';

/* The web package deliberately has no @types/node, so the middleware req/res
 * are typed by these minimal local shapes (only what the mock touches). */
interface Req {
  url?: string;
  method?: string;
  on(event: 'data', listener: (chunk: unknown) => void): void;
  on(event: 'end', listener: () => void): void;
}
interface Res {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

/** A puzzle date `daysAgo` days back from the CURRENT puzzle.
 *
 * Derived from the shared release schedule, not from local midnight: the mock
 * exists to make `pnpm dev` behave like production, and the two diverge every
 * evening west of Central. Dev-only divergence would be worst precisely for
 * the archive and reveal behaviour this mock is used to check by hand. */
function localDate(daysAgo: number): string {
  const current = Date.parse(`${currentPuzzleDate(Date.now())}T00:00:00Z`);
  return new Date(current - daysAgo * 86_400_000).toISOString().slice(0, 10);
}

export function mockApi(): Plugin {
  const generated = fixture;
  const submitted = new Map<string, object>();

  // Seed one ARCHIVED played day (yesterday) so the archive flow — including
  // the optimal-path reveal — is demoable without waiting for a rollover.
  const yesterday = localDate(1);
  submitted.set(yesterday, {
    date: yesterday,
    moves: generated.optimalMoves + 3,
    optimalMoves: generated.optimalMoves,
    wasted: 3,
    timeMs: 111000,
    late: false,
    // Beta parity with the real server: beta is ALWAYS an explicit boolean;
    // streak is OMITTED on beta results (no streak claim for a beta game).
    beta: isBetaDate(yesterday),
    ...(isBetaDate(yesterday) ? {} : { streak: 1 }),
  });

  return {
    name: 'mowkoban-dev-mock-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((rawReq, rawRes, next) => {
        const req = rawReq as unknown as Req;
        const res = rawRes as unknown as Res;
        const url = new URL(req.url ?? '/', 'http://localhost');
        const send = (status: number, body?: object) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.end(body ? JSON.stringify(body) : '');
        };

        if (/^\/puzzles\/[0-9-]+\.json$/.test(url.pathname)) {
          return send(200, generated.level);
        }
        if (!url.pathname.startsWith('/api/v1/')) return next();
        const endpoint = url.pathname.slice('/api/v1'.length);

        if (endpoint === '/result' && req.method === 'GET') {
          const result = submitted.get(url.searchParams.get('date') ?? '');
          return result
            ? send(200, result)
            : send(404, { code: 'not-found', message: 'no result', retryable: false });
        }
        if (endpoint.startsWith('/attempt/') && req.method === 'POST') {
          return send(200, { ok: true });
        }
        if (endpoint === '/score/submit' && req.method === 'POST') {
          let raw = '';
          req.on('data', (chunk) => (raw += String(chunk)));
          req.on('end', () => {
            const body = JSON.parse(raw) as { date: string; directions: string[]; clientElapsedMs: number };
            const result = {
              date: body.date,
              moves: body.directions.length,
              optimalMoves: generated.optimalMoves,
              wasted: Math.max(0, body.directions.length - generated.optimalMoves),
              timeMs: body.clientElapsedMs,
              late: false,
              // Same beta rule as the server: explicit boolean, streak
              // omitted on beta results.
              beta: isBetaDate(body.date),
              ...(isBetaDate(body.date) ? {} : { streak: 1 }),
            };
            submitted.set(body.date, result);
            send(200, { ...result, anonId: 'ab'.repeat(16) });
          });
          return;
        }
        if (endpoint === '/results' && req.method === 'GET') {
          return send(200, [...submitted.values()]);
        }
        if (endpoint === '/solution' && req.method === 'GET') {
          // Optimal route, revealed ONLY once the date's successor has been
          // released AND this identity completed it — the same two gates the
          // real API applies, evaluated with the same shared predicate.
          const date = url.searchParams.get('date') ?? '';
          if (!isRouteRevealed(date, Date.now()) || !submitted.has(date)) {
            return send(404, { code: 'not-found', message: 'no solution', retryable: false });
          }
          return send(200, { date, directions: generated.directions });
        }
        if (endpoint === '/friends/today' && req.method === 'GET') {
          const date = url.searchParams.get('date') ?? '';
          // `viewerPlayed` mirrors the real per-identity gate off the same
          // `submitted` map the /solution gate above consults, so local dev
          // can actually reach the gated state instead of never seeing it.
          const body: FriendsTodayResponse = {
            date,
            viewerPlayed: submitted.has(date),
            friends: [],
          };
          return send(200, body);
        }
        if (endpoint === '/beacon' && req.method === 'POST') {
          return send(204);
        }
        return send(404, { code: 'unmocked-endpoint', message: `unmocked: ${req.method} ${endpoint}`, retryable: false });
      });
    },
  };
}
