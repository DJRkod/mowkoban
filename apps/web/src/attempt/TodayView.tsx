/* The 'today' view (U9): the attempt flow for the client-local calendar date
 * (R1 — rollover at local midnight). Past dates reuse AttemptFlow directly
 * (U14's archive mounts it behind its own Ready screen). */
import { Component, onMount } from 'solid-js';
import { AttemptFlow } from './AttemptFlow';
import { dateForToday } from './date';

export const TodayView: Component = () => {
  const date = dateForToday();
  // Fill the shell's top-bar date slot (U7 contract).
  onMount(() => {
    const slot = document.querySelector('[data-slot="date"]');
    if (slot) slot.textContent = date;
  });
  return (
    <section data-testid="view-today">
      <AttemptFlow date={date} />
    </section>
  );
};
