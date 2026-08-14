/* Claim-on-sign-in (U12) — the anonId as a one-time credential (KTD10, R10).
 *
 *   POST /claim { anonId } -> { claimed: N }   (session required; Origin-checked)
 *
 * A visitor's verified server-held history follows them into their account
 * without trusting the client: nothing is uploaded — the server re-keys the
 * rows it already verified as referee.
 *
 * Anon-identity claim marker (the small anon-identity item, in the results
 * table so no new table is needed):
 *
 *   { identityId: <anonId>, date: 'meta',
 *     claimedBy: <userId>, claimedAt: <epoch s>, expiresAt: <epoch s> }
 *
 * `date: 'meta'` can never collide with a result row (every real row's sort
 * key is a validated YYYY-MM-DD). The marker is written FIRST, atomically,
 * with `if_not_exists(claimedBy, :me)` — exactly one account can ever become
 * the owner, and a repeat claim by the same owner proceeds idempotently.
 *
 * Contract with U10's submit path (to be honored there later): before
 * recording an anonymous result, a submit may Get {identityId: anonId,
 * date: 'meta'}; a live marker with `claimedBy` means the credential is
 * consumed — the submission should be redirected to the owning account or
 * rejected, never recorded under the dead anonId.
 *
 * Transfer (resumable and idempotent from any prefix):
 *   per live (non-expired) result date, ascending:
 *     1. conditional Put under the account (attribute_not_exists — fills only
 *        empty dates; on collision the account's row stands, AE2 rule),
 *        WITHOUT the TTL attribute (claimed rows live forever);
 *     2. only after the Put outcome is known (success OR collision), Delete
 *        the anonymous row.
 *   The same pair moves live attempt rows (today's in-progress attempt), which
 *   KEEP their expiresAt — attempt rows always expire by U10's design.
 *
 * No enumeration oracle: unknown, malformed, expired, and claimed-by-another
 * anonIds all return the identical { claimed: 0 } success response, the same
 * shape a valid-but-empty claim produces. No marker row is created for
 * anonIds that hold nothing (nothing to protect, nothing to leak or fill).
 */
import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { ClaimRequest, ClaimResponse } from '@mowkoban/api-contract';
import { ApiFailure, type BaseDeps, type RequestContext, type Router } from '../lib/http';
import { hashId } from '../lib/log';
import { getSession, type DocClientLike } from '../auth/sessions';
import { ANON_TTL_SECONDS } from '../score/routes';
import { liveItem } from '../score/ttl';

export interface ClaimDeps extends BaseDeps {
  ddb: DocClientLike;
  /** Injectable clock (epoch ms). */
  now: () => number;
}

type Ctx = RequestContext & ClaimDeps;

/** Sort-key of the anon-identity marker item in the results table. */
export const CLAIM_MARKER_DATE = 'meta';

const ANON_ID = /^[0-9a-f]{32}$/;

interface ClaimMarker {
  identityId: string;
  date: typeof CLAIM_MARKER_DATE;
  claimedBy: string;
  claimedAt: number; // epoch seconds
  expiresAt: number; // epoch seconds (the marker may lapse with the identity)
}

interface KeyedRow {
  identityId: string;
  date: string;
  expiresAt?: number;
  [attr: string]: unknown;
}

const EMPTY: ClaimResponse = { claimed: 0 };

function isConditionFailure(err: unknown): boolean {
  return (err as Error).name === 'ConditionalCheckFailedException';
}

/** Live rows of an identity in a results-shaped table, marker excluded, dates ascending. */
async function liveRows(ctx: Ctx, table: string, identityId: string): Promise<KeyedRow[]> {
  const res = await ctx.ddb.send(
    new QueryCommand({
      TableName: table,
      KeyConditionExpression: 'identityId = :id',
      ExpressionAttributeValues: { ':id': identityId },
    }),
  );
  const items = (res.Items ?? []) as KeyedRow[];
  return items
    .filter((row) => row.date !== CLAIM_MARKER_DATE && liveItem(row, ctx.now()) !== undefined)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * Atomically becomes (or confirms being) the identity's owner. Exactly one
 * account ever wins the `if_not_exists` write; everyone else sees the winner.
 */
async function markClaimed(ctx: Ctx, anonId: string, userId: string): Promise<string> {
  const nowSec = Math.floor(ctx.now() / 1000);
  const res = await ctx.ddb.send(
    new UpdateCommand({
      TableName: ctx.config.tables.results,
      Key: { identityId: anonId, date: CLAIM_MARKER_DATE },
      UpdateExpression:
        'SET claimedBy = if_not_exists(claimedBy, :me), ' +
        'claimedAt = if_not_exists(claimedAt, :now), ' +
        'expiresAt = if_not_exists(expiresAt, :exp)',
      ExpressionAttributeValues: {
        ':me': userId,
        ':now': nowSec,
        ':exp': nowSec + ANON_TTL_SECONDS,
      },
      ReturnValues: 'ALL_NEW',
    }),
  );
  return (res.Attributes as ClaimMarker).claimedBy;
}

/**
 * The resumable per-row pair: conditional Put under the account, then — only
 * once the Put outcome is known (success OR collision) — Delete the anonymous
 * row. Returns true when the account row was created by this call.
 */
async function transferRow(
  ctx: Ctx,
  table: string,
  row: KeyedRow,
  userId: string,
  dropTtl: boolean,
): Promise<boolean> {
  const { identityId: anonId, ...rest } = row;
  if (dropTtl) delete rest.expiresAt; // claimed rows live forever (KTD10)
  let created = true;
  try {
    await ctx.ddb.send(
      new PutCommand({
        TableName: table,
        Item: { identityId: userId, ...rest },
        ConditionExpression: 'attribute_not_exists(identityId)',
      }),
    );
  } catch (err) {
    if (!isConditionFailure(err)) throw err;
    created = false; // collision: the account's row stands (AE2 rule)
  }
  await ctx.ddb.send(
    new DeleteCommand({ TableName: table, Key: { identityId: anonId, date: row.date } }),
  );
  return created;
}

export function registerClaimRoutes(router: Router<ClaimDeps>): void {
  router.register('POST', '/claim', async (ctx: Ctx) => {
    const session = await getSession(ctx.ddb, ctx.config, ctx.cookies, ctx.now());
    if (!session) throw new ApiFailure(401, 'UNAUTHENTICATED', 'sign-in required', false);
    const userId = session.userId;

    // Everything below returns the uniform success shape — a malformed,
    // unknown, expired, or foreign anonId is indistinguishable from a
    // valid-but-empty claim (no enumeration oracle).
    const body = (ctx.body ?? {}) as Partial<ClaimRequest>;
    const anonId = body.anonId;
    if (typeof anonId !== 'string' || !ANON_ID.test(anonId)) {
      return { status: 200, body: EMPTY };
    }

    // What does this identity hold? (Also reveals an existing marker.)
    const resultsTable = ctx.config.tables.results;
    const results = await liveRows(ctx, resultsTable, anonId);
    const markerRes = await ctx.ddb.send(
      new GetCommand({
        TableName: resultsTable,
        Key: { identityId: anonId, date: CLAIM_MARKER_DATE },
      }),
    );
    const marker = liveItem(markerRes.Item as ClaimMarker | undefined, ctx.now());
    if (marker && marker.claimedBy !== userId) {
      return { status: 200, body: EMPTY }; // consumed by another account
    }
    if (!marker && results.length === 0) {
      return { status: 200, body: EMPTY }; // unknown or fully expired: write nothing
    }

    // FIRST consume the credential (one-time, KTD10): atomic owner election.
    const owner = await markClaimed(ctx, anonId, userId);
    if (owner !== userId) {
      return { status: 200, body: EMPTY }; // lost the race to another account
    }

    // Per-date transfer, resumable from any prefix.
    let claimed = 0;
    for (const row of results) {
      if (await transferRow(ctx, resultsTable, row, userId, true)) claimed += 1;
    }

    // In-progress attempt rows (today's, typically) move too; they keep their
    // TTL because attempt rows always expire by design.
    const attemptsTable = ctx.config.tables.attempts;
    for (const row of await liveRows(ctx, attemptsTable, anonId)) {
      await transferRow(ctx, attemptsTable, row, userId, false);
    }

    ctx.log.info('claimed', { identityHash: hashId(anonId), userHash: hashId(userId), claimed });
    const response: ClaimResponse = { claimed };
    return { status: 200, body: response };
  });
}
