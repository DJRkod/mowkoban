/* Auth + account routes (U11).
 *
 *   POST /auth/google    sign in with a GIS credential; mints a FRESH session
 *   POST /auth/logout    delete the session row, clear the cookie
 *   GET  /me             session status (+ sliding-expiry refresh)
 *   POST /account/name   edit the display name
 *   POST /account/delete ordered idempotent deletion fan-out (R31)
 */
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  DISPLAY_NAME_MAX_LENGTH,
  type DeleteAccountResponse,
  type GoogleSignInRequest,
  type LogoutResponse,
  type MeResponse,
  type SignInResponse,
  type UpdateNameRequest,
  type UpdateNameResponse,
} from '@mowkoban/api-contract';
import { ApiFailure, type BaseDeps, type RequestContext, type Router } from '../lib/http';
import { hashId } from '../lib/log';
import { InvalidCredentialError, type GoogleVerifier } from './google';
import { deleteAccountData } from './deleteAccount';
import {
  clearSessionCookie,
  createSession,
  deleteSession,
  getSession,
  type DocClientLike,
  type Session,
} from './sessions';

export interface AuthDeps extends BaseDeps {
  ddb: DocClientLike;
  verifier: GoogleVerifier;
  /** Injectable clock (epoch ms). */
  now: () => number;
}

type Ctx = RequestContext & AuthDeps;

interface UserRow {
  userId: string;
  displayName: string;
  createdAt: number;
}

async function requireSession(ctx: Ctx): Promise<Session> {
  const session = await getSession(ctx.ddb, ctx.config, ctx.cookies, ctx.now());
  if (!session) throw new ApiFailure(401, 'UNAUTHENTICATED', 'sign-in required', false);
  return session;
}

function normalizeName(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > DISPLAY_NAME_MAX_LENGTH) return undefined;
  return trimmed;
}

export function registerAuthRoutes(router: Router<AuthDeps>): void {
  router.register('POST', '/auth/google', async (ctx) => {
    const body = (ctx.body ?? {}) as Partial<GoogleSignInRequest>;
    if (typeof body.credential !== 'string' || body.credential.length === 0) {
      throw new ApiFailure(400, 'BAD_REQUEST', 'credential is required', false);
    }

    let identity;
    try {
      identity = await ctx.verifier.verify(body.credential);
    } catch (err) {
      if (err instanceof InvalidCredentialError) {
        throw new ApiFailure(401, 'INVALID_CREDENTIAL', 'credential rejected', false);
      }
      throw err;
    }
    if (!identity.sub) {
      throw new ApiFailure(401, 'INVALID_CREDENTIAL', 'credential rejected', false);
    }

    // Upsert on the stable sub, storing ONLY sub + display name (R31). The
    // seed name applies only when the user is new; edits stick.
    const seedName = normalizeName(identity.name) ?? 'Player';
    const upsert = await ctx.ddb.send(
      new UpdateCommand({
        TableName: ctx.config.tables.users,
        Key: { userId: identity.sub },
        UpdateExpression:
          'SET displayName = if_not_exists(displayName, :dn), createdAt = if_not_exists(createdAt, :ca)',
        ExpressionAttributeValues: { ':dn': seedName, ':ca': Math.floor(ctx.now() / 1000) },
        ReturnValues: 'ALL_NEW',
      }),
    );
    const user = upsert.Attributes as unknown as UserRow;

    // A fresh session ID at every sign-in (KTD5).
    const { cookie } = await createSession(ctx.ddb, ctx.config, identity.sub, ctx.now());
    ctx.log.info('signin', { userHash: hashId(identity.sub) });

    const response: SignInResponse = { user: { displayName: user.displayName } };
    return { status: 200, body: response, cookies: [cookie] };
  });

  router.register('POST', '/auth/logout', async (ctx) => {
    const session = await getSession(ctx.ddb, ctx.config, ctx.cookies, ctx.now());
    if (session) {
      await deleteSession(ctx.ddb, ctx.config, session.sessionId);
      ctx.log.info('logout', { userHash: hashId(session.userId) });
    }
    const response: LogoutResponse = { signedOut: true };
    return { status: 200, body: response, cookies: [clearSessionCookie()] };
  });

  router.register('GET', '/me', async (ctx) => {
    const session = await getSession(ctx.ddb, ctx.config, ctx.cookies, ctx.now());
    if (!session) {
      const response: MeResponse = { signedIn: false };
      return { status: 200, body: response };
    }
    const res = await ctx.ddb.send(
      new GetCommand({ TableName: ctx.config.tables.users, Key: { userId: session.userId } }),
    );
    const user = res.Item as UserRow | undefined;
    if (!user) {
      // Session outlived the account (mid-deletion edge); treat as signed out.
      const response: MeResponse = { signedIn: false };
      return { status: 200, body: response };
    }
    const response: MeResponse = { signedIn: true, user: { displayName: user.displayName } };
    return { status: 200, body: response };
  });

  router.register('POST', '/account/name', async (ctx) => {
    const session = await requireSession(ctx);
    const body = (ctx.body ?? {}) as Partial<UpdateNameRequest>;
    const displayName = normalizeName(body.displayName);
    if (!displayName) {
      throw new ApiFailure(
        400,
        'BAD_REQUEST',
        `displayName must be 1-${DISPLAY_NAME_MAX_LENGTH} characters`,
        false,
      );
    }
    try {
      await ctx.ddb.send(
        new UpdateCommand({
          TableName: ctx.config.tables.users,
          Key: { userId: session.userId },
          UpdateExpression: 'SET displayName = :dn',
          ConditionExpression: 'attribute_exists(userId)', // never resurrect a deleted user
          ExpressionAttributeValues: { ':dn': displayName },
        }),
      );
    } catch (err) {
      if ((err as Error).name === 'ConditionalCheckFailedException') {
        throw new ApiFailure(401, 'UNAUTHENTICATED', 'sign-in required', false);
      }
      throw err;
    }
    const response: UpdateNameResponse = { user: { displayName } };
    return { status: 200, body: response };
  });

  router.register('POST', '/account/delete', async (ctx) => {
    // The explicit confirm interaction is a client concern (two-step dialog);
    // the endpoint itself is idempotent and re-invocable (R31).
    const session = await requireSession(ctx);
    await deleteAccountData(ctx.ddb, ctx.config, session.userId, ctx.log);
    const response: DeleteAccountResponse = { deleted: true };
    return { status: 200, body: response, cookies: [clearSessionCookie()] };
  });
}
