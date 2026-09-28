/**
 * `place-authored`: put a hand-drawn board on a calendar date, replace the
 * one already there, or withdraw it in favour of an ordinary puzzle (U7).
 *
 * This is the first command that deliberately MUTATES a day item inside the
 * publish horizon. `rewriteCalendar` fences the window off explicitly, on the
 * grounds that publish may already have uploaded an immutable object the CDN
 * could serve; `assign` writes in there but only ever creates. (`recalibrate`
 * would mutate in-window too, but has never run — issue #51.) Placement is allowed in
 * there because the date gate (infra/lib/date-gate.js) returns 404 for a
 * puzzle file until its date's release instant, so a board changed before
 * release was never reachable by anyone. That single fact is what the whole
 * command rests on; if a second path to the puzzles bucket ever appears, the
 * reasoning here stops holding.
 *
 * Three safety properties, none of them optional:
 *
 *   - **The margin, not the instant.** Refusals key on a stated margin
 *     BEFORE release, because the edge evaluates the gate against its own
 *     clock while this command uses the pipeline host's, and the object
 *     carries a year-long immutable cache with no invalidation in the
 *     ordinary path.
 *   - **One transaction per date.** The day item and the displaced pool
 *     board flip together or not at all, so a date can never carry two
 *     puzzles or none.
 *   - **The object is reconciled after the commit, never before.** Ordering
 *     matters and neither direction is free: re-uploading first means a
 *     failed release leg leaves the new picture standing against the old
 *     scored item. Committing first means a crash between the two leaves a
 *     stale object, which the reconciliation step is separately retryable
 *     to repair.
 */
import { HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { releaseInstantMs } from '@mowkoban/api-contract';
import { validateLevel } from '@mowkoban/game-core/generate';

import { AUTHORED_BOARDS, type AuthoredBoard } from './authored/index.js';
import { getDayItem, getPoolIndex, isConditionFailure } from './bankIo.js';
import { selectPoolCandidate } from './assign.js';
import { send, type PipelineDeps } from './deps.js';
import {
  pickBankRecordFields,
  poolKey,
  puzzleObjectKey,
  type AuthoredDayItem,
  type DayItem,
  type GeneratedDayItem,
} from './layout.js';
import { ownedByPool } from './ownership.js';
import { CACHE_CONTROL, clientPayload } from './publish.js';
import { bucketForSize, sizeForDate } from '@mowkoban/game-core/difficulty';

/**
 * How long before a date's release instant the board stops being changeable.
 *
 * Sized to exceed three quantities, not one:
 *
 *   1. Divergence between a CloudFront edge's clock and this host's. The
 *      gate is evaluated per edge; an edge running ahead begins serving
 *      before this host thinks release has arrived.
 *   2. This command's own worst-case wall-clock duration — it validates,
 *      transacts, uploads and invalidates after the margin check passes, so
 *      a run starting just outside a tight margin could finish inside it.
 *   3. An operator noticing and undoing a mistake.
 *
 * An hour is generous against all three and costs nothing: nobody places a
 * holiday board in the last hour before it goes live.
 */
export const PRE_RELEASE_MARGIN_MS = 60 * 60 * 1000;

export type AuthoredAction = 'place' | 'withdraw';

export interface AuthoredOpts {
  /** The date to act on (YYYY-MM-DD). */
  date: string;
  /** Which corpus board to place; omitted for a withdrawal. */
  boardName?: string;
  action: AuthoredAction;
  /** Injectable clock, so the margin is testable without waiting for a year. */
  nowMs?: number;
}

export type AuthoredOutcome =
  | 'placed'
  | 'replaced'
  | 'withdrawn'
  | 'refusedLocked'
  | 'refusedNoDayItem'
  | 'refusedInvalidBoard'
  | 'refusedPlaceholder'
  | 'refusedUnknownBoard'
  | 'refusedAlreadyClaimed'
  | 'refusedShortage'
  | 'refusedRaced';

export interface AuthoredReport {
  date: string;
  outcome: AuthoredOutcome;
  /** Why, in a phrase an operator can act on. */
  detail: string;
  /** True when an existing puzzle object was replaced and re-uploaded. */
  objectReconciled: boolean;
}

function findBoard(name: string): AuthoredBoard | undefined {
  return AUTHORED_BOARDS.find((b) => b.name === name);
}

/** Refuse once we are within the margin of the date going live. */
function isLocked(date: string, nowMs: number): boolean {
  return nowMs >= releaseInstantMs(date) - PRE_RELEASE_MARGIN_MS;
}

/**
 * Re-validate at the moment of writing, not at commit time.
 *
 * CI validates the corpus on every commit, which is a claim about commits,
 * not about the bytes this command is holding. The stored optimal is what
 * the referee scores every player against, so a run from a dirty tree would
 * score the whole day wrong — cheap to rule out here.
 *
 * `perfect: false` because these boards are drawn as pictures. Whether a
 * silhouette admits a route with no wasted step is a property of the drawing,
 * so requiring one would restrict what can be drawn rather than catch a
 * defect. Everything else still applies: the route must be legal, must start
 * on the start cell, must finish the lawn, and must have the stored length.
 *
 * `board.optimalMoves` is passed, NOT `board.moves`. They are required to be
 * equal, and that is exactly the point — passing one field for both sides
 * would compare a number to itself and could never disagree, which is how a
 * board whose optimum the solver never proved would slip through.
 */
function boardIsValid(board: AuthoredBoard): boolean {
  const result = validateLevel(
    {
      level: board.level,
      solution: { directions: [...board.directions] },
      moves: board.moves,
      optimalMoves: board.optimalMoves,
    },
    { perfect: false },
  );
  return result.valid;
}

function authoredItem(board: AuthoredBoard, date: string, assignedAt: string): AuthoredDayItem {
  return {
    date,
    kind: 'day',
    assignedAt,
    provenance: 'authored',
    authoredName: board.name,
    level: board.level,
    solution: { cells: [], directions: [...board.directions] },
    moves: board.moves,
    optimalMoves: board.optimalMoves,
  };
}

/** Release the pool board a generated day was holding, if it held one. */
function releaseLeg(day: DayItem, date: string, tableName: string) {
  if (ownedByPool(day) === false) return undefined;
  const generated = day as GeneratedDayItem;
  return {
    Update: {
      TableName: tableName,
      Key: { date: poolKey(generated.bucket, generated.signature) },
      UpdateExpression: 'REMOVE #s',
      // Guarded on it still pointing HERE, so a raced REMOVE can never
      // unschedule a board another date legitimately holds.
      ConditionExpression: '#s = :d',
      ExpressionAttributeNames: { '#s': 'scheduled' },
      ExpressionAttributeValues: { ':d': date },
    },
  };
}

/**
 * Reconcile the published object with whatever now holds the date.
 *
 * Keyed on the object EXISTING, never on `publishedAt`. Publish uploads then
 * stamps in two steps and can crash between, so an object can be present
 * with no stamp — branching on the stamp would leave a stale picture at the
 * key while the referee scores the new board, failing every submission on
 * the day. Runs after the commit and is separately retryable.
 */
async function reconcileObject(deps: PipelineDeps, date: string, day: DayItem): Promise<boolean> {
  const key = puzzleObjectKey(date);
  try {
    await send(deps.s3, new HeadObjectCommand({ Bucket: deps.bucketName, Key: key }));
  } catch {
    // No object yet: publish has not reached this date. Nothing to repair.
    return false;
  }
  await send(
    deps.s3,
    new PutObjectCommand({
      Bucket: deps.bucketName,
      Key: key,
      Body: clientPayload(day),
      ContentType: 'application/json',
      // Imported, not restated: a second copy of the header could drift from
      // the one publish sets, and the test comparing them would compare a
      // duplicate against itself.
      CacheControl: CACHE_CONTROL,
    }),
  );
  return true;
}

export async function runAuthoredCalendar(
  deps: PipelineDeps,
  opts: AuthoredOpts,
): Promise<AuthoredReport> {
  const nowMs = opts.nowMs ?? Date.now();
  const date = opts.date;
  const done = (
    outcome: AuthoredOutcome,
    detail: string,
    objectReconciled = false,
  ): AuthoredReport => {
    deps.log(`place-authored ${date}: ${outcome} — ${detail}`);
    return { date, outcome, detail, objectReconciled };
  };

  if (isLocked(date, nowMs)) {
    return done(
      'refusedLocked',
      `within ${PRE_RELEASE_MARGIN_MS / 60000} minutes of release; the board is fixed`,
    );
  }

  const existing = await getDayItem(deps, date);
  if (existing === undefined) {
    // Placing on an unassigned date would create an island: the maintenance
    // walk is contiguous and stops at the first gap, so everything past it
    // would silently stop being maintained.
    return done('refusedNoDayItem', 'the date carries no day item; assign the calendar first');
  }

  const assignedAt = new Date().toISOString();

  if (opts.action === 'withdraw') {
    if (ownedByPool(existing)) {
      return done('refusedNoDayItem', 'the date is already serving an ordinary puzzle');
    }
    const index = await getPoolIndex(deps);
    const size = sizeForDate(date);
    const replacement = await selectPoolCandidate(
      deps,
      index,
      bucketForSize(size, size),
      new Set<string>(),
    );
    if (replacement === undefined) {
      return done('refusedShortage', `no unscheduled ${size}x${size} board to restore`);
    }
    const restored: GeneratedDayItem = {
      date,
      kind: 'day',
      ...pickBankRecordFields(replacement),
      assignedAt,
    };
    try {
      await send(
        deps.bank,
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: deps.tableName,
                Item: restored as unknown as Record<string, unknown>,
                // Pinned on the authored marker still being there, so a
                // concurrent replace cannot be clobbered by this withdrawal.
                ConditionExpression: '#p = :authored',
                ExpressionAttributeNames: { '#p': 'provenance' },
                ExpressionAttributeValues: { ':authored': 'authored' },
              },
            },
            {
              Update: {
                TableName: deps.tableName,
                Key: { date: poolKey(replacement.bucket, replacement.signature) },
                UpdateExpression: 'SET #s = :d',
                ConditionExpression: 'attribute_not_exists(#s)',
                ExpressionAttributeNames: { '#s': 'scheduled' },
                ExpressionAttributeValues: { ':d': date },
              },
            },
          ],
        }),
      );
    } catch (err) {
      if (isConditionFailure(err)) {
        return done('refusedRaced', 'the date changed underneath this run; re-read and retry');
      }
      throw err;
    }
    const reconciled = await reconcileObject(deps, date, restored);
    return done('withdrawn', `restored an ordinary ${size}x${size} puzzle`, reconciled);
  }

  // --- place / replace ---
  if (opts.boardName === undefined) return done('refusedUnknownBoard', 'no board named');
  const board = findBoard(opts.boardName);
  if (board === undefined) {
    return done('refusedUnknownBoard', `no authored board named "${opts.boardName}"`);
  }
  if (board.placeholder === true) {
    return done(
      'refusedPlaceholder',
      `"${board.name}" is scaffolding, not artwork; it exists to prove the pipeline`,
    );
  }
  if (!boardIsValid(board)) {
    return done('refusedInvalidBoard', `"${board.name}" failed validation`);
  }
  const claimed = AUTHORED_BOARDS.find((b) => b.date === date && b.name !== board.name);
  if (claimed !== undefined) {
    return done('refusedAlreadyClaimed', `"${claimed.name}" already claims ${date}`);
  }

  const replacing = !ownedByPool(existing);
  const item = authoredItem(board, date, assignedAt);
  const release = releaseLeg(existing, date, deps.tableName);
  try {
    await send(
      deps.bank,
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: deps.tableName,
              Item: item as unknown as Record<string, unknown>,
              /* Pinned on `assignedAt` — the authored variant has no
               * signature to pin on, and an unconditional Put would be the
               * same lost-update shape publish's stamp had. */
              ConditionExpression: '#a = :old',
              ExpressionAttributeNames: { '#a': 'assignedAt' },
              ExpressionAttributeValues: { ':old': existing.assignedAt },
            },
          },
          ...(release === undefined ? [] : [release]),
        ],
      }),
    );
  } catch (err) {
    if (isConditionFailure(err)) {
      return done('refusedRaced', 'the date changed underneath this run; re-read and retry');
    }
    throw err;
  }

  const reconciled = await reconcileObject(deps, date, item);
  return done(
    replacing ? 'replaced' : 'placed',
    `"${board.name}" (${board.level.size.rows}x${board.level.size.cols}, ${board.moves} moves)`,
    reconciled,
  );
}
