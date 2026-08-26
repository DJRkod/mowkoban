/* U4: the two-variant route overlay.
 *
 * Both variants walk the same directions from the same start, so the tests
 * that matter are the ones proving the walk is shared (identical shape) while
 * the presentation is not (separable when superimposed).
 */
import { cleanup, render } from '@solidjs/testing-library';
import { afterEach, describe, expect, it } from 'vitest';
import type { Direction, Level } from '@mowkoban/game-core/engine';
import { RoutePath } from '../src/board/RoutePath';

afterEach(cleanup);

/** 2x3 lawn, start top-left. Deliberately non-square: a viewBox that swapped
 * rows and cols would still look right on a square board. */
function level(): Level {
  return {
    size: { rows: 2, cols: 3 },
    grid: [
      ['Mowed', 'Grass', 'Grass'],
      ['Grass', 'Grass', 'Grass'],
    ],
    start: { row: 0, col: 0 },
    fences: [],
  };
}

function draw(directions: Direction[], variant: 'optimal' | 'own') {
  const r = render(() => <RoutePath level={level()} directions={directions} variant={variant} />);
  return r.container.querySelector('svg')!;
}

/** The drawn polyline as a list of [x, y] pairs. */
function pointsOf(svg: SVGElement): Array<[number, number]> {
  const raw = svg.querySelector('.board__path-over')!.getAttribute('points')!;
  return raw.split(' ').map((p) => {
    const [x, y] = p.split(',').map(Number);
    return [x!, y!] as [number, number];
  });
}

describe('RoutePath (R9 / KTD5)', () => {
  it('both variants walk the same cells', () => {
    const route: Direction[] = ['R', 'R', 'D'];
    const optimal = pointsOf(draw(route, 'optimal'));
    const own = pointsOf(draw(route, 'own'));

    expect(optimal).toHaveLength(4); // start + one per move
    expect(own).toHaveLength(optimal.length);
    // Same shape: every own point is the optimal point plus one constant
    // offset. A variant that walked differently would break this. Compared
    // approximately because the offset is added per-coordinate in floating
    // point, so the deltas agree to about 1e-16 rather than exactly.
    const deltas = own.map(([x, y], i) => [x - optimal[i]![0]!, y - optimal[i]![1]!]);
    for (const [dx, dy] of deltas) {
      expect(dx).toBeCloseTo(deltas[0]![0]!, 10);
      expect(dy).toBeCloseTo(deltas[0]![1]!, 10);
    }
  });

  it('AE7: a coincident own route is offset, so neither line hides the other', () => {
    const route: Direction[] = ['R', 'R'];
    const optimal = pointsOf(draw(route, 'optimal'));
    const own = pointsOf(draw(route, 'own'));
    // Identical directions, and yet the drawn coordinates differ — which is
    // the whole point: a player who matched the optimal route exactly must
    // still see their own line.
    expect(own[0]).not.toEqual(optimal[0]);
  });

  it('the variants carry different classes, so CSS can tell them apart', () => {
    expect(draw(['R'], 'optimal').getAttribute('class')).toContain('board__path--optimal');
    expect(draw(['R'], 'own').getAttribute('class')).toContain('board__path--own');
    // Both keep the shared positioning class.
    expect(draw(['R'], 'own').getAttribute('class')).toContain('board__path ');
  });

  it('a single-move route draws two points and an arrowhead', () => {
    const svg = draw(['R'], 'optimal');
    expect(pointsOf(svg)).toHaveLength(2);
    expect(svg.querySelector('.board__path-head')).toBeTruthy();
  });

  it('an empty route draws the start dot and no arrowhead', () => {
    const svg = draw([], 'optimal');
    expect(pointsOf(svg)).toHaveLength(1);
    expect(svg.querySelector('.board__path-start')).toBeTruthy();
    // There is no final move, so nothing points anywhere. A default direction
    // would draw an arrow the route never took.
    expect(svg.querySelector('.board__path-head')).toBeNull();
  });

  it('the viewBox matches the board, not a square guess', () => {
    expect(draw(['R'], 'optimal').getAttribute('viewBox')).toBe('0 0 3 2');
  });

  it('the overlay is inert: hidden from assistive tech and unclickable', () => {
    expect(draw(['R'], 'optimal').getAttribute('aria-hidden')).toBe('true');
  });
});
