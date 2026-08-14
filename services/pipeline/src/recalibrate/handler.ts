/**
 * Lambda entry point for U6's WEEKLY schedule: run the gated
 * recalibration against the real bank + counters tables and return the
 * audit record (so the invocation log carries the run's outcome).
 *
 * Environment: BANK_TABLE (default mowkoban-bank), PUZZLES_BUCKET
 * (default mowkoban-puzzles), COUNTERS_TABLE (default mowkoban-counters).
 */
import { realDeps } from '../handler.js';
import { isoDateUTC } from '../layout.js';
import { runRecalibrate, type RecalibrateDeps, type RecalAuditRecord } from './run.js';

export function realRecalibrateDeps(): RecalibrateDeps {
  const deps = realDeps();
  return {
    ...deps,
    // The counters table lives in the same account/region; the bank's
    // DocumentClient serves both.
    counters: deps.bank,
    countersTableName: process.env['COUNTERS_TABLE'] ?? 'mowkoban-counters',
  };
}

export async function handler(event: unknown): Promise<RecalAuditRecord> {
  const dryRun = (event as { dryRun?: boolean } | null)?.dryRun === true;
  const deps = realRecalibrateDeps();
  const report = await runRecalibrate(deps, { today: isoDateUTC(new Date()), dryRun });
  return report.audit;
}
