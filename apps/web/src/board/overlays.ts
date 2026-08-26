/* U2: which route annotations a completed board draws.
 *
 * A viewing preference, not per-board state. A player who switches the optimal
 * route off means it for the next archived date too, so this is a module
 * global keyed to the browser rather than something the result view owns.
 *
 * Shaped after src/styles/themes.ts, which already solves this exact problem:
 * a signal for reactivity, localStorage for durability, an explicit load step
 * so boot order stays visible, and a reset for tests. One persistence idiom in
 * this app, not two.
 *
 * Both flags default ON (R11). The default is load-bearing rather than a
 * convenience: R5 replaces the mowed recap lawn with the date's real tiles, so
 * defaulting the overlays off would ship an unmowed lawn under a score card
 * with nothing drawn on it — strictly worse than what it replaced.
 */
import { createSignal } from 'solid-js';

/** localStorage key holding both flags as one object. */
export const OVERLAY_STORAGE_KEY = 'mowkoban:overlays';

interface OverlayPrefs {
  /** Draw the date's optimal route. */
  optimal: boolean;
  /** Draw the player's own recorded route, when this device holds one. */
  own: boolean;
}

const DEFAULTS: OverlayPrefs = { optimal: true, own: true };

const [optimal, setOptimal] = createSignal(DEFAULTS.optimal);
const [own, setOwn] = createSignal(DEFAULTS.own);

/** Reactive accessor: draw the optimal route? */
export const showOptimalRoute = optimal;

/** Reactive accessor: draw the player's own route? */
export const showOwnRoute = own;

/**
 * Read both flags from storage, defaulting each independently.
 *
 * Every failure mode lands on the default rather than throwing: absent key,
 * unparseable text, a parsed `null` (which makes the property reads throw),
 * a non-object, and a present-but-wrong-typed field. A player with a corrupt
 * entry gets the annotated board, not a blank screen.
 */
function read(): OverlayPrefs {
  try {
    const raw = localStorage.getItem(OVERLAY_STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<OverlayPrefs>;
    return {
      optimal: typeof parsed.optimal === 'boolean' ? parsed.optimal : DEFAULTS.optimal,
      own: typeof parsed.own === 'boolean' ? parsed.own : DEFAULTS.own,
    };
  } catch {
    return DEFAULTS;
  }
}

function persist(): void {
  try {
    localStorage.setItem(OVERLAY_STORAGE_KEY, JSON.stringify({ optimal: optimal(), own: own() }));
  } catch {
    /* storage unavailable: the choice still applies for this session */
  }
}

export function setShowOptimalRoute(value: boolean): void {
  setOptimal(value);
  persist();
}

export function setShowOwnRoute(value: boolean): void {
  setOwn(value);
  persist();
}

/**
 * Apply the stored preference. Called once at module init so an importing
 * view never renders against the defaults first, and exposed so tests can
 * re-apply a value they wrote directly. Does not re-persist.
 */
export function loadStoredOverlays(): void {
  const prefs = read();
  setOptimal(prefs.optimal);
  setOwn(prefs.own);
}

/** TEST ONLY: clear the stored preference and return both flags to their
 * defaults, so one case's choice cannot leak into the next. */
export function resetOverlaysForTest(): void {
  try {
    localStorage.removeItem(OVERLAY_STORAGE_KEY);
  } catch {
    /* ignore */
  }
  setOptimal(DEFAULTS.optimal);
  setOwn(DEFAULTS.own);
}

loadStoredOverlays();
