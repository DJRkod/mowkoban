/* The optional tutorial (`#/tutorial`), reached from How to Play.
 *
 * It exists for two failures the Ready screen's six bullets do not cover:
 *
 *   1. A newcomer's first board can be a 16x16 Sunday. The tutorial lawn is
 *      the smallest the generator makes (3x3, 9 optimal moves) — somewhere to
 *      learn the rules that isn't today's puzzle.
 *   2. The bullets NAME the tile types but never point at them. A player who
 *      cannot tell tall grass from grass burns moves and reads it as the
 *      game's fault. The legend identifies each one in the active theme's own
 *      art (see legend.ts for why it renders through the board's classes).
 *
 * Nothing here is scored: no clock, no persistence, no submission, no result.
 * Undo and restart are on, so a player can hunt the optimal route — the same
 * bargain Replay offers. Because the tutorial is its own route, opening it
 * from the Ready screen cannot start the daily clock: the attempt's timer only
 * begins on Start, which lives on a screen this one has replaced.
 */
import {
  Component,
  For,
  Match,
  Show,
  Switch,
  createSignal,
  onCleanup,
  onMount,
} from 'solid-js';
import {
  applyMove,
  createBoardState,
  isComplete,
  type BoardState,
  type Direction,
} from '@mowkoban/game-core/engine';
import { Board } from '../board/Board';
import { DIRECTION_WORD, REJECT_WORD } from '../board/announce';
import { tileClass } from '../styles/tiles';
import { preloadAllThemeArt } from '../styles/themes';
import { LEGEND_ROWS, type LegendRow } from './legend';
import { TUTORIAL_LEVEL, TUTORIAL_OPTIMAL_MOVES } from './level';
import './tutorial.css';

/** One legend swatch, built from the board's own classes so the active theme
 * styles it with no lookup here. A fence needs two cells: it lives on the edge
 * BETWEEN tiles, which one cell cannot show. */
const Swatch: Component<{ row: LegendRow }> = (props) => (
  <Switch>
    <Match when={props.row.swatch === 'tile'}>
      <div class="tutorial-legend__swatch" aria-hidden="true">
        <div class={props.row.className} />
      </div>
    </Match>
    <Match when={props.row.swatch === 'player'}>
      <div class="tutorial-legend__swatch" aria-hidden="true">
        <div class={tileClass('mowed')} />
        <div class={props.row.className} />
      </div>
    </Match>
    <Match when={props.row.swatch === 'fence'}>
      <div
        class="tutorial-legend__swatch tutorial-legend__swatch--pair"
        aria-hidden="true"
      >
        <div class={tileClass('grass')} />
        <div class={tileClass('grass')} />
        {/* Exactly how Board.tsx draws a fence: the near-edge half on each of
            the two cells, meeting on the shared grid line. */}
        <div
          class={`${props.row.className} board__fence--right`}
          style={{ top: '0%', left: '0%' }}
        />
        <div
          class={`${props.row.className} board__fence--left`}
          style={{ top: '0%', left: '50%' }}
        />
      </div>
    </Match>
  </Switch>
);

const Legend: Component = () => (
  <section class="tutorial__legend" aria-labelledby="tutorial-legend-heading">
    <h3 id="tutorial-legend-heading">What's on a lawn</h3>
    <ul class="tutorial-legend">
      <For each={LEGEND_ROWS}>
        {(row) => (
          <li class="tutorial-legend__row" data-legend={row.id}>
            <Swatch row={row} />
            <div class="tutorial-legend__text">
              <strong>{row.name}</strong>
              <span>{row.rule}</span>
            </div>
          </li>
        )}
      </For>
    </ul>
  </section>
);

export const TutorialView: Component = () => {
  // Full state history: index 0 is the fresh lawn, the last entry is current.
  const [history, setHistory] = createSignal<BoardState[]>([
    createBoardState(TUTORIAL_LEVEL),
  ]);
  const [announcement, setAnnouncement] = createSignal('');
  const state = () => history()[history().length - 1]!;
  const count = () => history().length - 1;
  const complete = () => isComplete(state().grid);

  const setModeSlot = (text: string) => {
    const slot = document.querySelector('[data-slot="mode"]');
    if (slot) slot.textContent = text;
  };

  const onMove = (direction: Direction) => {
    const result = applyMove(TUTORIAL_LEVEL, state(), direction);
    if (!result.legal) return;
    setHistory((h) => [...h, result.state]);
    setAnnouncement(
      isComplete(result.state.grid) ? 'lawn complete' : `moved ${DIRECTION_WORD[direction]}`,
    );
  };

  const undo = () => {
    if (count() === 0) return;
    setHistory((h) => h.slice(0, -1));
    setAnnouncement('move undone');
  };

  const restart = () => {
    setHistory([createBoardState(TUTORIAL_LEVEL)]);
    setAnnouncement('board reset');
  };

  // Z = undo, matching Replay (and the Board's own arrow/WASD listener guards).
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'z' && event.key !== 'Z') return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable)
    ) {
      return;
    }
    event.preventDefault();
    undo();
  };

  onMount(() => {
    window.addEventListener('keydown', onKeyDown);
    setModeSlot('Tutorial (not scored)');
    // The tutorial can be entered directly; warm the art so the lawn does not
    // pop in tile by tile. Idempotent, and no clock is running here anyway.
    preloadAllThemeArt();
  });
  onCleanup(() => {
    window.removeEventListener('keydown', onKeyDown);
    setModeSlot('');
  });

  return (
    <section data-testid="view-tutorial" class="tutorial">
      <h2>Tutorial</h2>
      <p class="tutorial__intro">
        The smallest practice lawn there is. Nothing here is scored or timed. Today's puzzle
        stays untouched. Mow the whole lawn in {TUTORIAL_OPTIMAL_MOVES} moves to match the
        optimal route.
      </p>

      <Legend />

      <div class="tutorial__hud">
        <span>
          {count()} {count() === 1 ? 'move' : 'moves'}
        </span>
        <span>optimal {TUTORIAL_OPTIMAL_MOVES}</span>
      </div>

      <div class="tutorial__board">
        <Board
          level={TUTORIAL_LEVEL}
          state={state()}
          onMove={onMove}
          onRejected={(reason) => setAnnouncement(REJECT_WORD[reason])}
          announcement={announcement()}
          disabled={complete()}
        />
      </div>

      <Show when={complete()}>
        <p role="status" data-testid="tutorial-complete" class="tutorial__complete">
          <Show
            when={count() > TUTORIAL_OPTIMAL_MOVES}
            fallback={<>Lawn complete in {count()}. That's the optimal route. 🏆</>}
          >
            Lawn complete in {count()} moves. That's {count() - TUTORIAL_OPTIMAL_MOVES} over the
            optimal {TUTORIAL_OPTIMAL_MOVES}. Restart and try to trim it.
          </Show>
        </p>
      </Show>

      <p class="tutorial__hint">Arrow keys, WASD, tap a neighbouring tile, or swipe.</p>

      <div class="actions">
        <button type="button" onClick={undo} disabled={count() === 0}>
          Undo (Z)
        </button>
        <button type="button" onClick={restart}>
          Restart
        </button>
        <a class="tutorial__back" href="#/">
          Back to today's puzzle
        </a>
      </div>
    </section>
  );
};
