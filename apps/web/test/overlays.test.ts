/* U2: the route-overlay visibility preference.
 *
 * A viewing preference, not per-board state: a player who switches the optimal
 * route off means it for every archived date they look at next, so this is a
 * module-global keyed to the browser rather than to a date.
 *
 * Both flags default ON. That default is load-bearing: R5 replaces the mowed
 * recap lawn with the date's real tiles, so defaulting the overlays off would
 * ship a bare unmowed lawn under a score card and nothing else.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OVERLAY_STORAGE_KEY,
  loadStoredOverlays,
  resetOverlaysForTest,
  setShowOptimalRoute,
  setShowOwnRoute,
  showOptimalRoute,
  showOwnRoute,
} from '../src/board/overlays';

beforeEach(() => {
  resetOverlaysForTest();
});

afterEach(() => {
  vi.restoreAllMocks();
  resetOverlaysForTest();
});

describe('overlay visibility preference (R10, R11, R12)', () => {
  it('R11: both overlays are on when nothing is stored', () => {
    expect(localStorage.getItem(OVERLAY_STORAGE_KEY)).toBeNull();
    expect(showOptimalRoute()).toBe(true);
    expect(showOwnRoute()).toBe(true);
  });

  /* R12 is two separate claims, and asserting it as one round-trip proves
   * neither: after setShowOptimalRoute(false) the signal already reads false,
   * so re-reading it passes whether or not anything was written. Split. */
  it('R12: switching a flag writes it to storage', () => {
    setShowOptimalRoute(false);
    const stored = JSON.parse(localStorage.getItem(OVERLAY_STORAGE_KEY)!) as Record<
      string,
      unknown
    >;
    expect(stored.optimal, 'the flag never reached storage').toBe(false);
    expect(stored.own).toBe(true);
  });

  it('R12: a value already in storage is applied on load', () => {
    localStorage.setItem(OVERLAY_STORAGE_KEY, JSON.stringify({ optimal: false, own: true }));
    expect(showOptimalRoute(), 'precondition: the signal starts at its default').toBe(true);
    loadStoredOverlays();
    expect(showOptimalRoute()).toBe(false);
    expect(showOwnRoute()).toBe(true);
  });

  it('R10: the two flags move independently', () => {
    setShowOwnRoute(false);
    expect(showOwnRoute()).toBe(false);
    expect(showOptimalRoute(), 'setting one flag moved the other').toBe(true);

    setShowOwnRoute(true);
    setShowOptimalRoute(false);
    expect(showOwnRoute()).toBe(true);
    expect(showOptimalRoute()).toBe(false);
  });

  it('a corrupt stored value falls back to both on rather than throwing', () => {
    for (const raw of ['not json at all', 'null', '5', '[]', '{"optimal":"yes"}']) {
      localStorage.setItem(OVERLAY_STORAGE_KEY, raw);
      expect(() => loadStoredOverlays(), `threw on ${raw}`).not.toThrow();
      expect(showOptimalRoute(), `optimal after ${raw}`).toBe(true);
      expect(showOwnRoute(), `own after ${raw}`).toBe(true);
    }
  });

  it('a partial stored value keeps the stored half and defaults the rest', () => {
    localStorage.setItem(OVERLAY_STORAGE_KEY, JSON.stringify({ own: false }));
    loadStoredOverlays();
    expect(showOwnRoute()).toBe(false);
    expect(showOptimalRoute()).toBe(true);
  });

  it('storage that throws leaves the flags usable in memory', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });

    expect(() => loadStoredOverlays()).not.toThrow();
    expect(() => setShowOptimalRoute(false)).not.toThrow();
    // The preference does not survive, but the session still honours it.
    expect(showOptimalRoute()).toBe(false);
  });

  it('resetOverlaysForTest clears both the stored value and the flags', () => {
    setShowOptimalRoute(false);
    setShowOwnRoute(false);
    resetOverlaysForTest();
    expect(localStorage.getItem(OVERLAY_STORAGE_KEY)).toBeNull();
    expect(showOptimalRoute()).toBe(true);
    expect(showOwnRoute()).toBe(true);
  });
});
