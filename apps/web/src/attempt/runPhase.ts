/* Whether a scored run is actually being played, published for readers outside
 * the attempt (U4).
 *
 * Why published rather than lifted: `TodayView` already owns a `busy` prop fed
 * by `AttemptFlow`'s `onBusyChange`, and that one guards board DISPOSAL — it
 * swaps the date the flow is keyed on, so disposing a submitting board loses the
 * run. It therefore uses the wider `active || submitting` predicate and must keep
 * it. Repainting a board loses nothing, so the theme resolver wants the narrower
 * predicate. Lifting one shared boolean to serve both was tried and is wrong in
 * one direction or the other, whichever way it is narrowed (KTD4).
 *
 * Publishing also covers archive runs for free: `AttemptFlow` writes here
 * whichever parent mounted it, so `ArchiveView` needs no change despite passing
 * no `onBusyChange`.
 */
import { createSignal } from 'solid-js';

const [runActive, setRunActive] = createSignal(false);

/**
 * Reactive: is a scored run being played right now?
 *
 * `active` only, deliberately NOT `active || submitting`. `trySubmit` retries
 * without an attempt ceiling, so borrowing the wider predicate would strand a
 * player on the wrong skin for the whole session whenever a submission cannot
 * land — which is exactly the case AE12 covers.
 */
export const isRunActive = runActive;

/** Called by `AttemptFlow` from its phase effect, and cleared on cleanup. */
export function publishRunActive(active: boolean): void {
  setRunActive(active);
}

/** TEST ONLY: module-global mutable state, so a stale value would leave every
 * later test in a file held. */
export function resetRunPhaseForTest(): void {
  setRunActive(false);
}
