/* Account deletion: a fixed-order, idempotent fan-out (R31).
 *
 * Order matters — the user row is the completion marker and goes LAST, so the
 * operation is re-invocable after any partial failure until that row is gone:
 *   1. every session (byUserId GSI) — revoke access first
 *   2. results + attempts (query by identityId = userId)
 *   3. friend edges (both directions) + invite tokens
 *   4. the user row
 *
 * Friends-table shapes swept (defined here; U15 must write rows in pairs):
 *   edge:         { userId: A, friendId: B } and { userId: B, friendId: A }
 *   invite token: { userId: A, friendId: 'invite#<tok>' }
 *                 and lookup row { userId: 'invite#<tok>', friendId: A }
 * Every delete is unconditional (deleting an absent row is a no-op), so any
 * prefix of the fan-out can be re-run safely.
 */
import { DeleteCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { ApiConfig } from '../lib/config';
import { hashId, type Logger } from '../lib/log';
import type { DocClientLike } from './sessions';

async function queryAll(
  ddb: DocClientLike,
  table: string,
  keyName: string,
  keyValue: string,
  indexName?: string,
): Promise<Record<string, unknown>[]> {
  const res = await ddb.send(
    new QueryCommand({
      TableName: table,
      ...(indexName ? { IndexName: indexName } : {}),
      KeyConditionExpression: '#k = :v',
      ExpressionAttributeNames: { '#k': keyName },
      ExpressionAttributeValues: { ':v': keyValue },
    }),
  );
  return (res.Items as Record<string, unknown>[] | undefined) ?? [];
}

export async function deleteAccountData(
  ddb: DocClientLike,
  config: ApiConfig,
  userId: string,
  log: Logger,
): Promise<void> {
  const userHash = hashId(userId);
  const del = (table: string, key: Record<string, unknown>) =>
    ddb.send(new DeleteCommand({ TableName: table, Key: key }));

  // Stages run strictly in order; the independent row deletes WITHIN a stage
  // run concurrently (all idempotent, so a partial stage reruns safely).

  // Stage 1: revoke every session for the account.
  const sessions = await queryAll(ddb, config.tables.sessions, 'userId', userId, 'byUserId');
  await Promise.all(sessions.map((s) => del(config.tables.sessions, { sessionId: s.sessionId })));
  log.info('account_delete_stage', { stage: 'sessions', userHash, count: sessions.length });

  // Stage 2: results, then attempts (identityId = userId for signed-in rows).
  const sweepHistory = async (stage: string) => {
    for (const table of [config.tables.results, config.tables.attempts]) {
      const rows = await queryAll(ddb, table, 'identityId', userId);
      await Promise.all(rows.map((r) => del(table, { identityId: r.identityId, date: r.date })));
      log.info('account_delete_stage', { stage, table, userHash, count: rows.length });
    }
  };
  await sweepHistory('history');

  // Stage 3: both directions of every friend edge, plus invite-token rows.
  // The reverse row is the mirrored edge for a friend, the lookup row for an
  // invite token (same key shape either way).
  const edges = await queryAll(ddb, config.tables.friends, 'userId', userId);
  await Promise.all(
    edges.flatMap((e) => {
      const friendId = String(e.friendId);
      return [
        del(config.tables.friends, { userId, friendId }),
        del(config.tables.friends, { userId: friendId, friendId: userId }),
      ];
    }),
  );
  log.info('account_delete_stage', { stage: 'friends', userHash, count: edges.length });

  // Stage 4: the user row — the completion marker — last.
  await del(config.tables.users, { userId });
  log.info('account_delete_stage', { stage: 'user', userHash });

  // Snapshot race: a submit that landed after the stage-2 sweep read its
  // snapshot would leave a TTL-less result row that resurrects after deletion.
  // Re-run the sweep once now that the user row is gone (deletes are
  // idempotent, so this is safe on every rerun).
  await sweepHistory('history-resweep');
}
