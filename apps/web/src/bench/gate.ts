/* U2: the admin bench's access gate.
 *
 * There is no edge-enforced auth in front of /test -- the only session-aware
 * compute on this origin is the API Lambda, and CloudFront serves the bench
 * straight from S3. So the gate is a check the page performs on itself: it
 * asks the API whether the current session belongs to an Owner, and renders
 * nothing until it hears yes.
 *
 * What that does and does not buy is worth stating plainly. Anyone who knows
 * the URL can still fetch these files; what they cannot do is get a usable
 * page. That is proportionate because nothing in the bench build is secret --
 * the boards are fixtures, no player data is present, and no real puzzle
 * solution ships. The gate protects an unreleased design, not data.
 *
 * Deny by default, always. Any status other than 200, and any failure to reach
 * the API at all, denies. An outage must not open the page.
 */
import { API_PREFIX } from '@mowkoban/api-contract';

/**
 * The endpoint the gate probes.
 *
 * Read from the shared contract rather than hardcoded: if the prefix ever
 * moves, a hardcoded copy here would keep asking the old path, get a 404, and
 * silently deny every Owner. Failing closed is right, but failing closed for a
 * reason nobody can see is not.
 */
export const OWNER_PROBE_PATH = `${API_PREFIX}/owner/stats`;

export type GateResult = 'admitted' | 'denied';

/**
 * How long to wait for the probe before denying.
 *
 * Deny-by-default covers every way the request can FAIL, but not the way it can
 * fail to finish. A connection that hangs never settles the promise, and both
 * bench entries await this before rendering anything -- so without a bound the
 * page stays blank indefinitely, showing not even the denied surface.
 */
const PROBE_TIMEOUT_MS = 8000;

/**
 * Whether the current session belongs to an Owner.
 *
 * `fetchImpl` is injectable for tests; production passes nothing and uses the
 * page's own `fetch`.
 */
export async function checkOwnerAccess(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = PROBE_TIMEOUT_MS,
): Promise<GateResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(OWNER_PROBE_PATH, {
      method: 'GET',
      /* An abort rejects the promise, so the existing catch already maps a
       * timeout to 'denied' -- no extra branch, and no way to fall through. */
      signal: controller.signal,
      /* Ask for JSON explicitly. The endpoint content-negotiates and returns a
       * rendered HTML stats page to anything sending `Accept: text/html`,
       * which a browser's default would. */
      headers: { accept: 'application/json' },
      /* The __Host- session cookie is the identity. It is same-origin only by
       * specification, which is exactly why the bench lives at a path on
       * mowkoban.com rather than on a subdomain. */
      credentials: 'same-origin',
    });
    return response.status === 200 ? 'admitted' : 'denied';
  } catch {
    /* Network failure, DNS, offline, a blocked request, or the timeout above.
     * None of these are evidence of ownership. */
    return 'denied';
  } finally {
    clearTimeout(timer);
  }
}
