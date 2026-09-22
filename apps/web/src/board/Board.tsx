/* U8: the board itself — rendering, fences, player marker, unified input.
 *
 * The component is purely props-driven: all game state (BoardState) lives in
 * the parent, and every input is routed through game-core so the client can
 * never disagree with the server about legality:
 *
 *   input (tap / swipe / arrow / WASD)
 *     -> Direction (src/board/input.ts, pure classification)
 *     -> checkStep(level, state.player, direction)   [game-core]
 *     -> legal   : props.onMove(direction)     — parent applies applyMove and
 *                                                passes the new state back down
 *     -> illegal : props.onRejected?.(reason)  — no movement; brief shake,
 *                                                gated by --motion-duration
 *
 * Accessibility: role=grid/row/gridcell with per-tile aria-labels, and a
 * visually-hidden polite live region rendered from `props.announcement` — the
 * parent (U9) drives it with move results ("moved north", "blocked by fence",
 * "lawn complete").
 */
import {
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
  type Component,
  type JSX,
} from 'solid-js';
import {
  canonicalFence,
  checkStep,
  fenceSet,
  type BoardState,
  type Direction,
  type IllegalReason,
  type Level,
  type TileState,
} from '@mowkoban/game-core/engine';
import { tileClass, type TileState as CssTileState } from '../styles/tiles';
import { activeVariantCount } from '../styles/themes';
import { ArrowPad } from './ArrowPad';
import { directionBetween, directionFromKey, directionFromSwipe } from './input';
import './board.css';

export interface BoardProps {
  /** The immutable level (geometry, rocks, fences). */
  level: Level;
  /** Current board state; owned by the parent, updated via game-core applyMove. */
  state: BoardState;
  /** Called with the direction of every legal input; the parent applies it. */
  onMove: (direction: Direction) => void;
  /** Called instead of onMove when the engine rejects the attempted step. */
  onRejected?: ((reason: IllegalReason) => void) | undefined;
  /** Text for the polite live region (move results, completion). */
  announcement?: string | undefined;
  /** When true, all inputs are ignored (e.g. before start / after finish). */
  disabled?: boolean | undefined;
  /** Initial mower facing (default 'D'); completed-board views pass the
   * direction of the run's final move. */
  initialFacing?: Direction | undefined;
  /** Decorative overlay rendered inside the board's coordinate space (e.g.
   * the archived-day optimal path). Never passed by Replay. */
  overlay?: JSX.Element;
  /** Render the on-screen direction pad beneath the lawn (touch play).
   *
   * Opt-in rather than opt-out, and deliberately NOT derived from `disabled`:
   * the live board is disabled while a run submits but still wants its pad, and
   * the finished/archived board is a display surface that must never get one.
   * A future Board render site therefore gets no pad until it asks. */
  arrows?: boolean | undefined;
}

/** game-core TileState -> CSS tile state (src/styles/tiles.ts). */
const TILE_CSS: Record<TileState, 'rock' | 'mowed' | 'grass' | 'tallgrass'> = {
  Rock: 'rock',
  Mowed: 'mowed',
  Grass: 'grass',
  TallGrass: 'tallgrass',
};

const TILE_LABEL: Record<TileState, string> = {
  Rock: 'rock',
  Mowed: 'mowed',
  Grass: 'grass',
  TallGrass: 'tall grass',
};

export const Board: Component<BoardProps> = (props) => {
  const fences = createMemo(() => fenceSet(props.level));
  const [shaking, setShaking] = createSignal(false);
  let shakeTimer: ReturnType<typeof setTimeout> | undefined;

  // Per-cell art variant rolls, fixed once per level so tiles don't re-roll
  // mid-attempt: a mowed cell picks one of the active theme's mowed drawings
  // at random (breaks up monotony on large mowed areas), a rock one of its
  // rocks.
  //
  // The roll is stored as a raw FRACTION, not a resolved index, and the count
  // it is multiplied by is read from the active theme at lookup time. So the
  // rolls survive a theme switch but the resolved variants do not: a theme
  // declaring a different count repaints the lawn. That is the reshuffle KTD4
  // holds the calendar-driven switch to avoid mid-run, and the reason a
  // player's own switch is never held.
  const variantRolls = createMemo(() =>
    Array.from({ length: props.level.size.rows }, () =>
      Array.from({ length: props.level.size.cols }, () => Math.random()),
    ),
  );
  const variantFor = (state: CssTileState, row: number, col: number): number =>
    1 + Math.floor(variantRolls()[row]![col]! * activeVariantCount(state));

  // Mowrio faces the direction of the last attempted move (even a blocked
  // one — the mower turns toward a fence it bumps). Down = toward the viewer.
  const [facing, setFacing] = createSignal<Direction>(props.initialFacing ?? 'D');

  const dispatch = (direction: Direction) => {
    if (props.disabled) return;
    setFacing(direction);
    const check = checkStep(props.level, props.state.player, direction, fences());
    if (check.legal) {
      props.onMove(direction);
    } else {
      props.onRejected?.(check.reason);
      // Brief shake; the animation duration is the shared motion token, which
      // prefers-reduced-motion zeroes, so the shake respects reduced motion.
      clearTimeout(shakeTimer);
      setShaking(false);
      void document.body.offsetWidth; // reflow restarts the animation if already shaking
      setShaking(true);
      shakeTimer = setTimeout(() => setShaking(false), 350);
    }
  };

  // Keyboard: one window-scoped listener while mounted, so arrows/WASD work
  // without focusing the board; text inputs are left alone. Key repeats are
  // allowed to move (holding an arrow walks), matching desktop expectations.
  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
      return;
    }
    const direction = directionFromKey(event.key);
    if (!direction) return;
    event.preventDefault();
    dispatch(direction);
  };
  onMount(() => window.addEventListener('keydown', onKeyDown));
  onCleanup(() => {
    window.removeEventListener('keydown', onKeyDown);
    clearTimeout(shakeTimer);
  });

  // Pointer: one gesture at a time. pointerdown records the start position and
  // the tile under the pointer; pointerup classifies the gesture as a swipe
  // (past threshold, dominant axis) or a tap (dispatches towards the tapped
  // adjacent tile). touch-action: none (board.css) keeps the browser from
  // stealing the gesture for scrolling.
  let gesture: { pointerId: number; x: number; y: number; cell: { row: number; col: number } | null } | null = null;

  const cellFromEventTarget = (target: EventTarget | null) => {
    const el = target instanceof Element ? target.closest<HTMLElement>('[data-row][data-col]') : null;
    if (!el) return null;
    return { row: Number(el.dataset.row), col: Number(el.dataset.col) };
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.isPrimary === false) return;
    gesture = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      cell: cellFromEventTarget(event.target),
    };
  };

  const onPointerUp = (event: PointerEvent) => {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const { x, y, cell } = gesture;
    gesture = null;
    const swipe = directionFromSwipe(event.clientX - x, event.clientY - y);
    if (swipe) {
      dispatch(swipe);
      return;
    }
    if (!cell) return;
    const tap = directionBetween(props.state.player, cell);
    if (tap) dispatch(tap);
  };

  const onPointerCancel = () => {
    gesture = null;
  };

  const cellLabel = (row: number, col: number): string => {
    const tile = props.state.grid[row]![col]!;
    const player = props.state.player.row === row && props.state.player.col === col;
    return `Row ${row + 1}, column ${col + 1}: ${TILE_LABEL[tile]}${player ? ', player here' : ''}`;
  };

  return (
    /* Fragment, not a wrapper: the pad is a SIBLING of .board-frame, never a
     * child. The frame is the element that absorbs the play column's leftover
     * height, and the lawn derives its width from that height (`100cqh` in
     * board.css) — so a pad inside the frame would be counted as space the lawn
     * is allowed to fill, and the lawn would grow over it. Outside, the frame
     * measures "column height minus pad", which is the room the lawn really
     * has.
     *
     * `.board-play` wraps the pair. It is `display: contents` in portrait, so
     * it is invisible to layout and the frame and pad behave exactly as if it
     * were not there; in landscape it becomes the flex ROW that puts the lawn
     * beside the pad. One wrapper works on all three playing surfaces, whose
     * DOM shapes otherwise differ — the pad is a direct child of the section on
     * the daily board, but sits inside `.attempt__finish` on Replay and
     * `.tutorial__board` on the Tutorial. */
    <div class="board-play">
      <div
        class="board-frame"
        style={{ '--rows': props.level.size.rows, '--cols': props.level.size.cols }}
      >
        <div
          role="grid"
          aria-label={`Lawn, ${props.level.size.rows} by ${props.level.size.cols}`}
          tabindex="0"
          class="board"
          classList={{ 'board--shake': shaking(), 'board--disabled': props.disabled }}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
        >
          <For each={props.state.grid}>
            {(gridRow, row) => (
              <div role="row" class="board__row">
                <For each={gridRow}>
                  {(tile, col) => (
                    <div
                      role="gridcell"
                      class="board__cell"
                      data-row={row()}
                      data-col={col()}
                      aria-label={cellLabel(row(), col())}
                    >
                      <div
                        class={tileClass(TILE_CSS[tile], variantFor(TILE_CSS[tile], row(), col()))}
                      />
                    </div>
                  )}
                </For>
              </div>
            )}
          </For>
          {/* Fences: each half-fence sprite hugs one edge of its 16x16 tile, so
            a fence on a shared edge is always a PAIR — the near-edge sprite on
            each of the two cells. Canonical order makes [a, b] top/left-first:
            same-col pairs get bottom-on-a + top-on-b, same-row pairs get
            right-on-a + left-on-b. Decorative: state is in the aria labels. */}
          <For each={props.level.fences}>
            {(fence) => {
              const [a, b] = canonicalFence(fence);
              const horizontal = a.col === b.col; // vertical neighbours share a horizontal edge
              const at = (cell: { row: number; col: number }) => ({
                top: `${(cell.row / props.level.size.rows) * 100}%`,
                left: `${(cell.col / props.level.size.cols) * 100}%`,
              });
              return (
                <>
                  <div
                    class={`board__fence board__fence--${horizontal ? 'bottom' : 'right'}`}
                    aria-hidden="true"
                    style={at(a)}
                  />
                  <div
                    class={`board__fence board__fence--${horizontal ? 'top' : 'left'}`}
                    aria-hidden="true"
                    style={at(b)}
                  />
                </>
              );
            }}
          </For>
          {/* Player marker: compositor-only transform positioning so movement
            animates cheaply; --motion-duration gates it for reduced motion.
            Decorative — the player position is announced on its gridcell. */}
          <div
            class={`board__player board__player--${facing().toLowerCase()}`}
            aria-hidden="true"
            style={{
              transform: `translate(${props.state.player.col * 100}%, ${props.state.player.row * 100}%)`,
            }}
          />
          {props.overlay}
        </div>
        <div class="board__live visually-hidden" aria-live="polite">
          {props.announcement ?? ''}
        </div>
      </div>
      {/* Same `dispatch` the keyboard and pointer handlers use, so a pad press
          is legality-checked, shakes, and announces identically. */}
      <Show when={props.arrows}>
        <ArrowPad onPress={dispatch} disabled={props.disabled} />
      </Show>
    </div>
  );
};
