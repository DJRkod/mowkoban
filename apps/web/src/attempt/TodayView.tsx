/* The 'today' view (U9): the attempt flow for the client-local calendar date
 * (R1 — rollover at local midnight). Past dates reuse AttemptFlow directly
 * (U14's archive mounts it behind its own Ready screen).
 *
 * The date is reactive: re-checked when the tab becomes visible or focused,
 * so a PWA suspended overnight offers the NEW day's puzzle instead of playing
 * yesterday as today. The AttemptFlow is keyed on the date, so a rollover
 * remounts it; an in-progress attempt for the old date stays resumable — it
 * persists in localStorage under its own date and the archive path serves it.
 */
import { Component, Show, createEffect, createSignal, onCleanup, onMount } from 'solid-js';
import { AttemptFlow } from './AttemptFlow';
import { dateForToday } from './date';

export const TodayView: Component = () => {
  const [date, setDate] = createSignal(dateForToday());
  const recheck = () => setDate(dateForToday());

  onMount(() => {
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('focus', recheck);
  });
  onCleanup(() => {
    document.removeEventListener('visibilitychange', recheck);
    window.removeEventListener('focus', recheck);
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
