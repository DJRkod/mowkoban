/* The one per-identity result gate (KTD2).
 *
 * "Does this identity hold a recorded, non-expired result for this date?" is
 * asked by two surfaces — GET /solution before revealing a stored route, and
 * the daily friends list before revealing anyone's board fields. It used to be
 * written out inline in one of them and absent from the other, which is how
 * the friends list came to publish `optimalMoves` to players who had not
 * played (see docs/plans/2026-08-20-001-fix-friends-list-reveals-optimal-plan.md).
 *
 * It lives here as ONE function rather than two matching code shapes on
 * purpose. Two copies of a rule are two things that can drift, and a drift
 * between exactly these two callers is the bug this plan exists to close —
 * writing it twice would reproduce that risk inside the fix.
 *
 * Beta rows satisfy the gate: a beta result is a recorded result, and the
 * hidden-optimal rule is about whether you have played, not whether the play
 * counted. TTL-expired anonymous rows do not (liveItem), so a lapsed
 * anonymous identity loses the reveal exactly as it loses everything else.
 */
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import type { DocClientLike } from '../auth/sessions';
import { liveItem } from './ttl';

export async function holdsLiveResult(
  ddb: DocClientLike,
  resultsTable: string,
  identityId: string,
  date: string,
  nowMs: number,
): Promise<boolean> {
  const res = await ddb.send(
    new GetCommand({ TableName: resultsTable, Key: { identityId, date } }),
  );
  return liveItem(res.Item as { expiresAt?: number } | undefined, nowMs) !== undefined;
}
