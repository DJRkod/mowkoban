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
  /* DELIBERATELY UNPROJECTED, and the reason is partly an open question.
   *
   * This reads a whole result row -- which now carries the player's own route
   * -- to answer one boolean, on a gate both GET /solution and the friends
   * list hit. Its siblings were all given projections. This one was not.
   *
   * The only field it reads is `expiresAt`, and score/routes.ts writes that
   * ONLY on anonymous rows. So `ProjectionExpression: 'expiresAt'` would match
   * zero attributes on exactly the account rows that must pass the gate, and
   * what DynamoDB does then -- return an empty `Item`, or omit `Item`
   * altogether -- decides whether this function keeps working or starts
   * answering "no result" for every signed-in player. Reviewers split on it
   * and NOBODY HAS VERIFIED IT against a real table; do not treat either
   * answer as settled on the strength of this comment.
   *
   * That uncertainty is avoidable rather than blocking: a projection that also
   * names an always-present attribute -- 'createdAt, expiresAt', since
   * createdAt is written unconditionally -- can never match zero attributes,
   * so it is correct under both readings. It is not applied here only because
   * the payload win on a single-item Get is small next to the cost of being
   * wrong about a disclosure gate, and nothing yet proves it safe: the test
   * fake now THROWS on the zero-match case (test/fakes/ddb.ts) rather than
   * guessing, so a future projection this narrow fails loudly in tests instead
   * of passing on an assumption. Settle the semantics first, then project. */
  const res = await ddb.send(
    new GetCommand({ TableName: resultsTable, Key: { identityId, date } }),
  );
  return liveItem(res.Item as { expiresAt?: number } | undefined, nowMs) !== undefined;
}
