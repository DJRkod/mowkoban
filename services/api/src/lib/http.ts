/* Tiny internal router for API Gateway HTTP API v2 events.
 *
 * Route registration is the extension point for later units:
 *
 *   const router = createRouter<AppDeps>();
 *   registerAuthRoutes(router);      // U11 (this unit)
 *   registerScoreRoutes(router);     // U10 registers here
 *   registerClaimRoutes(router);     // U12
 *   registerFriendRoutes(router);    // U15
 *   const app = (event) => router.handle(event, deps);
 *
 * Cross-cutting behavior applied to every request:
 *   - `x-origin-verify` shared-secret check when configured (edge-only access)
 *   - CSRF: every non-GET route requires an Origin in config.siteOrigins (KTD5/KTD11)
 *   - JSON body parsing; the ApiError envelope for every failure
 *   - `Cache-Control: no-store` on every response
 */
import { API_PREFIX, type ApiError } from '@mowkoban/api-contract';
import type { ApiConfig } from './config';
import type { Logger } from './log';

/** Minimal API Gateway HTTP API v2 event shape (what we actually read). */
export interface ApiEventV2 {
  requestContext: { http: { method: string; path: string } };
  headers?: Record<string, string | undefined>;
  queryStringParameters?: Record<string, string | undefined>;
  cookies?: string[];
  body?: string;
  isBase64Encoded?: boolean;
}

export interface ApiResponseV2 {
  statusCode: number;
  headers: Record<string, string>;
  cookies?: string[];
  body: string;
}

/** Per-request data handed to every handler, merged with the app's deps. */
export interface RequestContext {
  method: string;
  /** Path relative to API_PREFIX, e.g. `/auth/google`. */
  path: string;
  headers: Record<string, string>;
  /** Parsed request cookies (name -> value). */
  cookies: Record<string, string>;
  /** Query-string parameters (name -> value; absent params omitted). */
  query: Record<string, string>;
  /** Parsed JSON body (undefined when absent). */
  body: unknown;
}

export interface RouteResult {
  status: number;
  body?: unknown;
  /** Set-Cookie strings (API Gateway v2 response `cookies`). */
  cookies?: string[];
  /**
   * Non-JSON response: `body` must already be a string and is sent verbatim
   * with this content-type (e.g. `text/html; charset=utf-8` for the owner
   * stats page). Absent means the default JSON serialization.
   */
  contentType?: string;
}

/** Deps every app must provide; feature deps extend this. */
export interface BaseDeps {
  config: ApiConfig;
  log: Logger;
}

export type RouteHandler<TDeps extends BaseDeps> = (
  ctx: RequestContext & TDeps,
) => Promise<RouteResult>;

export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

export function errorResult(status: number, code: string, message: string, retryable: boolean): RouteResult {
  const body: ApiError = { code, message, retryable };
  return { status, body };
}

/** True when `err` is a DynamoDB conditional-write failure. */
export function isConditionalCheckFailed(err: unknown): boolean {
  return (err as Error).name === 'ConditionalCheckFailedException';
}

/** The calling client's IP for rate-limit keying.
 *
 * x-forwarded-for is APPENDED to by each trusted hop, so any leading entries
 * are client-supplied and freely spoofable — keying on the FIRST entry would
 * let one machine mint unlimited identities. Behind CloudFront + API Gateway
 * the trustworthy viewer address is the one CloudFront observed and appended:
 * with the API Gateway hop's own entry after it, that is the second-from-last
 * entry; with a single entry (direct/test traffic) it is the entry itself. */
export function clientIp(ctx: { headers: Record<string, string> }): string {
  const parts = (ctx.headers['x-forwarded-for'] ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p !== '');
  if (parts.length === 0) return 'unknown';
  return parts.length >= 2 ? parts[parts.length - 2]! : parts[0]!;
}

export interface Router<TDeps extends BaseDeps> {
  register(method: string, path: string, handler: RouteHandler<TDeps>): void;
  handle(event: ApiEventV2, deps: TDeps): Promise<ApiResponseV2>;
  /**
   * Every registered route as `"<METHOD> <path>"`, registration order.
   *
   * Exists so the hidden-optimal invariant (test/hidden-optimal.test.ts) can
   * derive its corpus from the router rather than a hand-written list: a route
   * added later fails that suite until it is classified as swept or exempt.
   * A hand-maintained list would silently exempt whatever nobody remembered.
   */
  routeKeys(): string[];
}

function parseCookies(cookies: string[] | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of cookies ?? []) {
    const eq = pair.indexOf('=');
    if (eq > 0) out[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
  }
  return out;
}

function lowerHeaders(headers: Record<string, string | undefined> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers ?? {})) {
    if (v !== undefined) out[k.toLowerCase()] = v;
  }
  return out;
}

/** Query params with undefined values dropped (names kept as-is). */
function parseQuery(
  params: Record<string, string | undefined> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function toResponse(result: RouteResult): ApiResponseV2 {
  return {
    statusCode: result.status,
    headers: {
      'content-type': result.contentType ?? 'application/json',
      'cache-control': 'no-store',
    },
    ...(result.cookies && result.cookies.length > 0 ? { cookies: result.cookies } : {}),
    body:
      result.body === undefined
        ? ''
        : result.contentType
          ? String(result.body)
          : JSON.stringify(result.body),
  };
}

export function createRouter<TDeps extends BaseDeps>(): Router<TDeps> {
  const routes = new Map<string, RouteHandler<TDeps>>();

  return {
    register(method, path, handler) {
      const key = `${method.toUpperCase()} ${path}`;
      if (routes.has(key)) throw new Error(`duplicate route: ${key}`);
      routes.set(key, handler);
    },

    routeKeys() {
      return [...routes.keys()];
    },

    async handle(event, deps) {
      const { config, log } = deps;
      const method = event.requestContext.http.method.toUpperCase();
      const fullPath = event.requestContext.http.path;
      const headers = lowerHeaders(event.headers);
      const route = fullPath.startsWith(API_PREFIX) ? fullPath.slice(API_PREFIX.length) : undefined;

      const finish = (result: RouteResult): ApiResponseV2 => {
        log.info('request', { method, route: route ?? fullPath, status: result.status });
        return toResponse(result);
      };

      // Edge-only access: reject anything not passed through the CDN.
      if (config.originVerifySecret !== undefined && headers['x-origin-verify'] !== config.originVerifySecret) {
        return finish(errorResult(403, 'FORBIDDEN', 'forbidden', false));
      }

      if (route === undefined) {
        return finish(errorResult(404, 'NOT_FOUND', 'unknown path', false));
      }

      // CSRF posture (KTD5/KTD11): all state-changing routes are POST-only and
      // must present an Origin that is a member of the site-origin allowlist.
      // An absent Origin header never matches (undefined is in no allowlist).
      const origin = headers['origin'];
      if (method !== 'GET' && method !== 'HEAD' && (origin === undefined || !config.siteOrigins.includes(origin))) {
        return finish(errorResult(403, 'ORIGIN_FORBIDDEN', 'cross-origin request rejected', false));
      }

      const handler = routes.get(`${method} ${route}`);
      if (!handler) {
        return finish(errorResult(404, 'NOT_FOUND', 'no such endpoint', false));
      }

      let body: unknown;
      if (event.body !== undefined && event.body !== '') {
        try {
          const raw = event.isBase64Encoded ? atob(event.body) : event.body;
          body = JSON.parse(raw);
        } catch {
          return finish(errorResult(400, 'BAD_REQUEST', 'request body is not valid JSON', false));
        }
      }

      try {
        const result = await handler({
          ...deps,
          method,
          path: route,
          headers,
          cookies: parseCookies(event.cookies),
          query: parseQuery(event.queryStringParameters),
          body,
        });
        return finish(result);
      } catch (err) {
        if (err instanceof ApiFailure) {
          return finish(errorResult(err.status, err.code, err.message, err.retryable));
        }
        log.error('unhandled', {
          method,
          route,
          error: err instanceof Error ? err.message : String(err),
        });
        return finish(errorResult(500, 'INTERNAL', 'internal error', true));
      }
    },
  };
}
