/* U7: when the next puzzle arrives, said two ways.
 *
 * Under local-midnight rollover neither of these was expressible. "Midnight"
 * was already the reader's own midnight, so a countdown was just a clock and
 * a stated release time would have been wrong for everyone. A single global
 * release instant makes both exact, and makes them necessary: outside Central
 * the puzzle no longer lands at a time the reader can guess.
 */
import { Component, Show, createSignal, onCleanup, onMount } from 'solid-js';
import { nextReleaseMs } from './date';

/** Warn a player mid-attempt this long before their window closes (R14). */
export const CLOSING_SOON_MS = 5 * 60_000;

/** `H:MM:SS` for a positive span, clamped at zero. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** The next release instant as a time of day in the viewer's own timezone.
 *
 * Derived from the actual instant rather than stated as a constant. A fixed
 * string would be wrong twice a year for every reader outside US Central,
 * whose clocks do not move when Central's do. */
export function localReleaseTime(now: Date = new Date()): string {
  return new Date(nextReleaseMs(now.getTime())).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** A clock that ticks once a second, for predicates that must invalidate when
 * a boundary passes.
 *
 * Solid tracks signals, not wall time, so `isRouteRevealed(date, Date.now())`
 * inside a computation never re-runs just because time moved. Reading this
 * instead makes such a predicate reactive. */
export function useNowTick(): () => number {
  const [now, setNow] = createSignal(Date.now());
  let timer: ReturnType<typeof setInterval> | undefined;
  onMount(() => {
    timer = setInterval(() => setNow(Date.now()), 1000);
  });
  onCleanup(() => {
    if (timer !== undefined) clearInterval(timer);
  });
  return now;
}

/** Milliseconds until the next release, from a signal that ticks each second. */
export function useTimeToNextRelease(): () => number {
  const now = useNowTick();
  return () => nextReleaseMs(now()) - now();
}

/** "Next puzzle in 3:42:10." Shown where a player asks it: the Ready screen
 * and the finished-day recap. Deliberately not in the topbar, which also
 * renders over the archive and the tutorial, where a ticking clock belongs to
 * nothing on screen. */
export const NextPuzzleCountdown: Component = () => {
  const remaining = useTimeToNextRelease();
  return (
    <p class="attempt__next" data-testid="next-puzzle">
      Next puzzle in {formatCountdown(remaining())}.
    </p>
  );
};

/** The closing warning for an attempt in progress (R14). A player who runs out
 * of window records late, so say so before it happens rather than after. */
export const ClosingSoonNotice: Component = () => {
  const remaining = useTimeToNextRelease();
  return (
    <Show when={remaining() > 0 && remaining() <= CLOSING_SOON_MS}>
      <p class="attempt__closing" role="status" data-testid="closing-soon">
        This puzzle closes in {formatCountdown(remaining())}. Finish before then or it records as
        late.
      </p>
    </Show>
  );
};
