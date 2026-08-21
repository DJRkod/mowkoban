/* Solution-reveal route (U3) — the archive's optimal-route reveal.
 *
 *   GET /solution?date=YYYY-MM-DD -> { date, directions } | 404
 *
 * Two gates, global THEN per-identity (hidden-optimal rule):
 *   1. GLOBAL: the date's route must be revealed — no identity anywhere can
 *      still record an official (late:false) result for it (window.ts
 *      isRouteRevealed: the successor date has been released). A
 *      per-identity-only gate is forbidden: a same-day finisher must never
 *      pull the live date's route and hand it to players still mid-window.
 *   2. PER-IDENTITY: the requesting identity — resolved exactly like
 *      GET /result (session cookie wins, else the x-anon-id header) — holds a
 *      recorded result for the date. Beta rows satisfy this.
 * Every failure is the same 404 envelope; no response on any 404 path carries
 * the solution.
 *
 * The route serves the stored optimal route straight from the bank day item
 * (services/pipeline/src/layout.ts BankRecordFields.solution — publish strips
 * it from public S3 files only, never from the table).
 */
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import type { Direction } from '@mowkoban/game-core';
import { ApiFailure, type BaseDeps, type RequestContext, type Router } from '../lib/http';
import { resolveIdentity, type DocClientLike } from '../auth/sessions';
import { holdsLiveResult } from '../score/holdsLiveResult';
import { isRouteRevealed, requireDate } from '../score/window';

export interface SolutionDeps extends BaseDeps {
  ddb: DocClientLike;
  /** Injectable clock (epoch ms). */
  now: () => number;
}

type Ctx = RequestContext & SolutionDeps;

/** Bank day item fields this route reads (full layout in services/pipeline/src/layout.ts). */
interface DayItem {
  date: string;
  kind: string;
  solution?: { directions?: Direction[] };
}

/** The one 404 every hidden path shares — indistinguishable by design. */
function notFound(): ApiFailure {
  return new ApiFailure(404, 'not-found', 'no solution for that date', false);
}

export function registerSolutionRoutes(router: Router<SolutionDeps>): void {
  router.register('GET', '/solution', async (ctx: Ctx) => {
    const date = requireDate(ctx.query['date']);

    // Gate 1 (GLOBAL) before any read: an unrevealed date is hidden from
    // everyone, including identities that already finished it.
    if (!isRouteRevealed(date, ctx.now())) throw notFound();

    // Gate 2 (PER-IDENTITY): the identity must hold a recorded result. Shared
    // with GET /friends/today via holdsLiveResult — one implementation, so the
    // two surfaces cannot drift apart (KTD2).
    const identityId = await resolveIdentity(ctx);
    if (!identityId) throw notFound();
    if (!(await holdsLiveResult(ctx.ddb, ctx.config.tables.results, identityId, date, ctx.now()))) {
      throw notFound();
    }

    const dayRes = await ctx.ddb.send(
      new GetCommand({ TableName: ctx.config.tables.bank, Key: { date } }),
    );
    const day = dayRes.Item as DayItem | undefined;
    const directions = day?.kind === 'day' ? day.solution?.directions : undefined;
    if (!Array.isArray(directions)) throw notFound();

    return { status: 200, body: { date, directions } };
  });
}
