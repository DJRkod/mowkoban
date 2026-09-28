/* Placing, replacing and withdrawing a hand-drawn board (U7).
 *
 * The refusals carry as much weight as the happy path here. This is the only
 * command that deliberately mutates a day item inside the publish horizon —
 * see publish-stamp-race.test.ts for the other writers and why none of them
 * can — so each thing it declines to do is a property someone reasoned
 * about, not an omission.
 */
import { describe, expect, it } from 'vitest';
import { releaseInstantMs } from '@mowkoban/api-contract';
import { runGenerate } from '../src/generate.js';
import { runAssignCalendar } from '../src/assign.js';
import { runPublish } from '../src/publish.js';
import { runAuthoredCalendar, PRE_RELEASE_MARGIN_MS } from '../src/authoredCalendar.js';
import {
  AUTHORED_BOARDS,
  HOLLOW,
  JACK_O_LANTERN,
  type AuthoredBoard,
} from '../src/authored/index.js';
import { puzzleObjectKey } from '../src/layout.js';
import { makeDeps, raw } from './helpers.js';

const TODAY = '2026-09-01';
/** Outside the publish horizon, so placement is the only writer involved. */
const FAR_DATE = '2026-09-20';
/** Inside the 7-day horizon — publish has already uploaded an object here. */
const NEAR_DATE = '2026-09-03';

/** Long before any 2026 release instant. */
const NOW = Date.parse('2026-09-01T12:00:00Z');

/** A real (non-placeholder) board, built from HOLLOW's verified geometry.
 * The corpus ships only scaffolding today; placement must refuse that, so a
 * genuine board has to be constructed here to exercise the happy path. */
function realBoard(name: string, date: string): AuthoredBoard {
  // Built field by field rather than spread-minus-placeholder: the key must
  // be ABSENT, not set to undefined. `exactOptionalPropertyTypes` treats
  // those as different things — the same distinction the bank's
  // DocumentClient makes when marshalling.
  return {
    name,
    date,
    subject: HOLLOW.subject,
    level: HOLLOW.level,
    directions: HOLLOW.directions,
    moves: HOLLOW.moves,
    optimalMoves: HOLLOW.optimalMoves,
  };
}

/**
 * A board with no perfect route: a 1x3 line started in the middle.
 *
 * Both ends must be reached and the only way between them is back through the
 * centre, so every completing route steps on an already-mowed tile exactly
 * once. The floor is 2 and the optimum is 3. Before the perfection setting
 * existed this shape could not be placed at all, which is the whole point of
 * exercising it here rather than relying on the corpus.
 */
function imperfectBoard(name: string, date: string): AuthoredBoard {
  return {
    name,
    date,
    subject: 'A line started in the middle -- no route mows it without retracing.',
    level: {
      size: { rows: 1, cols: 3 },
      grid: [['Grass', 'Mowed', 'Grass']],
      start: { row: 0, col: 1 },
      fences: [],
    },
    directions: ['L', 'R', 'R'],
    moves: 3,
    optimalMoves: 3,
  };
}

async function seed() {
  const made = makeDeps();
  await runGenerate(made.deps, { count: 200, baseSeed: 909 });
  const assigned = await runAssignCalendar(made.deps, { startDate: TODAY, days: 30 });
  expect(assigned.shortages).toHaveLength(0);
  return made;
}

/** Register a board in the corpus for the duration of one test. */
function withBoard(board: AuthoredBoard, run: () => Promise<void>): Promise<void> {
  const list = AUTHORED_BOARDS as unknown as AuthoredBoard[];
  list.push(board);
  return run().finally(() => {
    list.splice(list.indexOf(board), 1);
  });
}

describe('place-authored', () => {
  it('refuses a placeholder board outright', async () => {
    const { deps, bank } = await seed();
    const before = JSON.stringify(raw(bank, FAR_DATE));

    const report = await runAuthoredCalendar(deps, {
      date: FAR_DATE,
      boardName: 'hollow',
      action: 'place',
      nowMs: NOW,
    });

    /* The corpus deliberately registers placeholders against real dates so
     * the one-board-per-date rule is exercised. That makes "remember to
     * delete the scaffolding" the only thing between a square-with-a-hole
     * and Halloween — which is exactly the kind of guard this project has
     * learned not to rely on. */
    expect(report.outcome).toBe('refusedPlaceholder');
    expect(JSON.stringify(raw(bank, FAR_DATE))).toBe(before);
  });

  it('places a real board over a generated one and frees the pool board', async () => {
    const { deps, bank } = await seed();
    const displaced = raw(bank, FAR_DATE);
    const poolKeyOf = `pool#${displaced['bucket'] as number}#${displaced['signature'] as string}`;
    expect(raw(bank, poolKeyOf)['scheduled']).toBe(FAR_DATE);

    await withBoard(realBoard('pumpkin', FAR_DATE), async () => {
      const report = await runAuthoredCalendar(deps, {
        date: FAR_DATE,
        boardName: 'pumpkin',
        action: 'place',
        nowMs: NOW,
      });
      expect(report.outcome).toBe('placed');

      const after = raw(bank, FAR_DATE);
      expect(after['provenance']).toBe('authored');
      expect(after['authoredName']).toBe('pumpkin');
      expect(after['bucket']).toBeUndefined();
      // The displaced board returns to the pool, available to another date.
      expect(raw(bank, poolKeyOf)['scheduled']).toBeUndefined();
    });
  });

  it('places a board whose best route retraces a step', async () => {
    // The capability this feature exists for. Nothing about the placement path
    // changes for such a board: it displaces the pool board and records the
    // same provenance as any other authored day.
    const { deps, bank } = await seed();

    await withBoard(imperfectBoard('retracer', FAR_DATE), async () => {
      const report = await runAuthoredCalendar(deps, {
        date: FAR_DATE,
        boardName: 'retracer',
        action: 'place',
        nowMs: NOW,
      });
      expect(report.outcome).toBe('placed');

      const after = raw(bank, FAR_DATE);
      expect(after['provenance']).toBe('authored');
      expect(after['authoredName']).toBe('retracer');
      // The stored optimum is the route's length, above the 2-move floor --
      // this is the number the referee will score every player against.
      expect(after['moves']).toBe(3);
      expect(after['optimalMoves']).toBe(3);
    });
  });

  it("places the real jack-o'-lantern on 2026-10-31", async () => {
    // The outcome this whole plan exists for, exercised on the actual board and
    // the actual date rather than a fixture. The calendar has to reach that far
    // out, which is why this test seeds its own longer horizon.
    const made = makeDeps();
    await runGenerate(made.deps, { count: 200, baseSeed: 909 });
    const assigned = await runAssignCalendar(made.deps, { startDate: TODAY, days: 70 });
    expect(assigned.shortages).toHaveLength(0);

    const report = await runAuthoredCalendar(made.deps, {
      date: JACK_O_LANTERN.date,
      boardName: JACK_O_LANTERN.name,
      action: 'place',
      nowMs: NOW,
    });
    expect(report.outcome).toBe('placed');

    const after = raw(made.bank, '2026-10-31');
    expect(after['provenance']).toBe('authored');
    expect(after['authoredName']).toBe('jack-o-lantern');
    // 130, above the 122 floor: the proven optimum, carried rather than derived.
    expect(after['moves']).toBe(130);
    expect(after['optimalMoves']).toBe(130);
    expect((after['level'] as { size: unknown }).size).toEqual({ rows: 12, cols: 12 });
  });

  it('refuses a board whose stored optimum is below its route length', async () => {
    // The unproven-optimum shape: the solver reported a lower bound it never
    // reached. Placing it would score the whole day against a number no route
    // achieves, so it is refused on validity, not on imperfection.
    const { deps, bank } = await seed();
    const before = raw(bank, FAR_DATE);

    const unproven: AuthoredBoard = {
      ...realBoard('unproven', FAR_DATE),
      optimalMoves: HOLLOW.moves - 1,
    };

    await withBoard(unproven, async () => {
      const report = await runAuthoredCalendar(deps, {
        date: FAR_DATE,
        boardName: 'unproven',
        action: 'place',
        nowMs: NOW,
      });
      expect(report.outcome).toBe('refusedInvalidBoard');
      // Refused means nothing was written: the day still holds its pool board.
      expect(raw(bank, FAR_DATE)).toEqual(before);
    });
  });

  it('refuses once the date is inside its pre-release margin, and accepts just outside it', async () => {
    const lockedAt = releaseInstantMs(FAR_DATE) - PRE_RELEASE_MARGIN_MS;

    await withBoard(realBoard('pumpkin', FAR_DATE), async () => {
      const locked = await seed();
      const inside = await runAuthoredCalendar(locked.deps, {
        date: FAR_DATE,
        boardName: 'pumpkin',
        action: 'place',
        nowMs: lockedAt + 1000,
      });
      expect(inside.outcome).toBe('refusedLocked');

      const open = await seed();
      const outside = await runAuthoredCalendar(open.deps, {
        date: FAR_DATE,
        boardName: 'pumpkin',
        action: 'place',
        nowMs: lockedAt - 1000,
      });
      expect(outside.outcome).toBe('placed');
    });
  });

  it('re-uploads the published object when one already exists', async () => {
    const { deps, bank, s3 } = await seed();
    await runPublish(deps, { today: TODAY });
    const key = puzzleObjectKey(NEAR_DATE);
    const published = s3.objects.get(key);
    expect(published).toBeDefined();

    await withBoard(realBoard('pumpkin', NEAR_DATE), async () => {
      const report = await runAuthoredCalendar(deps, {
        date: NEAR_DATE,
        boardName: 'pumpkin',
        action: 'place',
        nowMs: NOW,
      });

      expect(report.outcome).toBe('placed');
      /* Keyed on the object EXISTING, not on publishedAt: publish uploads
       * then stamps, so an object can be present with no stamp, and
       * branching on the stamp would leave a stale picture serving all day
       * against a referee scoring the new board. */
      expect(report.objectReconciled).toBe(true);
      const body = s3.objects.get(key)?.body as string;
      expect(JSON.parse(body).size).toEqual(HOLLOW.level.size);
      expect(body).not.toContain('directions');
      expect(body).not.toContain('optimalMoves');
    });

    expect(raw(bank, NEAR_DATE)['provenance']).toBe('authored');
  });

  it('refuses a date that carries no day item', async () => {
    const { deps } = await seed();
    await withBoard(realBoard('pumpkin', '2027-01-01'), async () => {
      const report = await runAuthoredCalendar(deps, {
        date: '2027-01-01',
        boardName: 'pumpkin',
        action: 'place',
        nowMs: NOW,
      });
      // An island past the end of the contiguous calendar would silently
      // stop every date behind it from being maintained.
      expect(report.outcome).toBe('refusedNoDayItem');
    });
  });

  it('withdraws an authored board and restores an ordinary puzzle', async () => {
    const { deps, bank } = await seed();
    await withBoard(realBoard('pumpkin', FAR_DATE), async () => {
      await runAuthoredCalendar(deps, {
        date: FAR_DATE,
        boardName: 'pumpkin',
        action: 'place',
        nowMs: NOW,
      });
      expect(raw(bank, FAR_DATE)['provenance']).toBe('authored');

      const report = await runAuthoredCalendar(deps, {
        date: FAR_DATE,
        action: 'withdraw',
        nowMs: NOW,
      });
      expect(report.outcome).toBe('withdrawn');
      const after = raw(bank, FAR_DATE);
      expect(after['provenance']).toBeUndefined();
      expect(after['bucket']).toBeDefined();
      // The restored board came through the shared selection path, so the
      // stale-generator and already-scheduled filters applied.
      expect(raw(bank, `pool#${after['bucket'] as number}#${after['signature'] as string}`)['scheduled']).toBe(
        FAR_DATE,
      );
    });
  });

  it('refuses to withdraw a date that is already an ordinary puzzle', async () => {
    const { deps } = await seed();
    const report = await runAuthoredCalendar(deps, {
      date: FAR_DATE,
      action: 'withdraw',
      nowMs: NOW,
    });
    expect(report.outcome).toBe('refusedNoDayItem');
  });

  it('refuses a board the corpus does not hold', async () => {
    const { deps } = await seed();
    const report = await runAuthoredCalendar(deps, {
      date: FAR_DATE,
      boardName: 'nonesuch',
      action: 'place',
      nowMs: NOW,
    });
    expect(report.outcome).toBe('refusedUnknownBoard');
  });
});
