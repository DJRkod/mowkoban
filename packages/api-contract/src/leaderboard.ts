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
//     `displayName`, `you`, and `friendId` survive it — none is board-derived,
//     the roster stays readable so the pre-result state can name who is
//     playing, and it stays ACTIONABLE: the remove control keys on `friendId`,
//     so withholding it would strip every Remove button before the viewer has
//     played.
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

/* NOT a discriminated union on `you`, though the invariant would justify one:
 * `you: true` implies no `friendId` and `you: false` implies one, and a union
 * would make that hold by construction instead of by convention.
 *
 * It stays a single interface because the sole consumer is a Solid component,
 * where `props.entry` is a reactive getter. Narrowing through a getter does not
 * reliably survive into JSX children, so the union's guarantee would be spent
 * on non-null assertions at the exact call sites it was meant to protect —
 * trading a documented invariant for `!` operators. Revisit if a non-reactive
 * consumer appears. */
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
   * Always present on a 200 from THIS route. The retired FriendsTodayResponse
   * carried an identical field whose docs treated absence as "an API build
   * predating the gate omits it"; that reasoning never transferred here,
   * because no deployed API has ever served /leaderboard without it — an API
   * old enough to lack the gate 404s this path entirely.
   *
   * Clients still model it as `boolean | undefined`, for a different and local
   * reason: before the response lands, and after one fails, the client holds no
   * answer. Absence there means UNKNOWN and must render neither a gated notice
   * (which would tell a player who just finished that they have not played) nor
   * any board field (which would show fields no server gated). Absence is not
   * permission, and it is not evidence either.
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
