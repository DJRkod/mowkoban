/* The 'today' view (U9): the attempt flow for the current puzzle. Past dates
 * reuse AttemptFlow directly (U14's archive mounts it behind its own Ready
 * screen).
 *
 * The date is reactive on two seams. The visibility/focus recheck catches a
 * PWA suspended across a release, so it offers the NEW puzzle rather than
 * playing the old one as current. A timer armed on the next release instant
 * catches the other case: a tab left open and watched, where no visibility
 * event ever fires. Under local-midnight rollover an idle tab could sit on a
 * stale puzzle indefinitely; now that the boundary is a known instant, waiting
 * for it is exact.
 *
 * The AttemptFlow is keyed on the date, so a rollover remounts it; an
 * in-progress attempt for the old date stays resumable — it persists in
 * localStorage under its own date and the archive path serves it.
 */
import { Component, Show, createEffect, createSignal, onCleanup, onMount } from 'solid-js';
import { AttemptFlow } from './AttemptFlow';
import { currentPuzzleDate, nextReleaseMs } from './date';

export const TodayView: Component = () => {
  const [date, setDate] = createSignal(currentPuzzleDate());
  const recheck = () => setDate(currentPuzzleDate());

  let rolloverTimer: ReturnType<typeof setTimeout> | undefined;
  /** Re-arm on each release instant. One second of slack absorbs timer
   * imprecision so the wake-up lands after the boundary, not a tick before it. */
  const armRollover = () => {
    const delay = nextReleaseMs(Date.now()) - Date.now() + 1000;
    rolloverTimer = setTimeout(() => {
      recheck();
      armRollover();
    }, delay);
  };

  onMount(() => {
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('focus', recheck);
    armRollover();
  });
  onCleanup(() => {
    document.removeEventListener('visibilitychange', recheck);
    window.removeEventListener('focus', recheck);
    if (rolloverTimer !== undefined) clearTimeout(rolloverTimer);
  });

  // Fill the shell's top-bar date slot (U7 contract); tracks rollover.
  createEffect(() => {
    const slot = document.querySelector('[data-slot="date"]');
    if (slot) slot.textContent = date();
  });

  return (
    <section data-testid="view-today">
      <Show when={date()} keyed>
        {(d) => <AttemptFlow date={d} />}
      </Show>
    </section>
  );
};
