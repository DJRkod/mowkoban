/* Network layer for the account view (U11/U12), mirroring the
 * archive/stats/attempt api.ts convention. All calls go under the
 * api-contract prefix with same-origin credentials. */
import type { ClaimResponse, MeResponse, UpdateNameResponse } from '@mowkoban/api-contract';
import { apiPrefix } from '../config';
import { storedAnonId, clearAnonId } from '../attempt/storage';

async function post<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${apiPrefix}${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`request failed: ${res.status}`);
  return (await res.json()) as T;
}

/** Session status. Throws on network failure (the view renders signed-out). */
export async function fetchMe(): Promise<MeResponse> {
  const res = await fetch(`${apiPrefix}/me`, { credentials: 'same-origin' });
  return (await res.json()) as MeResponse;
}

/** Sign in with a GIS credential; the server mints a fresh session cookie. */
export function signInWithGoogle(credential: string): Promise<unknown> {
  return post('/auth/google', { credential });
}

export function updateName(displayName: string): Promise<UpdateNameResponse> {
  return post<UpdateNameResponse>('/account/name', { displayName });
}

export function signOut(): Promise<unknown> {
  return post('/auth/logout');
}

export function deleteAccount(): Promise<unknown> {
  return post('/account/delete');
}

/**
 * U12 claim-on-sign-in: hand the stored anonId to the server so the visitor's
 * verified history follows them into the account, then forget the credential.
 * Failures keep the key so the next sign-in retries; sign-in itself never
 * fails because of the claim.
 *
 * Returns true when a claim actually landed (an anonId existed and the server
 * accepted it) — the view uses this for the Open Beta carried-over note (U4).
 */
export async function claimAnonHistory(): Promise<boolean> {
  const anonId = storedAnonId();
  if (!anonId) return false;
  try {
    const res = await post<ClaimResponse>('/claim', { anonId });
    clearAnonId();
    return res.claimed > 0;
  } catch {
    /* claim retried on a later sign-in */
    return false;
  }
}
