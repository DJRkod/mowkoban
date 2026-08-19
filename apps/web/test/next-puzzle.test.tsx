/* U7: the countdown, the localized release time, and the closing warning.
 *
 * These surfaces only became expressible when the release became a single
 * global instant, so their whole job is to state something a player outside
 * US Central cannot otherwise guess.
 */
import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, cleanup } from '@solidjs/testing-library';
import { releaseInstantMs } from '@mowkoban/api-contract';
import {
  CLOSING_SOON_MS,
  ClosingSoonNotice,
  NextPuzzleCountdown,
  formatCountdown,
  localReleaseTime,
} from '../src/attempt/NextPuzzle';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('formatCountdown', () => {
  it('renders H:MM:SS', () => {
    expect(formatCountdown(3 * 3600_000 + 42 * 60_000 + 10_000)).toBe('3:42:10');
    expect(formatCountdown(61_000)).toBe('0:01:01');
  });

  // The countdown crossing zero must never render a negative value: the
  // rollover timer and this tick are independent, so one can land first.
  it('clamps at zero rather than going negative', () => {
    expect(formatCountdown(0)).toBe('0:00:00');
    expect(formatCountdown(-5_000)).toBe('0:00:00');
  });
});

describe('localReleaseTime', () => {
  // Covers R13. Asserted as a literal, not recomputed with the same
  // toLocaleTimeString call the implementation uses — that version passed for
  // any implementation of the function, including a wrong one.
  //
  // The suite pins TZ to America/Los_Angeles (vite.config.ts). Midnight Central
  // in August is 05:00 UTC, which is 22:00 the previous evening in Los Angeles:
  // exactly the "your puzzle does not arrive at your midnight" fact R13 exists
  // to tell the reader.
  it('states the release as a local time of day', () => {
    expect(localReleaseTime(new Date('2026-08-26T12:00:00Z'))).toBe('10:00 PM');
  });

  // Central switches to standard time in November; Pacific switches with it, so
  // a Los Angeles reader still sees 10 PM. A reader whose own zone does NOT
  // track US DST would see this string move, which is why it is derived from
  // the next instant rather than written as a constant in the copy.
  it('tracks the release across the US DST transition', () => {
    expect(localReleaseTime(new Date('2026-12-01T12:00:00Z'))).toBe('10:00 PM');
  });
});

describe('NextPuzzleCountdown', () => {
  // Covers R12. Reads from the real next-release instant and advances.
  it('renders a countdown that ticks down', () => {
    vi.useFakeTimers();
    const r = render(() => <NextPuzzleCountdown />);
    const first = r.getByTestId('next-puzzle').textContent;
    expect(first).toMatch(/Next puzzle in \d+:\d{2}:\d{2}\./);

    vi.advanceTimersByTime(2000);
    expect(r.getByTestId('next-puzzle').textContent).not.toBe(first);
  });
});

describe('ClosingSoonNotice', () => {
  // Covers R14, AE7. Silent for almost the whole window, then explicit about
  // the consequence rather than only about the time.
  it('stays hidden until the window is nearly closed', () => {
    vi.useFakeTimers();
    // Just after a release, the next one is ~24h away.
    vi.setSystemTime(new Date(releaseInstantMs('2026-08-26') + 60_000));
    const r = render(() => <ClosingSoonNotice />);
    expect(r.queryByTestId('closing-soon')).toBeNull();
  });

  it('warns inside the final window and names the consequence', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(releaseInstantMs('2026-08-27') - CLOSING_SOON_MS + 30_000));
    const r = render(() => <ClosingSoonNotice />);
    const notice = r.getByTestId('closing-soon');
    expect(notice.textContent).toMatch(/closes in \d+:\d{2}:\d{2}/);
    expect(notice.textContent).toMatch(/records as late/i);
  });

  it('disappears once the window has closed rather than showing zero', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(releaseInstantMs('2026-08-27')));
    const r = render(() => <ClosingSoonNotice />);
    expect(r.queryByTestId('closing-soon')).toBeNull();
  });
});
