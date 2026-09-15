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

/** What a stored row contributes to a board, and whether it was recorded late.
 *
 * Two fields rather than one nullable, because a null result cannot say WHY it
 * is null — unplayed and played-late look identical, and a board that renders
 * the first about someone who did the second states a falsehood. That was
 * invisible while boards only ever showed the current puzzle, where nothing can
 * be late yet; on an archive date it is the common case.
 *
 * `late` is a fact about the row, not about display. The two deliberately
 * disagree on a beta date, where a late row displays (the beta rule governs
 * counting, not lateness) and is still reported late. */
export interface BoardDisplay {
  result: BoardResult | null;
  late: boolean;
}

/** Pure half: does this row display on `date`'s board, and as what?
 *
 * Exported separately from the fetch so the agreement test can exercise the
 * rule across the whole late/beta/TTL cross-product without a DynamoDB stub. */
export function displayableResult(
  item: BoardResultRow | undefined,
  date: string,
  nowMs: number,
): BoardDisplay {
  const row = liveItem(item, nowMs);
  // Absent or TTL-expired: contributes nothing and asserts nothing. Reading
  // lateness off a row the TTL already removed would resurrect it as a
  // participation signal about someone whose data is meant to be gone.
  if (!row) return { result: null, late: false };
  const late = row.late === true;
  if (late && !isBetaDate(date)) return { result: null, late: true };
  return {
    result: { moves: row.moves, optimalMoves: row.optimalMoves, timeMs: row.timeMs },
    late,
  };
}

/** Read one identity's row and apply the display rule. */
export async function fetchBoardResult(
  ddb: DocClientLike,
  resultsTable: string,
  identityId: string,
  date: string,
  nowMs: number,
): Promise<BoardDisplay> {
  const res = await ddb.send(
    new GetCommand({
      TableName: resultsTable,
      Key: { identityId, date },
      /* The five fields BoardResultRow declares, and not the player's own
       * route — which a result row now also carries. This read is per
       * FRIEND, so an unprojected one multiplies a whole move sequence by
       * the size of the board every time a panel opens.
       *
       * None of these five is a DynamoDB reserved word, so none needs an
       * alias; `date` is the KEY here rather than a projected attribute, so
       * it never enters the expression. */
      ProjectionExpression: 'moves, optimalMoves, timeMs, late, expiresAt',
    }),
  );
  return displayableResult(res.Item as BoardResultRow | undefined, date, nowMs);
}
