/* The one "what does this identity show on a board for this date" rule.
 *
 * Sibling to holdsLiveResult, and here for the same reason. That function
 * exists because a per-identity gate written twice drifted, and the drift was
 * the leak. Introducing GET /leaderboard alongside the then-live GET /friends/today
 * immediately reproduced the same shape one level down: both routes computed
 * `showResults = isCurrentPuzzle(date) && holdsLiveResult(viewer)`, then both
 * applied `row && (!row.late || isBetaDate(date))` to turn a stored row into a
 * board result. Two copies of the display rule, on two live routes, with
 * nothing asserting they agree — which is exactly the configuration the 001
 * fix was written to eliminate.
 *
 * So the rule lives here once and both routes call it. The compatibility
 * window (KTD8/KTD9) is what makes this matter: the two routes are live
 * SIMULTANEOUSLY, so a divergence would not be a stale path, it would be two
 * clients being told different things about the same day.
 *
 * The beta rule: official (late:false) rows display; during the Open Beta the
 * day's rows display too. Beta results are visible EVERYWHERE — they are only
 * excluded from counting toward streaks and history.
 */
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { isBetaDate } from '@mowkoban/api-contract';
import type { DocClientLike } from '../auth/sessions';
import { liveItem } from './ttl';

/** A stored result row, as far as the board rule is concerned. */
export interface BoardResultRow {
  moves: number;
  optimalMoves: number;
  timeMs: number;
  late?: boolean;
  expiresAt?: number;
}

/** The board fields a row contributes, or null when it contributes none. */
export interface BoardResult {
  moves: number;
  optimalMoves: number;
  timeMs: number;
}

/** Pure half: does this row display on `date`'s board, and as what?
 *
 * Exported separately from the fetch so the agreement test can exercise the
 * rule across the whole late/beta/TTL cross-product without a DynamoDB stub. */
export function displayableResult(
  item: BoardResultRow | undefined,
  date: string,
  nowMs: number,
): BoardResult | null {
  const row = liveItem(item, nowMs);
  if (!row) return null;
  if (row.late && !isBetaDate(date)) return null;
  return { moves: row.moves, optimalMoves: row.optimalMoves, timeMs: row.timeMs };
}

/** Read one identity's row and apply the display rule. */
export async function fetchBoardResult(
  ddb: DocClientLike,
  resultsTable: string,
  identityId: string,
  date: string,
  nowMs: number,
): Promise<BoardResult | null> {
  const res = await ddb.send(
    new GetCommand({ TableName: resultsTable, Key: { identityId, date } }),
  );
  return displayableResult(res.Item as BoardResultRow | undefined, date, nowMs);
}
