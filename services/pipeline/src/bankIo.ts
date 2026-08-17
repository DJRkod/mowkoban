/** Thin, typed reads/writes over the bank table's narrow client surface. */
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';

import { send, type PipelineDeps } from './deps.js';
import { POOL_INDEX_KEY, type DayItem, type PoolIndexItem, type PoolItem } from './layout.js';

export async function getItem<T>(deps: PipelineDeps, key: string): Promise<T | undefined> {
  const out = await send<{ Item?: T }>(
    deps.bank,
    new GetCommand({ TableName: deps.tableName, Key: { date: key } }),
  );
  return out.Item;
}

export const getPoolItem = (deps: PipelineDeps, key: string) => getItem<PoolItem>(deps, key);
export const getDayItem = (deps: PipelineDeps, date: string) => getItem<DayItem>(deps, date);

export async function getPoolIndex(deps: PipelineDeps): Promise<PoolIndexItem> {
  const item = await getItem<PoolIndexItem>(deps, POOL_INDEX_KEY);
  return (
    item ?? {
      date: POOL_INDEX_KEY,
      kind: 'pool-index',
      buckets: Object.fromEntries(Array.from({ length: 11 }, (_, b) => [String(b), []])),
    }
  );
}

/** Unconditional put (pool items and the pool index are single-writer). */
export async function putItem(deps: PipelineDeps, item: Record<string, unknown>): Promise<void> {
  await send(deps.bank, new PutCommand({ TableName: deps.tableName, Item: item }));
}

/** True when `err` is a DynamoDB conditional-check / cancelled-transaction failure. */
export function isConditionFailure(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name;
  return name === 'ConditionalCheckFailedException' || name === 'TransactionCanceledException';
}
