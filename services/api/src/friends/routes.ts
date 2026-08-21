/* Friends routes (U15 / R14) — the invite-link social graph and the daily
 * comparison ritual. All endpoints require a session.
 *
 *   POST /friends/invite             the player's current invite token (minted if absent)
 *   POST /friends/invite/regenerate  a fresh token; the old one is deleted (dead)
 *   GET  /friends/invite-info        pre-confirmation info: inviter display name ONLY
 *   POST /friends/confirm            creates the MUTUAL edge (idempotent)
 *   POST /friends/remove             unfriend, both directions, idempotent
 *   GET  /friends/today              each friend's official result + streak for a date
 *
 * The today list applies TWO gates before it will show any board field: the
 * date must be the current puzzle, AND the requesting identity must hold a
 * recorded result for it (score/holdsLiveResult, shared with GET /solution).
 * Without the second gate the list published the day's optimal count to a
 * player who had not played — the hidden-optimal rule broken by a surface that
 * never checked the viewer. Name, id, and streak are not board-derived and
 * survive both gates so the list stays usable.
 *
 * Table shapes MATCH the deletion sweep in auth/deleteAccount.ts (R31):
 *   edge:         { userId: A, friendId: B } + mirror { userId: B, friendId: A }
 *   invite token: { userId: A, friendId: 'invite#<tok>' }
 *                 + lookup { userId: 'invite#<tok>', friendId: A }
 *
 * Posture (KTD5): the connection is only ever created by the authenticated
 * confirm POST — never by a GET. Token lookup is rate-limited per IP and
 * unknown/expired/regenerated/malformed tokens all yield ONE uniform 404 (the
 * lookup is no oracle for token validity). The pre-confirmation response is
 * the inviter's display name and nothing else.
 */
import { randomBytes } from 'node:crypto';
import { DeleteCommand, GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import {
  INVITE_TOKEN_PATTERN,
  isBetaDate,
  type ConfirmFriendRequest,
  type ConfirmFriendResponse,
  type FriendTodayEntry,
  type FriendsTodayResponse,
  type InviteInfoResponse,
  type LeaderboardEntry,
  type LeaderboardResponse,
  type LeaderboardResult,
  type InviteLinkResponse,
  type RemoveFriendRequest,
  type RemoveFriendResponse,
} from '@mowkoban/api-contract';
import { ApiFailure, clientIp, type BaseDeps, type RequestContext, type Router } from '../lib/http';
import { hashId } from '../lib/log';
import { requireSession, type DocClientLike } from '../auth/sessions';
import { createMintLimiter, type MintLimiter } from '../score/rateLimit';
import { holdsLiveResult } from '../score/holdsLiveResult';
import { liveItem } from '../score/ttl';
import { isCurrentPuzzle, requireDate } from '../score/window';
import { deriveStreak } from '../stats/streak';

export interface FriendsDeps extends BaseDeps {
  ddb: DocClientLike;
  /** Injectable clock (epoch ms). */
  now: () => number;
  /** Per-IP invite-info lookup limiter (mirrors the score mint limiter). */
  inviteInfoLimiter?: MintLimiter;
}

type Ctx = RequestContext & FriendsDeps;

/** Default per-instance limiter when the app supplies none (production path). */
const defaultInviteInfoLimiter = createMintLimiter();

const INVITE_PREFIX = 'invite#';

/** Row shapes in the friends table (see the module comment / deleteAccount.ts). */
interface FriendRow {
  userId: string;
  friendId: string;
  createdAt: number; // epoch seconds
}

interface UserRow {
  userId: string;
  displayName: string;
}

/** Result-row fields the today list reads. */
interface ResultRow {
  moves: number;
  optimalMoves: number;
  timeMs: number;
  late: boolean;
  expiresAt?: number;
}

/** The ONE not-found failure every dead-token path shares (no oracle). */
function inviteNotFound(): ApiFailure {
  return new ApiFailure(404, 'not-found', 'invite not found', false);
}

function mintToken(): string {
  return randomBytes(16).toString('hex'); // 128 bits
}

/** Every row in the user's friends partition (edges + their own invite row). */
async function partitionRows(ctx: Ctx, userId: string): Promise<FriendRow[]> {
  const rows: FriendRow[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const res = await ctx.ddb.send(
      new QueryCommand({
        TableName: ctx.config.tables.friends,
        KeyConditionExpression: 'userId = :u',
        ExpressionAttributeValues: { ':u': userId },
        ...(startKey !== undefined ? { ExclusiveStartKey: startKey } : {}),
      }),
    );
    rows.push(...((res.Items ?? []) as FriendRow[]));
    startKey = res.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (startKey !== undefined);
  return rows;
}

/** The user's current invite token, if one exists. */
async function currentToken(ctx: Ctx, userId: string): Promise<string | undefined> {
  const rows = await partitionRows(ctx, userId);
  const invite = rows.find((r) => r.friendId.startsWith(INVITE_PREFIX));
  return invite?.friendId.slice(INVITE_PREFIX.length);
}

/** Writes the invite row + lookup row pair for a fresh token. */
async function writeInvitePair(ctx: Ctx, userId: string, token: string): Promise<void> {
  const createdAt = Math.floor(ctx.now() / 1000);
  const put = (item: FriendRow) =>
    ctx.ddb.send(new PutCommand({ TableName: ctx.config.tables.friends, Item: item }));
  await put({ userId, friendId: `${INVITE_PREFIX}${token}`, createdAt });
  await put({ userId: `${INVITE_PREFIX}${token}`, friendId: userId, createdAt });
}

/**
 * Resolves a presented token to its inviter's user row. A malformed, unknown,
 * or regenerated token — or one whose account is mid-deletion — resolves to
 * undefined; callers turn that into the ONE uniform not-found response.
 */
async function resolveInviter(ctx: Ctx, token: unknown): Promise<UserRow | undefined> {
  if (typeof token !== 'string' || !INVITE_TOKEN_PATTERN.test(token)) return undefined;
  const res = await ctx.ddb.send(
    new QueryCommand({
      TableName: ctx.config.tables.friends,
      KeyConditionExpression: 'userId = :u',
      ExpressionAttributeValues: { ':u': `${INVITE_PREFIX}${token}` },
    }),
  );
  const lookup = ((res.Items ?? []) as FriendRow[])[0];
  if (!lookup) return undefined;
  const user = await ctx.ddb.send(
    new GetCommand({ TableName: ctx.config.tables.users, Key: { userId: lookup.friendId } }),
  );
  return user.Item as UserRow | undefined;
}

export function registerFriendRoutes(router: Router<FriendsDeps>): void {
  router.register('POST', '/friends/invite', async (ctx: Ctx) => {
    const session = await requireSession(ctx);
    let token = await currentToken(ctx, session.userId);
    if (token === undefined) {
      token = mintToken();
      await writeInvitePair(ctx, session.userId, token);
    }
    const response: InviteLinkResponse = { token };
    return { status: 200, body: response };
  });

  router.register('POST', '/friends/invite/regenerate', async (ctx: Ctx) => {
    const session = await requireSession(ctx);
    // Delete every old invite pair first, so the old link dies even if the
    // write of the new pair fails (the next call simply mints again).
    const rows = await partitionRows(ctx, session.userId);
    for (const row of rows) {
      if (!row.friendId.startsWith(INVITE_PREFIX)) continue;
      const del = (key: Record<string, unknown>) =>
        ctx.ddb.send(new DeleteCommand({ TableName: ctx.config.tables.friends, Key: key }));
      await del({ userId: session.userId, friendId: row.friendId });
      await del({ userId: row.friendId, friendId: session.userId });
    }
    const token = mintToken();
    await writeInvitePair(ctx, session.userId, token);
    const response: InviteLinkResponse = { token };
    return { status: 200, body: response };
  });

  router.register('GET', '/friends/invite-info', async (ctx: Ctx) => {
    await requireSession(ctx);
    const limiter = ctx.inviteInfoLimiter ?? defaultInviteInfoLimiter;
    if (!limiter.tryTake(clientIp(ctx), ctx.now())) {
      throw new ApiFailure(429, 'rate-limited', 'too many lookups; retry later', true);
    }
    const inviter = await resolveInviter(ctx, ctx.query['token']);
    if (!inviter) throw inviteNotFound();
    // Display name ONLY — nothing else pre-confirmation.
    const response: InviteInfoResponse = { displayName: inviter.displayName };
    return { status: 200, body: response };
  });

  router.register('POST', '/friends/confirm', async (ctx: Ctx) => {
    const session = await requireSession(ctx);
    const body = (ctx.body ?? {}) as Partial<ConfirmFriendRequest>;
    const inviter = await resolveInviter(ctx, body.token);
    if (!inviter) throw inviteNotFound();
    if (inviter.userId === session.userId) {
      throw new ApiFailure(400, 'self-invite', 'this is your own invite link', false);
    }
    // The mutual edge, both directions, idempotent (plain overwrites).
    const createdAt = Math.floor(ctx.now() / 1000);
    const put = (item: FriendRow) =>
      ctx.ddb.send(new PutCommand({ TableName: ctx.config.tables.friends, Item: item }));
    await put({ userId: session.userId, friendId: inviter.userId, createdAt });
    await put({ userId: inviter.userId, friendId: session.userId, createdAt });
    ctx.log.info('friend-confirmed', {
      userHash: hashId(session.userId),
      friendHash: hashId(inviter.userId),
    });
    const response: ConfirmFriendResponse = {
      friend: { friendId: inviter.userId, displayName: inviter.displayName },
    };
    return { status: 200, body: response };
  });

  router.register('POST', '/friends/remove', async (ctx: Ctx) => {
    const session = await requireSession(ctx);
    const body = (ctx.body ?? {}) as Partial<RemoveFriendRequest>;
    const friendId = body.friendId;
    if (typeof friendId !== 'string' || friendId.length === 0) {
      throw new ApiFailure(400, 'BAD_REQUEST', 'friendId is required', false);
    }
    const response: RemoveFriendResponse = { removed: true };
    // Invite rows are not friends; removing one through this endpoint is a
    // no-op (still idempotent-success, revealing nothing).
    if (friendId.startsWith(INVITE_PREFIX)) return { status: 200, body: response };
    const del = (key: Record<string, unknown>) =>
      ctx.ddb.send(new DeleteCommand({ TableName: ctx.config.tables.friends, Key: key }));
    await del({ userId: session.userId, friendId });
    await del({ userId: friendId, friendId: session.userId });
    return { status: 200, body: response };
  });

  router.register('GET', '/friends/today', async (ctx: Ctx) => {
    const session = await requireSession(ctx);
    const date = requireDate(ctx.query['date']);
    const nowMs = ctx.now();
    // Only the live puzzle can show results at all (R27 window semantics);
    // official (late:false) rows only, never archive.
    const dateInWindow = isCurrentPuzzle(date, nowMs);
    // PER-IDENTITY GATE: the same one GET /solution applies, shared so the two
    // cannot drift (KTD2). Computed from the viewer's own row alone and
    // deliberately NOT from `dateInWindow`, so it stays true for a viewer who
    // played an out-of-window date — the client renders different copy for
    // "you haven't played" than for "nobody has played yet".
    const viewerPlayed = await holdsLiveResult(
      ctx.ddb,
      ctx.config.tables.results,
      session.userId,
      date,
      nowMs,
    );
    // Board fields need BOTH gates. Friend name, id, and streak need neither:
    // they carry nothing about this date's board, and the list has to stay
    // usable (remove, onboarding) before the viewer has played.
    const showResults = dateInWindow && viewerPlayed;

    const rows = await partitionRows(ctx, session.userId);
    const friendIds = rows
      .map((r) => r.friendId)
      .filter((id) => !id.startsWith(INVITE_PREFIX));

    const entries = await Promise.all(
      friendIds.map(async (friendId): Promise<FriendTodayEntry | undefined> => {
        // The user row, the result row, and the streak are independent reads.
        const [user, row, streak] = await Promise.all([
          ctx.ddb.send(
            new GetCommand({ TableName: ctx.config.tables.users, Key: { userId: friendId } }),
          ),
          showResults
            ? ctx.ddb
                .send(
                  new GetCommand({
                    TableName: ctx.config.tables.results,
                    Key: { identityId: friendId, date },
                  }),
                )
                .then((res) => liveItem(res.Item as ResultRow | undefined, nowMs))
            : undefined,
          deriveStreak(ctx.ddb, ctx.config.tables.results, friendId, nowMs),
        ]);
        const friend = user.Item as UserRow | undefined;
        // An edge referencing a mid-deletion account renders as absent.
        if (!friend) return undefined;
        // Official (late:false) rows display; during Open Beta the day's rows
        // display too — beta results are visible EVERYWHERE, they are only
        // excluded from counting (streaks stay beta-aware via deriveStreak).
        const result: FriendTodayEntry['result'] =
          row && (!row.late || isBetaDate(date))
            ? { moves: row.moves, optimalMoves: row.optimalMoves, timeMs: row.timeMs }
            : null;
        return { friendId, displayName: friend.displayName, streak, result };
      }),
    );

    const response: FriendsTodayResponse = {
      date,
      viewerPlayed,
      friends: entries.filter((e): e is FriendTodayEntry => e !== undefined),
    };
    return { status: 200, body: response };
  });

  /* GET /leaderboard — the daily list, ranked, with the viewer in it.
   *
   * Supersedes GET /friends/today. Both stay live for one release: the API and
   * the web bundle deploy separately, so reshaping the old response in place
   * would leave the live client reading a `friends` array that stopped
   * existing. The old route is retired in a later release (KTD8/KTD9), which
   * is what makes that compatibility window real rather than nominal. */
  router.register('GET', '/leaderboard', async (ctx: Ctx) => {
    const session = await requireSession(ctx);
    const date = requireDate(ctx.query['date']);
    const nowMs = ctx.now();
    const dateInWindow = isCurrentPuzzle(date, nowMs);
    const viewerPlayed = await holdsLiveResult(
      ctx.ddb,
      ctx.config.tables.results,
      session.userId,
      date,
      nowMs,
    );
    const showResults = dateInWindow && viewerPlayed;

    const rows = await partitionRows(ctx, session.userId);
    const friendIds = rows.map((r) => r.friendId).filter((id) => !id.startsWith(INVITE_PREFIX));

    /** The board result for one identity, or null when gated/unplayed/late. */
    const resultFor = async (identityId: string): Promise<LeaderboardResult | null> => {
      if (!showResults) return null;
      const res = await ctx.ddb.send(
        new GetCommand({ TableName: ctx.config.tables.results, Key: { identityId, date } }),
      );
      const row = liveItem(res.Item as ResultRow | undefined, nowMs);
      // Official (late:false) rows display; during Open Beta the day's rows
      // display too — beta results are visible everywhere, only excluded from
      // counting. Unchanged from the route this supersedes.
      return row && (!row.late || isBetaDate(date))
        ? { moves: row.moves, optimalMoves: row.optimalMoves, timeMs: row.timeMs }
        : null;
    };

    const displayNameFor = async (userId: string): Promise<string | undefined> => {
      const res = await ctx.ddb.send(
        new GetCommand({ TableName: ctx.config.tables.users, Key: { userId } }),
      );
      return (res.Item as UserRow | undefined)?.displayName;
    };

    /* Sorted over internal { userId, entry } pairs, NOT over the wire entries:
     * the viewer's row deliberately carries no `friendId` (KTD11), so reading
     * the tiebreak off the entry would leave exactly one row with no sort key.
     * The id is never serialized. Sorting on the display name instead would
     * make ranking a user-controlled input — rename yourself to a leading
     * character and move up among tied players. */
    type Ranked = { userId: string; entry: LeaderboardEntry };

    const friendPairs = await Promise.all(
      friendIds.map(async (friendId): Promise<Ranked | undefined> => {
        const [displayName, result] = await Promise.all([
          displayNameFor(friendId),
          resultFor(friendId),
        ]);
        // An edge referencing a mid-deletion account renders as absent.
        if (displayName === undefined) return undefined;
        return { userId: friendId, entry: { displayName, you: false, friendId, result } };
      }),
    );

    const [viewerName, viewerResult] = await Promise.all([
      displayNameFor(session.userId),
      resultFor(session.userId),
    ]);
    // The mid-deletion drop applies to FRIEND edges only. Silently dropping the
    // viewer would leave them absent from their own leaderboard and, with one
    // friend, render that friend as a one-row ranking.
    if (viewerName === undefined) {
      throw new ApiFailure(404, 'not-found', 'no account for this session', false);
    }

    const pairs: Ranked[] = [
      ...friendPairs.filter((p): p is Ranked => p !== undefined),
      { userId: session.userId, entry: { displayName: viewerName, you: true, result: viewerResult } },
    ];

    const byId = (a: Ranked, b: Ranked) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0);
    const ranked = pairs
      .filter((p) => p.entry.result !== null)
      .sort((a, b) => {
        const am = a.entry.result!;
        const bm = b.entry.result!;
        return am.moves - bm.moves || am.timeMs - bm.timeMs || byId(a, b);
      });
    const unplayed = pairs.filter((p) => p.entry.result === null).sort(byId);

    const response: LeaderboardResponse = {
      date,
      viewerPlayed,
      entries: [...ranked, ...unplayed].map((p) => p.entry),
    };
    return { status: 200, body: response };
  });
}
