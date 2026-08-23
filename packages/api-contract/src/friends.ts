// Friends contract (U15 / R14).
//
// Endpoints (all under API_PREFIX, all session-required):
//   POST /friends/invite             -> InviteLinkResponse (current token, minted if absent)
//   POST /friends/invite/regenerate  -> InviteLinkResponse (new token; the old one is dead)
//   GET  /friends/invite-info?token= -> InviteInfoResponse (inviter display name ONLY)
//   POST /friends/confirm            ConfirmFriendRequest -> ConfirmFriendResponse
//   POST /friends/remove             RemoveFriendRequest  -> RemoveFriendResponse
//
// The daily list moved to GET /leaderboard (see leaderboard.ts). The superseded
// GET /friends/today and its FriendTodayEntry / FriendTodayResult /
// FriendsTodayResponse types were retired once the leaderboard client was live
// (plan 2026-08-20-002 U4). This file is the friend GRAPH now — invite, confirm,
// remove — and nothing about a given day's play.
//
// Posture notes (KTD5 / R31):
//   - The mutual edge is only ever created by the authenticated confirm POST;
//     loading an invite link (GET invite-info) never creates anything.
//   - Unknown, expired, regenerated, and malformed tokens all yield one uniform
//     not-found response — the lookup is no oracle for token validity.
//   - The pre-confirmation info is the inviter's display name and nothing else.
//   - The PER-IDENTITY GATE that withholds board fields from a requester who
//     holds no recorded result for the date lives with the daily list it
//     guards; see leaderboard.ts.

/** Invite tokens are 128-bit lowercase hex (32 chars). */
export const INVITE_TOKEN_PATTERN = /^[0-9a-f]{32}$/;

/** Response for POST /friends/invite and POST /friends/invite/regenerate. */
export interface InviteLinkResponse {
  token: string;
}

/** Response for GET /friends/invite-info — the inviter's display name ONLY. */
export interface InviteInfoResponse {
  displayName: string;
}

/** Request body for POST /friends/confirm. */
export interface ConfirmFriendRequest {
  token: string;
}

/** Response for POST /friends/confirm. */
export interface ConfirmFriendResponse {
  friend: {
    /** Opaque id for the remove action. */
    friendId: string;
    displayName: string;
  };
}

/** Request body for POST /friends/remove. */
export interface RemoveFriendRequest {
  friendId: string;
}

/** Response for POST /friends/remove (idempotent: always removed). */
export interface RemoveFriendResponse {
  removed: boolean;
}
