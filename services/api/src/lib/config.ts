/* API runtime configuration, injected into every route handler. */

export interface ApiConfig {
  /** OAuth client ID the GIS credential's audience must match (KTD5). */
  googleClientId: string;
  /** Exact site origin every state-changing request's Origin must equal. */
  siteOrigin: string;
  /**
   * When set, every request must carry a matching `x-origin-verify` header
   * (CloudFront-to-Lambda shared secret); requests without it are rejected.
   */
  originVerifySecret?: string;
  /**
   * Plausibility threshold for U10's `flagged` attribute: results faster than
   * this many milliseconds per move are flagged (never rejected). Defaults to
   * 150 in the score module when unset.
   */
  flagMsPerMove?: number;
  /**
   * U17 owner gate: the one allowlisted Google `sub` permitted to read
   * GET /owner/stats. Infra supplies it via the OWNER_SUB env var sourced from
   * SSM Parameter Store — no bespoke admin secret exists in the codebase.
   * Unset means nobody is the owner (the endpoint always 403s).
   */
  ownerSub?: string;
  tables: {
    users: string;
    sessions: string;
    results: string;
    attempts: string;
    friends: string;
    bank: string;
    counters: string;
  };
}

export function loadConfigFromEnv(env: Record<string, string | undefined> = process.env): ApiConfig {
  const required = (name: string): string => {
    const v = env[name];
    if (!v) throw new Error(`missing required env var ${name}`);
    return v;
  };
  const secret = env['ORIGIN_VERIFY_SECRET'];
  const ownerSub = env['OWNER_SUB'];
  const flagMsPerMove = Number(env['FLAG_MS_PER_MOVE']);
  return {
    googleClientId: required('GOOGLE_CLIENT_ID'),
    siteOrigin: required('SITE_ORIGIN'),
    ...(secret ? { originVerifySecret: secret } : {}),
    ...(ownerSub ? { ownerSub } : {}),
    ...(Number.isFinite(flagMsPerMove) && flagMsPerMove > 0 ? { flagMsPerMove } : {}),
    tables: {
      users: env['TABLE_USERS'] ?? 'mowkoban-users',
      sessions: env['TABLE_SESSIONS'] ?? 'mowkoban-sessions',
      results: env['TABLE_RESULTS'] ?? 'mowkoban-results',
      attempts: env['TABLE_ATTEMPTS'] ?? 'mowkoban-attempts',
      friends: env['TABLE_FRIENDS'] ?? 'mowkoban-friends',
      bank: env['TABLE_BANK'] ?? 'mowkoban-bank',
      counters: env['TABLE_COUNTERS'] ?? 'mowkoban-counters',
    },
  };
}
