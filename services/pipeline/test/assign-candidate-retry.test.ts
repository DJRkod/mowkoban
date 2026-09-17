/* assign-calendar's retry cannot ask for the same board forever (U7).
 *
 * WHY THIS EXISTS. Extracting `selectPoolCandidate` turned a bounded
 * `for (const signature of candidates)` into an unbounded retry. The old
 * loop advanced to the next candidate on a lost race by construction; the
 * new one re-asks the pool, and if the raced board still reads as
 * unscheduled it is handed back immediately. That state is reachable: a
 * transaction can be cancelled by either leg, so a run can lose a race with
 * both the date still open and the board still free.
 *
 * The whole pipeline suite stayed green through that regression, because the
 * fake never produced the state. This test produces it deliberately: one
 * transaction is cancelled with a condition failure and NOT applied, so the
 * bank still shows an open date and an unscheduled board — precisely the
 * shape that spins.
 */
import { describe, expect, it } from 'vitest';
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { runGenerate } from '../src/generate.js';
import { runAssignCalendar } from '../src/assign.js';
import { dayItems, makeDeps } from './helpers.js';

const START = '2026-09-01';

describe('assign-calendar candidate retry', () => {
  it('moves to another board when a race leaves the date open and the board free', async () => {
    const made = makeDeps();
    await runGenerate(made.deps, { count: 60, baseSeed: 31 });

    /* Cancel every transaction that reaches for ONE particular board,
     * applying nothing. A single cancellation would not prove anything: the
     * retry would ask for the same board again, get through on the second
     * attempt, and pass with or without the guard. The board has to keep
     * failing for "asks for the same board forever" to be distinguishable
     * from "tries again and succeeds". */
    const realSend = made.bank.send.bind(made.bank);
    let doomedKey: string | undefined;
    let cancelled = 0;
    made.bank.send = async (command: unknown) => {
      if (command instanceof TransactWriteCommand) {
        const update = (command.input.TransactItems ?? []).find((a) => a.Update);
        const key = update?.Update?.Key?.['date'] as string | undefined;
        doomedKey ??= key;
        if (key !== undefined && key === doomedKey) {
          cancelled++;
          const err = new Error(
            'Transaction cancelled, please refer cancellation reasons for specific reasons ' +
              '[ConditionalCheckFailed, None]',
          );
          err.name = 'TransactionCanceledException';
          (err as Error & { CancellationReasons?: { Code: string }[] }).CancellationReasons = [
            { Code: 'ConditionalCheckFailed' },
            { Code: 'None' },
          ];
          throw err;
        }
      }
      return realSend(command);
    };

    /* HOW THIS ONE FAILS. Removing the per-date guard makes the same board
     * be offered over and over. The retry is bounded at the bucket's size,
     * so that surfaces as `cancelled` climbing to the bound and the date
     * going short — a clean assertion failure naming the count.
     *
     * It did not always. Before the bound existed the regression was an
     * infinite loop against the table, and the per-test timeout did not
     * reliably interrupt it: a mutation run was still going after two
     * minutes. Bounding the retry was worth doing on its own merits, and it
     * turned an unfalsifiable hang into a red test as a side effect. */
    const report = await runAssignCalendar(made.deps, { startDate: START, days: 1 });

    // The doomed board was tried exactly once; the guard retired it.
    expect(cancelled).toBe(1);
    // The date still got filled — from a different board, not the raced one.
    expect(report.assigned).toBe(1);
    expect(report.shortages).toHaveLength(0);
    expect(dayItems(made.bank)).toHaveLength(1);
  }, 10_000);
});
