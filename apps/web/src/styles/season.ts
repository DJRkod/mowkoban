/* Seasonal theme resolution (U4).
 *
 * Everything here is a function of the current puzzle date, the player's own
 * stored choice and its day, and whether a scored run is in progress. There is
 * no stored activation state anywhere: the override is computed, never written
 * (KTD3), which is what makes 1 November correct for a player whose next visit
 * is 3 November, with nothing to restore.
 *
 * Activation is a date EQUALITY, never a duration (KTD2). Puzzle days are not
 * all 24 hours — the November transition date is 25 — so any implementation
 * shaped like `now < activationInstant + 24h` lands an hour before the date
 * stops being current. A month-day comparison is immune by construction.
 */
import { currentPuzzleDate as puzzleDateAt } from '@mowkoban/api-contract';
import { isRunActive } from '../attempt/runPhase';
import {
  DEFAULT_THEME_ID,
  chosenTheme,
  loadStoredChoice,
  isActivationDate,
  isThemeListed,
  paintTheme,
  themeList,
  type StoredChoice,
  type Theme,
} from './themes';

/**
 * Which theme should be on screen right now, ignoring the hold. Pure.
 *
 * The player's own choice enters on its own path and never passes through the
 * hold — drawing both entries through one gate is what made an earlier revision
 * of this design silently swallow a mid-run tap.
 */
export function themeIdFor(
  nowMs: number,
  themes: readonly Theme[],
  chosen: StoredChoice | null,
): string {
  const puzzleDate = puzzleDateAt(nowMs);

  /** The player's choice, but only if it still names something they may wear.
   * The same still-registered-and-still-offered question both branches below
   * ask: a stamp matching today is not on its own a reason to paint a theme this
   * build does not carry, or one they have not earned (R27). */
  const validChoice = (): string | null => {
    if (chosen === null) return null;
    const theme = themes.find((t) => t.id === chosen.id);
    if (!theme || !isThemeListed(theme, nowMs)) return null;
    return theme.id;
  };

  const seasonal = themes.find(
    (theme) => isActivationDate(theme, puzzleDate) && isThemeListed(theme, nowMs),
  );

  if (seasonal !== undefined) {
    // The escape hatch: a choice made TODAY beats the calendar for the rest of
    // today. It is not a separate mode — it is the same stored-choice lookup
    // with a date comparison attached.
    if (chosen !== null && chosen.day === puzzleDate) {
      const chosenId = validChoice();
      if (chosenId !== null) return chosenId;
    }
    // A theme that yields to an explicit preference is a value, not a branch.
    if (seasonal.season?.policy === 'when-unchosen') {
      const chosenId = validChoice();
      if (chosenId !== null) return chosenId;
    }
    return seasonal.id;
  }

  // Deactivation is not an event: 1 November simply fails the test above, so
  // nothing fires and nothing is restored.
  return validChoice() ?? DEFAULT_THEME_ID;
}

/** The puzzle date the last resolve acted on, so a tick that crosses no
 * boundary can be recognised as a no-op. */
let lastResolvedDate: string | null = null;

/**
 * Resolve and paint, unless a scored run is being played.
 *
 * Called at boot and on every clock tick. While a run is active the calendar
 * change is held and nothing repaints — the lawn visibly reshuffles when variant
 * counts differ, and interrupting one player's run buys nothing (KTD4). The
 * change is released by the next tick after play stops, which is also why a
 * submission retrying against a dead network cannot strand the skin: the
 * published predicate is `active`, not `submitting`.
 *
 * A player's own choice is never held — `setTheme` paints immediately — and it
 * needs no unwinding here, because `setTheme` also records the choice this
 * resolver reads. That is why there is no separate "pending change" flag: at run
 * end the resolver's own answer already IS the player's tap. An earlier draft of
 * the plan called for one; it would have been state that is written and never
 * read, which is the shape of a guard that cannot fail.
 */
export function resolveTheme(nowMs: number = Date.now()): void {
  const puzzleDate = puzzleDateAt(nowMs);
  if (isRunActive()) {
    lastResolvedDate = puzzleDate;
    return;
  }
  lastResolvedDate = puzzleDate;
  paintTheme(themeIdFor(nowMs, themeList(), chosenTheme()));
}

/**
 * Boot: read the player's own choice, then resolve over it.
 *
 * Two steps and both are needed. `resolveTheme` alone resolves against whatever
 * is already in memory, which at boot is nothing — so it would paint the default
 * or the seasonal theme and quietly discard a choice the player had made. Callers
 * are `main.tsx` and the bench entry, both BEFORE first render so there is no
 * wrong-theme flash.
 */
export function bootTheme(nowMs: number = Date.now()): void {
  loadStoredChoice();
  resolveTheme(nowMs);
}

/** The date the resolver last acted on. Exposed for the boundary tests, which
 * need to distinguish "crossed a boundary" from "ticked". */
export function lastResolvedPuzzleDate(): string | null {
  return lastResolvedDate;
}

/** TEST ONLY: forget the last resolve, so a boundary test starts from nothing. */
export function resetSeasonForTest(): void {
  lastResolvedDate = null;
}
