/* U8 board tests: written before implementation (red-first).
 *
 * The Board component is purely props-driven: the parent owns BoardState and
 * routes every input through game-core's applyMove. The component itself only
 * classifies inputs (tap / swipe / key) into directions, pre-checks legality
 * with game-core's checkStep, and calls onMove or onRejected.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import {
  applyMove,
  createBoardState,
  type BoardState,
  type Direction,
  type IllegalReason,
  type Level,
} from '@mowkoban/game-core/engine';
import { Board } from '../src/board/Board';
import { tileClass } from '../src/styles/tiles';

afterEach(cleanup);

/* 3x3 fixture. Player starts at (1,0):
 *   up    (0,0) -> legal (Grass)
 *   right (1,1) -> Rock
 *   down  (2,0) -> blocked by a fence on the shared edge
 *   left        -> leaves the board
 */
function fixtureLevel(): Level {
  return {
    size: { rows: 3, cols: 3 },
    grid: [
      ['Grass', 'Grass', 'Grass'],
      ['Mowed', 'Rock', 'Grass'],
      ['Grass', 'Grass', 'Grass'],
    ],
    start: { row: 1, col: 0 },
    fences: [[{ row: 1, col: 0 }, { row: 2, col: 0 }]],
  };
}

function renderBoard(overrides: {
  state?: () => BoardState;
  onMove?: (d: Direction) => void;
  onRejected?: (r: IllegalReason) => void;
  announcement?: () => string;
  disabled?: () => boolean;
} = {}) {
  const level = fixtureLevel();
  const state = overrides.state ?? (() => createBoardState(level));
  return {
    level,
    ...render(() => (
      <Board
        level={level}
        state={state()}
        onMove={overrides.onMove ?? (() => {})}
        onRejected={overrides.onRejected}
        announcement={overrides.announcement?.()}
        disabled={overrides.disabled?.()}
      />
    )),
  };
}

function cell(container: HTMLElement, row: number, col: number): HTMLElement {
  const el = container.querySelector<HTMLElement>(
    `[role="gridcell"][data-row="${row}"][data-col="${col}"]`,
  );
  if (!el) throw new Error(`no gridcell at (${row},${col})`);
  return el;
}

function tap(el: HTMLElement) {
  fireEvent.pointerDown(el, { pointerId: 1, clientX: 10, clientY: 10, isPrimary: true });
  fireEvent.pointerUp(el, { pointerId: 1, clientX: 10, clientY: 10, isPrimary: true });
}

describe('board input (happy path)', () => {
  it('tap on a legal adjacent tile and ArrowUp both dispatch the same direction', () => {
    const moves: Direction[] = [];
    const { container, getByRole } = renderBoard({ onMove: (d) => moves.push(d) });

    tap(cell(container, 0, 0)); // tile above the player -> 'U'
    expect(moves).toEqual(['U']);

    fireEvent.keyDown(getByRole('grid'), { key: 'ArrowUp' });
    expect(moves).toEqual(['U', 'U']);
  });

  it('WASD keys map to the same directions the engine judges', () => {
    const moves: Direction[] = [];
    const rejections: IllegalReason[] = [];
    const { getByRole } = renderBoard({
      onMove: (d) => moves.push(d),
      onRejected: (r) => rejections.push(r),
    });
    const grid = getByRole('grid');
    fireEvent.keyDown(grid, { key: 'w' }); // up: legal
    fireEvent.keyDown(grid, { key: 'd' }); // right: rock
    fireEvent.keyDown(grid, { key: 's' }); // down: fenced
    fireEvent.keyDown(grid, { key: 'a' }); // left: off the board
    expect(moves).toEqual(['U']);
    expect(rejections).toEqual(['enters a rock', 'crosses a fence', 'leaves the board']);
  });

  it('a swipe past the threshold dispatches its dominant direction', () => {
    const moves: Direction[] = [];
    const { getByRole } = renderBoard({ onMove: (d) => moves.push(d) });
    const grid = getByRole('grid');
    // jsdom has no PointerEvent; a MouseEvent carries the coordinates.
    const pointer = (type: string, clientX: number, clientY: number) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
      Object.assign(event, { pointerId: 2, isPrimary: true });
      grid.dispatchEvent(event);
    };
    pointer('pointerdown', 100, 100);
    pointer('pointerup', 100, 30); // 70px upwards
    expect(moves).toEqual(['U']);
  });
});

describe('board input (illegal moves)', () => {
  it('tap on an adjacent rock tile calls onRejected, not onMove', () => {
    const moves: Direction[] = [];
    const rejections: IllegalReason[] = [];
    const { container } = renderBoard({
      onMove: (d) => moves.push(d),
      onRejected: (r) => rejections.push(r),
    });
    tap(cell(container, 1, 1)); // rock to the right of the player
    expect(moves).toEqual([]);
    expect(rejections).toEqual(['enters a rock']);
  });

  it('tap across a fenced edge calls onRejected with the fence reason', () => {
    const moves: Direction[] = [];
    const rejections: IllegalReason[] = [];
    const { container } = renderBoard({
      onMove: (d) => moves.push(d),
      onRejected: (r) => rejections.push(r),
    });
    tap(cell(container, 2, 0)); // below the player, but fenced
    expect(moves).toEqual([]);
    expect(rejections).toEqual(['crosses a fence']);
  });

  it('tap on a non-adjacent tile does nothing', () => {
    const moves: Direction[] = [];
    const rejections: IllegalReason[] = [];
    const { container } = renderBoard({
      onMove: (d) => moves.push(d),
      onRejected: (r) => rejections.push(r),
    });
    tap(cell(container, 2, 2));
    expect(moves).toEqual([]);
    expect(rejections).toEqual([]);
  });

  it('dispatches nothing when disabled', () => {
    const moves: Direction[] = [];
    const rejections: IllegalReason[] = [];
    const { container, getByRole } = renderBoard({
      onMove: (d) => moves.push(d),
      onRejected: (r) => rejections.push(r),
      disabled: () => true,
    });
    tap(cell(container, 0, 0));
    fireEvent.keyDown(getByRole('grid'), { key: 'ArrowUp' });
    expect(moves).toEqual([]);
    expect(rejections).toEqual([]);
  });
});

describe('props-driven rendering (no internal desync)', () => {
  it('rapid sequential inputs dispatch in order while the DOM keeps rendering the props state', () => {
    const moves: Direction[] = [];
    // Props never change during this burst: the component must not move the
    // player on its own, however many inputs arrive.
    const { container, getByRole } = renderBoard({ onMove: (d) => moves.push(d) });
    const grid = getByRole('grid');
    fireEvent.keyDown(grid, { key: 'ArrowUp' });
    fireEvent.keyDown(grid, { key: 'ArrowUp' });
    tap(cell(container, 0, 0));
    expect(moves).toEqual(['U', 'U', 'U']);
    // Player still where the props say it is.
    expect(cell(container, 1, 0).getAttribute('aria-label')).toContain('player');
    expect(cell(container, 0, 0).getAttribute('aria-label')).not.toContain('player');
  });
});

describe('integration with game-core', () => {
  it('a scripted 3-move sequence driven by applyMove keeps DOM classes equal to the engine grid', () => {
    const level = fixtureLevel();
    const [state, setState] = createSignal(createBoardState(level));
    const onMove = (d: Direction) => {
      const result = applyMove(level, state(), d);
      if (result.legal) setState(result.state);
    };
    const { container, getByRole } = render(() => (
      <Board level={level} state={state()} onMove={onMove} />
    ));
    const grid = getByRole('grid');
    const stateToClass = { Rock: 'rock', Mowed: 'mowed', Grass: 'grass', TallGrass: 'tallgrass' } as const;
    const assertDomMatchesEngine = () => {
      for (let r = 0; r < level.size.rows; r++) {
        for (let c = 0; c < level.size.cols; c++) {
          // Exact match on the base state class; a per-cell art variant class
          // (e.g. tile--mowed-3) may follow it and is not engine state.
          const expected = tileClass(stateToClass[state().grid[r]![c]!]);
          const tile = cell(container, r, c).querySelector('.tile');
          expect(tile, `tile (${r},${c})`).toBeTruthy();
          expect(tile!.className, `tile (${r},${c})`).toMatch(new RegExp(`^${expected}( |$)`));
        }
      }
      const player = state().player;
      expect(cell(container, player.row, player.col).getAttribute('aria-label')).toContain('player');
    };

    for (const key of ['ArrowUp', 'ArrowRight', 'ArrowRight'] as const) {
      fireEvent.keyDown(grid, { key });
      assertDomMatchesEngine();
    }
    // Engine says the player walked U, R, R from (1,0).
    expect(state().player).toEqual({ row: 0, col: 2 });
    expect(state().grid[0]).toEqual(['Mowed', 'Mowed', 'Mowed']);
  });
});

describe('accessibility', () => {
  it('exposes grid/row/gridcell semantics and reflects the player position in aria', () => {
    const { container, getByRole } = renderBoard();
    expect(getByRole('grid')).toBeTruthy();
    expect(container.querySelectorAll('[role="row"]').length).toBe(3);
    expect(container.querySelectorAll('[role="gridcell"]').length).toBe(9);
    const playerCell = cell(container, 1, 0);
    expect(playerCell.getAttribute('aria-label')).toMatch(/player/i);
    // Tile state is described too.
    expect(cell(container, 1, 1).getAttribute('aria-label')).toMatch(/rock/i);
  });

  it('renders a polite live region fed by the announcement prop', () => {
    const [announcement, setAnnouncement] = createSignal('');
    const { container } = renderBoard({ announcement });
    const live = container.querySelector('[aria-live="polite"]');
    expect(live).toBeTruthy();
    setAnnouncement('moved north');
    expect(live!.textContent).toBe('moved north');
  });
});
