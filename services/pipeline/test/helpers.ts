/** Shared pipeline test fixtures: fake-backed deps and item filters. */
import { type GenerateDeps } from '../src/generate.js';
import {
  isDayItem,
  isPoolItem,
  type DayItem,
  type GeneratedDayItem,
  type PoolItem,
} from '../src/layout.js';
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

/**
 * Every day item in the bank, typed as GENERATED.
 *
 * These fixtures are seeded by `runGenerate` + `runAssignCalendar`, so every
 * day they contain came from the pool and carries the pool record fields the
 * assertions read. Typing the filter as the generated variant keeps those
 * assertions readable; a suite that deliberately seeds an authored day uses
 * `allDayItems` and narrows for itself.
 */
export function dayItems(bank: FakeBankTable): GeneratedDayItem[] {
  return [...bank.items.values()].filter(isDayItem) as unknown as GeneratedDayItem[];
}

/** Every day item, either variant — for suites that seed a hand-placed board. */
export function allDayItems(bank: FakeBankTable): DayItem[] {
  return [...bank.items.values()].filter(isDayItem) as unknown as DayItem[];
}

export function poolItems(bank: FakeBankTable): PoolItem[] {
  return [...bank.items.values()].filter(isPoolItem) as unknown as PoolItem[];
}

/** Raw (uncloned) item — fixture mutations go straight into the fake. */
export function raw(bank: FakeBankTable, key: string): Record<string, unknown> {
  const item = bank.items.get(key);
  if (item === undefined) throw new Error(`Fixture expected item ${key}`);
  return item;
}
