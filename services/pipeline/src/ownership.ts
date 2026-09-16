/* Who owns a calendar day (U4).
 *
 * The single place that interprets `provenance`. Every command that rewrites
 * assigned future dates asks this one question before doing anything else:
 * did I put this board here?
 *
 * WHY THIS IS ONE FUNCTION AND NOT A HOOK. Two of the four walks that read
 * day items go through `rewriteCalendar`, and two do not — `recalibrate`
 * walks dates itself. A hook on the rewrite spec would cover half of them
 * and leave the other half to remember, which is the shape
 * `docs/solutions/best-practices/a-trigger-on-one-route-branch-is-missing-from-the-others.md`
 * records: a deliberate omission and an accidental one look identical to a
 * green suite.
 *
 * WHY IT IS ALSO A TYPE GUARD. The answer and the narrowing are the same
 * question. A command that has established it owns a day has, by that fact,
 * established the day carries a bucket, a signature and a score; letting the
 * two drift apart would mean a second place deciding what `provenance` means.
 *
 * WHY THE DEFAULT ARM THROWS. `bankIo.getItem` returns `out.Item as T` with
 * no validation, so the union is a compile-time claim over untyped bytes. A
 * rollback to a build that predates a marker, or a partially rolled-forward
 * fleet, produces an unrecognised value at runtime with the type system none
 * the wiser. Returning `true` there would silently rewrite a board someone
 * placed on purpose; returning `false` would silently freeze the calendar.
 * Throwing surfaces it as the operational error it is.
 */
import type { DayItem, DayProvenance, GeneratedDayItem } from './layout.js';

/**
 * True when a pool-assigning command placed this day's board and may
 * therefore rewrite it.
 *
 * An unmarked day is owned. Every day item written before provenance
 * existed carries no marker, so the opposite default would make
 * `reassign-calendar`, `refresh-calendar` and `recalibrate` no-ops across
 * the entire calendar the moment this shipped.
 */
export function ownedByPool(day: DayItem): day is GeneratedDayItem {
  /* Switched on a local, not on `day.provenance` directly: narrowing the
   * item itself would reduce `day` to `never` in the default arm and take
   * `day.date` with it, leaving the error message unable to say which date
   * it choked on. */
  const provenance: DayProvenance | undefined = day.provenance;
  switch (provenance) {
    case undefined:
      // Generated, or predates the field. Either way, ours.
      return true;
    case 'authored':
      return false;
    default: {
      /* Exhaustiveness — R16's compile-time half. Adding a VARIANT to the
       * DayItem union fails the build here until this switch is taught what
       * to do with it. (Adding a string to DayProvenance alone does not, and
       * is not the mutation worth running: each variant pins its own marker,
       * so the set reachable through DayItem is what changes.) The runtime
       * throw below is the other half, for values that arrive from the table
       * rather than from the type system. */
      const unreachable: never = provenance;
      throw new Error(
        `Unrecognised day provenance ${JSON.stringify(unreachable)} on ${day.date}: ` +
          'refusing to decide whether this board is ours to rewrite.',
      );
    }
  }
}

/** The complement, for the reporting paths that want to name a skip. */
export function isAuthoredDay(day: DayItem): boolean {
  return !ownedByPool(day);
}
