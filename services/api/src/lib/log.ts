/* Structured logger with a hard field allowlist (log hygiene, R31 posture).
 *
 * NEVER log: credential JWTs, session IDs, anonymous IDs, invite tokens, or
 * display names. Identifiers appear only as short sha256-prefix hashes via
 * hashId(). Fields outside the allowlist are silently dropped, so a mistaken
 * call site cannot leak — it just logs less.
 */
import { createHash } from 'node:crypto';

const ALLOWED_FIELDS: ReadonlySet<string> = new Set([
  'route',
  'method',
  'status',
  'code',
  'stage',
  'table',
  'count',
  'durationMs',
  'error', // message string only; call sites must pass err.message, not objects
  'userHash',
  'sessionHash',
  'identityHash',
  /* Route-recovery tallies (POST /routes). Pure per-request counts — never a
   * date and never route content, which is what makes them safe to emit
   * alongside an identityHash. `over_cap` is 0/1 rather than a boolean so all
   * five sum uniformly in a log query. */
  'offered',
  'accepted',
  'skipped',
  'rejected',
  'over_cap',
  /* A puzzle date. Needed by `below-optimal-run`, which names the date whose
   * stored optimum a player beat so an alarm can fire on it.
   *
   * ADDING THIS REMOVED A BACKSTOP, and the comment above is what it removed:
   * a date could not previously be emitted beside an `identityHash` because no
   * date field existed, so no call site could pair them even by accident. That
   * is now call-site discipline only. The route-recovery tallies above still
   * pass no date, and `below-optimal-run` passes no identity; both are asserted
   * in test/score.test.ts rather than left to the reader. A new call site
   * emitting both is a review question, not a rejected field. */
  'date',
]);

/** Short, stable, non-reversible token for an identifier (12 hex chars). */
export function hashId(id: string): string {
  return createHash('sha256').update(id).digest('hex').slice(0, 12);
}

export interface LogSink {
  write(line: Record<string, unknown>): void;
}

export interface Logger {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
}

const consoleSink: LogSink = {
  write(line) {
    console.log(JSON.stringify(line));
  },
};

export function createLogger(sink: LogSink = consoleSink): Logger {
  const emit = (level: string, event: string, fields?: Record<string, unknown>) => {
    const line: Record<string, unknown> = { level, event };
    if (fields) {
      for (const [k, v] of Object.entries(fields)) {
        if (ALLOWED_FIELDS.has(k) && v !== undefined) line[k] = v;
      }
    }
    sink.write(line);
  };
  return {
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
    error: (event, fields) => emit('error', event, fields),
  };
}
