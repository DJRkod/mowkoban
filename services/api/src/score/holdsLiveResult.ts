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
  /* Projected: this answers a BOOLEAN, and a result row now carries the move
   * sequence that produced it. Unprojected, both callers -- GET /solution's
   * reveal gate and the friends list, the latter once per friend per board
   * open -- dragged a whole route across the wire to decide yes or no.
   *
   * `createdAt` is in the projection and `expiresAt` is the only field read.
   * That pairing is deliberate, and the reason is a documented DynamoDB
   * subtlety worth stating rather than rediscovering:
   *
   *   - GetItem omits `Item` entirely when the KEY matches nothing.
   *   - When the key matches but none of the projected attributes exist on the
   *     row, `Item` IS returned, empty. ("If any of the requested attributes
   *     are not found, they do not appear in the result" -- GetItem API
   *     reference.) Absence of `Item` therefore still means absence of ROW.
   *
   * So `expiresAt` alone would in fact be correct, because this gate reads the
   * presence of `Item`, not its contents -- and `expiresAt` is written only on
   * anonymous rows, so every account row would come back empty-but-present.
   * It is not used alone anyway: at least one AWS SDK conflates the two cases
   * (aws/aws-sdk-net#159, "GetItem can't distinguish no row vs empty
   * projection"), and this gate is the one that decides whether a player's own
   * solution is disclosed. Naming a field every row always carries costs one
   * token and makes the reply non-empty under every SDK's reading, so the
   * question cannot arise here at all. */
  const res = await ddb.send(
    new GetCommand({
      TableName: resultsTable,
      Key: { identityId, date },
      ProjectionExpression: 'createdAt, expiresAt',
    }),
  );
  return liveItem(res.Item as { expiresAt?: number } | undefined, nowMs) !== undefined;
}
