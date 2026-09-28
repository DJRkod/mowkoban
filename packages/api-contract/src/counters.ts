// U17 first-party analytics (KTD11): anonymous demand-signal counters and the
// owner-only stats endpoint.

/**
 * POST /api/v1/beacon — fire-and-forget demand signals:
 *   'share-tap' — a landing that arrived via a share link's ?s=share marker.
 *   'visit'     — every app boot; the SERVER decides whether it is a day-2
 *                 return (first-ever result was yesterday, once per identity
 *                 per day). The client never sends a day-2 kind itself.
 *   'archive-standings-open' — a viewer disclosed a past day's standings from
 *                 an Archive row (U9). The archived leaderboard was built on
 *                 one player's "would be nice" and nothing observed, so this
 *                 is the only evidence a later decision — keep it, put a rank
 *                 on the row itself, retire it — will have to read.
 *
 * Every kind names what the client DID, never what it concluded; the server
 * alone turns events into meaning.
 */
export type BeaconKind = 'share-tap' | 'visit' | 'archive-standings-open';

export interface BeaconRequest {
  kind: BeaconKind;
}

export interface BeaconResponse {
  ok: true;
}

/** Days of history GET /api/v1/owner/stats returns (today inclusive). */
export const OWNER_STATS_WINDOW_DAYS = 30;

export interface OwnerStatsDay {
  date: string; // YYYY-MM-DD (UTC)
  shareTaps: number;
  day2Returns: number;
  /** Archive rows whose standings panel was opened (U9). Opens, not viewers:
   * one reader expanding six rows is six, which is the number that says
   * whether the panel is used at all. */
  archiveStandingsOpens: number;
  /** Recorded results for the date (the per-date aggregate's resultCount). */
  plays: number;
  /** Of `plays`, how many were recorded to signed-in accounts. */
  signedInPlays: number;
  /** Mean (moves - optimalMoves) across the date's plays; absent when 0 plays. */
  avgOverOptimal?: number;
  /**
   * Plays that finished in FEWER moves than the date's stored optimum, which
   * means that stored number is wrong and everyone who played the date after
   * the first such run was scored against it.
   *
   * Required and 0 when there are none, matching `archiveStandingsOpens`
   * rather than `avgOverOptimal`: a count has a correct value at zero, so a
   * missing item must be readable as "none" instead of as "unknown". Any
   * non-zero value here is a defect to act on, not a statistic to watch.
   */
  belowOptimalRuns: number;
}

/** GET /api/v1/owner/stats — session-required, allowlisted owner sub only. */
export interface OwnerStatsResponse {
  /** Oldest first, exactly OWNER_STATS_WINDOW_DAYS entries ending today. */
  days: OwnerStatsDay[];
  /** Solver-flagged results (U10 `flagged`) recorded in the same window. */
  flaggedResults: number;
}
