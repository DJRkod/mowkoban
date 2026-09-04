/* Friends routes (U15 / R14) — the invite-link social graph and the daily
 * comparison ritual. All endpoints require a session.
 *
 *   POST /friends/invite             the player's current invite token (minted if absent)
 *   POST /friends/invite/regenerate  a fresh token; the old one is deleted (dead)
 *   GET  /friends/invite-info        pre-confirmation info: inviter display name ONLY
 *   POST /friends/confirm            creates the MUTUAL edge (idempotent)
 *   POST /friends/remove             unfriend, both directions, idempotent
 *   GET  /leaderboard                one date's list, ranked, with the viewer in it
 *
 * The list applies ONE gate before it will show any board field: the
 * requesting identity must hold a recorded result for the date
 * (score/holdsLiveResult, shared with GET /solution). Without it the list
 * published the day's optimal count to a player who had not played — the
 * hidden-optimal rule broken by a surface that never checked the viewer.
 *
 * There was a second gate requiring the date to be the current puzzle, and
 * removing it is what gave the Archive a Leaderboard. It was never the gate
 * doing the protecting: the per-date check still asks whether you played THIS
 * date, so a newly added friend reaches nothing of your history without
 * solving each of those puzzles first. Name and id are not board-derived and
 * survive the gate so the list stays usable; `late` does not, because it
 * reports something about a specific date's play.
 *
 * No friend's streak is derived here (R8/KTD4). `deriveStreak` deliberately has
 * no caller in this module: a field no UI renders is a field nobody notices
 * leaking, and each call walked the results table once per friend per load. The
 * viewer's OWN streak is unaffected and still comes from the score and stats
 * routes (R9).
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
  type ConfirmFriendRequest,
  type ConfirmFriendResponse,
  type InviteInfoResponse,
  type LeaderboardEntry,
  type LeaderboardResponse,
  type InviteLinkResponse,
  type RemoveFriendRequest,
  type RemoveFriendResponse,
} from '@mowkoban/api-contract';
import { ApiFailure, clientIp, type BaseDeps, type RequestContext, type Router } from '../lib/http';
import { hashId } from '../lib/log';
import { requireSession, type DocClientLike } from '../auth/sessions';
import { createMintLimiter, type MintLimiter } from '../score/rateLimit';
import { holdsLiveResult } from '../score/holdsLiveResult';
import { fetchBoardResult, type BoardDisplay } from '../score/boardResult';
import { requireDate } from '../score/window';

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

/* The result-row shape both board routes read now lives with the rule that
 * reads it, as score/boardResult's BoardResultRow. Neither route interprets a
 * stored result directly any more. */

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

  /* GET /leaderboard — the daily list, ranked, with the viewer in it.
   *
   * Superseded GET /friends/today, now retired (U4). The two ran side by side
   * for one release because the API and the web bundle deploy separately, so
   * reshaping the old response in place would have left the live client
   * reading a `friends` array that stopped existing. Retiring the old route in
   * a later release (KTD8/KTD9) is what made that compatibility window real
   * rather than nominal.
   *
   * TWO THINGS THE RETIREMENT COSTS, recorded here because they are invisible
   * from this file otherwise:
   *
   * 1. It is the one step in that plan a bundle rollback cannot undo. A tab
   *    still on a pre-leaderboard bundle calls the deleted route, gets a 404,
   *    and the old client's `catch` swallows it into "No friends yet" — a
   *    silent false empty state, not an error, for a player who has friends.
   *    Redeploying the previous bundle does not help; only restoring the route
   *    does.
   *
   * 2. DEPLOY THE API BEFORE THE WEB BUNDLE. The account screen's privacy note
   *    stopped promising that friends see your streak in the same commit that
   *    deleted this route. API-first briefly overstates what is shared (the old
   *    copy names a streak nothing serves) which is harmless; web-first ships
   *    copy DENYING that streaks are shared while this route is still
   *    registered and still deriving one per friend — a false privacy claim in
   *    the understating direction. The orders are not symmetric. */
  router.register('GET', '/leaderboard', async (ctx: Ctx) => {
    const session = await requireSession(ctx);
    const date = requireDate(ctx.query['date']);
    const nowMs = ctx.now();
    /* Neither of these needs the other: the gate reads one row keyed on the
     * viewer, the edge query reads a partition keyed on the viewer. They were
     * sequential while this route ran once a day; it now runs once per panel
     * a reader opens, so the saved round trip is worth having. */
    const [viewerPlayed, rows] = await Promise.all([
      holdsLiveResult(ctx.ddb, ctx.config.tables.results, session.userId, date, nowMs),
      partitionRows(ctx, session.userId),
    ]);
    /* The gate is per-date and nothing else. There was once a second conjunct
     * requiring `date` to be the current puzzle; removing it is what gave the
     * Archive a Leaderboard. What kept the back catalogue closed was never the
     * window — it is this gate, which still answers "has the requester played
     * THIS date", so reaching someone's history means solving each of those
     * puzzles rather than merely asking for them.
     *
     * Kept as its own name even though it currently equals `viewerPlayed`,
     * because the two are different claims that happen to coincide:
     * `viewerPlayed` is reported to the client, `showResults` decides whether
     * board fields are assembled. A condition added to the gate belongs here,
     * where it cannot silently change what the response says about the
     * viewer. */
    const showResults = viewerPlayed;
    const friendIds = rows.map((r) => r.friendId).filter((id) => !id.startsWith(INVITE_PREFIX));

    /** What one identity contributes to this date's board, and whether they
     * were late.
     *
     * The late/beta/TTL rule itself lives in score/boardResult rather than
     * here. That split was what kept this route and GET /friends/today from
     * disagreeing about what a stored row displays as while both were live;
     * with the old route retired it is now the seam this route shares with the
     * result and archive surfaces. score/boardResult.test.ts pins them
     * together.
     *
     * A gated response returns before that rule is consulted, so no row is
     * read at all. That is deliberate: `late` reports something about a
     * specific date's play, and reaching past the gate to populate it would
     * tell a requester who has not played which of their friends had — the
     * participation leak the gate exists to prevent, rebuilt out of a field
     * that is not a board field. */
    const displayFor = async (identityId: string): Promise<BoardDisplay> => {
      if (!showResults) return { result: null, late: false };
      return fetchBoardResult(ctx.ddb, ctx.config.tables.results, identityId, date, nowMs);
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
        const [displayName, display] = await Promise.all([
          displayNameFor(friendId),
          displayFor(friendId),
        ]);
        // An edge referencing a mid-deletion account renders as absent.
        if (displayName === undefined) return undefined;
        return {
          userId: friendId,
          entry: { displayName, you: false, friendId, result: display.result, late: display.late },
        };
      }),
    );

    const [viewerName, viewerDisplay] = await Promise.all([
      displayNameFor(session.userId),
      displayFor(session.userId),
    ]);
    // The mid-deletion drop applies to FRIEND edges only. Silently dropping the
    // viewer would leave them absent from their own leaderboard and, with one
    // friend, render that friend as a one-row ranking.
    if (viewerName === undefined) {
      throw new ApiFailure(404, 'not-found', 'no account for this session', false);
    }

    const pairs: Ranked[] = [
      ...friendPairs.filter((p): p is Ranked => p !== undefined),
      {
        userId: session.userId,
        entry: {
          displayName: viewerName,
          you: true,
          result: viewerDisplay.result,
          late: viewerDisplay.late,
        },
      },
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
