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
//   - WINDOW: any date the requester holds a result for, current or archived.
//     The back-catalogue worry that once justified a current-puzzle-only
//     window is met by the GATE below instead: a newly added friend still sees
//     nothing for a date they did not play themselves, so reaching someone's
//     history means holding a result for each of those dates. Be precise about
//     what that costs: it is real for a person playing by hand, and slight for
//     a script — puzzle files are public, POST /score/submit accepts any legal
//     replay for any past date, and no per-account throttle guards it. The
//     bound is "already a confirmed friend", not "cannot be automated".
//     What a past date shows is the standings as they were contested — late
//     results contribute no board fields (score/boardResult), and every archive
//     submission records late, so a catch-up run cannot join a ranking it was
//     not part of. That freeze carries ONE exception from the rule itself: on
//     an Open Beta date a late row displays, and therefore ranks. No surface
//     offers a board for a beta date, which is how the exception is contained
//     rather than a case where the rule bends.
//   - GATE: board fields are withheld from a requester holding no recorded
//     result for the date (score/holdsLiveResult, shared with GET /solution).
//     `displayName`, `you`, and `friendId` survive it — none is board-derived,
//     the roster stays readable so the pre-result state can name who is
//     playing, and it stays ACTIONABLE: the remove control keys on `friendId`,
//     so withholding it would strip every Remove button before the viewer has
//     played. `late` does NOT survive it: it reports something about a
//     specific date's play, so a gated response reports `late: false`
//     throughout rather than telling a requester who has not played which of
//     their friends did.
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
   * null = no board data for this date, for THREE reasons: the player has not
   * played, the response is gated (`viewerPlayed === false`), or they played
   * late on a date that excludes late results. Check `viewerPlayed` before
   * claiming anyone has not played, and `late` before claiming it too — on an
   * archive date the third reason is the common one.
   *
   * `late === true` does NOT imply this is null. On an Open Beta date a late
   * row displays in full (score/boardResult: beta results are visible
   * everywhere and excluded only from counting), so both arrive together and a
   * client must render both rather than treating the marker as an alternative
   * to the score.
   */
  result: LeaderboardResult | null;
  /**
   * Whether this player's result for the date was recorded after the date
   * stopped being the current puzzle. A late result contributes no board
   * fields, so without this the client cannot tell "played late" from "never
   * played" and would render the second about someone who did the first.
   *
   * Always false on a gated response (see GATE above) and always false on the
   * current puzzle, where nothing can be late yet.
   *
   * Clients model it as `boolean | undefined`. That mirrors the SHAPE of
   * `viewerPlayed` below but not its reasoning — read that field's note, which
   * disclaims the old-API case for itself. Here the old-API case is real: an
   * API predating this field serves this route, so absence means UNKNOWN and
   * must not be rendered as "not late".
   */
  late: boolean;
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
