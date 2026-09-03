/* The optional tutorial (`#/tutorial`), reached from How to Play.
 *
 * It exists for the failure the Ready screen's rules do not cover: a
 * newcomer's first board can be a 16x16 Sunday. The tutorial lawn is the
 * smallest the generator makes (3x3, 9 optimal moves) — somewhere to learn the
 * rules that isn't today's puzzle.
 *
 * It used to also carry a legend naming every tile and its rule. That moved:
 * the Ready screen's How-to-play rules now show the art beside the rule that
 * needs it (board/legend.ts, board/Swatch.tsx), which puts the picture where
 * the player already is instead of behind a second navigation.
 *
 * Nothing here is scored: no clock, no persistence, no submission, no result.
 * Undo and restart are on, so a player can hunt the optimal route — the same
 * bargain Replay offers. Because the tutorial is its own route, opening it
 * from the Ready screen cannot start the daily clock: the attempt's timer only
 * begins on Start, which lives on a screen this one has replaced.
 */
import { Component, Show, createSignal, onCleanup, onMount } from 'solid-js';
import {
  applyMove,
  createBoardState,
  isComplete,
  type BoardState,
  type Direction,
} from '@mowkoban/game-core/engine';
import { Board } from '../board/Board';
import { DIRECTION_WORD, REJECT_WORD } from '../board/announce';
import { preloadAllThemeArt } from '../styles/themes';
import { TUTORIAL_LEVEL, TUTORIAL_OPTIMAL_MOVES } from './level';
import './tutorial.css';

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
        Mow the whole lawn in {TUTORIAL_OPTIMAL_MOVES} moves to match the optimal route.
      </p>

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
          arrows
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

      <p class="tutorial__hint">
        Use the arrow buttons, or arrow keys, WASD, tap a neighboring tile, or swipe.
      </p>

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
