// Difficulty scoring and weekday bucketing (U4): proxy metrics from a level
// and its solution route, a data-driven weighted blend, and the Mon->Sun
// percentile ramp. Pure and dependency-free (no node: imports).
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
  weekdayOfDate,
  type BucketAssignment,
  type ScoredLevel,
  type Weekday,
} from './bucket.js';
