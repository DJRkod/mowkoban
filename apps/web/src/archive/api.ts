/* Network layer for the archive (U14): the identity's played dates. Unlike
 * attempt/api's fetchResult, a failure here THROWS so the view can render an
 * honest error state with a retry (never a silently empty archive). */
import type { ResultListEntry } from '@mowkoban/api-contract';
import { apiPrefix } from '../config';
import { storedAnonId } from '../attempt/storage';

/** Every stored result for this identity, date descending (server-ordered). */
export async function fetchResults(): Promise<ResultListEntry[]> {
  const anonId = storedAnonId();
  const res = await fetch(`${apiPrefix}/results`, {
    credentials: 'same-origin',
    headers: anonId ? { 'x-anon-id': anonId } : {},
  });
  if (!res.ok) throw new Error(`results listing unavailable: ${res.status}`);
  return (await res.json()) as ResultListEntry[];
}
