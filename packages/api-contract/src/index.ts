// Shared API contract (KTD16): request/response types and the one error envelope,
// imported by both the web client and the API. All endpoints live under /api/v1/.

export interface ApiError {
  code: string;
  message: string;
  /** Whether the client may retry the same request unchanged. */
  retryable: boolean;
}

export const API_PREFIX = '/api/v1';

export * from './auth';
export * from './beta';
export * from './claim';
export * from './counters';
export * from './friends';
export * from './leaderboard';
export * from './release';
export * from './routeRecovery';
export * from './score';
export * from './stats';
