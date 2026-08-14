/**
 * Difficulty weights live in DATA, not code (KTD9): U16's weekly
 * recalibration refits both the blend weights and the normalization bounds
 * and stores the result alongside a version tag. The scorer only ever
 * receives a `DifficultyWeights` object; it never hardcodes these numbers.
 */
import type { DifficultyMetrics } from './metrics.js';

export type MetricName = keyof DifficultyMetrics;

/** Normalization range for one raw metric; values outside are clamped. */
export interface MetricBounds {
  min: number;
  max: number;
}

export interface DifficultyWeights {
  /** Identifies the fit that produced these numbers (audit trail for U16). */
  version: string;
  /** Relative importance of each normalized metric; need not sum to 1. */
  weights: Record<MetricName, number>;
  /**
   * Per-metric normalization bounds, carried with the weights so a refit
   * can move them together with the blend.
   */
  bounds: Record<MetricName, MetricBounds>;
}

/**
 * The v1 hand-tuned fit for the daily bank's board sizes (roughly 5x5 to
 * 10x12). Bounds are generous caps on what the generator produces at those
 * sizes; weights favor the signals that most lengthen human solve time
 * (backtracking through tall grass, then maze-like fences).
 */
export const DEFAULT_WEIGHTS_V1: DifficultyWeights = {
  version: 'v1',
  weights: {
    tallGrassCount: 0.35,
    fenceCount: 0.25,
    routeSelfCrossings: 0.2,
    decisionPointDensity: 0.2,
  },
  bounds: {
    tallGrassCount: { min: 0, max: 16 },
    fenceCount: { min: 0, max: 24 },
    routeSelfCrossings: { min: 0, max: 20 },
    decisionPointDensity: { min: 0, max: 1 },
  },
};
