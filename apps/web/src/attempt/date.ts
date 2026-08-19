/* Which puzzle is current, and the viewer's own calendar date.
 *
 * These are two different questions and the app needs both. The puzzle rolls
 * over at one global instant (midnight US Central), so `currentPuzzleDate` is
 * the same string for every player on Earth at a given moment. A handful of
 * ambient surfaces genuinely want the *viewer's* local date instead, and those
 * call `localCalendarDate`. Reaching for the wrong one is silent, so they are
 * named for what they answer rather than for when they happen to agree.
 *
 * Superseded: R1's "puzzle identity is the LOCAL calendar date, rollover at
 * client-local midnight". See docs/plans/2026-08-18-001-feat-fixed-release-time-plan.md.
 */
import { OPEN_BETA_END_DATE, currentPuzzleDate as puzzleDateAt } from '@mowkoban/api-contract';

export {
  isCurrentPuzzle,
  isRouteRevealed,
  nextReleaseMs,
  releaseInstantMs,
} from '@mowkoban/api-contract';

/** The puzzle everyone is playing right now. Identical worldwide.
 *
 * Deliberately NOT offset to compensate for client clock skew. Trailing the
 * release by a few seconds would stop a fast client 404ing at the edge, but it
 * would also put this predicate a few seconds out of step with isRouteRevealed,
 * which reintroduces the archive-with-no-route gap this whole change removed.
 * Skew is handled where it actually bites instead: AttemptFlow retries a puzzle
 * fetch that fails within a minute of a release instant. */
export function currentPuzzleDate(now: Date = new Date()): string {
  return puzzleDateAt(now.getTime());
}

/** The viewer's own calendar date, from their device clock and timezone.
 *
 * Only for ambient surfaces that are about the reader rather than the puzzle.
 * It is NOT the current puzzle: west of Central these differ every evening. */
export function localCalendarDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** The one ambient beta check: is the client-local date still inside the Open
 * Beta? Drives only non-recorded surfaces (badge, ready line, claim copy) —
 * recorded outcomes render from the server's `beta` wire field instead. Keyed
 * to the viewer's local date on purpose (KTD4 of the launch plan): it is a
 * statement about the reader's calendar, not about a puzzle. */
export function isBetaNow(today?: string): boolean {
  return (today ?? localCalendarDate()) < OPEN_BETA_END_DATE;
}
