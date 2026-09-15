/* Own-route recovery, client half (U5 of plan 2026-09-08-001).
 *
 * Routes were device-local before they followed accounts, so the routes a
 * player already has are stranded on the browser that played them. While the
 * shared window is open, a signed-in device offers the server every local route
 * it holds for one of the identity's own results that carries no server route
 * yet; after the window closes, nothing here does anything at all (R17).
 *
 * Shaped like `analytics.ts`'s reportBoot: ONE exported side-effecting function
 * that returns immediately, never throws, and never resolves into anything the
 * view renders. The player did not ask for this and is never shown it (R9), so
 * every failure — a dead network, a hostile localStorage, a `/results` that
 * throws by design — has exactly one correct handling: stop, silently.
 *
 * The order of the guards is the requirement, not an optimisation:
 *
 *   1. the window, ABOVE any storage read. R17 is about not touching the
 *      device, not merely not sending; a closed window costs one comparison.
 *   2. signed in, because an anonymous player's routes stay on their device
 *      (KTD5) and the endpoint requires a session anyway (KTD9).
 *   3. the local scan, which ends the whole path when this device holds none.
 *   4. `judgedThisSession`, for the one futile case the list below cannot see:
 *      a right-length route the referee refuses. Above the list because the
 *      list costs a paginated round trip and this costs a lookup. In memory,
 *      so nothing is stored here either, and cleared at every identity
 *      boundary — see `clearJudgedRoutes`.
 *   5. the results list, which ends it when every local route is either
 *      already held server-side or attached to no result the identity holds —
 *      that is R22, the per-device step-down, and it needs no stored state
 *      because the answer is recomputed from data the view fetched anyway.
 */
import { MAX_ROUTE_UPLOAD_ENTRIES, isRouteRecoveryOpen } from '@mowkoban/api-contract';
import type { ResultListEntry } from '@mowkoban/api-contract';
import { fetchResults } from '../archive/api';
import { uploadOwnRoutes } from './api';
import { currentPuzzleDate } from './date';
import { scanOwnRoutes } from './storage';

/**
 * Dates this page has already offered and had judged, so they are not offered
 * again while it stays open.
 *
 * The results list closes R22 for two of the three ways an offer can be
 * futile — a date the identity holds no result for, and a route whose length
 * disagrees with the recorded move count — because both are answerable from
 * data the view already fetched. It cannot close the third: a right-length
 * route the referee refuses for an illegal replay or a differing wasted count.
 * `hasRoute` never flips for such a date, so the filter below kept passing it
 * and every Archive and Leaderboard mount re-sent it, for the window's entire
 * run. That is the burden recovery was supposed to deactivate into.
 *
 * IN MEMORY, deliberately. The plan settled against per-device stored
 * completion state (it would need invalidating on claim, and can go stale);
 * this is neither stored nor persisted — it dies with the page, so a genuine
 * retry costs one reload and nothing accumulates on the device.
 *
 * Filled only after the server has ANSWERED. A throw means no judgment was
 * ever made — a dead network, a 500 — and those dates must stay offerable, or
 * one bad request would strand them for the rest of the session.
 */
const judgedThisSession = new Set<string>();

/**
 * Forget every judged date. Call this at an IDENTITY BOUNDARY — sign-in,
 * sign-out, account deletion — and in tests between cases.
 *
 * Not a test hook. The set is keyed by date alone, because the offer filter
 * only ever asks "has this date been judged", and dates are device-wide:
 * `scanOwnRoutes` enumerates the same `mowkoban:route:` keys whoever is signed
 * in. So without this, one account's judged dates silently suppress the next
 * account's offers for the rest of the page's life — sign-out calls `refresh`,
 * not a reload, so the module never re-initialises.
 *
 * The test suites call it for the narrower reason `resetOverlaysForTest` does
 * (board/overlays.ts): a test FILE would otherwise share one set across all of
 * its cases. Same function, because a production clear and a test clear that
 * can drift apart is two bugs waiting rather than one.
 */
export function clearJudgedRoutes(): void {
  judgedThisSession.clear();
}

export interface RouteRecoveryOptions {
  /** Whether a session exists. Every caller has already resolved this
   * through `fetchSignedIn` -- the Archive list, the Archive day view and the
   * Leaderboard -- so recovery adds no round trip of its own. */
  signedIn: boolean;
  /**
   * The identity's results, when the caller already holds them — the Archive
   * fetches this list to render at all (KTD5). Omitted, recovery fetches it
   * itself; the Leaderboard has no other use for it.
   */
  results?: ResultListEntry[];
}

/**
 * Offer the server the local routes it lacks. Fire-and-forget.
 *
 * Returns void the instant the guards are decided: everything after them runs
 * detached, so nothing the view displays can wait on the upload and nothing in
 * the upload can throw into the view.
 */
export function recoverOwnRoutes(options: RouteRecoveryOptions): void {
  // Guard 1 and 2, above every read. Deliberately outside the async body so a
  // closed window or a signed-out viewer costs no task and touches no storage.
  if (!isRouteRecoveryOpen(currentPuzzleDate())) return;
  if (!options.signedIn) return;

  void (async () => {
    try {
      /* The judged filter runs HERE, above the results fetch, not inside the
       * offer filter below. `fetchResults` is a full paginated read of the
       * identity's history, and the Leaderboard passes no list of its own — so
       * asking it first meant a round trip on every mount even when this page
       * had already had every date it holds judged. The cheapest guard goes
       * first, exactly as the window check sits above the storage read. */
      const local = scanOwnRoutes().filter((route) => !judgedThisSession.has(route.date));
      if (local.length === 0) return;

      /* `fetchResults` THROWS by design (archive/api.ts) so the Archive can
         render an honest error. Here it must not surface at all — hence the
         whole path, presence read included, inside this one catch. The
         Leaderboard's own mount handler would not cover it. */
      const results = options.results ?? (await fetchResults());
      /* Keyed by date rather than reduced to a set of "already held", because
         two different questions are being asked of this list and only one of
         them is `hasRoute`. */
      const byDate = new Map(results.map((entry) => [entry.date, entry]));

      /* An INTERSECTION with the listed dates, not a difference against the
         ones carrying a route.
         A route can only ever attach to a date whose result row exists, and
         this list is exactly those dates, so a local route for an unlisted
         date is guaranteed waste — and worse than waste: it would never be
         accepted, so the difference would never empty, so R22's step-down
         would never fire and this device would re-offer it on every Archive
         and Leaderboard mount for the window's full run. Recovery is supposed
         to deactivate silently, not to become the burden it was avoiding.

         Within the listed dates, an ABSENT `hasRoute` still means no server
         route and is offered. Treating absence as held would strand exactly
         the routes recovery exists for, on any client built against an older
         API than the one it is talking to.

         The length term closes the same non-termination one step further in.
         The server replays every offer and refuses one whose move count
         disagrees with the count it recorded (R6), so such a route never
         attaches, `hasRoute` never flips, and the offer never empties — the
         listed-and-rejected case the paragraph above does not reach, and the
         one a shared browser produces (storage.ts). It is the same guard
         `AttemptFlow` applies before DRAWING a route (R13), asked here before
         sending one, and it needs no stored device state: the answer is
         recomputed from `moves`, which the list already carries.

         It is only the cheap half of the referee. An offer of the right length
         can still be refused for an illegal replay or a differing wasted
         count, and that offer will still repeat for the window's run — ruling
         it out needs the level and a replay, which is a round trip and a
         board this path has no other reason to load. */
      const offer = local
        .filter((route) => {
          const entry = byDate.get(route.date);
          return entry !== undefined && !entry.hasRoute && route.directions.length === entry.moves;
        })
        .slice(0, MAX_ROUTE_UPLOAD_ENTRIES);

      // R22: nothing left to offer, so no request — not an empty one.
      if (offer.length === 0) return;

      /* ONLY when the server answered. `uploadOwnRoutes` swallows its errors —
       * correctly, nothing on screen depends on this — so the boolean is the
       * only thing separating "refused" from "never arrived". Marking on the
       * call instead of on the answer would let one dead network strand a
       * recoverable route for the rest of the session: a silent permanent loss
       * traded against a merely repeated request, which is the wrong way round.
       *
       * Judged, whatever the VERDICT was, because the response is a bare count
       * that will not say which dates it refused. An accepted date drops out
       * on its own next time — `hasRoute` flips — so what this actually
       * retires is the refused one, which nothing else in the filter can see.
       *
       * It also unsticks the truncation: a device holding more than the cap
       * now works through the rest on later mounts instead of re-sending the
       * same newest slice into the same refusal. */
      if (await uploadOwnRoutes({ routes: offer })) {
        for (const route of offer) judgedThisSession.add(route.date);
      }
    } catch {
      /* recovery is invisible: a failed one is retried on the next mount */
    }
  })();
}
