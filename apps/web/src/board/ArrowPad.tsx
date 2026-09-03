/* On-screen direction pad for touch play (mockups/arrow-pad, variant 07).
 *
 * A fourth way into the SAME funnel every other input uses: the pad classifies
 * nothing and judges nothing, it just names a Direction and hands it to the
 * caller. Board.tsx passes its own `dispatch`, so a pad press is checked by
 * game-core's checkStep exactly like a key, tap or swipe — an illegal press
 * shakes and announces rather than moving, with no second code path to keep in
 * step.
 *
 * It is additive: swipe and tap-a-neighbouring-tile still work. On a 16x16
 * fifth-Sunday board a tile is ~22px on a phone, so tap-per-tile falls under
 * the 44px minimum the rest of the app keeps; these targets do not shrink with
 * the board (GitHub issue #23).
 */
import { For, type Component } from 'solid-js';
import type { Direction } from '@mowkoban/game-core/engine';

/** Reading order is deliberate: the grid areas place them, so the DOM order is
 * free to be the one a screen reader should hear. */
const KEYS: { direction: Direction; label: string; glyph: string; area: string }[] = [
  { direction: 'U', label: 'Move up', glyph: '▲', area: 'u' },
  { direction: 'L', label: 'Move left', glyph: '◀', area: 'l' },
  { direction: 'R', label: 'Move right', glyph: '▶', area: 'r' },
  { direction: 'D', label: 'Move down', glyph: '▼', area: 'd' },
];

export interface ArrowPadProps {
  /** Called with the pressed direction. Board passes `dispatch`, so legality
   * is checked in exactly one place for every input kind. */
  onPress: (direction: Direction) => void;
  /** Mirrors the board's own disabled state (pre-start, submitting, finished). */
  disabled?: boolean | undefined;
}

export const ArrowPad: Component<ArrowPadProps> = (props) => (
  <div class="arrowpad" role="group" aria-label="Direction controls">
    <For each={KEYS}>
      {(key) => (
        <button
          type="button"
          class={`arrowpad__key arrowpad__key--${key.area}`}
          aria-label={key.label}
          disabled={props.disabled}
          onClick={() => props.onPress(key.direction)}
        >
          {/* The glyph is decoration: the accessible name is the aria-label,
              and an unlabelled arrow character reads as junk in a screen
              reader's controls list. */}
          <span aria-hidden="true">{key.glyph}</span>
        </button>
      )}
    </For>
  </div>
);
