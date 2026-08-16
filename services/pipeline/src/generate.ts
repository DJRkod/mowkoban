/**
 * `generate`: bulk-generate levels across the seven weekday board sizes
 * (deterministic from a base seed), validate every one, dedup by
 * signature, difficulty-score with DEFAULT_WEIGHTS_V1, bucket each level
 * into its size's weekday pool (KTD5: 6x6 Monday ... 12x12 Sunday,
 * scores order candidates within a pool), and write full bank records to
 * the pool keyspace (see layout.ts).
 */
import {
  bucketPopulation,
  computeMetrics,
  DEFAULT_WEIGHTS_V1,
  difficultyScore,
  type Weekday,
} from '@mowkoban/game-core/difficulty';
import { generateLevel, validateLevel, type GeneratedLevel } from '@mowkoban/game-core/generate';

import { getPoolIndex, putItem } from './bankIo.js';
import type { PipelineDeps } from './deps.js';
import { poolKey, type PoolItem } from './layout.js';

export type GenerateDeps = PipelineDeps;

export interface GenerateProfile {
  rows: number;
  cols: number;
  density: number;
  tallGrass: number;
  /** The weekday pool this size serves: 0 = Monday (6x6) ... 6 = Sunday (12x12). */
  weekday: Weekday;
}

/**
 * Density/tall-grass variants applied identically at every size for
 * in-pool variety. Tall grass is deliberately independent of board size
 * so the difficulty signals stay decorrelated from the weekday ramp
 * (recalibration fits metric-vs-observed correlations across the whole
 * population; a size-coupled tall-grass spread would confound them).
 */
const PROFILE_VARIANTS: readonly { density: number; tallGrass: number }[] = [
  { density: 0.85, tallGrass: 2 },
  { density: 0.7, tallGrass: 4 },
  { density: 0.9, tallGrass: 6 },
  { density: 0.75, tallGrass: 8 },
];

/**
 * The banked spread (KTD5 weekday size ramp): seven square sizes, 6x6
 * Monday through 12x12 Sunday (size = weekday + 6), times four
 * density/tall-grass variants = 28 profiles. Sizes cycle fastest, so any
 * prefix of a batch covers all seven pools as evenly as possible. Level i
 * uses PROFILES[i % 28] with seed baseSeed + i, so a batch is
 * reproducible end to end from its base seed.
 */
export const PROFILES: readonly GenerateProfile[] = PROFILE_VARIANTS.flatMap((variant) =>
  Array.from({ length: 7 }, (_, weekday): GenerateProfile => {
    const size = weekday + 6;
    return {
      rows: size,
      cols: size,
      density: variant.density,
      tallGrass: variant.tallGrass,
      weekday: weekday as Weekday,
    };
  }),
);

export interface GenerateReport {
  requested: number;
  /** Levels rejected by validateLevel (never banked). */
  rejected: { seed: number; signature: string; issues: string[] }[];
  /** Levels dropped as duplicate signatures (in-batch or already banked). */
  duplicates: number;
  /** New pool items written. */
  banked: number;
  /** Pool sizes for this batch, Monday..Sunday. */
  bucketCounts: number[];
}

export interface GenerateOpts {
  count: number;
  baseSeed: number;
}

export async function runGenerate(deps: PipelineDeps, opts: GenerateOpts): Promise<GenerateReport> {
  const generator = deps.generator ?? generateLevel;
  const index = await getPoolIndex(deps);
  const known = new Set<string>(Object.values(index.buckets).flat());

  const report: GenerateReport = {
    requested: opts.count,
    rejected: [],
    duplicates: 0,
    banked: 0,
    bucketCounts: [0, 0, 0, 0, 0, 0, 0],
  };

  const accepted: GeneratedLevel[] = [];
  for (let i = 0; i < opts.count; i++) {
    const profile = PROFILES[i % PROFILES.length]!;
    const seed = (opts.baseSeed + i) >>> 0;
    const generated = generator(profile.rows, profile.cols, profile.density, profile.tallGrass, {
      seed,
    });
    const validation = validateLevel({
      level: generated.level,
      solution: generated.solution,
      moves: generated.moves,
      optimalMoves: generated.optimalMoves,
    });
    if (!validation.valid) {
      report.rejected.push({ seed, signature: generated.signature, issues: validation.issues });
      deps.log(
        `REJECTED seed=${seed} ${profile.rows}x${profile.cols}: ${validation.issues.join('; ')}`,
      );
      continue;
    }
    if (known.has(generated.signature)) {
      report.duplicates++;
      continue;
    }
    known.add(generated.signature);
    accepted.push(generated);
  }

  // Bucket by board size (KTD5 Mon->Sun size ramp): each level's pool is
  // its size's weekday. The assignments come back ordered by weekday then
  // ascending score, so the pool index's insertion order below doubles as
  // each pool's easiest-first candidate order for assign-calendar.
  const scored = accepted.map((generated) => {
    const metrics = computeMetrics(generated.level, generated.solution.cells);
    return {
      generated,
      metrics,
      signature: generated.signature,
      score: difficultyScore(metrics, DEFAULT_WEIGHTS_V1),
      rows: generated.level.size.rows,
      cols: generated.level.size.cols,
    };
  });
  const assignments = bucketPopulation(scored);

  const createdAt = new Date().toISOString();
  // Pool items are independent single-writer puts: write them with chunked
  // concurrency, doing the index/report bookkeeping per completed chunk in
  // the original assignment order.
  const WRITE_CHUNK = 25;
  for (let start = 0; start < assignments.length; start += WRITE_CHUNK) {
    const chunk = assignments.slice(start, start + WRITE_CHUNK);
    await Promise.all(
      chunk.map(({ item, weekday }) => {
        const poolItem: PoolItem = {
          date: poolKey(weekday, item.signature),
          kind: 'pool',
          signature: item.signature,
          bucket: weekday,
          seed: item.generated.seed,
          level: item.generated.level,
          solution: item.generated.solution,
          moves: item.generated.moves,
          optimalMoves: item.generated.optimalMoves,
          metrics: item.metrics,
          score: item.score,
          weightsVersion: DEFAULT_WEIGHTS_V1.version,
          createdAt,
        };
        return putItem(deps, poolItem as unknown as Record<string, unknown>);
      }),
    );
    for (const { item, weekday } of chunk) {
      (index.buckets[String(weekday)] ??= []).push(item.signature);
      report.bucketCounts[weekday] = (report.bucketCounts[weekday] ?? 0) + 1;
      report.banked++;
    }
  }
  await putItem(deps, index as unknown as Record<string, unknown>);

  deps.log(
    `generate: requested=${report.requested} banked=${report.banked} ` +
      `duplicates=${report.duplicates} rejected=${report.rejected.length} ` +
      `buckets(Mon..Sun)=[${report.bucketCounts.join(', ')}]`,
  );
  return report;
}
