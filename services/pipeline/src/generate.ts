/**
 * `generate`: bulk-generate levels across a fixed size/density/tall-grass
 * spread (deterministic from a base seed), validate every one, dedup by
 * signature, difficulty-score with DEFAULT_WEIGHTS_V1, bucket the batch
 * into the 7 weekday pools, and write full bank records to the pool
 * keyspace (see layout.ts).
 */
import {
  bucketPopulation,
  computeMetrics,
  DEFAULT_WEIGHTS_V1,
  difficultyScore,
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
}

/**
 * The banked spread: sizes 5x5–10x12, densities 0.55–0.95, tall grass
 * 0–10. Level i uses PROFILES[i % 12] with seed baseSeed + i, so a batch
 * is reproducible end to end from its base seed.
 */
export const PROFILES: readonly GenerateProfile[] = [
  { rows: 5, cols: 5, density: 0.85, tallGrass: 0 },
  { rows: 6, cols: 6, density: 0.8, tallGrass: 1 },
  { rows: 6, cols: 8, density: 0.75, tallGrass: 2 },
  { rows: 7, cols: 7, density: 0.7, tallGrass: 2 },
  { rows: 7, cols: 9, density: 0.85, tallGrass: 3 },
  { rows: 8, cols: 8, density: 0.65, tallGrass: 4 },
  { rows: 8, cols: 10, density: 0.75, tallGrass: 5 },
  { rows: 9, cols: 9, density: 0.9, tallGrass: 6 },
  { rows: 9, cols: 11, density: 0.6, tallGrass: 7 },
  { rows: 10, cols: 10, density: 0.8, tallGrass: 8 },
  { rows: 10, cols: 12, density: 0.7, tallGrass: 9 },
  { rows: 10, cols: 12, density: 0.95, tallGrass: 10 },
];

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

  // Bucket this batch's population by percentile (KTD9 Mon->Sun ramp).
  const scored = accepted.map((generated) => {
    const metrics = computeMetrics(generated.level, generated.solution.cells);
    return {
      generated,
      metrics,
      signature: generated.signature,
      score: difficultyScore(metrics, DEFAULT_WEIGHTS_V1),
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
