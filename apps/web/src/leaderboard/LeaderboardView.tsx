/* Leaderboard view, registered as both 'leaderboard' and the 'friends' alias.
 *
 * Two faces, both behind the same route:
 *   - '#/leaderboard'                  the ranked daily list + invite link
 *   - '#/leaderboard/invite/<token>'   the invite landing (display name +
 *                                      explicit "Add friend" confirm button)
 *
 * Every '#/friends...' form still resolves here and always will: invite links
 * live in other people's message history indefinitely, and an unrecognized
 * hash falls through to Today rather than erroring (router.ts KTD1).
 *
 * The list is rendered in the order the server sends — ordering is what a
 * leaderboard IS, and deriving it per-client invites two clients to disagree
 * about the tie rule (KTD2). Friends' streaks are deliberately absent: a
 * leaderboard ranks one day's play (R8).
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
import type { LeaderboardEntry } from '@mowkoban/api-contract';
import { currentPuzzleDate } from '../attempt/date';
import { formatTime } from '../attempt/share';
import { useCurrentRoute, viewHref } from '../router';
import {
  FriendsApiError,
  confirmFriend,
  fetchLeaderboard,
  fetchInviteInfo,
  fetchInviteLink,
  fetchSignedIn,
  regenerateInviteLink,
  removeFriend,
} from './api';
import './leaderboard.css';

/* Newly minted links use the CANONICAL path. The alias exists for links
 * already in circulation (KTD1) — minting fresh ones on the deprecated path
 * keeps refilling the population the alias has to serve, so `#/friends` could
 * never be retired no matter how long anyone waited. Both forms resolve here,
 * so this changes nothing a user can see. */
function inviteUrlFor(token: string): string {
  return `${window.location.origin}/#/leaderboard/invite/${token}`;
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
      const res = await regenerateInviteLink();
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
        appear on each other's daily leaderboard. Nothing more.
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

/** One friend row: name, the result or the unplayed marker, streak, remove.
 *
 * `gated` means "board fields are not confirmed safe to show" — either the
 * server withheld them because the viewer has not played, or the response
 * never said (an old API, a failed load). It is deliberately NOT the negation
 * of the notice's condition: absence must hide the board while leaving the
 * notice silent. The row then shows name, streak, and remove — and NOT the
 * unplayed marker, which asserts "this friend hasn't played" and would be a
 * false claim about a friend who has. */
const LeaderboardRow: Component<{
  entry: LeaderboardEntry;
  gated: boolean;
  onRemoved: (friendId: string) => void;
}> = (props) => {
  const [confirming, setConfirming] = createSignal(false);

  async function remove() {
    const friendId = props.entry.friendId;
    if (friendId === undefined) return; // the viewer's own row; nothing to remove
    try {
      await removeFriend(friendId);
      props.onRemoved(friendId);
    } catch {
      setConfirming(false);
    }
  }

  return (
    <li
      data-testid="friend-item"
      classList={{ friends__row: true, 'friends__row--you': props.entry.you }}
    >
      <span data-testid="friend-name" class="friends__name">
        {props.entry.displayName}
      </span>
      {/* Beside the name, not inside it: `friend-name` means the display name
          the server sent, and folding a marker into it makes every assertion
          about that testid read a value no server ever produced.
          Not decoration either — a CSS-only marker is invisible to a screen
          reader, and finding yourself on the board is the feature. */}
      <Show when={props.entry.you}>
        <span data-testid="you-marker" class="friends__you">
          (you)
        </span>
      </Show>
      <Show when={!props.gated}>
        <Show
          when={props.entry.result}
          fallback={
            /* Never on the viewer's own row. `gated` is false only when the
               server said viewerPlayed, so a missing result here is a server
               inconsistency — and "Not played yet" about the person reading it
               is the one wrong claim worth suppressing rather than surfacing.
               For a friend the same marker is a true, useful statement. */
            <Show when={!props.entry.you}>
              <span class="friends__unplayed">Not played yet</span>
            </Show>
          }
        >
          {(result) => (
            <span class="friends__result">
              {result().moves} moves (best {result().optimalMoves}) · {formatTime(result().timeMs)}
            </span>
          )}
        </Show>
      </Show>
      {/* No rank numeral (KTD5): ordering conveys the ranking, while a numeral
          invites "1st of 3" screenshots that read as an achievement when the
          pool is a handful of friends. */}
      {/* The remove control exists for friends only — the viewer's entry
          carries no `friendId`, so the absence falls out of the type rather
          than depending on an `you` check a caller might forget (KTD11). */}
      <Show when={props.entry.friendId !== undefined}>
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
      </Show>
    </li>
  );
};

/**
 * "Nobody to rank against" — the onboarding state.
 *
 * Not JUST `entries.length === 0` — that was the bug this replaced. A
 * successful response always carries at least the viewer's own row, so
 * length-1-and-`you` is the real onboarding state, and keying only on zero
 * would render a one-row board as a ranking of one (KTD6).
 *
 * Zero stays in the disjunction as a floor, not as the primary signal. A
 * network failure is already caught upstream by `failed()`, which renders its
 * own line instead of this one (KTD14); reaching here with zero entries means
 * a response arrived without even the viewer, and onboarding copy is the least
 * wrong thing to show for it.
 */
function aloneOnBoard(entries: LeaderboardEntry[]): boolean {
  return entries.length === 0 || (entries.length === 1 && entries[0]!.you);
}

/** The main leaderboard surface: the ranked list + the invite link. */
const FriendsHome: Component = () => {
  const [state, setState] = createSignal<'loading' | 'signed-out' | 'signed-in'>('loading');
  const [token, setToken] = createSignal<string | undefined>();
  const [entries, setEntries] = createSignal<LeaderboardEntry[] | undefined>();
  /**
   * Tri-state on purpose. `undefined` means the server never told us — the
   * request failed or has not landed — and the gated notice renders ONLY on an
   * explicit `false`. Defaulting to `false` would tell a player who just
   * finished that they have not played; defaulting to `true` would risk
   * rendering board fields the server never actually gated.
   */
  const [viewerPlayed, setViewerPlayed] = createSignal<boolean | undefined>();
  const [failed, setFailed] = createSignal(false);

  onMount(() => {
    void (async () => {
      if (!(await fetchSignedIn())) {
        setState('signed-out');
        return;
      }
      setState('signed-in');
      try {
        const [invite, board] = await Promise.all([
          fetchInviteLink(),
          fetchLeaderboard(currentPuzzleDate()),
        ]);
        setToken(invite.token);
        setEntries(board.entries);
        setViewerPlayed(board.viewerPlayed);
      } catch {
        setFailed(true);
        setEntries((prev) => prev ?? []);
      }
    })();
  });

  /**
   * Two derived signals, deliberately NOT one, because the safe default differs.
   *
   * `gated` drives the NOTICE and fails open: only an explicit `false` claims
   * the viewer has not played, so a failed or absent response never asserts
   * something false about them (F5/KTD10).
   *
   * `showBoard` drives the BOARD FIELDS and fails closed: they render only on
   * an explicit `true`. An earlier version used `!gated()` for both, which made
   * an absent `viewerPlayed` render moves and optimal — so an old API paired
   * with this build reinstated the exact leak this change closes. Absence is
   * not permission.
   */
  const gated = () => viewerPlayed() === false;
  const showBoard = () => viewerPlayed() === true;

  return (
    <Switch>
      <Match when={state() === 'loading'}>
        <p>Loading…</p>
      </Match>
        <Match when={state() === 'signed-out'}>
          <SignInPrompt />
        </Match>
        <Match when={state() === 'signed-in'}>
          {/* A failed load renders its own line and nothing else: the empty
              list it leaves behind would otherwise read as "No friends yet"
              to someone who has friends. */}
          <Show when={failed()}>
            <p class="friends__error" role="alert">
              Could not load the leaderboard just now. Try again in a moment.
            </p>
          </Show>
          <Show when={!failed() && entries()}>
            {(list) => (
              <Show
                when={!aloneOnBoard(list())}
                fallback={
                  <p class="friends__explainer">
                    No friends yet. Your invite link below is how it starts.
                  </p>
                }
              >
                {/* Suppressed when there is nobody whose results could unlock
                    — the notice would be false copy competing with onboarding
                    for the primary slot (AE4). */}
                <Show when={gated()}>
                  <p data-testid="gated-notice" class="friends__gated" role="status">
                    Results for the current puzzle unlock once you've played.{' '}
                    <a href={viewHref('today')}>Play the current puzzle</a>
                  </p>
                </Show>
                {/* Rendered in the order received — the server sorts, so two
                    clients cannot disagree about the tie rule (KTD2). */}
                <ul class="friends__list">
                  <For each={list()}>
                    {(entry) => (
                      <LeaderboardRow
                        entry={entry}
                        gated={!showBoard()}
                        onRemoved={(friendId) =>
                          setEntries((prev) => prev?.filter((e) => e.friendId !== friendId))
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
        const info = await fetchInviteInfo(props.token);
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
      const res = await confirmFriend(props.token);
      setState({ status: 'confirmed', displayName: res.friend.displayName });
    } catch (err) {
      setState({
        status: 'error',
        message:
          err instanceof FriendsApiError && err.code === 'self-invite'
            ? 'That is your own invite link. Share it with a friend instead.'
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
          invited you to be friends on Mowkoban. You will appear on each other's daily leaderboard.
        </p>
        <div class="actions">
          <button type="button" onClick={() => void confirm()}>
            Add friend
          </button>
          <a href={viewHref('leaderboard')}>Not now</a>
        </div>
      </Match>
      <Match when={state().status === 'confirmed'}>
        <p>
          You are now friends with{' '}
          <span class="friends__name">{(state() as { displayName: string }).displayName}</span>.{' '}
          <a href={viewHref('leaderboard')}>See the leaderboard</a>
        </p>
      </Match>
      <Match when={state().status === 'error'}>
        <p role="alert">{(state() as { message: string }).message}</p>
      </Match>
    </Switch>
  );
};

export const LeaderboardView: Component = () => {
  const route = useCurrentRoute();
  const inviteToken = () => {
    const param = route().param;
    return param?.startsWith('invite/') ? param.slice('invite/'.length) : undefined;
  };
  return (
    <section data-testid="view-leaderboard" class="friends">
      <h2>Leaderboard</h2>
      <Show when={inviteToken()} fallback={<FriendsHome />} keyed>
        {(token) => <InviteLanding token={token} />}
      </Show>
    </section>
  );
};
