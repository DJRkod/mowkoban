/* Application assembly: router + registered feature routes.
 *
 * U10/U12/U15 add their `registerXxxRoutes(router)` calls here (extending
 * AppDeps if they need more dependencies) — everything else in lib/http.ts
 * stays untouched.
 */
import { createRouter, type ApiEventV2, type ApiResponseV2 } from './lib/http';
import { registerAuthRoutes, type AuthDeps } from './auth/routes';

/** Union of every feature's dependencies (only auth so far). */
export type AppDeps = AuthDeps;

export type App = (event: ApiEventV2) => Promise<ApiResponseV2>;

export function createApp(deps: AppDeps): App {
  const router = createRouter<AppDeps>();
  registerAuthRoutes(router);
  return (event) => router.handle(event, deps);
}
