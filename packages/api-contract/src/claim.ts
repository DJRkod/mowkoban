// Claim contract (U12 / KTD10 / R10).
//
//   POST /claim  ClaimRequest -> ClaimResponse   (session required)
//
// The stored anonymous identifier is a one-time credential: a successful claim
// consumes it and re-keys the identity's server-held results under the
// account. The response is deliberately uniform — unknown, malformed, expired,
// and already-claimed anonIds are indistinguishable from a valid-but-empty
// claim ({ claimed: 0 }), so the endpoint is not an enumeration oracle.
//
// The web client stores the anonId under localStorage key `mowkoban.anonId`
// and clears it after a successful claim.

/** Body for POST /claim. */
export interface ClaimRequest {
  /** The stored 32-hex anonymous identity (minted by POST /score/submit). */
  anonId: string;
}

/** Response for POST /claim (identical shape for every accepted request). */
export interface ClaimResponse {
  /** Number of result dates transferred into the account by THIS call. */
  claimed: number;
}
