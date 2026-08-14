/* Network layer for the stats page (U13). Identity mirrors GET /result:
 * the session cookie wins server-side; otherwise the stored anonymous ID
 * travels in the x-anon-id header. */
import type { StatsResponse } from '@mowkoban/api-contract';
import { apiPrefix } from '../config';
import { storedAnonId } from '../attempt/storage';

/** The identity's stats, or null when the fetch fails (renders as zero-games). */
export async function fetchStats(): Promise<StatsResponse | null> {
  try {
    const anonId = storedAnonId();
    const res = await fetch(`${apiPrefix}/stats`, {
      credentials: 'same-origin',
      headers: anonId ? { 'x-anon-id': anonId } : {},
    });
    if (!res.ok) return null;
    return (await res.json()) as StatsResponse;
  } catch {
    return null;
  }
}
