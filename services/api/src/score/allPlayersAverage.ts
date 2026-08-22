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
 * THIS IS DEPLOY-TIME CONFIG, NOT A SOURCE CONSTANT, and the distinction is
 * the whole point. It was a hardcoded date for exactly one review cycle, which
 * was long enough for it to go stale: authored as '2026-08-21' and already
 * wrong by the next puzzle release. Two properties made that dangerous —
 *
 *   1. No test could catch it. Every test fed the constant into the helper as
 *      its own oracle, so any value passed; mutating it to '2020-01-01' left
 *      the whole API suite green.
 *   2. The failure was invisible on deploy day. A stale value and a correct
 *      deploy look identical from outside (on both, the figure is absent) and
 *      only diverge once a partial mean has already been published as a
 *      whole-day mean — with no rollback, since the counters are ADD-only.
 *
 * As config the failure mode inverts: FORGETTING IT IS SAFE. An unset value
 * suppresses every date (see below), so a deploy that omits the parameter
 * shows no figure at all rather than a wrong one. That is the same graceful
 * degradation F4/F5 already describe, reached by omission instead of by luck.
 *
 * Supplied via `-c allPlayersAverageStartDate=<date>` at deploy; see
 * docs/runbook.md section 1 step 2 and section 7.1.
 */

/** True for dates the feature deliberately says nothing about (KTD3b).
 *
 * UNSET SUPPRESSES EVERYTHING. `startDate === undefined` means the deploy did
 * not declare a start date, and the only safe reading of "we don't know when
 * counting began" is "we cannot characterise any date's population" — so the
 * figure is withheld everywhere. Fail closed: an absent config value must
 * never be treated as "no suppression". */
export function isBeforeAveragingStarted(date: string, startDate: string | undefined): boolean {
  if (startDate === undefined) return true;
  return date <= startDate;
}

/**
 * Ceiling on ONE result's contribution to `onTimeDeviationSum` (KTD11).
 *
 * The plan flagged this and deliberately did not adopt it; the code review
 * that followed made it necessary. `requireDirections` permits 10,000 moves
 * against an optimal of roughly 20-75, so a single result could contribute
 * ~+9,950 to the sum. At the 3-finisher floor that one result moves the
 * published "how everyone did" figure by over +3,000 — and because an
 * anonymous identity is currently any client-supplied 32-hex string, that is
 * attacker-controlled rather than merely accidental.
 *
 * 100 is far above real play (a confused player on a 75-move puzzle lands well
 * under it) and far below the abuse range: one capped outlier at the floor
 * moves the figure by at most +33.3 instead of +3,316.
 *
 * SCOPE: this caps the NEW on-time attribute only. `deviationSum` and the four
 * other pre-existing attributes keep their exact meaning and values, because
 * GET /owner/stats reads them (R8/AE7) — capping there would silently change
 * numbers on a page this plan has no authority over. It also does NOT change
 * what any player's own recorded result says; only their contribution to the
 * group figure is bounded.
 */
export const MAX_COUNTED_DEVIATION = 100;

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
  startDate: string | undefined,
): number | undefined {
  if (isBeforeAveragingStarted(date, startDate)) return undefined;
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
