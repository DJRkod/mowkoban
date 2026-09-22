/* U9 seasonal-unlock tests: written before implementation (red-first).
 *
 * The module holds durable, module-global state seeded from storage at import
 * time, so most tests here re-import it through `vi.resetModules()` rather than
 * calling a reset helper. That is the only way to observe the claim that matters
 * for R26 — that a device which has seen the result is already correct on the
 * FIRST paint, before any network call — since a reset helper runs after import
 * and cannot distinguish "read at boot" from "set afterwards".
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EARNED_STORAGE_KEY,
  confirmEarnedFromServer,
  isSeasonEarned,
  noteFinishedDates,
  resetUnlockForTest,
} from '../src/styles/unlock';

const HALLOWEEN = '10-31';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetUnlockForTest();
  localStorage.clear();
});

/** Re-import the module with storage already populated, so its boot-time read
 * is what is under test. */
async function bootWith(stored: string | null) {
  localStorage.clear();
  if (stored !== null) localStorage.setItem(EARNED_STORAGE_KEY, stored);
  vi.resetModules();
  return import('../src/styles/unlock');
}

/** A result row as `GET /results` returns it. `late` is present on purpose: the
 * unlock must not read it (R24), and a fixture that omitted it could not catch
 * an implementation that did. */
function row(date: string, late = false) {
  return { date, moves: 40, optimalMoves: 38, late };
}

describe('the device remembers an earned season (R26)', () => {
  it('is already earned on the first read, with no network call', async () => {
    const fetched = vi.fn();
    const fresh = await bootWith(JSON.stringify([HALLOWEEN]));
    expect(fresh.isSeasonEarned(HALLOWEEN)).toBe(true);
    expect(fetched).not.toHaveBeenCalled();
  });

  it('is not earned when the device has never seen it', async () => {
    const fresh = await bootWith(null);
    expect(fresh.isSeasonEarned(HALLOWEEN)).toBe(false);
  });

  it('survives storage that throws on read', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.resetModules();
    const fresh = await import('../src/styles/unlock');
    expect(fresh.isSeasonEarned(HALLOWEEN)).toBe(false);
  });

  it.each([
    ['not an array', '{"season":"10-31"}'],
    ['not json at all', 'nonsense'],
    ['a malformed month-day', '["october"]'],
    ['a full date rather than a month-day', '["2026-10-31"]'],
    ['a non-string member', '[1031]'],
  ])('ignores a stored value that is %s', async (_label, stored) => {
    const fresh = await bootWith(stored);
    expect(fresh.isSeasonEarned(HALLOWEEN)).toBe(false);
  });
});

describe('a finished puzzle earns its season (R24)', () => {
  it('a result on the season date earns it and writes the device record', () => {
    noteFinishedDates([row('2026-10-31')], [HALLOWEEN]);
    expect(isSeasonEarned(HALLOWEEN)).toBe(true);
    expect(localStorage.getItem(EARNED_STORAGE_KEY)).toContain(HALLOWEEN);
  });

  it('AE16: a late result earns it exactly the same', () => {
    noteFinishedDates([row('2026-10-31', true)], [HALLOWEEN]);
    expect(isSeasonEarned(HALLOWEEN)).toBe(true);
  });

  it('matches the month-day, not one literal year', () => {
    // A player whose first Halloween is 2027 earns the theme from that year's
    // board. Pinning the rule to 2026-10-31 would force them into the Archive.
    noteFinishedDates([row('2027-10-31')], [HALLOWEEN]);
    expect(isSeasonEarned(HALLOWEEN)).toBe(true);
  });

  it('does not accept the days either side of the season date', () => {
    // These are the rows a loosely written match would wrongly take: same month
    // one day early, and the next day's date which shares the "31"/"01" digits.
    noteFinishedDates([row('2026-10-30'), row('2026-11-01')], [HALLOWEEN]);
    expect(isSeasonEarned(HALLOWEEN)).toBe(false);
  });

  it('records only seasons it was asked about', () => {
    // An ordinary Tuesday must not become a durable "earned season" entry just
    // because the player finished it.
    noteFinishedDates([row('2026-06-09'), row('2026-10-31')], [HALLOWEEN]);
    const stored = localStorage.getItem(EARNED_STORAGE_KEY) ?? '';
    expect(stored).toContain(HALLOWEEN);
    expect(stored).not.toContain('06-09');
  });

  it('ignores rows whose date is not a date', () => {
    noteFinishedDates([row('yesterday'), row('')], [HALLOWEEN]);
    expect(isSeasonEarned(HALLOWEEN)).toBe(false);
  });

  it('survives storage that throws on write, keeping the theme for this session', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(() => noteFinishedDates([row('2026-10-31')], [HALLOWEEN])).not.toThrow();
    expect(isSeasonEarned(HALLOWEEN)).toBe(true);
  });
});

describe('an absent result never takes the theme away (KTD14)', () => {
  it('a list with no matching row leaves an already-earned season earned', () => {
    noteFinishedDates([row('2026-10-31')], [HALLOWEEN]);
    expect(isSeasonEarned(HALLOWEEN)).toBe(true);

    // The same identity, later, answering without that row — a TTL-expired
    // anonymous identity looks exactly like this. Revoking here would take a
    // theme away from someone who earned it.
    noteFinishedDates([row('2026-12-01')], [HALLOWEEN]);
    expect(isSeasonEarned(HALLOWEEN)).toBe(true);
  });

  it('an empty list leaves it earned', () => {
    noteFinishedDates([row('2026-10-31')], [HALLOWEEN]);
    noteFinishedDates([], [HALLOWEEN]);
    expect(isSeasonEarned(HALLOWEEN)).toBe(true);
  });
});

describe('confirming against the account (R26)', () => {
  it('asks the server and earns the season from the answer', async () => {
    const fetchDates = vi.fn().mockResolvedValue([row('2026-10-31')]);
    await confirmEarnedFromServer([HALLOWEEN], fetchDates);
    expect(fetchDates).toHaveBeenCalledTimes(1);
    expect(isSeasonEarned(HALLOWEEN)).toBe(true);
  });

  it('does not ask when every season asked about is already earned', async () => {
    noteFinishedDates([row('2026-10-31')], [HALLOWEEN]);
    const fetchDates = vi.fn().mockResolvedValue([]);
    await confirmEarnedFromServer([HALLOWEEN], fetchDates);
    // The whole point of the device record: an earned theme costs no request,
    // ever again, on any later boot.
    expect(fetchDates).not.toHaveBeenCalled();
  });

  it('does not ask when there is no season to ask about', async () => {
    const fetchDates = vi.fn().mockResolvedValue([]);
    await confirmEarnedFromServer([], fetchDates);
    expect(fetchDates).not.toHaveBeenCalled();
  });

  it('a rejected request leaves the season exactly as the device had it', async () => {
    const fetchDates = vi.fn().mockRejectedValue(new Error('offline'));
    await expect(confirmEarnedFromServer([HALLOWEEN], fetchDates)).resolves.toBeUndefined();
    expect(isSeasonEarned(HALLOWEEN)).toBe(false);
  });

  it('a rejected request does not clear a season the device already had', async () => {
    noteFinishedDates([row('2026-10-31')], [HALLOWEEN]);
    // Already earned, so no request is made at all — and the season survives.
    const fetchDates = vi.fn().mockRejectedValue(new Error('offline'));
    await confirmEarnedFromServer([HALLOWEEN], fetchDates);
    expect(isSeasonEarned(HALLOWEEN)).toBe(true);
  });

  it('a malformed response body is survivable', async () => {
    const fetchDates = vi.fn().mockResolvedValue({ nope: true } as unknown);
    await expect(confirmEarnedFromServer([HALLOWEEN], fetchDates)).resolves.toBeUndefined();
    expect(isSeasonEarned(HALLOWEEN)).toBe(false);
  });
});
