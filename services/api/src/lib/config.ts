/* API runtime configuration, injected into every route handler. */

export interface ApiConfig {
  /** OAuth client ID the GIS credential's audience must match (KTD5). */
  googleClientId: string;
  /**
   * Allowlist of site origins (KTD11): every state-changing request's Origin
   * must be a member. Parsed from the comma-separated SITE_ORIGIN env var.
   * Convention: `siteOrigins[0]` is the CANONICAL origin — any code that needs
   * a single origin (e.g. building absolute URLs) uses the first entry.
   */
  siteOrigins: string[];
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
   * Comma-separated allowlist of Google subs; a single value keeps working
   * unchanged. Empty means nobody is the owner (the endpoint always 403s).
   */
  ownerSubs: string[];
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
  // Comma-separated like SITE_ORIGIN: trimmed, empties dropped, so the
  // original single-sub SSM value keeps working unchanged.
  const ownerSubs = (env['OWNER_SUB'] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const flagMsPerMove = Number(env['FLAG_MS_PER_MOVE']);
  // Comma-separated allowlist; entries are trimmed and empties dropped, so a
  // single-value SITE_ORIGIN keeps working unchanged.
  const siteOrigins = required('SITE_ORIGIN')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (siteOrigins.length === 0) throw new Error('SITE_ORIGIN contains no origins');
  return {
    googleClientId: required('GOOGLE_CLIENT_ID'),
    siteOrigins,
    ...(secret ? { originVerifySecret: secret } : {}),
    ownerSubs,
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
