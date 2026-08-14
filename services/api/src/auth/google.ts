/* Server-side verification of the GIS credential (KTD5).
 *
 * The verifier is an injectable seam so tests mock at the library boundary;
 * production wraps google-auth-library's OAuth2Client.verifyIdToken, which
 * checks signature, expiry, audience, and issuer. We re-check audience and
 * issuer defensively and expose ONLY `sub` and the profile name — no email is
 * ever read (R31).
 */
import { OAuth2Client } from 'google-auth-library';

const GOOGLE_ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

export class InvalidCredentialError extends Error {}

export interface VerifiedIdentity {
  /** Google's stable subject identifier — the only identity field stored. */
  sub: string;
  /** Profile display name, used once to seed the editable display name. */
  name?: string | undefined;
}

export interface GoogleVerifier {
  /** Resolves the identity or throws InvalidCredentialError. */
  verify(credential: string): Promise<VerifiedIdentity>;
}

export function createGoogleVerifier(clientId: string): GoogleVerifier {
  const client = new OAuth2Client(clientId);
  return {
    async verify(credential) {
      let payload;
      try {
        const ticket = await client.verifyIdToken({ idToken: credential, audience: clientId });
        payload = ticket.getPayload();
      } catch (err) {
        throw new InvalidCredentialError(err instanceof Error ? err.message : 'verification failed');
      }
      if (!payload || !payload.sub) throw new InvalidCredentialError('missing payload');
      if (payload.aud !== clientId) throw new InvalidCredentialError('audience mismatch');
      if (!GOOGLE_ISSUERS.includes(payload.iss)) throw new InvalidCredentialError('issuer mismatch');
      return { sub: payload.sub, name: payload.name };
    },
  };
}
