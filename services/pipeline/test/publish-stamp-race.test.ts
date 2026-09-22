/* Publish's stamp does not revert a concurrent write (U7 — AE15).
 *
 * THE DEFECT THIS PINS. `publish` reads a day item, uploads the object, then
 * stamps `publishedAt`. The stamp used to be a Put of `{ ...day,
 * publishedAt }` — the whole snapshot taken at the top of the iteration —
 * guarded only by `attribute_not_exists(publishedAt)`. Anything that changed
 * the row between the read and the stamp was silently written back to its
 * old value, and because the condition only ever asked about `publishedAt`,
 * it still held: no cancellation, no error, nothing to react to.
 *
 * WHY IT HAD NEVER BITTEN. Nothing had ever mutated a day item inside the
 * publish horizon. `rewriteCalendar` fences the horizon off explicitly;
 * `assign` writes in there but only creates; `recalibrate` would mutate in
 * there but has never run (issue #51). So the lost update had no second
 * party.
 * Placing a hand-authored board is the first operation that writes inside
 * that window, which is what turns a latent bug into a reachable one — and
 * why this test lives beside that unit rather than with publish's own.
 *
 * THE FIXTURE INTERLEAVES FOR REAL. Rather than asserting the shape of the
 * command, it wedges a competing write into the exact gap by hooking the S3
 * upload, which publish performs between its read and its stamp. A test that
 * only asserted "an UpdateCommand was issued" would pass against an Update
 * that still clobbered the row.
 */
import { describe, expect, it } from 'vitest';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { runGenerate } from '../src/generate.js';
import { runAssignCalendar } from '../src/assign.js';
import { runPublish } from '../src/publish.js';
import { HOLLOW } from '../src/authored/index.js';
import { addDaysISO, type AuthoredDayItem } from '../src/layout.js';
import { makeDeps, raw } from './helpers.js';

const TODAY = '2026-09-01';
/** Inside the 7-day publish horizon — the window the race lives in. */
const RACED_DATE = addDaysISO(TODAY, 2);

function authoredDay(date: string): AuthoredDayItem {
  return {
    date,
    kind: 'day',
    assignedAt: '2026-09-01T00:00:00.000Z',
    provenance: 'authored',
    authoredName: HOLLOW.name,
    level: HOLLOW.level,
    solution: { cells: [], directions: [...HOLLOW.directions] },
    moves: HOLLOW.moves,
    optimalMoves: HOLLOW.moves,
  };
}

describe("publish's publishedAt stamp", () => {
  it('does not revert a write that landed between its read and its stamp', async () => {
    const made = makeDeps();
    await runGenerate(made.deps, { count: 120, baseSeed: 77 });
    await runAssignCalendar(made.deps, { startDate: TODAY, days: 12 });

    /* The interleaving point. publish does: read day -> upload object ->
     * stamp. Hooking the upload for the raced date puts our write exactly in
     * the gap, which is where a full-item Put would swallow it. */
    const realSend = made.s3.send.bind(made.s3);
    let wedged = false;
    made.s3.send = async (command: unknown) => {
      const result = await realSend(command);
      if (
        command instanceof PutObjectCommand &&
        command.input.Key === `puzzles/${RACED_DATE}.json` &&
        !wedged
      ) {
        // A hand-placed board claims the date mid-publish.
        made.bank.items.set(
          RACED_DATE,
          authoredDay(RACED_DATE) as unknown as Record<string, unknown>,
        );
        wedged = true;
      }
      return result;
    };

    const report = await runPublish(made.deps, { today: TODAY });

    // Non-vacuity: the wedge has to have actually fired, and publish has to
    // have believed it published this date.
    expect(wedged).toBe(true);
    expect(report.published).toContain(RACED_DATE);

    const after = raw(made.bank, RACED_DATE);
    expect(after['provenance']).toBe('authored');
    expect(after['authoredName']).toBe(HOLLOW.name);
    // The stamp still lands — it is an Update, so it adds a field rather
    // than restoring a stale snapshot.
    expect(typeof after['publishedAt']).toBe('string');
    // And the board is the placed one, not the one publish read.
    expect((after['level'] as { size: { rows: number } }).size.rows).toBe(
      HOLLOW.level.size.rows,
    );
  });

  it('still refuses to stamp a date that is already published', async () => {
    const made = makeDeps();
    await runGenerate(made.deps, { count: 120, baseSeed: 78 });
    await runAssignCalendar(made.deps, { startDate: TODAY, days: 12 });

    const first = await runPublish(made.deps, { today: TODAY });
    expect(first.published.length).toBeGreaterThan(0);
    const stamped = raw(made.bank, RACED_DATE)['publishedAt'];

    // A second run skips rather than re-stamping, so the instant a date was
    // first published is never rewritten.
    const second = await runPublish(made.deps, { today: TODAY });
    expect(second.published).toHaveLength(0);
    expect(second.skipped).toContain(RACED_DATE);
    expect(raw(made.bank, RACED_DATE)['publishedAt']).toBe(stamped);
  });
});
