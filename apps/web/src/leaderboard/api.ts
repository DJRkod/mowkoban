/* Network layer for the friends view (U15), mirroring the
 * archive/stats/attempt api.ts convention. Failures throw FriendsApiError
 * carrying the shared ApiError envelope's code when one was parseable
 * (KTD16), so views can branch on error codes, never on status strings. */
import type {
  ApiError,
  ConfirmFriendResponse,
  LeaderboardResponse,
  InviteInfoResponse,
  InviteLinkResponse,
  MeResponse,
  RemoveFriendResponse,
} from '@mowkoban/api-contract';
import { apiPrefix } from '../config';

export class FriendsApiError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
  ) {
    super(String(status));
  }
}

async function failWith(res: Response): Promise<never> {
  let code: string | undefined;
  try {
    code = ((await res.json()) as ApiError).code;
  } catch {
    /* no parseable envelope */
  }
  throw new FriendsApiError(res.status, code);
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${apiPrefix}${path}`, {
    credentials: 'same-origin',
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) return failWith(res);
  return (await res.json()) as T;
}

async function postJson<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${apiPrefix}${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) return failWith(res);
  return (await res.json()) as T;
}

/** Whether a live session exists; any failure renders as signed-out.
 *
 * `signal` is optional and exists for callers that must bound the wait rather
 * than merely survive a failure. Swallowing failures answers every way this
 * call can FAIL but not the way it can fail to FINISH: a stalled connection
 * never rejects, so a caller that holds UI shut until this resolves would hold
 * it shut for the whole visit. An abort rejects the fetch, which the catch
 * below already maps to `false` — the same answer, on the same contract, with
 * no extra branch and no way to fall through. */
export async function fetchSignedIn(signal?: AbortSignal): Promise<boolean> {
  try {
    const me = await getJson<MeResponse>('/me', signal);
    return me.signedIn === true;
  } catch {
    return false;
  }
}

/** The player's current invite token (minted server-side if absent). */
export function fetchInviteLink(): Promise<InviteLinkResponse> {
  return postJson<InviteLinkResponse>('/friends/invite');
}

/** A fresh invite token; the previous link dies. */
export function regenerateInviteLink(): Promise<InviteLinkResponse> {
  return postJson<InviteLinkResponse>('/friends/invite/regenerate');
}

/** Pre-confirmation info for an invite token: the inviter's display name only. */
export function fetchInviteInfo(token: string): Promise<InviteInfoResponse> {
  return getJson<InviteInfoResponse>(`/friends/invite-info?token=${encodeURIComponent(token)}`);
}

/** The explicit confirm POST — the only call that creates the connection. */
export function confirmFriend(token: string): Promise<ConfirmFriendResponse> {
  return postJson<ConfirmFriendResponse>('/friends/confirm', { token });
}

export function removeFriend(friendId: string): Promise<RemoveFriendResponse> {
  return postJson<RemoveFriendResponse>('/friends/remove', { friendId });
}

/** The ranked leaderboard for a date: friends plus the viewer. */
export function fetchLeaderboard(date: string): Promise<LeaderboardResponse> {
  return getJson<LeaderboardResponse>(`/leaderboard?date=${date}`);
}
