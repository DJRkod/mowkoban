// Difficulty scoring and weekday bucketing: proxy metrics from a level
// and its solution route, a data-driven weighted blend, and the Mon->Sun
// grid-size ramp (KTD5: 6x6 Monday ... 12x12 Sunday). Pure and
// dependency-free (no node: imports).
export { computeMetrics, type DifficultyMetrics } from './metrics.js';
export {
  DEFAULT_WEIGHTS_V1,
  type DifficultyWeights,
  type MetricBounds,
  type MetricName,
} from './weights.js';
export { difficultyScore } from './score.js';
export {
  bucketPopulation,
  weekdayForSize,
  weekdayOfDate,
  type BucketAssignment,
  type ScoredLevel,
  type SizedScoredLevel,
  type Weekday,
} from './bucket.js';
