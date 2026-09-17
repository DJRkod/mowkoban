/**
 * Bank table item layout (U5). Consumed by U10 (score API reads a date's
 * record) and U16 (recalibration re-sorts unpublished future dates).
 *
 * The bank table (infra/lib/data-stack.ts) has a single string partition
 * key named `date` and no sort key, so every item kind lives in one
 * keyspace, distinguished by its PK shape:
 *
 * - Pool item — an unassigned banked puzzle:
 *     PK `date` = `pool#<bucket>#<signature>` (bucket 0–10, size - 6:
 *     6x6 -> 0 ... 16x16 -> 10;
 *     signature = 64-char SHA-256 hex from `levelSignature`).
 *     Attributes: kind `'pool'`, `signature`, `bucket`, `seed`, `level`
 *     (full Level: size, grid, start, fences), `solution`
 *     ({ cells: [{row, col}...], directions: ['U'|'D'|'L'|'R'...] }),
 *     `moves`, `optimalMoves`, `metrics` (DifficultyMetrics), `score`,
 *     `weightsVersion`, `createdAt` (ISO instant). Once assigned to a
 *     date, `scheduled` = that `YYYY-MM-DD` (set inside the assignment
 *     transaction, condition `attribute_not_exists(scheduled)` — the flag
 *     that makes a puzzle unassignable twice).
 *
 * - Pool index — the directory of pool signatures per bucket (the table
 *   is never scanned): PK `date` = `pool-index`; attributes kind
 *   `'pool-index'`, `buckets`: { '0'..'10': signature[] }. Maintained by
 *   `generate`; entries are never removed (assignment is tracked by the
 *   pool item's `scheduled` flag, not by index membership).
 *
 * - Day item — the puzzle assigned to a calendar date:
 *     PK `date` = `YYYY-MM-DD`, kind `'day'`, plus `assignedAt`. Written
 *     by the assignment transaction with condition
 *     `attribute_not_exists(date)` — an existing date is never
 *     overwritten. `publish` stamps `publishedAt` (ISO instant) with
 *     condition `attribute_not_exists(publishedAt)`.
 *
 *     A day item comes in two shapes, distinguished by `provenance`:
 *     a GENERATED day (marker absent) carries the full pool record
 *     fields, because the pool put it there; an AUTHORED day (marker
 *     `'authored'`) carries only the board and its solution, because a
 *     hand-drawn board has no seed, no generator signature and no
 *     calibrated difficulty. Reading a pool-only field therefore needs a
 *     narrowing first, which is what stops a maintenance command reaching
 *     a board it did not place.
 *
 *     `kind` STAYS `'day'` on both. It is not the discriminator, because
 *     `services/api` declares its own structural day-item shape and gates
 *     on `kind === 'day'` (score/routes.ts, solution/routes.ts) without
 *     depending on this package — a new `kind` value would make an
 *     authored day unscoreable and its route unrevealable, invisibly to
 *     `pnpm typecheck`.
 */
import type { Direction } from '@mowkoban/game-core/engine';
import type { Cell, Level } from '@mowkoban/game-core/engine';
import type { DifficultyMetrics, SizeBucket } from '@mowkoban/game-core/difficulty';

/** The board and the route that solves it — what a day item carries no
 * matter what put it on the calendar. */
export interface BoardFields {
  level: Level;
  solution: { cells: Cell[]; directions: Direction[] };
  moves: number;
  optimalMoves: number;
}

/** The pool's own bookkeeping about a generated board: its identity, the
 * seed that produced it, and its calibrated difficulty. A hand-authored
 * board has none of this — there is no seed, no signature over generator
 * output, and no score the difficulty model produced. */
export interface PoolOnlyFields {
  signature: string;
  bucket: SizeBucket;
  seed: number;
  metrics: DifficultyMetrics;
  score: number;
  weightsVersion: string;
  /**
   * Which generator built this board (`GENERATOR_VERSION`). Optional
   * because the field postdates the bank: items written before it exists
   * carry no stamp, and that absence is a meaningful value — it marks a
   * board built by the pre-density-fix generator. Never backfill it.
   */
  generatorVersion?: string;
}

export interface BankRecordFields extends BoardFields, PoolOnlyFields {}

/**
 * How a day's board got onto the calendar.
 *
 * A closed literal union, and the vocabulary each day-item variant draws its
 * own marker from. Widening it to `string` would make the ownership
 * predicate's exhaustiveness arm compile forever and protect nothing.
 *
 * Note what does and does not trip that arm. Adding a member HERE alone
 * changes nothing, because every variant pins its own literal — the union of
 * markers reachable through `DayItem` is unchanged. The arm fires when a new
 * VARIANT joins `DayItem` below, which is the mutation that matters: a new
 * kind of day is a new shape, not a new string.
 *
 * Absence is the third state and means GENERATED: every day item in the
 * bank predates this field, so the opposite default would stop all calendar
 * maintenance the moment it shipped.
 */
export type DayProvenance = 'authored';

export interface PoolItem extends BankRecordFields {
  /** PK: `pool#<bucket>#<signature>`. */
  date: string;
  kind: 'pool';
  createdAt: string;
  /** The calendar date this puzzle is assigned to; absent until assigned. */
  scheduled?: string;
}

export interface PoolIndexItem {
  /** PK: `pool-index`. */
  date: string;
  kind: 'pool-index';
  buckets: Record<string, string[]>;
}

interface DayItemBase extends BoardFields {
  /** PK: the calendar date `YYYY-MM-DD`. */
  date: string;
  kind: 'day';
  assignedAt: string;
  /** Set once by publish. */
  publishedAt?: string;
}

/** A day whose board the pool put there. Carries the full pool record. */
export interface GeneratedDayItem extends DayItemBase, PoolOnlyFields {
  provenance?: undefined;
}

/** A day whose board was drawn by hand and placed deliberately. It has no
 * bucket, so nothing that groups or re-sorts by bucket can reach it without
 * narrowing first. */
export interface AuthoredDayItem extends DayItemBase {
  provenance: 'authored';
  /** Which corpus entry produced this board (`src/authored/index.ts`). */
  authoredName: string;
}

export type DayItem = GeneratedDayItem | AuthoredDayItem;

/** Exactly the shared BankRecordFields of a pool/day record, nothing else. */
export function pickBankRecordFields(item: BankRecordFields): BankRecordFields {
  return {
    signature: item.signature,
    bucket: item.bucket,
    seed: item.seed,
    level: item.level,
    solution: item.solution,
    moves: item.moves,
    optimalMoves: item.optimalMoves,
    metrics: item.metrics,
    score: item.score,
    weightsVersion: item.weightsVersion,
    // Spread rather than assigned: the pipeline's DocumentClient does not
    // set `removeUndefinedValues` (handler.ts), so writing an explicit
    // `undefined` throws at marshalling. Every pre-stamp pool item would
    // fail to assign. The in-memory fake does not marshal and would not
    // catch it, so the shape has to be right here.
    ...(item.generatorVersion !== undefined
      ? { generatorVersion: item.generatorVersion }
      : {}),
  };
}

export const POOL_INDEX_KEY = 'pool-index';

export function poolKey(bucket: SizeBucket, signature: string): string {
  return `pool#${bucket}#${signature}`;
}

/** S3 object key for a date's stripped client payload. */
export function puzzleObjectKey(date: string): string {
  return `puzzles/${date}.json`;
}

export function isPoolItem(item: Record<string, unknown>): boolean {
  return item['kind'] === 'pool';
}

export function isDayItem(item: Record<string, unknown>): boolean {
  return item['kind'] === 'day';
}

/** Today's date in UTC as `YYYY-MM-DD`. */
export function isoDateUTC(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** `date` (YYYY-MM-DD) plus `days` calendar days, evaluated in UTC. */
export function addDaysISO(date: string, days: number): string {
  const time = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(time)) throw new Error(`Not an ISO date: ${date}`);
  return new Date(time + days * 86_400_000).toISOString().slice(0, 10);
}
