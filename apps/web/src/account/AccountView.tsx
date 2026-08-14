/* Account view (U11): sign in, display name, sign out, delete account.
 *
 * Signed-out: the official GIS button (loaded lazily). Signed-in: editable
 * display name, a what-friends-see note, sign-out, and Delete account behind
 * an explicit two-step type-to-confirm dialog — the endpoint is never called
 * from the first activation (R31).
 */
import { Component, Match, Switch, Show, createSignal, onMount } from 'solid-js';
import type { MeResponse, SessionUser, UpdateNameResponse } from '@mowkoban/api-contract';
import { DISPLAY_NAME_MAX_LENGTH } from '@mowkoban/api-contract';
import { apiPrefix, googleClientId } from '../config';
import { renderSignInButton } from './gis';

type MeState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'signed-in'; user: SessionUser };

/**
 * Where the client keeps the server-minted anonymous identity (returned once
 * by POST /score/submit). It is a one-time claim credential (U12/KTD10), not
 * history — cleared as soon as a claim succeeds.
 */
export const ANON_ID_STORAGE_KEY = 'mowkoban.anonId';

async function post<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${apiPrefix}${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`request failed: ${res.status}`);
  return (await res.json()) as T;
}

/**
 * U12 claim-on-sign-in: hand the stored anonId to the server so the visitor's
 * verified history follows them into the account, then forget the credential.
 * Failures keep the key so the next sign-in retries; sign-in itself never
 * fails because of the claim.
 */
async function claimAnonHistory(): Promise<void> {
  let anonId: string | null;
  try {
    anonId = localStorage.getItem(ANON_ID_STORAGE_KEY);
  } catch {
    return; // storage unavailable: nothing to claim
  }
  if (!anonId) return;
  try {
    await post('/claim', { anonId });
    localStorage.removeItem(ANON_ID_STORAGE_KEY);
  } catch {
    /* claim retried on a later sign-in */
  }
}

export const AccountView: Component = () => {
  const [state, setState] = createSignal<MeState>({ status: 'loading' });
  const [nameDraft, setNameDraft] = createSignal('');
  const [confirming, setConfirming] = createSignal(false);
  const [confirmText, setConfirmText] = createSignal('');
  const [error, setError] = createSignal<string | undefined>();

  async function refresh() {
    try {
      const res = await fetch(`${apiPrefix}/me`, { credentials: 'same-origin' });
      const me = (await res.json()) as MeResponse;
      if (me.signedIn && me.user) {
        setState({ status: 'signed-in', user: me.user });
        setNameDraft(me.user.displayName);
      } else {
        setState({ status: 'signed-out' });
      }
    } catch {
      setState({ status: 'signed-out' });
    }
    setConfirming(false);
    setConfirmText('');
  }

  onMount(() => void refresh());

  function mountGisButton(container: HTMLElement) {
    void renderSignInButton(container, googleClientId, (credential) => {
      void (async () => {
        try {
          await post('/auth/google', { credential });
          await claimAnonHistory();
          await refresh();
        } catch {
          setError('Sign-in failed. Please try again.');
        }
      })();
    }).catch(() => setError('Could not load Google sign-in.'));
  }

  async function saveName() {
    const displayName = nameDraft().trim();
    if (!displayName) return;
    try {
      const res = await post<UpdateNameResponse>('/account/name', { displayName });
      setState({ status: 'signed-in', user: res.user });
      setNameDraft(res.user.displayName);
      setError(undefined);
    } catch {
      setError('Could not save the name.');
    }
  }

  async function signOut() {
    try {
      await post('/auth/logout');
    } catch {
      /* signed-out either way from the client's perspective */
    }
    await refresh();
  }

  async function confirmDelete() {
    if (confirmText() !== 'DELETE') return;
    try {
      await post('/account/delete');
      await refresh();
    } catch {
      setError('Deletion did not complete. It is safe to try again.');
    }
  }

  return (
    <section data-testid="view-account" class="account">
      <h2>Account</h2>
      <Show when={error()}>{(msg) => <p role="alert">{msg()}</p>}</Show>
      <Switch>
        <Match when={state().status === 'loading'}>
          <p>Loading…</p>
        </Match>
        <Match when={state().status === 'signed-out'}>
          <p>
            Sign in to keep your streak on every device and play with friends. Playing without an
            account works too.
          </p>
          <div data-testid="gis-button" ref={(el) => mountGisButton(el)} />
        </Match>
        <Match when={state().status === 'signed-in'}>
          {(() => {
            const user = () => (state() as { status: 'signed-in'; user: SessionUser }).user;
            return (
              <>
                <p data-testid="display-name">{user().displayName}</p>
                <label for="display-name-input">Display name</label>
                <input
                  id="display-name-input"
                  value={nameDraft()}
                  maxLength={DISPLAY_NAME_MAX_LENGTH}
                  onInput={(e) => setNameDraft(e.currentTarget.value)}
                />
                <button type="button" onClick={() => void saveName()}>
                  Save
                </button>
                <p class="account__note">
                  What friends see: only your display name, your daily results (moves and time),
                  and your streak. Nothing else — no email is ever stored.
                </p>
                <button type="button" onClick={() => void signOut()}>
                  Sign out
                </button>
                <hr />
                <button type="button" onClick={() => setConfirming(true)}>
                  Delete account
                </button>
                <Show when={confirming()}>
                  <div role="dialog" aria-label="Confirm account deletion">
                    <p>
                      This permanently removes your account, results, streak, and friend
                      connections. This cannot be undone.
                    </p>
                    <label for="delete-confirm-input">Type DELETE to confirm</label>
                    <input
                      id="delete-confirm-input"
                      value={confirmText()}
                      onInput={(e) => setConfirmText(e.currentTarget.value)}
                    />
                    <button
                      type="button"
                      disabled={confirmText() !== 'DELETE'}
                      onClick={() => void confirmDelete()}
                    >
                      Permanently delete
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirming(false);
                        setConfirmText('');
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </Show>
              </>
            );
          })()}
        </Match>
      </Switch>
    </section>
  );
};
