/**
 * In-memory fake of the narrow counters-table surface the recalibration
 * job uses: GetCommand keyed by `counterId`. Tests seed per-date aggregate
 * items (the shape written by services/api's score route) directly.
 */
import { GetCommand } from '@aws-sdk/lib-dynamodb';

export interface AggregateItem {
  counterId: string;
  resultCount: number;
  deviationSum: number;
  anonCount: number;
  signedInCount: number;
  flaggedCount: number;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export class FakeCountersTable {
  /** Items by partition key (`counterId`). */
  readonly items = new Map<string, AggregateItem>();

  /** Seed the aggregate for one date (`agg#<YYYY-MM-DD>`). */
  setAggregate(date: string, agg: Omit<AggregateItem, 'counterId'>): void {
    this.items.set(`agg#${date}`, { counterId: `agg#${date}`, ...clone(agg) });
  }

  async send(command: unknown): Promise<unknown> {
    if (command instanceof GetCommand) {
      const pk = command.input.Key?.['counterId'];
      if (typeof pk !== 'string') throw new Error('Get without a string `counterId` key');
      const item = this.items.get(pk);
      return item === undefined ? {} : { Item: clone(item) };
    }
    throw new Error('FakeCountersTable received an unsupported command');
  }
}
