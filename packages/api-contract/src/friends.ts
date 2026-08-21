// Friends contract (U15 / R14).
//
// Endpoints (all under API_PREFIX, all session-required):
//   POST /friends/invite             -> InviteLinkResponse (current token, minted if absent)
//   POST /friends/invite/regenerate  -> InviteLinkResponse (new token; the old one is dead)
//   GET  /friends/invite-info?token= -> InviteInfoResponse (inviter display name ONLY)
//   POST /friends/confirm            ConfirmFriendRequest -> ConfirmFriendResponse
//   POST /friends/remove             RemoveFriendRequest  -> RemoveFriendResponse
//   GET  /friends/today?date=        -> FriendsTodayResponse
//
// Posture notes (KTD5 / R31):
//   - The mutual edge is only ever created by the authenticated confirm POST;
//     loading an invite link (GET invite-info) never creates anything.
//   - Unknown, expired, regenerated, and malformed tokens all yield one uniform
//     not-found response — the lookup is no oracle for token validity.
//   - The pre-confirmation info is the inviter's display name and nothing else.
//   - The today list carries official (late:false), window-valid results only;
//     an unplayed friend is `result: null` with zero board information.
//   - PER-IDENTITY GATE: board fields are withheld from a requester who holds
//     no recorded result for the date — the same gate GET /solution applies,
//     shared via score/holdsLiveResult. Without it the list published the
//     day's optimal count to players who had not played yet. `displayName`,
//     `friendId`, and `streak` survive the gate; they say nothing about the
//     requested date's board.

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

/** A friend's official result for the requested date (never a late/archive row). */
export interface FriendTodayResult {
  moves: number;
  optimalMoves: number;
  timeMs: number;
}

export interface FriendTodayEntry {
  /** Opaque id for the remove action. */
  friendId: string;
  displayName: string;
  /** Derived per the one streak definition (stats contract). */
  streak: number;
  /**
   * null = no board data for this date, for EITHER of two reasons: the friend
   * has not played, OR the response is gated because the requester has not
   * (`viewerPlayed === false`). Check `viewerPlayed` before rendering an
   * unplayed marker — asserting "this friend hasn't played" in the gated case
   * is a false claim about a friend who has. Deliberately zero board
   * information in both cases.
   */
  result: FriendTodayResult | null;
}

/** Response for GET /friends/today?date=YYYY-MM-DD. */
export interface FriendsTodayResponse {
  date: string;
  /**
   * Whether the requesting identity holds a live result for `date`.
   *
   * Reports only the viewer's own state and is computed independently of the
   * current-puzzle window, so it stays meaningful on every branch: a viewer
   * who HAS played an out-of-window date gets `true` even though every
   * `result` is null. The client needs this to tell "your friends haven't
   * played" apart from "you haven't played" — `result: null` alone cannot,
   * and the two want different copy.
   *
   * Added 2026-08-20. An API build predating the gate omits it entirely, so a
   * client MUST treat absence as unknown: render neither the gated notice nor
   * any board field. Never coerce absence to `false` (it would tell a player
   * who just finished that they have not played) and never to `true` (it would
   * render board fields the server never gated).
   */
  viewerPlayed: boolean;
  friends: FriendTodayEntry[];
}
