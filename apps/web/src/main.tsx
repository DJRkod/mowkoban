/* App entry (U7 builds the shell; U8+ build the game). */
import { render } from 'solid-js/web';
import { App } from './app';
import { reportBoot } from './analytics';
import { bootTheme } from './styles/season';
/* A real production theme, so a plain top-level import rather than the dev-only
 * dynamic one below. Importing IS registering, and it must happen before
 * bootTheme() so a stored 'halloween' choice — or its activation date — resolves
 * against a registry that already carries it. */
import './styles/theme-halloween';

// U17 boot analytics: detect a share-link landing (?s=share) before anything
// reads the URL, then always fire the visit beacon (fire-and-forget).
reportBoot();

// Async boot: dev-only theme modules must register BEFORE the stored theme is
// applied and the app renders, so there is no wrong-theme flash.
void (async () => {
  if (import.meta.env.DEV) {
    // REMOVE-BEFORE-RELEASE (R11): dev-only inverted test theme. Awaited so a
    // stored 'inverted' choice is registered before the resolver reads it.
    // A broken dev theme module must never block boot: log and continue on PH.
    try {
      await import('./styles/theme-inverted.dev');
    } catch (error) {
      console.error('Dev theme module failed to load:', error);
    }
  }
  /* Resolve BEFORE first render, so there is no wrong-theme flash: resolving
   * inside App paints the stored choice first and the seasonal theme a frame
   * later. The resolver subsumes applyStoredTheme — it reads the same stored
   * choice and then decides whether the calendar overrides it. */
  bootTheme();

  const root = document.getElementById('root');
  if (root) {
    render(() => <App />, root);
  }
})();

// Register the service worker in production builds only (KTD12).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((error) => {
      console.warn('Service worker registration failed:', error);
    });
  });
}
