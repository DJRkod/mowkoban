/**
 * Proxy difficulty metrics (U4, KTD9) computed from a level and its stored
 * optimal solution route. Pure functions over engine types; no randomness.
 */
import { fenceSet } from '../engine/board.js';
import { checkStep, type Direction } from '../engine/step.js';
import { canonicalFences, type Cell, type Level } from '../level.js';

export interface DifficultyMetrics {
  /** Tiles that must be stood on twice. */
  tallGrassCount: number;
  /** Distinct fenced edges (canonical, duplicates removed). */
  fenceCount: number;
  /** Tiles the solution route stands on more than once. */
  routeSelfCrossings: number;
  /**
   * Fraction of route steps taken from a decision point: a tile with three
   * or more legal onward moves at that moment.
   *
   * Chosen definition: the dynamic one from the plan ("legal onward moves at
   * that moment"). In Mowkoban it is also exact and cheap, because move
   * legality depends only on bounds, rocks, and fences — mowing never
   * changes what is legal (`checkStep` never reads grass state) — so a
   * tile's legal-move count is constant for the whole game and the dynamic
   * definition coincides with the static "non-rock, non-fenced neighbors"
   * count evaluated at each route position. We keep the per-step phrasing so
   * the metric stays correct if legality ever becomes state-dependent.
   */
  decisionPointDensity: number;
}

const DIRECTIONS: readonly Direction[] = ['U', 'D', 'L', 'R'];

/**
 * Compute the proxy metrics for a level and its solution route (the cells
 * the player stands on, start first, as produced by `generateLevel`).
 */
export function computeMetrics(level: Level, route: readonly Cell[]): DifficultyMetrics {
  let tallGrassCount = 0;
  for (const row of level.grid) {
    for (const tile of row) if (tile === 'TallGrass') tallGrassCount++;
  }

  const fenceCount = canonicalFences(level.fences).length;

  const visits = new Map<string, number>();
  for (const cell of route) {
    const key = `${cell.row},${cell.col}`;
    visits.set(key, (visits.get(key) ?? 0) + 1);
  }
  let routeSelfCrossings = 0;
  for (const count of visits.values()) if (count > 1) routeSelfCrossings++;

  const fences = fenceSet(level);
  const steps = route.length - 1;
  let decisionSteps = 0;
  for (let i = 0; i < steps; i++) {
    const from = route[i]!;
    let legal = 0;
    for (const direction of DIRECTIONS) {
      if (checkStep(level, from, direction, fences).legal) legal++;
    }
    if (legal >= 3) decisionSteps++;
  }
  const decisionPointDensity = steps > 0 ? decisionSteps / steps : 0;

  return { tallGrassCount, fenceCount, routeSelfCrossings, decisionPointDensity };
}
