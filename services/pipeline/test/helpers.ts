/** Shared pipeline test fixtures: fake-backed deps and item filters. */
import { type GenerateDeps } from '../src/generate.js';
import { isDayItem, type DayItem } from '../src/layout.js';
import { FakeBankTable } from './fakes/dynamo.js';
import { FakePuzzleBucket } from './fakes/s3.js';

export const TABLE = 'mowkoban-bank';
export const BUCKET = 'mowkoban-puzzles';

export function makeDeps(overrides: Partial<GenerateDeps> = {}) {
  const bank = new FakeBankTable();
  const s3 = new FakePuzzleBucket();
  const logs: string[] = [];
  const deps = {
    bank,
    tableName: TABLE,
    s3,
    bucketName: BUCKET,
    log: (line: string) => logs.push(line),
    ...overrides,
  };
  return { deps, bank, s3, logs };
}

export function dayItems(bank: FakeBankTable): DayItem[] {
  return [...bank.items.values()].filter(isDayItem) as unknown as DayItem[];
}
