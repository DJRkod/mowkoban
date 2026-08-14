/* Client configuration constants. */
import { API_PREFIX } from '@mowkoban/api-contract';

/**
 * R23: both layouts reserve an ad surface, but nothing renders in that space
 * until ads are enabled. No ads are served at launch.
 */
export const adsEnabled = false;

/** All API calls go under this prefix (KTD16). Never cached by the service worker. */
export const apiPrefix = API_PREFIX;
