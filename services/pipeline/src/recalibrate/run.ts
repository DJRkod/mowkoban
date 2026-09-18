/**
 * `recalibrate` (U16, KTD9 / R21): the weekly job that makes the weekday
 * difficulty ramp learn from play — gated so it can never make things
 * worse at low traffic.
 *
 * The job consumes AGGREGATES ONLY (the counters table's per-date
 * `agg#<date>` items written by the score API); raw per-player move
 * sequences are never read. Flow:
 *
 * 1. Walk played dates backward from `today` (stopping at the first date
 *    with no day item) and read each date's aggregate.
 * 2. Gate: resultCount >= minResults (MIN_RESULTS_DEFAULT, injectable),
 *    then the anomaly guard — exclude dates whose anonymous ratio exceeds
 *    the candidate-population median by more than ANOMALY_MARGIN.
 * 3. No survivors → write the audit record and exit, calendar untouched.
 * 4. Refit DifficultyWeights (weights + bounds) from the survivors via
 *    the trimmed, correlation-based method in fit.ts.
 * 5. Re-sort FUTURE UNPUBLISHED days only: for each size bucket,
 *    collect its future dates without `publishedAt` plus their puzzles,
 *    re-sort the puzzles by new score ascending, and reassign them to the
 *    same dates in date order — swaps stay same-bucket (same board size)
 *    by construction, so a Sunday's puzzle can never move to a date of a
 *    different size.
 *    Unswapped candidates get their stored score/weightsVersion refreshed
 *    so every future unpublished day ranks under one fit. Every day write
 *    is conditional on attribute_not_exists(publishedAt) — the
 *    publish-horizon fence enforced again at write time. Pool items are
 *    re-scored too (and swapped puzzles' `scheduled` pointers follow).
 *    Each bucket's permutation is applied per CYCLE, one TransactWriteItems
 *    per cycle carrying every slot's conditional day Put plus its pool
 *    pointer — a cycle is internally consistent, so the date<->puzzle
 *    bijection survives a crash or fence cancellation between cycles.
 * 6. Write an audit record `recal#<runTimestampIso>` (injectable clock).
 *
 * `dryRun` prints the would-be swaps and writes nothing but the audit.
 */
import {
  PutCommand,
  TransactWriteCommand,
  type TransactWriteCommandInput,
} from '@aws-sdk/lib-dynamodb';
import {
  DEFAULT_WEIGHTS_V1,
  difficultyScore,
  type DifficultyWeights,
  type SizeBucket,
} from '@mowkoban/game-core/difficulty';

import { ownedByPool } from '../ownership.js';
import { getDayItem, getItem, getPoolIndex, getPoolItem, isConditionFailure, putItem } from '../bankIo.js';
import { send, type CommandSender, type PipelineDeps } from '../deps.js';
import {
  addDaysISO,
  pickBankRecordFields,
  poolKey,
  type DayItem,
  type GeneratedDayItem,
} from '../layout.js';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import {
  ANOMALY_MARGIN,
  MIN_RESULTS_DEFAULT,
  median,
  refitWeights,
  type DateObservation,
} from './fit.js';

/** Bank-table PK of the current (latest-fit) DifficultyWeights. */
export const WEIGHTS_KEY = 'weights#current';

/** How far back played dates are examined / forward future days walked. */
const MAX_LOOKBACK_DAYS = 3660;
const MAX_LOOKAHEAD_DAYS = 4000;

/** DynamoDB's TransactWriteItems cap. */
const MAX_TRANSACT_ITEMS = 100;

export interface RecalibrateDeps extends PipelineDeps {
  /** DynamoDB DocumentClient-shaped client for the counters table. */
  counters: CommandSender;
  countersTableName: string;
  /** Injectable clock for the audit record's run timestamp. */
  now?: () => Date;
}

export interface RecalibrateOpts {
  /** Today's date (YYYY-MM-DD, UTC); dates after it are re-sortable. */
  today: string;
  /** Print would-be swaps; write nothing but the audit record. */
  dryRun?: boolean;
  /** Eligibility gate override (default MIN_RESULTS_DEFAULT = 200). */
  minResults?: number;
}

/** Audit record written into the bank table for every run. */
export interface RecalAuditRecord {
  /** PK: `recal#<runTimestampIso>`. */
  date: string;
  kind: 'recal';
  runAt: string;
  datesConsidered: number;
  datesEligible: number;
  datesExcludedByAnomaly: number;
  oldWeightsVersion: string;
  newWeightsVersion: string;
  swapsApplied: number;
  dryRun: boolean;
}

export interface SwapRecord {
  date: string;
  bucket: SizeBucket;
  oldSignature: string;
  newSignature: string;
}

export interface RecalibrateReport {
  audit: RecalAuditRecord;
  swaps: SwapRecord[];
}

interface AggregateItem {
  resultCount?: number;
  deviationSum?: number;
  anonCount?: number;
  signedInCount?: number;
}

interface WeightsItem {
  date: string;
  kind: 'weights';
  weights: DifficultyWeights;
  updatedAt: string;
}

async function getAggregate(
  deps: RecalibrateDeps,
  date: string,
): Promise<AggregateItem | undefined> {
  const out = await send<{ Item?: AggregateItem }>(
    deps.counters,
    new GetCommand({ TableName: deps.countersTableName, Key: { counterId: `agg#${date}` } }),
  );
  return out.Item;
}

/** Current weights: the stored latest fit, or the hand-tuned v1 default. */
async function getCurrentWeights(deps: RecalibrateDeps): Promise<DifficultyWeights> {
  const item = await getItem<WeightsItem>(deps, WEIGHTS_KEY);
  return item?.weights ?? DEFAULT_WEIGHTS_V1;
}

export async function runRecalibrate(
  deps: RecalibrateDeps,
  opts: RecalibrateOpts,
): Promise<RecalibrateReport> {
  const dryRun = opts.dryRun ?? false;
  const minResults = opts.minResults ?? MIN_RESULTS_DEFAULT;
  const runAt = (deps.now?.() ?? new Date()).toISOString();
  const currentWeights = await getCurrentWeights(deps);

  // 1–2. Played dates (backward from today until the calendar starts),
  // gated by minResults; anomaly candidates carry their anon ratio.
  let datesConsidered = 0;
  /** Played dates skipped because a hand-placed board holds them (R19). */
  const excludedAuthored: string[] = [];
  const candidates: (DateObservation & { anonRatio: number })[] = [];
  for (let i = 0; i < MAX_LOOKBACK_DAYS; i++) {
    const date = addDaysISO(opts.today, -i);
    const day = await getDayItem(deps, date);
    if (day === undefined) break;
    /* An authored date is excluded BEFORE it can become a candidate, not
     * filtered out afterwards. The anomaly guard below takes the MEDIAN of
     * the candidate population's anon ratios, so a date admitted and then
     * dropped would still have moved the cutoff for every other date. It is
     * also excluded from `datesConsidered`, which is the population this run
     * reports having weighed. */
    if (!ownedByPool(day)) {
      excludedAuthored.push(date);
      continue;
    }
    datesConsidered++;
    const agg = await getAggregate(deps, date);
    const resultCount = agg?.resultCount ?? 0;
    if (agg === undefined || resultCount < minResults) continue;
    const anon = agg.anonCount ?? 0;
    const signed = agg.signedInCount ?? 0;
    candidates.push({
      date,
      bucket: day.bucket,
      meanDeviation: (agg.deviationSum ?? 0) / resultCount,
      metrics: day.metrics,
      anonRatio: anon + signed > 0 ? anon / (anon + signed) : 0,
    });
  }

  // Anomaly guard: exclude dates whose anon ratio exceeds the candidate
  // population's median by more than ANOMALY_MARGIN (absolute).
  let eligible: DateObservation[] = [];
  let excludedByAnomaly = 0;
  if (candidates.length > 0) {
    const cutoff = median(candidates.map((c) => c.anonRatio)) + ANOMALY_MARGIN;
    eligible = candidates.filter((c) => c.anonRatio <= cutoff);
    excludedByAnomaly = candidates.length - eligible.length;
  }

  const makeAudit = (newVersion: string, swapsApplied: number): RecalAuditRecord => ({
    date: `recal#${runAt}`,
    kind: 'recal',
    runAt,
    datesConsidered,
    datesEligible: eligible.length,
    datesExcludedByAnomaly: excludedByAnomaly,
    oldWeightsVersion: currentWeights.version,
    newWeightsVersion: newVersion,
    swapsApplied,
    dryRun,
  });

  // 3. Nothing survived the gates: audit and exit, calendar untouched.
  if (eligible.length === 0) {
    const audit = makeAudit(currentWeights.version, 0);
    await putItem(deps, audit as unknown as Record<string, unknown>);
    deps.log(
      `recalibrate: no eligible dates (considered=${datesConsidered} ` +
        `excludedByAnomaly=${excludedByAnomaly} minResults=${minResults}); calendar untouched`,
    );
    return { audit, swaps: [] };
  }

  // 4. Refit; identical version string means the fit changed nothing.
  const newWeights = refitWeights(currentWeights, eligible);
  const weightsChanged = newWeights.version !== currentWeights.version;

  // 5. Future unpublished days, grouped by weekday bucket in date order.
  const byBucket = new Map<SizeBucket, { date: string; day: GeneratedDayItem }[]>();
  for (let i = 1; i <= MAX_LOOKAHEAD_DAYS; i++) {
    const date = addDaysISO(opts.today, i);
    const day = await getDayItem(deps, date);
    if (day === undefined) break;
    if (day.publishedAt !== undefined) continue;
    /* A hand-placed board is not this walk's to move. It has no bucket, so
     * it cannot even be grouped — the narrowing below is what makes that a
     * compile-time fact rather than a remembered rule. */
    if (!ownedByPool(day)) continue;
    const list = byBucket.get(day.bucket) ?? [];
    list.push({ date, day });
    byBucket.set(day.bucket, list);
  }

  const swaps: SwapRecord[] = [];
  let swapsApplied = 0;
  for (const bucket of [...byBucket.keys()].sort((a, b) => a - b)) {
    const slots = byBucket.get(bucket)!;
    // Re-score this bucket's puzzles and re-sort ascending (score, then
    // signature — the bucketing tie-break, so the order is total).
    const rescored = slots
      .map(({ day }) => ({ day, score: difficultyScore(day.metrics, newWeights) }))
      .sort((a, b) => a.score - b.score || (a.day.signature < b.day.signature ? -1 : 1));
    // The re-sort is a permutation of the bucket's slots: slot i receives
    // the puzzle currently sitting at slot sourceOf[i]. Decompose it into
    // cycles and apply each cycle as ONE TransactWriteItems. The cycle is
    // the atomic unit because it is internally consistent: applying a
    // whole cycle moves each of its puzzles to its new date and vacates
    // every date one moved from, so the date<->puzzle bijection (each
    // puzzle on exactly one date) is preserved even when other cycles
    // never apply — crash between transactions, or a cycle cancelled by
    // the publish fence. Chunking per cycle also respects DynamoDB's
    // 100-item transaction cap: a bucket can hold hundreds of future
    // slots, but real permutation cycles stay short.
    const indexBySignature = new Map(slots.map((slot, i) => [slot.day.signature, i]));
    const sourceOf = rescored.map((r) => indexBySignature.get(r.day.signature)!);
    const visited: boolean[] = slots.map(() => false);
    const makeDayItem = (i: number): DayItem => ({
      date: slots[i]!.date,
      kind: 'day',
      ...pickBankRecordFields(rescored[i]!.day),
      score: rescored[i]!.score,
      weightsVersion: newWeights.version,
      // The date keeps its original assignment instant; only the puzzle moved.
      assignedAt: slots[i]!.day.assignedAt,
    });

    for (let start = 0; start < slots.length; start++) {
      if (visited[start]) continue;
      const cycle: number[] = [];
      for (let i = start; !visited[i]; i = sourceOf[i]!) {
        visited[i] = true;
        cycle.push(i);
      }

      if (cycle.length === 1) {
        // Fixed point: the slot keeps its puzzle, at most refreshing its
        // stored score/weightsVersion. A lone conditional Put cannot break
        // the bijection, so no transaction; a fence here skips one refresh.
        const i = cycle[0]!;
        const slot = slots[i]!;
        const next = rescored[i]!;
        if (next.score === slot.day.score && newWeights.version === slot.day.weightsVersion) {
          continue;
        }
        if (dryRun) continue;
        try {
          /* Never overwrite a PUBLISHED day. Note this is the publication
           * flag, not the publish horizon — they are not the same fence, and
           * calling it one invites the confusion that this walk stays out of
           * the window. It does not: it starts at today+1. A whole-item Put
           * under only this condition can still silently revert a concurrent
           * in-horizon write. See
           * docs/solutions/best-practices/adding-a-writer-to-a-fenced-window-revokes-the-incumbents-guard.md */
          await send(
            deps.bank,
            new PutCommand({
              TableName: deps.tableName,
              Item: makeDayItem(i) as unknown as Record<string, unknown>,
              ConditionExpression: 'attribute_not_exists(publishedAt)',
            }),
          );
        } catch (err) {
          if (isConditionFailure(err)) {
            deps.log(`FENCE: ${slot.date} was published mid-run; leaving it as-is`);
            continue;
          }
          throw err;
        }
        // Keep pool bookkeeping coherent (single-writer; unconditional put).
        const pool = await getPoolItem(deps, poolKey(bucket, next.day.signature));
        if (pool !== undefined) {
          await putItem(deps, {
            ...pool,
            scheduled: slot.date,
            score: next.score,
            weightsVersion: newWeights.version,
          } as unknown as Record<string, unknown>);
        }
        continue;
      }

      // A genuine cycle: every slot in it changes puzzle.
      const cycleSwaps: SwapRecord[] = cycle.map((i) => ({
        date: slots[i]!.date,
        bucket,
        oldSignature: slots[i]!.day.signature,
        newSignature: rescored[i]!.day.signature,
      }));
      for (const swap of cycleSwaps) {
        deps.log(
          `${dryRun ? '[dry-run] would swap' : 'swap'}: ${swap.date} (bucket ${bucket}) ` +
            `${swap.oldSignature.slice(0, 8)} -> ${swap.newSignature.slice(0, 8)}`,
        );
      }
      if (dryRun) {
        swaps.push(...cycleSwaps);
        swapsApplied += cycleSwaps.length;
        continue;
      }
      // One transaction: every slot's day Put (each carrying the
      // publish-horizon fence) plus its puzzle's pool-item pointer. Pool
      // items are single-writer, so a whole-item Put inside the
      // transaction is safe.
      const transactItems: NonNullable<TransactWriteCommandInput['TransactItems']> = [];
      for (const i of cycle) {
        const slot = slots[i]!;
        const next = rescored[i]!;
        transactItems.push({
          Put: {
            TableName: deps.tableName,
            Item: makeDayItem(i) as unknown as Record<string, unknown>,
            // The publication flag, not the horizon — see the standalone Put
            // above for why that distinction matters here.
            ConditionExpression: 'attribute_not_exists(publishedAt)',
          },
        });
        const pool = await getPoolItem(deps, poolKey(bucket, next.day.signature));
        if (pool !== undefined) {
          transactItems.push({
            Put: {
              TableName: deps.tableName,
              Item: {
                ...pool,
                scheduled: slot.date,
                score: next.score,
                weightsVersion: newWeights.version,
              } as unknown as Record<string, unknown>,
            },
          });
        }
      }
      if (transactItems.length > MAX_TRANSACT_ITEMS) {
        // Cannot apply this cycle atomically; refusing beats a partial
        // apply that would strand a puzzle on two dates.
        throw new Error(
          `recalibrate: cycle of ${cycle.length} slots needs ${transactItems.length} ` +
            `transact items (cap ${MAX_TRANSACT_ITEMS}); refusing a non-atomic apply`,
        );
      }
      try {
        await send(deps.bank, new TransactWriteCommand({ TransactItems: transactItems }));
      } catch (err) {
        if (isConditionFailure(err)) {
          // A date in this cycle was published since we read it; the
          // transaction cancelled as a whole, so the cycle stays exactly
          // as it was — other cycles are unaffected and still apply.
          deps.log(
            `FENCE: cycle [${cycleSwaps.map((s) => s.date).join(', ')}] (bucket ${bucket}) ` +
              `hit a mid-run publish; cycle left untouched`,
          );
          continue;
        }
        throw err;
      }
      swaps.push(...cycleSwaps);
      swapsApplied += cycleSwaps.length;
    }
  }

  // Unscheduled pool items are re-scored so future assignment ranks with
  // the new weights; scheduled ones were handled above when swapped.
  let poolRescored = 0;
  if (!dryRun && weightsChanged) {
    const index = await getPoolIndex(deps);
    for (let b = 0; b < 11; b++) {
      const bucket = b as SizeBucket;
      for (const signature of index.buckets[String(bucket)] ?? []) {
        const pool = await getPoolItem(deps, poolKey(bucket, signature));
        if (pool === undefined || pool.scheduled !== undefined) continue;
        const score = difficultyScore(pool.metrics, newWeights);
        if (score === pool.score && pool.weightsVersion === newWeights.version) continue;
        await putItem(deps, {
          ...pool,
          score,
          weightsVersion: newWeights.version,
        } as unknown as Record<string, unknown>);
        poolRescored++;
      }
    }
    // Persist the new fit so the next run (and future tooling) starts from it.
    const weightsItem: WeightsItem = {
      date: WEIGHTS_KEY,
      kind: 'weights',
      weights: newWeights,
      updatedAt: runAt,
    };
    await putItem(deps, weightsItem as unknown as Record<string, unknown>);
  }

  // 6. Audit record — written on every run, dry or not.
  const audit = makeAudit(newWeights.version, swapsApplied);
  await putItem(deps, audit as unknown as Record<string, unknown>);
  deps.log(
    `recalibrate${dryRun ? ' [dry-run]' : ''}: considered=${datesConsidered} ` +
      `eligible=${eligible.length} excludedByAnomaly=${excludedByAnomaly} ` +
      `weights ${currentWeights.version} -> ${newWeights.version} ` +
      `swaps=${swapsApplied} poolRescored=${poolRescored}`,
  );
  return { audit, swaps };
}
