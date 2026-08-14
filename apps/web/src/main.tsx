/* App entry (U7 builds the shell; U8+ build the game). */
import { render } from 'solid-js/web';
import { App } from './app';
import { reportBoot } from './analytics';

// U17 boot analytics: detect a share-link landing (?s=share) before anything
// reads the URL, then always fire the visit beacon (fire-and-forget).
reportBoot();

const root = document.getElementById('root');
if (root) {
  render(() => <App />, root);
}

// Register the service worker in production builds only (KTD12).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((error) => {
      console.warn('Service worker registration failed:', error);
    });
  });
}
