/* Friends view (U15), registered as the 'friends' view.
 *
 * Two faces, both behind the same route:
 *   - '#/friends'                      the daily comparison list + invite link
 *   - '#/friends/invite/<token>'       the invite landing (display name +
 *                                      explicit "Add friend" confirm button)
 *
 * Posture (KTD5 / R14):
 *   - The connection is only ever created by the explicit confirm POST —
 *     loading the landing page merely fetches invite-info (display name only).
 *   - A signed-out visitor sees a sign-in prompt first (link to the Account
 *     view). After signing in they navigate back to the invite link themselves
 *     — the link is still in their address bar/history, so no return-redirect
 *     plumbing is needed (kept deliberately simple).
 *   - Display names are the one user-controlled string rendered into other
 *     players' pages: they are rendered exclusively through Solid's JSX text
 *     interpolation (auto-escaped) — no innerHTML anywhere in this module.
 *   - Unfriend hides behind an explicit confirm tap; the zero-friends state
 *     renders the player's invite link + explainer as the PRIMARY content.
 */
import { Component, For, Match, Show, Switch, createSignal, onMount } from 'solid-js';
import type {
  ConfirmFriendResponse,
  FriendTodayEntry,
  FriendsTodayResponse,
  InviteInfoResponse,
  InviteLinkResponse,
  MeResponse,
} from '@mowkoban/api-contract';
import { apiPrefix } from '../config';
import { dateForToday } from '../attempt/date';
import { formatTime } from '../attempt/share';
import { useCurrentRoute } from '../router';
import './friends.css';

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${apiPrefix}${path}`, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(String(res.status));
  return (await res.json()) as T;
}

async function postJson<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${apiPrefix}${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(String(res.status));
  return (await res.json()) as T;
}

async function fetchSignedIn(): Promise<boolean> {
  try {
    const me = await getJson<MeResponse>('/me');
    return me.signedIn === true;
  } catch {
    return false;
  }
}

function inviteUrlFor(token: string): string {
  return `${window.location.origin}/#/friends/invite/${token}`;
}

const SignInPrompt: Component = () => (
  <p>
    Sign in to add friends and compare today's results. Head to the{' '}
    <a href="#/account">Account</a> page to get started.
  </p>
);

/** The player's invite link with copy (and optionally regenerate). */
const InviteBlock: Component<{ token: string; onToken: (token: string) => void }> = (props) => {
  const [copied, setCopied] = createSignal(false);

  async function copy() {
    try {
      await navigator.clipboard?.writeText(inviteUrlFor(props.token));
      setCopied(true);
    } catch {
      /* the link stays selectable by hand */
    }
  }

  async function regenerate() {
    try {
      const res = await postJson<InviteLinkResponse>('/friends/invite/regenerate');
      setCopied(false);
      props.onToken(res.token);
    } catch {
      /* the old link keeps working until a regenerate succeeds */
    }
  }

  return (
    <div class="friends__invite">
      <p data-testid="invite-explainer" class="friends__explainer">
        Share your personal invite link to add a friend. When they open it and confirm, you both
        see each other's daily result and streak — nothing more.
      </p>
      <code data-testid="invite-link" class="friends__link">
        {inviteUrlFor(props.token)}
      </code>
      <div class="actions">
        <button type="button" onClick={() => void copy()}>
          {copied() ? 'Copied!' : 'Copy link'}
        </button>
        <button type="button" onClick={() => void regenerate()}>
          Regenerate link
        </button>
      </div>
      <p class="friends__explainer">Regenerating invalidates the previous link.</p>
    </div>
  );
};

/** One friend row: name, today's result or unplayed marker, streak, remove. */
const FriendRow: Component<{ entry: FriendTodayEntry; onRemoved: (friendId: string) => void }> = (
  props,
) => {
  const [confirming, setConfirming] = createSignal(false);

  async function remove() {
    try {
      await postJson('/friends/remove', { friendId: props.entry.friendId });
      props.onRemoved(props.entry.friendId);
    } catch {
      setConfirming(false);
    }
  }

  return (
    <li data-testid="friend-item" class="friends__row">
      <span data-testid="friend-name" class="friends__name">
        {props.entry.displayName}
      </span>
      <Show
        when={props.entry.result}
        fallback={<span class="friends__unplayed">Not played yet</span>}
      >
        {(result) => (
          <span class="friends__result">
            {result().moves} moves (best {result().optimalMoves}) · {formatTime(result().timeMs)}
          </span>
        )}
      </Show>
      <span class="friends__streak">🔥 {props.entry.streak}</span>
      <Show
        when={confirming()}
        fallback={
          <button type="button" class="friends__remove" onClick={() => setConfirming(true)}>
            Remove
          </button>
        }
      >
        <span class="friends__remove">
          <button type="button" onClick={() => void remove()}>
            Confirm remove
          </button>
          <button type="button" onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </span>
      </Show>
    </li>
  );
};

/** The main friends surface: today's comparison list + the invite link. */
const FriendsHome: Component = () => {
  const [state, setState] = createSignal<'loading' | 'signed-out' | 'signed-in'>('loading');
  const [token, setToken] = createSignal<string | undefined>();
  const [friends, setFriends] = createSignal<FriendTodayEntry[] | undefined>();

  onMount(() => {
    void (async () => {
      if (!(await fetchSignedIn())) {
        setState('signed-out');
        return;
      }
      setState('signed-in');
      try {
        const [invite, today] = await Promise.all([
          postJson<InviteLinkResponse>('/friends/invite'),
          getJson<FriendsTodayResponse>(`/friends/today?date=${dateForToday()}`),
        ]);
        setToken(invite.token);
        setFriends(today.friends);
      } catch {
        setFriends((prev) => prev ?? []);
      }
    })();
  });

  return (
    <>
      <Switch>
        <Match when={state() === 'loading'}>
          <p>Loading…</p>
        </Match>
        <Match when={state() === 'signed-out'}>
          <SignInPrompt />
        </Match>
        <Match when={state() === 'signed-in'}>
          <Show when={friends()}>
            {(list) => (
              <Show
                when={list().length > 0}
                fallback={
                  <p class="friends__explainer">
                    No friends yet — your invite link below is how it starts.
                  </p>
                }
              >
                <ul class="friends__list">
                  <For each={list()}>
                    {(entry) => (
                      <FriendRow
                        entry={entry}
                        onRemoved={(friendId) =>
                          setFriends((prev) => prev?.filter((f) => f.friendId !== friendId))
                        }
                      />
                    )}
                  </For>
                </ul>
              </Show>
            )}
          </Show>
          <Show when={token()}>
            {(tok) => <InviteBlock token={tok()} onToken={setToken} />}
          </Show>
        </Match>
      </Switch>
    </>
  );
};

/** The invite landing: display name + explicit "Add friend" confirmation. */
const InviteLanding: Component<{ token: string }> = (props) => {
  type LandingState =
    | { status: 'loading' }
    | { status: 'signed-out' }
    | { status: 'ready'; displayName: string }
    | { status: 'confirmed'; displayName: string }
    | { status: 'error'; message: string };
  const [state, setState] = createSignal<LandingState>({ status: 'loading' });

  onMount(() => {
    void (async () => {
      // Sign-in comes FIRST: invite-info is never fetched signed-out.
      if (!(await fetchSignedIn())) {
        setState({ status: 'signed-out' });
        return;
      }
      try {
        const info = await getJson<InviteInfoResponse>(
          `/friends/invite-info?token=${encodeURIComponent(props.token)}`,
        );
        setState({ status: 'ready', displayName: info.displayName });
      } catch {
        setState({
          status: 'error',
          message: 'This invite link is not valid. Ask your friend for a fresh one.',
        });
      }
    })();
  });

  async function confirm() {
    try {
      const res = await postJson<ConfirmFriendResponse>('/friends/confirm', {
        token: props.token,
      });
      setState({ status: 'confirmed', displayName: res.friend.displayName });
    } catch (err) {
      setState({
        status: 'error',
        message:
          (err as Error).message === '400'
            ? 'That is your own invite link — share it with a friend instead.'
            : 'This invite link is not valid. Ask your friend for a fresh one.',
      });
    }
  }

  return (
    <Switch>
      <Match when={state().status === 'loading'}>
        <p>Loading…</p>
      </Match>
      <Match when={state().status === 'signed-out'}>
        <p>
          Sign in to accept this friend invite. Head to the <a href="#/account">Account</a> page,
          then open this link again.
        </p>
      </Match>
      <Match when={state().status === 'ready'}>
        <p>
          <span data-testid="inviter-name" class="friends__name">
            {(state() as { displayName: string }).displayName}
          </span>{' '}
          invited you to be friends on Mowkoban. You will see each other's daily result and streak.
        </p>
        <div class="actions">
          <button type="button" onClick={() => void confirm()}>
            Add friend
          </button>
          <a href="#/friends">Not now</a>
        </div>
      </Match>
      <Match when={state().status === 'confirmed'}>
        <p>
          You are now friends with{' '}
          <span class="friends__name">{(state() as { displayName: string }).displayName}</span>.{' '}
          <a href="#/friends">See your friends</a>
        </p>
      </Match>
      <Match when={state().status === 'error'}>
        <p role="alert">{(state() as { message: string }).message}</p>
      </Match>
    </Switch>
  );
};

export const FriendsView: Component = () => {
  const route = useCurrentRoute();
  const inviteToken = () => {
    const param = route().param;
    return param?.startsWith('invite/') ? param.slice('invite/'.length) : undefined;
  };
  return (
    <section data-testid="view-friends" class="friends">
      <h2>Friends</h2>
      <Show when={inviteToken()} fallback={<FriendsHome />} keyed>
        {(token) => <InviteLanding token={token} />}
      </Show>
    </section>
  );
};
