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
  // GIS injects an unstyled fallback button next to the iframe (possibly
  // asynchronously) and removes the fallback only once the iframe has
  // loaded; until then the fallback's size-less logo would flash at
  // container width (its inline styles are CSP-blocked). The container is
  // hidden from first paint (class set in the JSX — adding it here would
  // race GIS's injection); reveal when GIS removes the fallback (the swap
  // signal — the iframe's own load event can fire early for about:blank),
  // or on a timeout so the fallback stays usable if the iframe never loads.
  revealWhenReady(container);
}

/** Removes the pending-hide once the real button is in (or on timeout). */
export function revealWhenReady(container: HTMLElement, timeoutMs = 2500): void {
  const observer = new MutationObserver(check);
  const timer = setTimeout(reveal, timeoutMs);
  function reveal() {
    observer.disconnect();
    clearTimeout(timer);
    container.classList.remove('gis-button--pending');
  }
  function check() {
    if (container.querySelector('iframe') && !container.querySelector('[role="button"]')) {
      reveal();
    }
  }
  observer.observe(container, { childList: true, subtree: true });
  check();
}
