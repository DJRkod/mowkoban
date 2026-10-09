/**
 * The CLI's command tables, separated from `cli.ts` so they can be tested.
 *
 * `cli.ts` calls `main()` at import time, so anything defined there is
 * unreachable from a test. That matters most for `REAL_CLIENT_DRY_RUN`:
 * it decides whether `--dry-run` gets real AWS clients or the in-memory
 * fakes, and for the calendar-rewrite commands that is the pre-flight gate
 * an operator reviews before authorising a rewrite of every future date.
 * Dropping a command from that set is a one-token edit whose only symptom
 * is a dry run reporting zeros over an empty fake table — which reads
 * exactly like a clean pre-flight.
 */

/**
 * Commands whose `--dry-run` is their own read-only pass over the REAL
 * table rather than the in-memory-fake swap. One set drives the dependency
 * choice, the unknown-flag warning, and the `USAGE` note, so those three
 * cannot drift apart as commands are added.
 */
export const REAL_CLIENT_DRY_RUN: ReadonlySet<string> = new Set([
  'reassign-calendar',
  'refresh-calendar',
]);

/** Flags the calendar-rewrite commands actually consume. */
export const REWRITE_FLAGS: readonly string[] = [
  '--dry-run',
  '--today',
  '--table',
  '--bucket',
];

export const USAGE =
  'usage: cli.ts <generate|assign-calendar|publish|verify|depth-report|recalibrate|' +
  'reassign-calendar|refresh-calendar|place-authored|solve-authored|all> [flags]\n' +
  'flags: --dry-run --count N --seed N --size N --years X --start YYYY-MM-DD --min-days N ' +
  '--min-results N --today YYYY-MM-DD --date YYYY-MM-DD --board NAME --table T --bucket B ' +
  '--time-limit-ms N --show-route --placeholders\n' +
  'note: solve-authored touches no AWS service and needs no credentials; it proves the ' +
  'corpus\'s stored optimal move counts against the local solver\n' +
  `note: for ${[...REAL_CLIENT_DRY_RUN].join(' and ')}, --dry-run is a read-only pass over ` +
  'the REAL table (zero writes), not the in-memory-fake swap the other commands use';
