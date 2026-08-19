/* U1: the release schedule (plan 2026-08-18-001, KTD1).
 *
 * Every puzzle date becomes current at midnight US Central, so the release
 * instant is 05:00 UTC on daylight time and 06:00 UTC on standard time. These
 * tests are the authority for that arithmetic; the CloudFront edge function
 * reimplements it independently (KTD2) and is pinned by the shared vector file
 * rather than by this suite.
 *
 * The DST boundaries are computed, never tabulated — the 2027 cases exist to
 * catch an implementation fitted to 2026.
 */
import { describe, expect, it } from 'vitest';
import {
  SUBMISSION_GRACE_MS,
  centralDaylightRange,
  currentPuzzleDate,
  isCurrentPuzzle,
  isRouteRevealed,
  nextReleaseMs,
  releaseInstantMs,
} from '../src/release';

const iso = (ms: number) => new Date(ms).toISOString();
const HOUR_MS = 3_600_000;

describe('releaseInstantMs', () => {
  it('is 05:00 UTC on daylight time', () => {
    expect(iso(releaseInstantMs('2026-08-25'))).toBe('2026-08-25T05:00:00.000Z');
  });

  it('is 06:00 UTC on standard time', () => {
    expect(iso(releaseInstantMs('2026-12-01'))).toBe('2026-12-01T06:00:00.000Z');
  });

  // Covers R2, AE4. Midnight Central on the spring-forward date is still CST:
  // the 02:00 local transition has not happened yet at 00:00.
  it('gives 2026-03-08 a 23-hour day', () => {
    expect(iso(releaseInstantMs('2026-03-08'))).toBe('2026-03-08T06:00:00.000Z');
    expect(iso(releaseInstantMs('2026-03-09'))).toBe('2026-03-09T05:00:00.000Z');
    const span = releaseInstantMs('2026-03-09') - releaseInstantMs('2026-03-08');
    expect(span).toBe(23 * HOUR_MS);
  });

  // Covers R2, AE5. Same reasoning in reverse: midnight on the fall-back date
  // is still CDT.
  it('gives 2026-11-01 a 25-hour day', () => {
    expect(iso(releaseInstantMs('2026-11-01'))).toBe('2026-11-01T05:00:00.000Z');
    expect(iso(releaseInstantMs('2026-11-02'))).toBe('2026-11-02T06:00:00.000Z');
    const span = releaseInstantMs('2026-11-02') - releaseInstantMs('2026-11-01');
    expect(span).toBe(25 * HOUR_MS);
  });

  it('rejects a malformed date rather than returning NaN', () => {
    expect(() => releaseInstantMs('not-a-date')).toThrow();
    expect(() => releaseInstantMs('2026-13-45')).toThrow();
  });
});

describe('centralDaylightRange', () => {
  // The rule is "second Sunday of March to first Sunday of November", both at
  // 02:00 local. Hardcoding 2026 would pass every test above and fail here.
  it('computes the 2026 transition dates', () => {
    const { startsOn, endsOn } = centralDaylightRange(2026);
    expect(startsOn).toBe('2026-03-08');
    expect(endsOn).toBe('2026-11-01');
  });

  it('computes the 2027 transition dates', () => {
    const { startsOn, endsOn } = centralDaylightRange(2027);
    expect(startsOn).toBe('2027-03-14');
    expect(endsOn).toBe('2027-11-07');
  });
});

describe('currentPuzzleDate', () => {
  it('rolls over exactly at the release instant', () => {
    const release = releaseInstantMs('2026-08-26');
    expect(currentPuzzleDate(release - 1)).toBe('2026-08-25');
    expect(currentPuzzleDate(release)).toBe('2026-08-26');
  });

  // Covers R4. The label is a property of the instant, not the viewer: a
  // Los Angeles player at 22:05 local on 08-25 is on the same instant as a
  // Tokyo player at 14:05 on 08-26, and both get 2026-08-26.
  it('is timezone-independent', () => {
    const instant = Date.parse('2026-08-26T05:05:00Z');
    expect(currentPuzzleDate(instant)).toBe('2026-08-26');
  });

  it('agrees with isCurrentPuzzle', () => {
    const instant = Date.parse('2026-08-26T12:00:00Z');
    expect(isCurrentPuzzle('2026-08-26', instant)).toBe(true);
    expect(isCurrentPuzzle('2026-08-25', instant)).toBe(false);
    expect(isCurrentPuzzle('2026-08-27', instant)).toBe(false);
  });
});

describe('nextReleaseMs', () => {
  it('returns the next boundary, never the current one', () => {
    const release = releaseInstantMs('2026-08-26');
    expect(nextReleaseMs(release)).toBe(releaseInstantMs('2026-08-27'));
    expect(nextReleaseMs(release - 1)).toBe(release);
  });

  it('stays positive across a DST transition', () => {
    const instant = Date.parse('2026-11-01T12:00:00Z');
    expect(nextReleaseMs(instant)).toBeGreaterThan(instant);
    expect(nextReleaseMs(instant)).toBe(releaseInstantMs('2026-11-02'));
  });
});

describe('isRouteRevealed', () => {
  // Covers R6. Defined as the successor's release instant, so the reveal and
  // the rollover cannot drift apart.
  it('flips exactly when the next puzzle is released', () => {
    const successor = releaseInstantMs('2026-08-26');
    expect(isRouteRevealed('2026-08-25', successor - 1)).toBe(false);
    expect(isRouteRevealed('2026-08-25', successor)).toBe(true);
  });

  it('is false for the current puzzle and the future', () => {
    const instant = Date.parse('2026-08-26T12:00:00Z');
    expect(isRouteRevealed('2026-08-26', instant)).toBe(false);
    expect(isRouteRevealed('2026-08-27', instant)).toBe(false);
  });

  it('reveals across the 23-hour day at the successor release, not 24h later', () => {
    const successor = releaseInstantMs('2026-03-09');
    expect(isRouteRevealed('2026-03-08', successor)).toBe(true);
    // A naive "+24h" rule would still be hiding it at this instant.
    expect(successor).toBeLessThan(releaseInstantMs('2026-03-08') + 24 * HOUR_MS);
  });
});

describe('the schedule as a whole', () => {
  // Covers R3. Walk a full year: every gap is 23, 24, or 25 hours and always
  // moves forward. A sign error or a mis-derived boundary shows up here even
  // if every named case above passes.
  it('advances monotonically with only 23, 24, or 25 hour days', () => {
    const start = Date.UTC(2026, 0, 1);
    const seen = new Set<number>();
    let previous = releaseInstantMs('2026-01-01');
    for (let day = 1; day <= 400; day += 1) {
      const date = new Date(start + day * 86_400_000).toISOString().slice(0, 10);
      const current = releaseInstantMs(date);
      const gap = current - previous;
      expect(gap).toBeGreaterThan(0);
      seen.add(gap / HOUR_MS);
      previous = current;
    }
    expect([...seen].sort((a, b) => a - b)).toEqual([23, 24, 25]);
  });

  it('exposes a grace small enough to be a skew allowance, not a play extension', () => {
    expect(SUBMISSION_GRACE_MS).toBe(120_000);
  });
});
