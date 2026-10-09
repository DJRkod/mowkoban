/**
 * `refresh-calendar`: moving already-assigned future dates off boards a
 * superseded generator built.
 *
 * The fixture simulates the real bank at the moment the density fix lands:
 * a calendar assigned from pre-fix boards (no `generatorVersion`), with
 * current-generator spares available to refresh onto. The skips are proven
 * before the rewrites — a published date, a horizon date, and an
 * already-current date are the three ways this command must decline to
 * act, and each is a silent no-op if wrong.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { GENERATOR_VERSION } from '@mowkoban/game-core/generate';

import { REAL_CLIENT_DRY_RUN, REWRITE_FLAGS, USAGE } from '../src/commands.js';
import { runGenerate } from '../src/generate.js';
import { runAssignCalendar } from '../src/assign.js';
import { runRefreshCalendar } from '../src/refresh.js';
import {
  addDaysISO,
  poolKey,
  type GeneratedDayItem,
} from '../src/layout.js';
import { dayItems, makeDeps, poolItems, raw } from './helpers.js';

/** Tuesday; the walk starts tomorrow (2026-09-02). */
const TODAY = '2026-09-01';
const CALENDAR_DAYS = 40;

/**
 * Bank + calendar assigned from pre-fix boards, plus current spares.
 *
 * Assignment happens first, then every scheduled board (and its day item)
 * has its stamp stripped — the shape the real bank is in today. The
 * remaining unscheduled boards keep their stamp and are what the command
 * refreshes onto.
 */
async function seedFixture() {
  const made = makeDeps();
  await runGenerate(made.deps, { count: 400, baseSeed: 12345 });
  const assignReport = await runAssignCalendar(made.deps, {
    startDate: TODAY,
    days: CALENDAR_DAYS,
  });
  expect(assignReport.shortages).toHaveLength(0);

  let aged = 0;
  for (const day of dayItems(made.bank)) {
    delete raw(made.bank, day.date)['generatorVersion'];
    delete raw(made.bank, poolKey(day.bucket, day.signature))['generatorVersion'];
    aged++;
  }
  expect(aged).toBe(CALENDAR_DAYS);

  // The spares that remain must be current, or the command has nothing to
  // refresh onto and every assertion below would pass vacuously.
  const currentSpares = poolItems(made.bank).filter(
    (p) => p.scheduled === undefined && p.generatorVersion === GENERATOR_VERSION,
  );
  expect(currentSpares.length).toBeGreaterThan(CALENDAR_DAYS);
  return made;
}

type Fixture = Awaited<ReturnType<typeof seedFixture>>;

/**
 * The calendar covers TODAY..TODAY+39 and the walk starts at TODAY+1, so
 * it scans 39 dates: TODAY+1..TODAY+6 fall inside the publish horizon and
 * are skipped, leaving TODAY+7..TODAY+39 rewritable.
 */
const SCANNED_DAYS = CALENDAR_DAYS - 1;
const HORIZON_SKIPS = 6;

function rewritableDates(): string[] {
  const out: string[] = [];
  for (let i = HORIZON_SKIPS + 1; i <= SCANNED_DAYS; i++) out.push(addDaysISO(TODAY, i));
  return out;
}

describe('the dry-run pre-flight gate', () => {
  /**
   * `--dry-run` on a calendar-rewrite command must reach the REAL table.
   * Over the in-memory fakes it would report zeros against an empty
   * table — which reads exactly like a clean pre-flight, immediately
   * before a rewrite of every unplayed future date. The failure is
   * silent, destructive, and one token wide, so it gets a test.
   */
  it('routes both calendar-rewrite commands to the real clients', () => {
    expect(REAL_CLIENT_DRY_RUN.has('refresh-calendar')).toBe(true);
    expect(REAL_CLIENT_DRY_RUN.has('reassign-calendar')).toBe(true);
  });

  it('does not route the ordinary commands there, which do want the fakes', () => {
    for (const command of [
      'generate',
      'assign-calendar',
      'publish',
      'verify',
      'depth-report',
      'place-authored',
      'solve-authored',
      'all',
    ]) {
      expect(REAL_CLIENT_DRY_RUN.has(command), `${command} must keep the fake swap`).toBe(false);
    }
  });

  it('warns the operator in the usage text, naming every command it applies to', () => {
    for (const command of REAL_CLIENT_DRY_RUN) {
      expect(USAGE, `${command} is missing from the usage note`).toContain(command);
    }
    expect(USAGE).toContain('read-only pass over the REAL table');
    expect(USAGE).toContain('refresh-calendar|place-authored|solve-authored|all');
  });

  /* Every subcommand the CLI dispatches must appear in the usage text.
   *
   * The assertion above iterates REAL_CLIENT_DRY_RUN, which holds only the
   * two rewrite commands — so a command added to the switch and forgotten in
   * USAGE stayed green. `place-authored` was caught only because it happened
   * to split a literal another assertion pinned; the next one would not be.
   */
  it('names every dispatchable subcommand in the usage text', () => {
    for (const command of [
      'generate',
      'assign-calendar',
      'publish',
      'verify',
      'depth-report',
      'recalibrate',
      'reassign-calendar',
      'refresh-calendar',
      'place-authored',
      'solve-authored',
      'all',
    ]) {
      expect(USAGE, `${command} is missing from the usage text`).toContain(command);
    }
  });

  /* place-authored is deliberately NOT in REAL_CLIENT_DRY_RUN: it has no
   * --dry-run at all yet. That is a real gap for a command that rewrites
   * production calendar dates — the design record for the rewrite commands
   * argues a read-only pass over the real table is what makes such a command
   * safe to run. Asserted here so the absence is a recorded decision rather
   * than an oversight nobody notices. */
  it('records that place-authored has no dry-run pass yet', () => {
    expect(REAL_CLIENT_DRY_RUN.has('place-authored')).toBe(false);
    expect(REWRITE_FLAGS).toContain('--dry-run');
  });

  it('lists the flags the rewrite commands consume', () => {
    expect([...REWRITE_FLAGS].sort()).toEqual(['--bucket', '--dry-run', '--table', '--today']);
  });
});

describe('refresh-calendar', () => {
  let fx: Fixture;
  beforeEach(async () => {
    fx = await seedFixture();
  });

  it('declines to touch a date inside the publish horizon, even unpublished', async () => {
    // The crashed-publish window: publish uploads the immutable S3 file
    // before stamping publishedAt, so a horizon date may already be served
    // by the CDN with no stamp on it.
    const { deps, bank } = fx;
    const horizonDates = [1, 2, 3, 4, 5, 6].map((i) => addDaysISO(TODAY, i));
    const before = horizonDates.map((d) => JSON.stringify(raw(bank, d)));

    const report = await runRefreshCalendar(deps, { today: TODAY });

    expect(report.skippedHorizon).toEqual(horizonDates);
    horizonDates.forEach((d, i) => {
      expect(JSON.stringify(raw(bank, d)), `${d} was rewritten inside the horizon`).toBe(before[i]);
    });
  });

  it('declines to touch a published date, and still fixes the rest', async () => {
    const { deps, bank } = fx;
    const frozen = addDaysISO(TODAY, 15);
    raw(bank, frozen)['publishedAt'] = '2026-09-10T03:00:00.000Z';
    const before = JSON.stringify(raw(bank, frozen));

    const report = await runRefreshCalendar(deps, { today: TODAY });

    expect(report.skippedPublished).toEqual([frozen]);
    expect(JSON.stringify(raw(bank, frozen))).toBe(before);
    expect(report.refreshedBySize).not.toEqual({});
  });

  it('declines to touch a date already on a current board', async () => {
    const { deps, bank } = fx;
    const already = addDaysISO(TODAY, 20);
    raw(bank, already)['generatorVersion'] = GENERATOR_VERSION;
    const before = JSON.stringify(raw(bank, already));

    const report = await runRefreshCalendar(deps, { today: TODAY });

    expect(report.alreadyCurrent).toBe(1);
    expect(JSON.stringify(raw(bank, already))).toBe(before);
  });

  it('moves every rewritable date onto a current board and frees the old one', async () => {
    const { deps, bank } = fx;
    const targets = rewritableDates();
    const displaced = targets.map((d) => {
      const day = raw(bank, d) as unknown as GeneratedDayItem;
      return { date: d, bucket: day.bucket, signature: day.signature };
    });

    const report = await runRefreshCalendar(deps, { today: TODAY });

    expect(report.shortages).toHaveLength(0);
    expect(report.scanned).toBe(SCANNED_DAYS);
    const refreshed = Object.values(report.refreshedBySize).reduce((a, b) => a + b, 0);
    expect(refreshed).toBe(targets.length);

    for (const { date, bucket, signature } of displaced) {
      const day = raw(bank, date) as unknown as GeneratedDayItem;
      expect(day.generatorVersion, `${date} still on a superseded board`).toBe(GENERATOR_VERSION);
      expect(day.signature).not.toBe(signature);
      // Same size: this command changes which board, never what size.
      expect(day.bucket).toBe(bucket);
      expect(day.level.size.rows).toBe(bucket + 6);
      // The displaced board is back in spare inventory.
      expect(raw(bank, poolKey(bucket, signature))['scheduled']).toBeUndefined();
      // The claimed board is flagged to this date.
      expect(raw(bank, poolKey(day.bucket, day.signature))['scheduled']).toBe(date);
    }
  });

  it('never hands a released superseded board back out later in the same run', async () => {
    const { deps, bank } = fx;
    await runRefreshCalendar(deps, { today: TODAY });
    const served = dayItems(bank).filter((d) => d.date >= addDaysISO(TODAY, HORIZON_SKIPS + 1));
    const signatures = served.map((d) => d.signature);
    expect(new Set(signatures).size, 'a board was served on two dates').toBe(signatures.length);
    for (const day of served) {
      expect(raw(bank, poolKey(day.bucket, day.signature))['generatorVersion']).toBe(
        GENERATOR_VERSION,
      );
    }
  });

  it('every board it schedules is internally consistent', async () => {
    // Boards come from the pool and passed validateLevel at generation, but
    // a corrupted pool item must not reach a calendar date unnoticed.
    const { deps, bank } = fx;
    await runRefreshCalendar(deps, { today: TODAY });
    for (const day of dayItems(bank)) {
      expect(day.solution.cells.length).toBe(day.moves + 1);
      expect(day.solution.directions.length).toBe(day.moves);
      expect(day.moves).toBe(day.optimalMoves);
    }
  });

  it('reports a shortage, keeps the existing puzzle, and carries on', async () => {
    const { deps, bank } = fx;
    // Strip every 6x6 spare of its stamp: bucket 0 now has nothing
    // assignable, while the other buckets are untouched.
    for (const pool of poolItems(bank)) {
      if (pool.bucket === 0 && pool.scheduled === undefined) {
        delete raw(bank, poolKey(0, pool.signature))['generatorVersion'];
      }
    }
    const starved = rewritableDates().filter(
      (d) => (raw(bank, d) as unknown as GeneratedDayItem).bucket === 0,
    );
    expect(starved.length).toBeGreaterThan(0);
    const before = starved.map((d) => JSON.stringify(raw(bank, d)));

    const report = await runRefreshCalendar(deps, { today: TODAY });

    expect(report.shortages).toEqual(starved);
    starved.forEach((d, i) => {
      expect(JSON.stringify(raw(bank, d)), `${d} lost its puzzle to a shortage`).toBe(before[i]);
    });
    // The rest of the run still happened.
    expect(Object.values(report.refreshedBySize).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  });

  it('a second run is a no-op against a byte-identical table', async () => {
    const { deps, bank } = fx;
    await runRefreshCalendar(deps, { today: TODAY });
    const after = bank.snapshot();
    const second = await runRefreshCalendar(deps, { today: TODAY });
    expect(bank.snapshot()).toBe(after);
    expect(second.refreshedBySize).toEqual({});
    expect(second.alreadyCurrent).toBe(rewritableDates().length);
  });

  it('dry run writes nothing and matches a real run on every report field', async () => {
    const { deps, bank } = fx;
    const before = bank.snapshot();
    const dry = await runRefreshCalendar(deps, { today: TODAY, dryRun: true });
    expect(bank.snapshot(), 'the dry run wrote to the table').toBe(before);
    const real = await runRefreshCalendar(deps, { today: TODAY });
    expect(dry).toEqual(real);
    expect(dry.scanned).toBe(SCANNED_DAYS);
  });

  it('falls through to the next candidate when its chosen board is claimed mid-run', async () => {
    const { deps, bank } = fx;
    let stolen = false;
    const patched = {
      send: async (command: unknown) => {
        if (!stolen && command instanceof TransactWriteCommand) {
          stolen = true;
          // Claim the board this transaction is about to take.
          const legs = command.input.TransactItems ?? [];
          const claim = legs[1]?.Update?.Key?.['date'] as string | undefined;
          if (claim !== undefined) raw(bank, claim)['scheduled'] = '2099-01-01';
        }
        return bank.send(command as never);
      },
    };

    const report = await runRefreshCalendar({ ...deps, bank: patched }, { today: TODAY });
    expect(stolen).toBe(true);
    // The date still got refreshed, from a different board.
    expect(report.shortages).toHaveLength(0);
    expect(Object.values(report.refreshedBySize).reduce((a, b) => a + b, 0)).toBe(
      rewritableDates().length,
    );
  });

  it('abandons a date that gets published mid-run rather than rewriting it', async () => {
    const { deps, bank } = fx;
    const victim = addDaysISO(TODAY, 7);
    let armed = false;
    const patched = {
      send: async (command: unknown) => {
        if (!armed && command instanceof TransactWriteCommand) {
          armed = true;
          raw(bank, victim)['publishedAt'] = '2026-09-08T03:00:00.000Z';
        }
        return bank.send(command as never);
      },
    };

    const report = await runRefreshCalendar({ ...deps, bank: patched }, { today: TODAY });
    expect(report.skippedPublished).toContain(victim);
    expect(raw(bank, victim)['generatorVersion']).toBeUndefined();
  });

  it('a crash mid-run leaves every date all-or-nothing, and the rerun completes', async () => {
    const { deps, bank } = fx;
    bank.failBeforeTransact = 5;
    await expect(runRefreshCalendar(deps, { today: TODAY })).rejects.toThrow();

    // Every date is either fully on a current board or fully on its old
    // one — never a day item pointing at a board that is not flagged to it.
    for (const day of dayItems(bank)) {
      const pool = raw(bank, poolKey(day.bucket, day.signature));
      expect(pool['scheduled'], `${day.date} is half-written`).toBe(day.date);
    }

    bank.failBeforeTransact = -1;
    const rerun = await runRefreshCalendar(deps, { today: TODAY });
    expect(rerun.shortages).toHaveLength(0);
    for (const date of rewritableDates()) {
      expect((raw(bank, date) as unknown as GeneratedDayItem).generatorVersion).toBe(GENERATOR_VERSION);
    }
  });

  it('stops at the first gap in the calendar', async () => {
    const { deps, bank } = fx;
    const gap = addDaysISO(TODAY, 20);
    bank.items.delete(gap);
    const report = await runRefreshCalendar(deps, { today: TODAY });
    expect(report.scanned).toBe(19);
    // Nothing beyond the gap was touched.
    expect((raw(bank, addDaysISO(TODAY, 25)) as unknown as GeneratedDayItem).generatorVersion).toBeUndefined();
  });
});
