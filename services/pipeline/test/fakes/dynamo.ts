/**
 * In-memory fake of the narrow DynamoDB DocumentClient surface the
 * pipeline uses: PutCommand, GetCommand, and TransactWriteCommand (Put +
 * Update actions), with real condition semantics for the expressions the
 * pipeline issues (AND-conjunctions of `attribute_not_exists(<attr>)` and
 * `<attr> = :value`; updates `SET #x = :y`, `REMOVE #x`).
 *
 * The store is keyed by the bank table's partition key `date` (PK-only
 * table, per infra/lib/data-stack.ts). Items are deep-copied on the way in
 * and out so tests can take byte-identical snapshots.
 */
import {
  GetCommand,
  PutCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';

type Item = Record<string, unknown>;

function clone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

function resolveName(name: string, names: Record<string, string> | undefined): string {
  if (name.startsWith('#')) {
    const resolved = names?.[name];
    if (resolved === undefined) throw new Error(`Unresolved expression attribute name ${name}`);
    return resolved;
  }
  return name;
}

/**
 * Evaluate the condition forms the pipeline uses: a conjunction (AND) of
 * `attribute_not_exists(<attr>)` and `<attr> = :value` clauses.
 */
function conditionHolds(
  expression: string | undefined,
  names: Record<string, string> | undefined,
  values: Record<string, unknown> | undefined,
  item: Item | undefined,
): boolean {
  if (expression === undefined) return true;
  return expression.split(/\sAND\s/i).every((clause) => {
    const trimmed = clause.trim();
    const absent = /^attribute_not_exists\(([^)]+)\)$/.exec(trimmed);
    if (absent) {
      const attr = resolveName(absent[1]!.trim(), names);
      return item === undefined || !(attr in item);
    }
    const equals = /^(\S+)\s*=\s*(:\S+)$/.exec(trimmed);
    if (equals) {
      const attr = resolveName(equals[1]!, names);
      if (values === undefined || !(equals[2]! in values)) {
        throw new Error(`Unresolved expression attribute value ${equals[2]}`);
      }
      return item !== undefined && JSON.stringify(item[attr]) === JSON.stringify(values[equals[2]!]);
    }
    throw new Error(`Fake does not understand ConditionExpression: ${expression}`);
  });
}

function conditionalCheckFailed(): Error {
  const err = new Error('The conditional request failed');
  err.name = 'ConditionalCheckFailedException';
  return err;
}

interface PutInput {
  TableName?: string;
  Item?: Item;
  ConditionExpression?: string;
  ExpressionAttributeNames?: Record<string, string>;
  ExpressionAttributeValues?: Record<string, unknown>;
}

interface UpdateInput {
  TableName?: string;
  Key?: Item;
  UpdateExpression?: string;
  ConditionExpression?: string;
  ExpressionAttributeNames?: Record<string, string>;
  ExpressionAttributeValues?: Record<string, unknown>;
}

export class FakeBankTable {
  /** Items by partition key (`date`). */
  readonly items = new Map<string, Item>();
  /** Completed (fully applied) TransactWriteCommand count. */
  transactCount = 0;
  /** When >= 0, the fake throws before applying transaction N (0-based). */
  failBeforeTransact = -1;

  /** Byte-identical snapshot of the whole table. */
  snapshot(): string {
    return JSON.stringify([...this.items.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  }

  get(key: string): Item | undefined {
    return clone(this.items.get(key));
  }

  private applyPut(input: PutInput): void {
    const item = input.Item;
    if (!item || typeof item['date'] !== 'string') throw new Error('Put without a string `date`');
    const pk = item['date'];
    if (
      !conditionHolds(
        input.ConditionExpression,
        input.ExpressionAttributeNames,
        input.ExpressionAttributeValues,
        this.items.get(pk),
      )
    ) {
      throw conditionalCheckFailed();
    }
    this.items.set(pk, clone(item));
  }

  private checkPut(input: PutInput): boolean {
    const item = input.Item;
    if (!item || typeof item['date'] !== 'string') throw new Error('Put without a string `date`');
    return conditionHolds(
      input.ConditionExpression,
      input.ExpressionAttributeNames,
      input.ExpressionAttributeValues,
      this.items.get(item['date']),
    );
  }

  private checkUpdate(input: UpdateInput): boolean {
    const pk = input.Key?.['date'];
    if (typeof pk !== 'string') throw new Error('Update without a string `date` key');
    return conditionHolds(
      input.ConditionExpression,
      input.ExpressionAttributeNames,
      input.ExpressionAttributeValues,
      this.items.get(pk),
    );
  }

  private applyUpdate(input: UpdateInput): void {
    const pk = input.Key!['date'] as string;
    const existing = this.items.get(pk) ?? { date: pk };
    const expression = (input.UpdateExpression ?? '').trim();
    const next = clone(existing);
    const remove = /^REMOVE\s+(\S+)$/.exec(expression);
    if (remove) {
      delete next[resolveName(remove[1]!, input.ExpressionAttributeNames)];
      this.items.set(pk, next);
      return;
    }
    const match = /^SET\s+(\S+)\s*=\s*(:\S+)$/.exec(expression);
    if (!match) throw new Error(`Fake does not understand UpdateExpression: ${input.UpdateExpression}`);
    const attr = resolveName(match[1]!, input.ExpressionAttributeNames);
    const value = input.ExpressionAttributeValues?.[match[2]!];
    if (value === undefined) throw new Error(`Unresolved expression attribute value ${match[2]}`);
    next[attr] = clone(value);
    this.items.set(pk, next);
  }

  async send(command: unknown): Promise<unknown> {
    if (command instanceof GetCommand) {
      const pk = command.input.Key?.['date'];
      if (typeof pk !== 'string') throw new Error('Get without a string `date` key');
      const item = this.items.get(pk);
      return item === undefined ? {} : { Item: clone(item) };
    }
    if (command instanceof PutCommand) {
      this.applyPut(command.input as PutInput);
      return {};
    }
    /* A standalone conditional Update — the shape publish's `publishedAt`
     * stamp uses. Modelled with the same condition-then-apply split the
     * transaction path uses, and raising the same ConditionalCheckFailed
     * name the real client does, so a caller's failure handling is
     * exercised rather than assumed. */
    if (command instanceof UpdateCommand) {
      const input = command.input as UpdateInput;
      if (!this.checkUpdate(input)) {
        const err = new Error('The conditional request failed');
        err.name = 'ConditionalCheckFailedException';
        throw err;
      }
      this.applyUpdate(input);
      return {};
    }
    if (command instanceof TransactWriteCommand) {
      if (this.failBeforeTransact >= 0 && this.transactCount >= this.failBeforeTransact) {
        throw new Error('Injected crash before transaction');
      }
      const actions = command.input.TransactItems ?? [];
      // All conditions are evaluated first; the whole transaction applies
      // or none of it does (real TransactWriteItems semantics).
      const reasons = actions.map((action) => {
        if (action.Put) return this.checkPut(action.Put as PutInput) ? 'None' : 'ConditionalCheckFailed';
        if (action.Update)
          return this.checkUpdate(action.Update as UpdateInput) ? 'None' : 'ConditionalCheckFailed';
        throw new Error('Fake supports only Put and Update transact actions');
      });
      if (reasons.some((r) => r !== 'None')) {
        const err = new Error(
          `Transaction cancelled, please refer cancellation reasons for specific reasons [${reasons.join(', ')}]`,
        );
        err.name = 'TransactionCanceledException';
        (err as Error & { CancellationReasons?: { Code: string }[] }).CancellationReasons =
          reasons.map((Code) => ({ Code }));
        throw err;
      }
      for (const action of actions) {
        if (action.Put) this.applyPut(action.Put as PutInput);
        else if (action.Update) this.applyUpdate(action.Update as UpdateInput);
      }
      this.transactCount++;
      return {};
    }
    throw new Error('FakeBankTable received an unsupported command');
  }
}
