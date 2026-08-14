/* Opaque first-party sessions (KTD5).
 *
 * Session row: { sessionId, userId, createdAt, expiresAt } — timestamps in
 * epoch seconds so `expiresAt` doubles as the DynamoDB TTL attribute, and
 * `userId` feeds the byUserId GSI so deletion can revoke every session.
 *
 * Posture: 128-bit random IDs, a FRESH ID minted at every sign-in, sliding
 * expiry with an absolute cap at createdAt + 90 days, and rows past their
 * expiresAt treated as absent (TTL deletion is best-effort).
 */
import { randomBytes } from 'node:crypto';
import { DeleteCommand, GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ANON_ID_PATTERN } from '@mowkoban/api-contract';
import type { ApiConfig } from '../lib/config';
import { ApiFailure, isConditionalCheckFailed } from '../lib/http';

/** DocumentClient-compatible surface (real client or the test fake). */
export interface DocClientLike {
  send(command: unknown): Promise<Record<string, unknown>>;
}

export const SESSION_COOKIE = '__Host-session';
export const SESSION_SLIDING_SECONDS = 30 * 24 * 60 * 60; // 30-day sliding window
export const SESSION_ABSOLUTE_CAP_SECONDS = 90 * 24 * 60 * 60; // hard cap from createdAt

export interface Session {
  sessionId: string;
  userId: string;
  createdAt: number; // epoch seconds
  expiresAt: number; // epoch seconds (DynamoDB TTL)
}

export function mintSessionId(): string {
  return randomBytes(16).toString('hex'); // 128 bits
}

function cookieString(value: string, maxAgeSeconds: number): string {
  // __Host- prefix requires Secure, Path=/, and no Domain attribute.
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAgeSeconds}; Secure; HttpOnly; SameSite=Lax`;
}

export function clearSessionCookie(): string {
  return cookieString('', 0);
}

function expiryFor(createdAt: number, nowSeconds: number): number {
  return Math.min(nowSeconds + SESSION_SLIDING_SECONDS, createdAt + SESSION_ABSOLUTE_CAP_SECONDS);
}

export async function createSession(
  ddb: DocClientLike,
  config: ApiConfig,
  userId: string,
  nowMs: number,
): Promise<{ session: Session; cookie: string }> {
  const createdAt = Math.floor(nowMs / 1000);
  const session: Session = {
    sessionId: mintSessionId(),
    userId,
    createdAt,
    expiresAt: expiryFor(createdAt, createdAt),
  };
  await ddb.send(
    new PutCommand({
      TableName: config.tables.sessions,
      Item: session,
      ConditionExpression: 'attribute_not_exists(sessionId)', // collision guard
    }),
  );
  return { session, cookie: cookieString(session.sessionId, SESSION_SLIDING_SECONDS) };
}

/**
 * Resolves the session from request cookies, treating expired rows as absent
 * and sliding the expiry forward (never past the absolute cap).
 */
export async function getSession(
  ddb: DocClientLike,
  config: ApiConfig,
  cookies: Record<string, string>,
  nowMs: number,
): Promise<Session | undefined> {
  const sessionId = cookies[SESSION_COOKIE];
  if (!sessionId) return undefined;
  const res = await ddb.send(
    new GetCommand({ TableName: config.tables.sessions, Key: { sessionId } }),
  );
  const item = res.Item as Session | undefined;
  const now = Math.floor(nowMs / 1000);
  if (!item || item.expiresAt <= now) return undefined;

  const next = expiryFor(item.createdAt, now);
  if (next !== item.expiresAt) {
    try {
      await ddb.send(
        new UpdateCommand({
          TableName: config.tables.sessions,
          Key: { sessionId },
          UpdateExpression: 'SET expiresAt = :e',
          ConditionExpression: 'attribute_exists(sessionId)',
          ExpressionAttributeValues: { ':e': next },
        }),
      );
      item.expiresAt = next;
    } catch (err) {
      // A concurrently revoked session must not resurrect; other failures are
      // benign (the refresh is best-effort).
      if (isConditionalCheckFailed(err)) return undefined;
    }
  }
  return item;
}

/** The request surface the session/identity helpers read (any route ctx). */
export interface SessionCtx {
  ddb: DocClientLike;
  config: ApiConfig;
  cookies: Record<string, string>;
  now: () => number;
}

/** The live session, or the ONE shared 401 every session-gated route throws. */
export async function requireSession(ctx: SessionCtx): Promise<Session> {
  const session = await getSession(ctx.ddb, ctx.config, ctx.cookies, ctx.now());
  if (!session) throw new ApiFailure(401, 'UNAUTHENTICATED', 'sign-in required', false);
  return session;
}

/**
 * Identity precedence (KTD10), resolved once for every read path: a live
 * session always wins; otherwise a well-formed anonymous ID presented in the
 * `x-anon-id` header; otherwise undefined (callers keep their own no-identity
 * behavior — zero shapes, empty lists, minting, or errors).
 */
export async function resolveIdentity(
  ctx: SessionCtx & { headers: Record<string, string> },
): Promise<string | undefined> {
  const session = await getSession(ctx.ddb, ctx.config, ctx.cookies, ctx.now());
  if (session) return session.userId;
  const anonHeader = ctx.headers['x-anon-id'];
  return anonHeader && ANON_ID_PATTERN.test(anonHeader) ? anonHeader : undefined;
}

export async function deleteSession(
  ddb: DocClientLike,
  config: ApiConfig,
  sessionId: string,
): Promise<void> {
  await ddb.send(new DeleteCommand({ TableName: config.tables.sessions, Key: { sessionId } }));
}
