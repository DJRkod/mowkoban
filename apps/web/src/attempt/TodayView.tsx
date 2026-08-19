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
 * Both seams are held while a run is in progress. AttemptFlow is keyed on the
 * date, so swapping it disposes the live board — harmless between runs and
 * destructive during one. Before the armed timer existed, neither seam could
 * fire mid-run: a player actively playing a focused tab generates no
 * visibility or focus event. The timer removed that accident, so the guard is
 * now explicit. A held rollover applies the moment the run ends; the finished
 * date keeps recording late, which is what the closing warning promised.
 */
import { Component, Show, createEffect, createSignal, onCleanup, onMount } from 'solid-js';
import { AttemptFlow } from './AttemptFlow';
import { currentPuzzleDate, nextReleaseMs } from './date';

export const TodayView: Component = () => {
  const [date, setDate] = createSignal(currentPuzzleDate());
  const [busy, setBusy] = createSignal(false);
  /** Set when a rollover was suppressed mid-run; applied when the run ends. */
  let rolloverPending = false;

  const recheck = () => {
    const next = currentPuzzleDate();
    if (next === date()) return;
    if (busy()) {
      rolloverPending = true;
      return;
    }
    setDate(next);
  };

  const onBusyChange = (nowBusy: boolean) => {
    setBusy(nowBusy);
    if (!nowBusy && rolloverPending) {
      rolloverPending = false;
      setDate(currentPuzzleDate());
    }
  };

  let rolloverTimer: ReturnType<typeof setTimeout> | undefined;
  /** Re-arm on each release instant. One second of slack absorbs timer
   * imprecision so the wake-up lands after the boundary, not a tick before it.
   * The chain re-arms in a finally so a throw in recheck cannot silently end
   * rollover for the life of the page. */
  const armRollover = () => {
    const delay = nextReleaseMs(Date.now()) - Date.now() + 1000;
    rolloverTimer = setTimeout(() => {
      try {
        recheck();
      } finally {
        armRollover();
      }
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
        {(d) => <AttemptFlow date={d} onBusyChange={onBusyChange} />}
      </Show>
    </section>
  );
};
