// Leaderboard contract (R1-R10). Supersedes the friends daily list.
//
//   GET /leaderboard?date=YYYY-MM-DD -> LeaderboardResponse  (session required)
//
// The same people the friends list showed, ranked best to worst for the
// current puzzle, with the viewer among them rather than outside looking in.
// The social graph is unchanged: invite links, the two-sided confirm, and
// unfriending all still live under /friends.
//
// Posture:
//   - SCOPE: the viewer's confirmed friends plus the viewer. Not global —
//     `results` has no date index, and display names are visible only after a
//     two-sided confirm.
//   - WINDOW: the current puzzle only. Extending to archive dates would let a
//     newly added friend browse a player's whole back catalogue.
//   - GATE: board fields are withheld from a requester holding no recorded
//     result for the date (score/holdsLiveResult, shared with GET /solution).
//     `displayName` and `you` survive it; the roster stays readable so the
//     pre-result state can name who is playing.
//   - ORDER: the server sorts. Ordering is what a leaderboard IS, and deriving
//     it per-client invites two clients to disagree — especially on the tie
//     rule, which is arbitrary and therefore easy to implement differently
//     twice.
//   - NO STREAKS: a leaderboard ranks one day's play; a streak is a different
//     claim competing for the same attention.

/** A player's result for the ranked date. Absent when gated or unplayed. */
export interface LeaderboardResult {
  moves: number;
  optimalMoves: number;
  timeMs: number;
}

export interface LeaderboardEntry {
  displayName: string;
  /** True on exactly one entry: the requesting identity's own row. */
  you: boolean;
  /**
   * Opaque id for the remove action. ABSENT on the viewer's own row — there is
   * no removing yourself from your own leaderboard, so "can this row be
   * removed?" is answered by the type rather than by an `you` comparison a
   * caller might forget.
   *
   * Note this is NOT the sort key. The server orders on an internal id that is
   * never serialized, precisely so the viewer's key-less row still has a
   * well-defined position.
   */
  friendId?: string;
  /**
   * null = no board data for this date, for EITHER reason: the player has not
   * played, OR the response is gated (`viewerPlayed === false`). Check
   * `viewerPlayed` before claiming anyone has not played.
   */
  result: LeaderboardResult | null;
}

/** Response for GET /leaderboard?date=YYYY-MM-DD. */
export interface LeaderboardResponse {
  date: string;
  /**
   * Whether the requesting identity holds a live result for `date`. Reports
   * only the viewer's own state and is computed independently of the
   * current-puzzle window, so a viewer who HAS played an out-of-window date
   * reads `true` even though every `result` is null.
   *
   * An API build predating this gate omits it. Clients MUST treat absence as
   * unknown — render neither a gated notice nor any board field — never coerce
   * it to `false` (which would tell a player who just finished that they have
   * not played) or to `true` (which would render fields the server never
   * gated).
   */
  viewerPlayed: boolean;
  /**
   * ALREADY ORDERED by the server: moves ascending, then elapsed time
   * ascending, then a stable internal tiebreak. Players with no result sort
   * last. Clients render in the order received and do not re-sort.
   *
   * Always contains at least the viewer's own row on a successful response, so
   * an empty array means the request failed — it does NOT mean "no friends".
   */
  entries: LeaderboardEntry[];
}
