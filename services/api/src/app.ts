/* Application assembly: router + registered feature routes.
 *
 * U10/U12/U15 add their `registerXxxRoutes(router)` calls here (extending
 * AppDeps if they need more dependencies) — everything else in lib/http.ts
 * stays untouched.
 */
import { createRouter, type ApiEventV2, type ApiResponseV2 } from './lib/http';
import { registerAuthRoutes, type AuthDeps } from './auth/routes';
import { registerClaimRoutes, type ClaimDeps } from './claim/routes';
import { registerCounterRoutes, type CounterDeps } from './counters/routes';
import { registerFriendRoutes, type FriendsDeps } from './friends/routes';
import { registerScoreRoutes, type ScoreDeps } from './score/routes';
import { registerSolutionRoutes, type SolutionDeps } from './solution/routes';
import { registerStatsRoutes, type StatsDeps } from './stats/routes';

/** Union of every feature's dependencies (auth + score + claim + stats + counters + friends + solution). */
export type AppDeps = AuthDeps & ScoreDeps & ClaimDeps & StatsDeps & CounterDeps & FriendsDeps & SolutionDeps;


export type App = (event: ApiEventV2) => Promise<ApiResponseV2>;

export function createApp(deps: AppDeps): App {
  const router = createRouter<AppDeps>();
  registerAuthRoutes(router);
  registerScoreRoutes(router);
  registerClaimRoutes(router);
  registerStatsRoutes(router);
  registerCounterRoutes(router);
  registerFriendRoutes(router);
  registerSolutionRoutes(router);
  return (event) => router.handle(event, deps);
}
