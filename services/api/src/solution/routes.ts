/* Solution-reveal route (U3) — the archive's optimal-route reveal.
 *
 *   GET /solution?date=YYYY-MM-DD -> { date, directions, ownRoute? } | 404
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
 *
 * It also serves `ownRoute`, the requesting identity's OWN route for the date
 * (R10 server half). That ride-along is deliberate: an own route is a complete
 * solution to the board, so it needs exactly these two gates and no others,
 * and folding it in here inherits every hidden-path assertion this route
 * already carries rather than growing a second surface to keep in step (KTD2).
 */
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import type { Direction } from '@mowkoban/game-core';
import { ApiFailure, type BaseDeps, type RequestContext, type Router } from '../lib/http';
import { resolveIdentity, type DocClientLike } from '../auth/sessions';
import { holdsLiveResult } from '../score/holdsLiveResult';
import { liveItem } from '../score/ttl';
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
    // with the daily list via holdsLiveResult — one implementation, so the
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

    /* The own route, read only once BOTH gates and the bank lookup have
     * already decided this is a 200. Every 404 above therefore does exactly
     * the work it did before — same helper, same body, same reads — so no
     * hidden path can be told apart by what it cost (R12).
     *
     * This re-reads the row holdsLiveResult just fetched and discarded. That
     * is a known, accepted cost: the predicate's single-boolean shape is what
     * lets /solution and the leaderboard share one gate, and widening it to
     * return the row would put a result row in the hands of a caller that only
     * ever asked a yes/no question (KTD2). Do not refactor it away.
     *
     * No extra identity check is needed for R18: only signed-in rows ever
     * store a route (score/routes.ts ResultItem.route), and the row is keyed
     * by the identity the two gates above just proved this caller to be. */
    const ownRoute = await loadOwnRoute(ctx, identityId, date);

    // Absence OMITS the key rather than sending null or []: a date whose
    // route was never recorded must look the same as one that has no route to
    // record, so the client cannot infer storage state from the envelope.
    return { status: 200, body: { date, directions, ...(ownRoute ? { ownRoute } : {}) } };
  });
}

/** Result-row fields this route reads (full shape in score/routes.ts ResultItem). */
interface OwnRouteRow {
  route?: Direction[];
  expiresAt?: number;
}

/** The identity's stored route for the date, or undefined. TTL-expired
 * anonymous rows yield undefined for the same reason they fail the gate
 * above — a lapsed anonymous identity loses the reveal with everything else. */
async function loadOwnRoute(
  ctx: Ctx,
  identityId: string,
  date: string,
): Promise<Direction[] | undefined> {
  const res = await ctx.ddb.send(
    new GetCommand({ TableName: ctx.config.tables.results, Key: { identityId, date } }),
  );
  const row = liveItem(res.Item as OwnRouteRow | undefined, ctx.now());
  // Same presence rule as GET /results' `hasRoute` (score/routes.ts): the two
  // must agree, or a client filters its scan on a flag the reveal contradicts.
  return Array.isArray(row?.route) ? row.route : undefined;
}
