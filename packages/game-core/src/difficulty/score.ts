/**
 * Difficulty scoring: a normalized weighted blend of the proxy metrics.
 * All numbers come from the `DifficultyWeights` object (see weights.ts);
 * nothing is hardcoded here, so recalibration only changes data.
 */
import type { DifficultyMetrics } from './metrics.js';
import type { DifficultyWeights, MetricName } from './weights.js';

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

/**
 * Blend the metrics into a single score in [0, 1]. Each raw metric is
 * normalized to [0, 1] against the bounds carried in `weights` (clamped at
 * the edges, and 0 when a bound is degenerate), then combined as a weighted
 * mean: sum(w_i * n_i) / sum(w_i).
 */
export function difficultyScore(metrics: DifficultyMetrics, weights: DifficultyWeights): number {
  let weighted = 0;
  let total = 0;
  for (const name of Object.keys(weights.weights) as MetricName[]) {
    const w = weights.weights[name];
    const { min, max } = weights.bounds[name];
    const span = max - min;
    const normalized = span > 0 ? clamp01((metrics[name] - min) / span) : 0;
    weighted += w * normalized;
    total += w;
  }
  return total > 0 ? weighted / total : 0;
}
