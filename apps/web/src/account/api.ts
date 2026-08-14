/* Network layer for the account view (U11/U12), mirroring the
 * archive/stats/attempt api.ts convention. All calls go under the
 * api-contract prefix with same-origin credentials. */
import type { MeResponse, UpdateNameResponse } from '@mowkoban/api-contract';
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
 */
export async function claimAnonHistory(): Promise<void> {
  const anonId = storedAnonId();
  if (!anonId) return;
  try {
    await post('/claim', { anonId });
    clearAnonId();
  } catch {
    /* claim retried on a later sign-in */
  }
}
