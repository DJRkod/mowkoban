/* Account view (U11): sign in, display name, sign out, delete account.
 *
 * Signed-out: the official GIS button (loaded lazily). Signed-in: editable
 * display name, a what-friends-see note, sign-out, and Delete account behind
 * an explicit two-step type-to-confirm dialog — the endpoint is never called
 * from the first activation (R31).
 */
import { Component, Match, Switch, Show, createSignal, onMount } from 'solid-js';
import type { SessionUser } from '@mowkoban/api-contract';
import { DISPLAY_NAME_MAX_LENGTH } from '@mowkoban/api-contract';
import { googleClientId } from '../config';
import {
  claimAnonHistory,
  deleteAccount,
  fetchMe,
  signInWithGoogle,
  signOut as apiSignOut,
  updateName,
} from './api';
import { renderSignInButton } from './gis';

type MeState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'signed-in'; user: SessionUser };

export const AccountView: Component = () => {
  const [state, setState] = createSignal<MeState>({ status: 'loading' });
  const [nameDraft, setNameDraft] = createSignal('');
  const [confirming, setConfirming] = createSignal(false);
  const [confirmText, setConfirmText] = createSignal('');
  const [error, setError] = createSignal<string | undefined>();

  async function refresh() {
    try {
      const me = await fetchMe();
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
          await signInWithGoogle(credential);
        } catch {
          setError('Sign-in failed. Please try again.');
          return;
        }
        // Post-sign-in housekeeping must not surface as a sign-in failure:
        // a failed claim is silently retried on the next sign-in (by design),
        // and refresh already falls back to signed-out on a transient error.
        await claimAnonHistory().catch(() => {});
        await refresh().catch(() => {});
      })();
    }).catch(() => setError('Could not load Google sign-in.'));
  }

  async function saveName() {
    const displayName = nameDraft().trim();
    if (!displayName) return;
    try {
      const res = await updateName(displayName);
      setState({ status: 'signed-in', user: res.user });
      setNameDraft(res.user.displayName);
      setError(undefined);
    } catch {
      setError('Could not save the name.');
    }
  }

  async function signOut() {
    try {
      await apiSignOut();
    } catch {
      /* signed-out either way from the client's perspective */
    }
    await refresh();
  }

  async function confirmDelete() {
    if (confirmText() !== 'DELETE') return;
    try {
      await deleteAccount();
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
