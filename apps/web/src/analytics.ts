/* First-party analytics (U17, KTD11): fire-and-forget beacons only —
 * no third-party trackers, no identifiers beyond what API calls already carry.
 *
 * On boot:
 *   - a `?s=share` source marker (planted by the share card's link) fires the
 *     share-tap beacon, then the marker is removed via history.replaceState so
 *     the address bar and any re-share stay clean;
 *   - a 'visit' beacon always fires; the SERVER alone decides whether it
 *     counts as a day-2 return.
 * In play, one further signal: opening a past day's standings (U9).
 * Every failure is swallowed: analytics must never affect play.
 */
import type { BeaconKind } from '@mowkoban/api-contract';
import { apiPrefix } from './config';
import { storedAnonId } from './attempt/storage';

/** Query parameter name/value the share link carries. */
export const SHARE_SOURCE_PARAM = 's';
export const SHARE_SOURCE_VALUE = 'share';

function postBeacon(kind: BeaconKind): void {
  try {
    const anonId = storedAnonId();
    void fetch(`${apiPrefix}/beacon`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'content-type': 'application/json',
        ...(anonId ? { 'x-anon-id': anonId } : {}),
      },
      body: JSON.stringify({ kind }),
    }).catch(() => {});
  } catch {
    /* analytics never throws */
  }
}

/** Call once on app boot: share-landing detection plus the visit beacon. */
export function reportBoot(): void {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get(SHARE_SOURCE_PARAM) === SHARE_SOURCE_VALUE) {
      postBeacon('share-tap');
      params.delete(SHARE_SOURCE_PARAM);
      const query = params.toString();
      history.replaceState(
        history.state,
        '',
        `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
      );
    }
  } catch {
    /* URL cleanup is best-effort */
  }
  postBeacon('visit');
}

/**
 * Call when an Archive row's standings panel is DISCLOSED (U9).
 *
 * Deliberately the same postBeacon path as boot rather than a second fetch:
 * one place swallows failures, one place decides what a beacon carries, and
 * an open therefore sends exactly what a visit does — a kind and the anon id
 * the API already sees. Nothing about which date was opened travels with it;
 * a per-date breakdown would be a browsing trail, and the question this
 * answers ("is the panel used at all?") does not need one.
 */
export function reportArchiveStandingsOpen(): void {
  postBeacon('archive-standings-open');
}
