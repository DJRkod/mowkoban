// Difficulty scoring and size bucketing: proxy metrics from a level
// and its solution route, a data-driven weighted blend, and the size ramp
// (KTD5: 6x6 Monday ... 11x11 Saturday; Sundays 12x12..16x16 by month
// ordinal). Pure and dependency-free (no node: imports).
export { computeMetrics, type DifficultyMetrics } from './metrics.js';
export {
  DEFAULT_WEIGHTS_V1,
  type DifficultyWeights,
  type MetricBounds,
  type MetricName,
} from './weights.js';
export { difficultyScore } from './score.js';
export {
  bucketForSize,
  bucketPopulation,
  sizeForDate,
  weekdayOfDate,
  type BucketAssignment,
  type ScoredLevel,
  type SizeBucket,
  type SizedScoredLevel,
  type Weekday,
} from './bucket.js';
