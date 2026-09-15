/* U13 streak derivation — THE one way streaks are computed everywhere
 * (score submit response, GET /result, GET /streak, GET /stats, and later
 * U15's friends list).
 *
 * Definition: streak N means N consecutive PUZZLE DATES with an official
 * (late:false, non-beta — see isOfficial) result, ending at the identity's
 * most recent official date.
 * Dates are date-only UTC strings (YYYY-MM-DD) — the server never learns a
 * timezone — so a streak is alive whether or not today is played yet (AE3's
 * 23:50/00:10 pair is simply two consecutive calendar dates), and a late
 * archive result on a missed date neither heals nor extends anything (AE6).
 *
 * Cost: the results table is Queried for the identity in DESCENDING date
 * order (ScanIndexForward:false) in pages of STREAK_PAGE_SIZE, and the walk
 * stops at the first gap — O(streak length), never a full history read. No
 * streak value is persisted anywhere as truth (a claim rerun, TTL expiry, or
 * account merge can never leave a stale counter behind).
 */
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { isBetaDate } from '@mowkoban/api-contract';
import type { DocClientLike } from '../auth/sessions';
import { liveItem } from '../score/ttl';
import { isPuzzleDate } from '../score/window';

/**
 * Whether a result row is OFFICIAL — i.e. counts toward streaks and stats
 * (go-live plan KTD2). Late results and Open Beta dates are recorded and
 * displayed, but never counted. This is THE one predicate both exclusion
 * sites share (streak derivation here, history aggregation in stats/routes).
 */
export function isOfficial(row: { date: string; late: boolean }): boolean {
  return !row.late && !isBetaDate(row.date);
}

/** Items fetched per page while walking backwards (bounds one round trip). */
export const STREAK_PAGE_SIZE = 32;

/** The fields of a result row the derivation reads. */
interface StreakRow {
  date: string;
  late: boolean;
  expiresAt?: number;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** The calendar date one day before `date`, pure date-string arithmetic in UTC. */
export function previousDate(date: string): string {
  const t = Date.parse(`${date}T00:00:00Z`) - MS_PER_DAY;
  return new Date(t).toISOString().slice(0, 10);
}

/**
 * Derive the identity's current streak. With `asOfDate`, results after that
 * date are ignored and the streak ends at the newest official date <= it.
 *
 * Expired anonymous rows (best-effort DynamoDB TTL) read as absent, so a
 * mid-claim or post-claim state derives exactly the streak of its final rows.
 */
export async function deriveStreak(
  ddb: DocClientLike,
  resultsTable: string,
  identityId: string,
  nowMs: number,
  asOfDate?: string,
): Promise<number> {
  let streak = 0;
  /** The date that would continue the streak; undefined until anchored. */
  let expected: string | undefined;
  let startKey: Record<string, unknown> | undefined;

  do {
    const res = await ddb.send(
      new QueryCommand({
        TableName: resultsTable,
        KeyConditionExpression: 'identityId = :id',
        ExpressionAttributeValues: { ':id': identityId },
        /* Ask for only the three fields StreakRow declares. A result row also
         * carries the player's own route, and this walk runs on the recap's
         * critical path -- the submit response, GET /result, /streak and
         * /stats all derive a streak -- so pulling whole rows would drag a
         * move sequence across the wire per row for three fields.
         *
         * This bounds payload, deserialization and latency, NOT read capacity:
         * DynamoDB evaluates and bills the full item either way.
         *
         * `date` is a reserved word, so it travels aliased. A bare token here
         * throws ValidationException on every one of those paths. */
        ProjectionExpression: '#date, late, expiresAt',
        ExpressionAttributeNames: { '#date': 'date' },
        ScanIndexForward: false, // newest date first
        Limit: STREAK_PAGE_SIZE,
        ...(startKey !== undefined ? { ExclusiveStartKey: startKey } : {}),
      }),
    );
    for (const raw of (res.Items ?? []) as StreakRow[]) {
      const item = liveItem(raw, nowMs);
      if (!item) continue; // past-TTL anonymous row: absent
      if (!isPuzzleDate(item.date)) continue; // claim marker row: not a result
      if (asOfDate !== undefined && item.date > asOfDate) continue;
      if (expected === undefined) {
        // Anchoring: the newest OFFICIAL result starts the streak; newer late
        // or beta results are skipped — they never move the anchor (AE6).
        if (!isOfficial(item)) continue;
        streak = 1;
        expected = previousDate(item.date);
      } else if (item.date === expected) {
        // A non-official result here means the date has no official result:
        // gap. (A beta date here also ENDS the walk without breaking anything
        // already counted — every date before it is beta too, so nothing older
        // could ever extend the streak.)
        if (!isOfficial(item)) return streak;
        streak += 1;
        expected = previousDate(expected);
      } else {
        // Dates are unique and descending, so item.date < expected: a missed
        // date — the streak ends here and no older page is ever fetched.
        return streak;
      }
    }
    startKey = res.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (startKey !== undefined);

  return streak;
}
