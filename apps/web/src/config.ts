/* Client configuration constants. */
import { API_PREFIX } from '@mowkoban/api-contract';

/**
 * R23: both layouts reserve an ad surface, but nothing renders in that space
 * until ads are enabled. No ads are served at launch.
 */
export const adsEnabled = false;

/** All API calls go under this prefix (KTD16). Never cached by the service worker. */
export const apiPrefix = API_PREFIX;

/**
 * Google OAuth client ID for the GIS Sign in with Google button (KTD5).
 * Injected at build time; the fallback is the dev-stage client ID placeholder.
 */
export const googleClientId: string =
  (import.meta.env?.VITE_GOOGLE_CLIENT_ID as string | undefined) ??
  'mowkoban-dev.apps.googleusercontent.com';
