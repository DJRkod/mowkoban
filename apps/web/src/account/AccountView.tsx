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
import { isBetaNow } from '../attempt/date';
import { clearJudgedRoutes } from '../attempt/routeRecovery';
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

export const AccountView: Component<{
  /** Client-local date override for the Open Beta claim note (U4); defaults
   * to `localCalendarDate()`. Tests pass it so both sides are deterministic. */
  today?: string | undefined;
}> = (props) => {
  const [state, setState] = createSignal<MeState>({ status: 'loading' });
  const [nameDraft, setNameDraft] = createSignal('');
  const [confirming, setConfirming] = createSignal(false);
  const [confirmText, setConfirmText] = createSignal('');
  const [error, setError] = createSignal<string | undefined>();
  // U4: a claim landed while the client date was still in the Open Beta, so
  // the carried-over history includes beta results that never count.
  const [claimedDuringBeta, setClaimedDuringBeta] = createSignal(false);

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
    // Solid refs fire before the element is attached; GIS measures the
    // container at render time, so defer one microtask past attachment.
    void Promise.resolve().then(() =>
      renderSignInButton(container, googleClientId, (credential) => {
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
        const claimed = await claimAnonHistory().catch(() => false);
        // The claim response only carries a count, so the simplest true rule:
        // note the beta carry-over when the claim landed while the client
        // date was still inside the Open Beta.
        if (claimed && isBetaNow(props.today)) {
          setClaimedDuringBeta(true);
        }
        /* A new identity: whatever the previous one had already offered for
           recovery says nothing about this one, and the judged set is keyed by
           date alone. Leaving it would silently suppress this account's offers
           for every date the last account happened to send. */
        clearJudgedRoutes();
        await refresh().catch(() => {});
      })();
    }),
    ).catch(() => {
      container.classList.remove('gis-button--pending');
      setError('Could not load Google sign-in.');
    });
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
    // Identity boundary: see the sign-in path above. Sign-out refreshes rather
    // than reloading, so module state outlives it unless it is cleared here.
    clearJudgedRoutes();
    await refresh();
  }

  async function confirmDelete() {
    if (confirmText() !== 'DELETE') return;
    try {
      await deleteAccount();
      clearJudgedRoutes();
      await refresh();
    } catch {
      setError('Deletion did not complete. It is safe to try again.');
    }
  }

  return (
    <section data-testid="view-account" class="account">
      <h2>Account</h2>
      <Show when={error()}>{(msg) => <p role="alert">{msg()}</p>}</Show>
      <Show when={claimedDuringBeta()}>
        <p class="account__note" data-testid="claim-beta-note">
          Beta results carried over. They don't count toward streaks or history.
        </p>
      </Show>
      <Switch>
        <Match when={state().status === 'loading'}>
          <p>Loading…</p>
        </Match>
        <Match when={state().status === 'signed-out'}>
          <p>
            Sign in to keep your streak on every device and play with friends. Playing without an
            account works too.
          </p>
          {/* Hidden from first paint (gis-button--pending) so GIS's unstyled
            * fallback markup never flashes; gis.ts reveals when the real
            * iframe button is in (or on timeout/error, to keep a usable
            * fallback). */}
          <div data-testid="gis-button" class="gis-button--pending" ref={(el) => mountGisButton(el)} />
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
                {/* The one place the app states what is shared, so it must
                    describe what the API actually serves TODAY. The streak
                    clause came out here in U4, in the same commit that retired
                    `GET /friends/today` — that route was the last thing serving
                    another player's streak, and while it lived, dropping the
                    clause would have shipped a false privacy claim. Copy and
                    payload changed together, which is the only way they stay
                    honest. `account.test.tsx` asserts the absence.

                    U8 is the same rule in the widening direction. `GET
                    /leaderboard` dropped its current-puzzle conjunct, so a
                    friend now sees your result for ANY date they hold one for,
                    not just the day everyone is playing. "daily results" was
                    then an understatement, which is the failure mode nobody
                    reports — a privacy note that promises less than the payload
                    delivers still reads as reassuring. So the note names past
                    days, and `account.test.tsx` asserts their PRESENCE for the
                    same reason it asserts the streak's absence.

                    The two clauses this note may never lose: nothing beyond the
                    display name and the results is shared, and no email is ever
                    stored. Widen the scope here as the payload widens; do not
                    trade either of those away to shorten the sentence. */}
                <p class="account__note">
                  What friends see: only your display name and your results (moves and time), for
                  any day they have played themselves — past days included. Nothing else. No email
                  is ever stored.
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
