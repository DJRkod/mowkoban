/* Arrow pad (mockups/arrow-pad variant 07): on-screen direction controls.
 *
 * The pad's whole design claim is that it is not a second input path — it
 * funnels into the same Board.dispatch that keys, taps and swipes use, so
 * legality, rejection and the disabled state cannot drift between them. These
 * tests are written against that claim: every one of them would still pass if
 * the pad merely rendered, so each also pins the shared behaviour.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@solidjs/testing-library';
import {
  createBoardState,
  type BoardState,
  type Direction,
  type IllegalReason,
  type Level,
} from '@mowkoban/game-core/engine';
import { Board } from '../src/board/Board';

afterEach(cleanup);

/* Same 3x3 fixture as board.test.tsx. Player starts at (1,0):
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
  arrows?: boolean;
  state?: BoardState;
  onMove?: (d: Direction) => void;
  onRejected?: (r: IllegalReason) => void;
  disabled?: boolean;
} = {}) {
  const level = fixtureLevel();
  return {
    level,
    ...render(() => (
      <Board
        level={level}
        state={overrides.state ?? createBoardState(level)}
        onMove={overrides.onMove ?? (() => {})}
        onRejected={overrides.onRejected}
        disabled={overrides.disabled}
        arrows={overrides.arrows}
      />
    )),
  };
}

const KEY_NAMES = ['Move up', 'Move down', 'Move left', 'Move right'];

describe('arrow pad rendering', () => {
  it('renders one labelled button per direction when arrows is set', () => {
    const { getByRole } = renderBoard({ arrows: true });
    for (const name of KEY_NAMES) {
      expect(getByRole('button', { name })).toBeTruthy();
    }
  });

  it('renders NO pad by default, so a display-only board never gets one', () => {
    // The finished/archived board (AttemptFlow) passes `disabled` with a no-op
    // onMove and must stay a display surface. `arrows` is opt-in precisely so a
    // new Board render site cannot inherit a pad by accident.
    const { queryByRole } = renderBoard();
    for (const name of KEY_NAMES) {
      expect(queryByRole('button', { name })).toBeNull();
    }
  });

  it('groups the keys under one accessible name', () => {
    const { getByRole } = renderBoard({ arrows: true });
    expect(getByRole('group', { name: 'Direction controls' })).toBeTruthy();
  });

  it('leaves the centre of the cross empty', () => {
    // The empty centre is the dead zone that makes a mis-aimed thumb land on
    // nothing rather than on the opposite direction — the reason this variant
    // was chosen over one with Undo in the middle (mockups/arrow-pad, 09).
    const { container } = renderBoard({ arrows: true });
    expect(container.querySelectorAll('.arrowpad button')).toHaveLength(4);
  });
});

describe('arrow pad shares the board input funnel', () => {
  it('a legal press calls onMove with that direction', () => {
    const moves: Direction[] = [];
    const { getByRole } = renderBoard({ arrows: true, onMove: (d) => moves.push(d) });
    fireEvent.click(getByRole('button', { name: 'Move up' }));
    expect(moves).toEqual(['U']);
  });

  it('presses are legality-checked, not just forwarded', () => {
    // If the pad called onMove directly instead of going through dispatch,
    // every one of these would move and none would reject.
    const moves: Direction[] = [];
    const rejections: IllegalReason[] = [];
    const { getByRole } = renderBoard({
      arrows: true,
      onMove: (d) => moves.push(d),
      onRejected: (r) => rejections.push(r),
    });
    fireEvent.click(getByRole('button', { name: 'Move right' })); // rock
    fireEvent.click(getByRole('button', { name: 'Move down' })); // fence
    fireEvent.click(getByRole('button', { name: 'Move left' })); // off the board
    expect(moves).toEqual([]);
    expect(rejections).toEqual(['enters a rock', 'crosses a fence', 'leaves the board']);
  });

  it('a press turns the mower even when the move is refused', () => {
    // dispatch() sets facing before checking legality, so the mower turns toward
    // a fence it bumps. Reached through the pad, this proves the press ran the
    // shared path rather than an early-returning shortcut.
    const { getByRole, container } = renderBoard({ arrows: true });
    expect(container.querySelector('.board__player--d')).toBeTruthy(); // default facing
    fireEvent.click(getByRole('button', { name: 'Move right' })); // into the rock
    expect(container.querySelector('.board__player--r')).toBeTruthy();
  });

  it('a refused press shakes the board', () => {
    const { getByRole, container } = renderBoard({ arrows: true });
    expect(container.querySelector('.board--shake')).toBeNull();
    fireEvent.click(getByRole('button', { name: 'Move right' })); // into the rock
    expect(container.querySelector('.board--shake')).toBeTruthy();
  });
});

describe('arrow pad disabled state', () => {
  it('marks every key disabled when the board is disabled', () => {
    const { getByRole } = renderBoard({ arrows: true, disabled: true });
    for (const name of KEY_NAMES) {
      expect((getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it('a press on a disabled board moves nothing', () => {
    // Two independent mechanisms stop this: the disabled attribute (jsdom does
    // not deliver a click to a disabled button) and dispatch()'s own early
    // return on `disabled`. Mutation-tested: removing either one alone leaves
    // this green, and only removing BOTH reddens it. So it pins the conjunction
    // — "a disabled pad cannot move the mower" — not either guard individually.
    // The test above is what pins the attribute specifically.
    const moves: Direction[] = [];
    const rejections: IllegalReason[] = [];
    const { getByRole } = renderBoard({
      arrows: true,
      disabled: true,
      onMove: (d) => moves.push(d),
      onRejected: (r) => rejections.push(r),
    });
    fireEvent.click(getByRole('button', { name: 'Move up' })); // legal if enabled
    expect(moves).toEqual([]);
    expect(rejections).toEqual([]);
  });
});
