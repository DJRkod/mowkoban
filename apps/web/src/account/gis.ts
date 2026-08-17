/* Lazy loader for the Google Identity Services button flow (KTD5).
 *
 * Button flow only — no One Tap / FedCM dependence (absent on iOS Safari).
 * The script loads on demand when the signed-out account view mounts, never in
 * the critical path of the game.
 */

export interface GisCredentialResponse {
  credential: string;
}

interface GisId {
  initialize(config: {
    client_id: string;
    callback: (response: GisCredentialResponse) => void;
  }): void;
  renderButton(parent: HTMLElement, options: Record<string, unknown>): void;
}

declare global {
  interface Window {
    google?: { accounts: { id: GisId } };
  }
}

const GIS_SRC = 'https://accounts.google.com/gsi/client';

let loading: Promise<void> | undefined;

/** Resolves once window.google.accounts.id is available (script injected once). */
export function loadGisScript(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (!loading) {
    loading = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = GIS_SRC;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        loading = undefined;
        reject(new Error('failed to load Google Identity Services'));
      };
      document.head.appendChild(script);
    });
  }
  return loading;
}

/** Renders the official Sign in with Google button into `container`. */
export async function renderSignInButton(
  container: HTMLElement,
  clientId: string,
  onCredential: (credential: string) => void,
): Promise<void> {
  await loadGisScript();
  const id = window.google?.accounts?.id;
  if (!id) throw new Error('Google Identity Services unavailable');
  id.initialize({
    client_id: clientId,
    callback: (response) => onCredential(response.credential),
  });
  // Explicit width + text force the full "Sign in with Google" button: GIS
  // measures the container at render time, and a not-yet-laid-out (or
  // zero-width) container makes it fall back to the bare icon ("big G").
  id.renderButton(container, {
    type: 'standard',
    theme: 'filled_blue',
    size: 'large',
    text: 'signin_with',
    shape: 'pill',
    logo_alignment: 'left',
    width: 320,
  });
  // GIS injects an unstyled fallback button next to the iframe and removes
  // it only once the iframe has loaded; until then the fallback's size-less
  // logo would flash at container width (its inline styles are CSP-blocked).
  // Injection can be asynchronous AND can happen more than once — e.g. the
  // personalized-button path re-renders after fetching session state — so a
  // one-shot "reveal on first swap" still flashes on later re-renders. The
  // invariant must hold continuously: whenever fallback markup is present,
  // the container is hidden.
  suppressFallbackFlash(container);
}

/**
 * Keeps the container hidden whenever GIS fallback markup is present, for the
 * container's whole lifetime. MutationObserver callbacks run before paint, so
 * every (re-)hide lands before a frame can show the fallback. If one hidden
 * episode outlives the timeout, the iframe likely failed: give up and reveal
 * so the fallback stays a usable sign-in path.
 */
// The give-up is short by design: the revealed fallback is a styled, fully
// clickable sign-in button (see shell.css), so showing it quickly beats
// hiding everything while GIS's iframe dawdles (3-7s in headed Chrome —
// FedCM checks, personalized-button fetch). The hide only needs to cover
// the pre-style first paint and GIS re-render churn.
export function suppressFallbackFlash(container: HTMLElement, timeoutMs = 400): void {
  let gaveUp = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const sync = () => {
    if (gaveUp) return;
    // The fallback is the [role=button] markup (its giant logo is an svg);
    // the real button is the iframe, opaque to selectors.
    if (container.querySelector('[role="button"], svg')) {
      container.classList.add('gis-button--pending');
      timer ??= setTimeout(() => {
        gaveUp = true;
        observer.disconnect();
        container.classList.remove('gis-button--pending');
      }, timeoutMs);
    } else {
      container.classList.remove('gis-button--pending');
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    }
  };
  const observer = new MutationObserver(sync);
  observer.observe(container, { childList: true, subtree: true });
  sync();
}
