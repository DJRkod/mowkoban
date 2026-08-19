// The release schedule (plan 2026-08-18-001, KTD1): every puzzle date becomes
// current at midnight US Central, at the same instant for every player.
//
// This module is the single authority for that instant on both sides of the
// wire — the web client derives the current puzzle from it, the API derives
// lateness and the route reveal from it. The CloudFront edge function
// (infra/lib/date-gate.js) reimplements the same rule independently because
// CloudFront Functions have no module system and no Intl timezone database;
// the two are held together by packages/game-core/src/window-vectors.json
// (KTD2), not by a shared import. Change one and you must change both.
//
// Kept dependency-free, like the rest of this package.

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** US Central standard offset (CST) and daylight offset (CDT), west of UTC. */
const CST_OFFSET_HOURS = 6;
const CDT_OFFSET_HOURS = 5;

/** Grace on a submission arriving after the boundary (KTD3).
 *
 * Two minutes is a clock-skew and slow-network allowance, not a play
 * extension: by the time it elapses the next puzzle and the previous route
 * have been public for two minutes, so a player would have to have finished
 * within seconds of the boundary to gain anything. Applied identically to
 * anonymous and signed-in identities — the server can only derive completion
 * time for the latter, and splitting the rule by identity is exactly what
 * retiring the in-window-start extension was meant to end. */
export const SUBMISSION_GRACE_MS = 120_000;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a well-formed, calendar-valid `YYYY-MM-DD`. */
export function isValidReleaseDate(date: string): boolean {
  if (!ISO_DATE.test(date)) return false;
  const parsed = Date.parse(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 10) === date;
}

function utcMidnightMs(date: string): number {
  if (!isValidReleaseDate(date)) throw new Error(`Not an ISO date: ${date}`);
  return Date.parse(`${date}T00:00:00Z`);
}

function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** The calendar date one day after `date`. */
export function nextPuzzleDate(date: string): string {
  return isoDate(utcMidnightMs(date) + DAY_MS);
}

/** The `n`th Sunday of a month (month is 0-based), as `YYYY-MM-DD`. */
function nthSunday(year: number, month: number, n: number): string {
  const firstDow = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const day = 1 + ((7 - firstDow) % 7) + (n - 1) * 7;
  return isoDate(Date.UTC(year, month, day));
}

/**
 * The dates US daylight time starts and ends in `year`: the second Sunday of
 * March and the first Sunday of November, both at 02:00 local.
 *
 * Computed rather than tabulated so the rule survives the year rolling over.
 * The edge function reimplements this same derivation.
 */
export function centralDaylightRange(year: number): { startsOn: string; endsOn: string } {
  return { startsOn: nthSunday(year, 2, 2), endsOn: nthSunday(year, 10, 1) };
}

/**
 * Whether US Central is on daylight time at *midnight local* on `date`.
 *
 * Both transitions happen at 02:00 local, which is after the release instant,
 * so the transition date itself still carries the outgoing offset: midnight on
 * the March date is still CST, and midnight on the November date is still CDT.
 * That is what makes the March date a 23-hour puzzle day and the November date
 * a 25-hour one.
 */
function isDaylightAtMidnight(date: string): boolean {
  const { startsOn, endsOn } = centralDaylightRange(Number(date.slice(0, 4)));
  return date > startsOn && date <= endsOn;
}

/** The instant `date` becomes the current puzzle: midnight US Central. */
export function releaseInstantMs(date: string): number {
  const offsetHours = isDaylightAtMidnight(date) ? CDT_OFFSET_HOURS : CST_OFFSET_HOURS;
  return utcMidnightMs(date) + offsetHours * HOUR_MS;
}

/**
 * The puzzle date that is current at `nowMs`.
 *
 * The UTC calendar date of `nowMs` is either the answer or one day ahead of
 * it, never behind: the release instant sits 5-6 hours after UTC midnight, so
 * the only ambiguous span is that opening sliver of the UTC day, which still
 * belongs to the previous puzzle.
 */
export function currentPuzzleDate(nowMs: number): string {
  const guess = isoDate(nowMs);
  return nowMs < releaseInstantMs(guess) ? isoDate(utcMidnightMs(guess) - DAY_MS) : guess;
}

/** The next release instant strictly after `nowMs`. */
export function nextReleaseMs(nowMs: number): number {
  return releaseInstantMs(nextPuzzleDate(currentPuzzleDate(nowMs)));
}

/** Whether `date` is the live puzzle at `nowMs`. */
export function isCurrentPuzzle(date: string, nowMs: number): boolean {
  return currentPuzzleDate(nowMs) === date;
}

/**
 * Whether `date`'s optimal route may be revealed at `nowMs` (R6).
 *
 * Defined as the successor's release instant rather than a duration, so the
 * reveal boundary and the rollover boundary cannot drift apart — including on
 * the two days a year when the puzzle day is not 24 hours long. This is the
 * global half of the reveal rule; the per-identity half (the viewer must hold
 * a recorded result) lives in the API's solution route.
 */
export function isRouteRevealed(date: string, nowMs: number): boolean {
  return nowMs >= releaseInstantMs(nextPuzzleDate(date));
}
