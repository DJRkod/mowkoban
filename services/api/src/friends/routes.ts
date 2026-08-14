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
  type FriendTodayEntry,
  type FriendsTodayResponse,
  type InviteInfoResponse,
  type InviteLinkResponse,
  type RemoveFriendRequest,
  type RemoveFriendResponse,
} from '@mowkoban/api-contract';
import { ApiFailure, type BaseDeps, type RequestContext, type Router } from '../lib/http';
import { hashId } from '../lib/log';
import { getSession, type DocClientLike, type Session } from '../auth/sessions';
import { createMintLimiter, type MintLimiter } from '../score/rateLimit';
import { liveItem } from '../score/ttl';
import { isValidIsoDate, withinWindow } from '../score/window';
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

async function requireSession(ctx: Ctx): Promise<Session> {
  const session = await getSession(ctx.ddb, ctx.config, ctx.cookies, ctx.now());
  if (!session) throw new ApiFailure(401, 'UNAUTHENTICATED', 'sign-in required', false);
  return session;
}

function clientIp(ctx: Ctx): string {
  return ctx.headers['x-forwarded-for']?.split(',')[0]?.trim() || 'unknown';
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
    const date = ctx.query['date'];
    if (typeof date !== 'string' || !isValidIsoDate(date)) {
      throw new ApiFailure(400, 'BAD_REQUEST', 'date must be a valid YYYY-MM-DD', false);
    }
    const nowMs = ctx.now();
    // Only a date currently valid somewhere on Earth can show results at all
    // (R27 window semantics); official (late:false) rows only, never archive.
    const dateInWindow = withinWindow(date, nowMs);

    const rows = await partitionRows(ctx, session.userId);
    const friendIds = rows
      .map((r) => r.friendId)
      .filter((id) => !id.startsWith(INVITE_PREFIX));

    const entries = await Promise.all(
      friendIds.map(async (friendId): Promise<FriendTodayEntry | undefined> => {
        const user = await ctx.ddb.send(
          new GetCommand({ TableName: ctx.config.tables.users, Key: { userId: friendId } }),
        );
        const friend = user.Item as UserRow | undefined;
        // An edge referencing a mid-deletion account renders as absent.
        if (!friend) return undefined;
        let result: FriendTodayEntry['result'] = null;
        if (dateInWindow) {
          const res = await ctx.ddb.send(
            new GetCommand({
              TableName: ctx.config.tables.results,
              Key: { identityId: friendId, date },
            }),
          );
          const row = liveItem(res.Item as ResultRow | undefined, nowMs);
          if (row && !row.late) {
            result = { moves: row.moves, optimalMoves: row.optimalMoves, timeMs: row.timeMs };
          }
        }
        const streak = await deriveStreak(ctx.ddb, ctx.config.tables.results, friendId, nowMs);
        return { friendId, displayName: friend.displayName, streak, result };
      }),
    );

    const response: FriendsTodayResponse = {
      date,
      friends: entries.filter((e): e is FriendTodayEntry => e !== undefined),
    };
    return { status: 200, body: response };
  });
}
