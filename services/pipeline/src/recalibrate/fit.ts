/**
 * The recalibration fit (U16, KTD9): pure, deterministic functions that
 * turn per-date observations (mean deviation-from-optimal + the played
 * puzzle's proxy metrics) into a refit DifficultyWeights.
 *
 * Method (kept deliberately simple and documented):
 *
 * 1. Robust trim — within each weekday bucket, sort its dates by mean
 *    deviation and drop the top and bottom 10% (floor), a trimmed mean's
 *    trim applied to the sample itself so a few extreme days cannot steer
 *    the fit.
 * 2. Bounds refit — each metric's normalization bounds become the min/max
 *    observed over the trimmed played puzzles (kept from the current
 *    weights when degenerate), so normalization tracks the population the
 *    scores actually rank.
 * 3. Weight refit — a monotone re-weighting: each metric's new weight is
 *    max(0, Pearson correlation of the raw metric with observed mean
 *    deviation) over the trimmed set, renormalized to sum to 1. Metrics
 *    that do not track observed difficulty lose weight; anti-correlated
 *    ones drop to zero. (Chosen over least squares for robustness at small
 *    n and trivial auditability; both are linear-in-signal and we only
 *    consume the ordering the weights induce.)
 *
 * If the fit is degenerate (fewer than MIN_FIT_DATES trimmed dates, zero
 * variance in observed difficulty, or no positively correlated metric) or
 * lands numerically exactly on the current weights, the current weights
 * object is returned unchanged (same version — the caller detects "no
 * change" by identity of the version string).
 */
import type {
  DifficultyMetrics,
  DifficultyWeights,
  MetricName,
  SizeBucket,
} from '@mowkoban/game-core/difficulty';

/**
 * Eligibility gate: a date needs at least this many recorded results
 * before its aggregate can influence the fit (KTD9 — low traffic must not
 * steer the calendar). Injectable per run via `--min-results` for tests.
 */
export const MIN_RESULTS_DEFAULT = 200;

/**
 * Anomaly guard margin: a date is excluded when its anonymous ratio
 * anonCount/(anonCount+signedInCount) exceeds the population median by
 * more than this absolute margin. 0.35 is wide enough that organic
 * day-to-day drift (weekends, a viral share) stays in, while a minted-
 * identity bot cohort — which is overwhelmingly anonymous and drags the
 * ratio toward 1 — trips it (KTD9 / R21).
 */
export const ANOMALY_MARGIN = 0.35;

/** Fraction trimmed from each end of a bucket's mean deviations. */
export const TRIM_FRACTION = 0.1;

/** Minimum trimmed dates required before a refit is attempted. */
export const MIN_FIT_DATES = 3;

const METRIC_NAMES: readonly MetricName[] = [
  'tallGrassCount',
  'fenceCount',
  'routeSelfCrossings',
  'decisionPointDensity',
];

/** One surviving played date: what was observed and what was played. */
export interface DateObservation {
  date: string;
  bucket: SizeBucket;
  /** deviationSum / resultCount — the aggregate-only difficulty signal. */
  meanDeviation: number;
  metrics: DifficultyMetrics;
}

/** Median of a non-empty array (average of middle two when even). */
export function median(values: readonly number[]): number {
  if (values.length === 0) throw new Error('median of empty array');
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Per-bucket robust trim: within each weekday bucket, drop the
 * floor(n * TRIM_FRACTION) lowest and highest dates by mean deviation.
 * Output order is deterministic (bucket, then mean deviation, then date).
 */
export function trimObservations(observations: readonly DateObservation[]): DateObservation[] {
  const byBucket = new Map<SizeBucket, DateObservation[]>();
  for (const obs of observations) {
    const list = byBucket.get(obs.bucket) ?? [];
    list.push(obs);
    byBucket.set(obs.bucket, list);
  }
  const kept: DateObservation[] = [];
  for (const bucket of [...byBucket.keys()].sort((a, b) => a - b)) {
    const list = byBucket
      .get(bucket)!
      .sort((a, b) => a.meanDeviation - b.meanDeviation || (a.date < b.date ? -1 : 1));
    const drop = Math.floor(list.length * TRIM_FRACTION);
    kept.push(...list.slice(drop, list.length - drop));
  }
  return kept;
}

function pearson(xs: readonly number[], ys: readonly number[]): number {
  const n = xs.length;
  const mean = (v: readonly number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
    syy += (ys[i]! - my) ** 2;
  }
  if (sxx === 0 || syy === 0) return 0;
  return sxy / Math.sqrt(sxx * syy);
}

/** Bump `vN` to `vN+1`; anything else falls back to a suffixed tag. */
export function bumpVersion(version: string): string {
  const match = /^v(\d+)$/.exec(version);
  return match ? `v${Number(match[1]) + 1}` : `${version}-r1`;
}

/**
 * Refit weights + bounds against the surviving observations (see module
 * doc for the method). Returns `current` (same object, same version) when
 * the fit is degenerate or produces numerically identical numbers.
 */
export function refitWeights(
  current: DifficultyWeights,
  observations: readonly DateObservation[],
): DifficultyWeights {
  const trimmed = trimObservations(observations);
  if (trimmed.length < MIN_FIT_DATES) return current;
  const deviations = trimmed.map((o) => o.meanDeviation);

  const weights = {} as Record<MetricName, number>;
  const bounds = {} as DifficultyWeights['bounds'];
  let totalWeight = 0;
  for (const name of METRIC_NAMES) {
    const raw = trimmed.map((o) => o.metrics[name]);
    const min = Math.min(...raw);
    const max = Math.max(...raw);
    bounds[name] = max > min ? { min, max } : { ...current.bounds[name] };
    const w = Math.max(0, pearson(raw, deviations));
    weights[name] = w;
    totalWeight += w;
  }
  if (totalWeight <= 0) return current;
  for (const name of METRIC_NAMES) weights[name] = weights[name] / totalWeight;

  const unchanged = METRIC_NAMES.every(
    (name) =>
      weights[name] === current.weights[name] &&
      bounds[name].min === current.bounds[name].min &&
      bounds[name].max === current.bounds[name].max,
  );
  if (unchanged) return current;

  return { version: bumpVersion(current.version), weights, bounds };
}
