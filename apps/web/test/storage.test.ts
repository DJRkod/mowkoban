/* U3: the per-date own-route entry.
 *
 * The read side is the interesting half. A route drawn on a completed board is
 * a claim about how that player actually played, so anything that is not
 * recognisably a move sequence must read back as "no route" rather than as a
 * partial or coerced one — the board draws nothing instead of drawing a lie.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attemptKey, clearAttempt, loadOwnRoute, saveOwnRoute } from '../src/attempt/storage';

const DATE = '2026-08-14';
const ROUTE_KEY = `mowkoban:route:${DATE}`;

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('own route storage (R13)', () => {
  it('round-trips a move sequence', () => {
    saveOwnRoute(DATE, ['R', 'R', 'D', 'L', 'U']);
    expect(loadOwnRoute(DATE)).toEqual(['R', 'R', 'D', 'L', 'U']);
  });

  it('is keyed per date, so one date never serves another its route', () => {
    saveOwnRoute(DATE, ['R', 'R']);
    expect(loadOwnRoute('2026-08-15')).toBeNull();
  });

  /* The reason the route lives under its own key rather than inside the
   * attempt entry: recorded() clears the attempt for the date at the same
   * moment it stores the route, so a shared key would delete what it just
   * wrote. */
  it('survives clearAttempt for the same date', () => {
    saveOwnRoute(DATE, ['R', 'R']);
    clearAttempt(DATE);
    expect(localStorage.getItem(attemptKey(DATE))).toBeNull();
    expect(loadOwnRoute(DATE)).toEqual(['R', 'R']);
  });

  it('reads back nothing when nothing was stored', () => {
    expect(loadOwnRoute(DATE)).toBeNull();
  });

  it('rejects anything that is not a move sequence', () => {
    const bad = [
      'not json at all',
      'null',
      '5',
      '"RRD"', // a string, not an array
      '{"0":"R"}', // an object, not an array
      '[]', // no moves: a completed run always has some
      '["R","X"]', // an unknown direction
      '["R",2]', // a non-string entry
      '["R",null]',
    ];
    for (const raw of bad) {
      localStorage.setItem(ROUTE_KEY, raw);
      expect(loadOwnRoute(DATE), `accepted ${raw}`).toBeNull();
    }
  });

  it('does not throw when storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    expect(() => saveOwnRoute(DATE, ['R'])).not.toThrow();
    expect(loadOwnRoute(DATE)).toBeNull();
  });
});
