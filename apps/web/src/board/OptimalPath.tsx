/* Optimal-route annotation for ARCHIVED completed boards only: a rounded
 * gold line through cell centers, start dot, arrowhead at the finish.
 * Rendered into the Board's overlay slot, so it inherits the lawn's exact
 * coordinate space. Never mounted in Replay or on any pre-archival date —
 * replay shows no annotations of any kind. */
import { Component } from 'solid-js';
import type { Direction, Level } from '@mowkoban/game-core/engine';

const STEP: Record<Direction, { dr: number; dc: number }> = {
  U: { dr: -1, dc: 0 },
  D: { dr: 1, dc: 0 },
  L: { dr: 0, dc: -1 },
  R: { dr: 0, dc: 1 },
};

const ANGLE: Record<Direction, number> = { R: 0, D: 90, L: 180, U: 270 };

export const OptimalPath: Component<{ level: Level; directions: Direction[] }> = (props) => {
  /** Cell centers along the route, starting at the mower's start cell. */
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

  const x = (p: { col: number }) => p.col + 0.5;
  const y = (p: { row: number }) => p.row + 0.5;
  const polyline = () =>
    points()
      .map((p) => `${x(p)},${y(p)}`)
      .join(' ');
  const last = () => points()[points().length - 1]!;

  return (
    <svg
      class="board__path"
      viewBox={`0 0 ${props.level.size.cols} ${props.level.size.rows}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <polyline points={polyline()} class="board__path-under" />
      <polyline points={polyline()} class="board__path-over" />
      <circle cx={x(points()[0]!)} cy={y(points()[0]!)} r="0.14" class="board__path-start" />
      <g
        transform={`translate(${x(last())} ${y(last())}) rotate(${
          ANGLE[props.directions[props.directions.length - 1] ?? 'R']
        })`}
      >
        <path d="M -0.06 -0.16 L 0.2 0 L -0.06 0.16 Z" class="board__path-head" />
      </g>
    </svg>
  );
};
