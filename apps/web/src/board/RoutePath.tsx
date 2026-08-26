/* Route annotation for completed boards: a rounded line through cell centres,
 * start dot, arrowhead at the finish. Rendered into the Board's overlay slot,
 * so it inherits the lawn's exact coordinate space. Never mounted in Replay or
 * on any pre-archival date — replay shows no annotations of any kind.
 *
 * Two variants share one walk (KTD5). The geometry is identical for both — the
 * same step-through-directions from `level.start` — and only presentation
 * differs, so duplicating the component would mean fixing any future
 * coordinate bug twice.
 *
 * The `own` variant is drawn at a small constant offset rather than directly on
 * the cell centres. A player who matched the optimal route exactly would
 * otherwise have their line hidden underneath it, which makes the toggle look
 * broken at the one moment the player most wants to see the answer: the two
 * run as visible parallel tracks where they agree, and diverge plainly where
 * they do not (R9/AE7).
 */
import { Component, Show } from 'solid-js';
import type { Direction, Level } from '@mowkoban/game-core/engine';

const STEP: Record<Direction, { dr: number; dc: number }> = {
  U: { dr: -1, dc: 0 },
  D: { dr: 1, dc: 0 },
  L: { dr: 0, dc: -1 },
  R: { dr: 0, dc: 1 },
};

const ANGLE: Record<Direction, number> = { R: 0, D: 90, L: 180, U: 270 };

/** Which route this is: the date's optimal one, or the player's own. */
export type RouteVariant = 'optimal' | 'own';

/** Cell-width offset from centre, so coincident routes stay separable. */
const OFFSET: Record<RouteVariant, number> = { optimal: 0, own: 0.11 };

export const RoutePath: Component<{
  level: Level;
  directions: Direction[];
  variant: RouteVariant;
}> = (props) => {
  /** Cell centres along the route, starting at the mower's start cell. */
  const points = () => {
    let { row, col } = props.level.start;
    const pts = [{ row, col }];
    for (const d of props.directions) {
      row += STEP[d].dr;
      col += STEP[d].dc;
      pts.push({ row, col });
    }
    return pts;
  };

  const offset = () => OFFSET[props.variant];
  const x = (p: { col: number }) => p.col + 0.5 + offset();
  const y = (p: { row: number }) => p.row + 0.5 + offset();
  const polyline = () =>
    points()
      .map((p) => `${x(p)},${y(p)}`)
      .join(' ');
  const last = () => points()[points().length - 1]!;
  const finalDirection = () => props.directions[props.directions.length - 1];

  return (
    <svg
      class={`board__path board__path--${props.variant}`}
      viewBox={`0 0 ${props.level.size.cols} ${props.level.size.rows}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <polyline points={polyline()} class="board__path-under" />
      <polyline points={polyline()} class="board__path-over" />
      <circle cx={x(points()[0]!)} cy={y(points()[0]!)} r="0.14" class="board__path-start" />
      {/* No arrowhead on an empty route: there is no final move to point the
          way it went, and a default direction would invent one. */}
      <Show when={finalDirection()}>
        {(direction) => (
          <g transform={`translate(${x(last())} ${y(last())}) rotate(${ANGLE[direction()]})`}>
            <path d="M -0.06 -0.16 L 0.2 0 L -0.06 0.16 Z" class="board__path-head" />
          </g>
        )}
      </Show>
    </svg>
  );
};
