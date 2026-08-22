/* The all-player move average (003) — one floor, one rounding rule, one place.
 *
 * Three call sites compute this figure from the same two numbers: a fresh
 * submit (from the aggregate update's ALL_NEW return), an idempotent
 * resubmission, and GET /result. Duplicating `count >= 3` across them is the
 * two-implementation invariant that
 * docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md
 * exists to warn about — and this particular boundary is security-relevant, so
 * a drift between copies would not be a cosmetic bug (KTD9).
 *
 * WHAT THE FLOOR DOES AND DOES NOT DO (KTD4/KTD12). Read this before treating
 * the count as a privacy guarantee — it is weaker than it looks, in three
 * separate ways.
 *
 * 1. It raises the arithmetic bar only. With one finisher the "average" IS
 *    that person's score; with two, anyone who played subtracts their own and
 *    recovers the other's exactly. Requiring three closes those two shapes.
 *
 * 2. It does NOT close sequential differencing. Over-optimal values are
 *    integers and the mean is published to one decimal, so `count × mean`
 *    recovers the sum exactly while count < 10, and a poller watching the
 *    figure change solves `x(n+1) = (n+1)·m(n+1) − n·m(n)` for one finisher's
 *    precise score. Known and accepted — see the plan's Accepted Disclosures.
 *
 * 3. It does NOT establish that three DISTINCT PEOPLE finished, and this is
 *    the one an earlier draft of this comment got wrong. The denominator
 *    counts recorded results, and an anonymous identity is currently any
 *    client-supplied 32-hex string accepted on pattern match alone
 *    (score/routes.ts, the `body.anonId` branch) — no server-issued
 *    credential, and the per-IP mint limiter sits in the branch that supplying
 *    an id skips. One actor can therefore manufacture finishers 2 and 3 with
 *    chosen deviations and solve for the first genuine finisher's score. That
 *    re-opens case 1 above, on any date, in two requests.
 *
 * So: three is a floor against ACCIDENTAL exposure, not against a motivated
 * one. Do not add a comment here claiming this design delivers k-anonymity;
 * three drafts have now done so and all three were wrong.
 */

/** R4: below this many on-time finishers the figure is withheld entirely. */
export const MIN_ON_TIME_FINISHERS = 3;

/**
 * KTD3b: dates at or before this never carry the figure.
 *
 * The graceful-degradation argument (KTD3) covers dates that PREDATE the
 * deploy: their on-time counters are zero, the floor hides the figure, and
 * nothing is wrong. It does not cover the date that is CURRENT when this
 * ships. That day accrues finishers on both sides of the deploy, only the
 * later ones increment the new counters, and once three of them land the
 * screen presents a tail slice of the day as the whole day's mean — wrong
 * rather than absent, with nothing marking it as partial. A pre-deploy
 * finisher revisiting their recap would also see an average computed without
 * themselves, contradicting R5.
 *
 * So the deploy date is suppressed outright, mirroring the OPEN_BETA_END_DATE
 * / isBetaDate pattern next door.
 *
 * ⚠️ MUST be >= the last puzzle date that was current before this deploys.
 * Set to 2026-08-21, the date current at the time of writing. Puzzles release
 * at 05:00Z, so if this ships after 2026-08-22T05:00Z, bump this to the date
 * that is then current — otherwise 2026-08-22 becomes exactly the partial-mean
 * case above.
 *
 * ⚠️ NO TEST CATCHES A STALE VALUE. Both tests below feed this constant into
 * the helper as its own oracle, so any value passes. Nor is the failure
 * visible on deploy day: a stale constant and a correct deploy look identical
 * from outside — on both, the figure is simply absent — and it only surfaces
 * once a partial mean has already been published as a whole-day mean.
 *
 * So the gate is a manual pre-deploy check, listed in docs/runbook.md section
 * 7.1 ("Date-pinned constants"). An earlier version of this comment claimed a
 * runbook check existed when it did not; the section is real now. Sourcing
 * this from deploy-time config, or failing the release when the constant is
 * behind the deploy date, is the standing fix that would retire the manual step.
 */
export const ALL_PLAYERS_AVERAGE_START_DATE = '2026-08-21';

/** True for dates the feature deliberately says nothing about (KTD3b). */
export function isBeforeAveragingStarted(date: string): boolean {
  return date <= ALL_PLAYERS_AVERAGE_START_DATE;
}

/**
 * The date's mean over-optimal across on-time finishers, or `undefined` when
 * it must not be shown.
 *
 * `undefined` — never 0, never null (KTD5). A zero here would render as
 * "everyone finished at optimal", which is both wrong and discouraging. Note
 * the inverse trap, which the tests pin: a GENUINE 0 is a legitimate value
 * (every on-time finisher hit optimal, entirely plausible on an easy puzzle at
 * n=3) and must survive to the wire. Callers must therefore spread on
 * `!== undefined`, not on truthiness.
 */
export function allPlayersAverage(
  onTimeCount: number,
  onTimeDeviationSum: number,
  date: string,
): number | undefined {
  if (isBeforeAveragingStarted(date)) return undefined;
  if (!Number.isFinite(onTimeCount) || onTimeCount < MIN_ON_TIME_FINISHERS) return undefined;
  if (!Number.isFinite(onTimeDeviationSum)) return undefined;
  // R6: one decimal, matching the `+{moves - optimal}` idiom the result screen
  // already uses for the player's own score.
  return Math.round((onTimeDeviationSum / onTimeCount) * 10) / 10;
}

/** A counters-table attribute read defensively: missing or non-numeric is 0.
 *
 * Aggregate items written before 003 carry neither on-time attribute, and
 * that is the normal case for every historical date — not an error (KTD3). */
export function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}
