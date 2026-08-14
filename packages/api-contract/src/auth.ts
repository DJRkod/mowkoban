// Auth + account contract (U11 / KTD5 / R31).
//
// Endpoints (all under API_PREFIX):
//   POST /auth/google    GoogleSignInRequest  -> SignInResponse   (sets __Host-session cookie)
//   POST /auth/logout    (no body)            -> LogoutResponse   (clears cookie, deletes session row)
//   GET  /me             -                    -> MeResponse
//   POST /account/name   UpdateNameRequest    -> UpdateNameResponse
//   POST /account/delete (no body)            -> DeleteAccountResponse
//
// Every state-changing endpoint is POST-only and Origin-checked server-side.

/** The only profile data the product holds for a signed-in player (R31). */
export interface SessionUser {
  /** Player-editable display name, seeded from the Google profile name. */
  displayName: string;
}

/** Body for POST /auth/google. */
export interface GoogleSignInRequest {
  /** The GIS credential (ID-token JWT) from the Sign in with Google button. */
  credential: string;
}

/** Response for POST /auth/google. */
export interface SignInResponse {
  user: SessionUser;
}

/** Response for GET /me. */
export interface MeResponse {
  signedIn: boolean;
  /** Present iff signedIn. */
  user?: SessionUser;
}

/** Response for POST /auth/logout. */
export interface LogoutResponse {
  signedOut: true;
}

/** Body for POST /account/name. */
export interface UpdateNameRequest {
  displayName: string;
}

/** Response for POST /account/name. */
export interface UpdateNameResponse {
  user: SessionUser;
}

/** Response for POST /account/delete (idempotent; re-invocable until done). */
export interface DeleteAccountResponse {
  deleted: true;
}

/** Hard cap on display-name length (rendered on other players' pages). */
export const DISPLAY_NAME_MAX_LENGTH = 40;
