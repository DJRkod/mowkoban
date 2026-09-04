/* One row of a leaderboard, lifted out of LeaderboardView so surfaces other
 * than the current-day board can render the same row without re-deriving it.
 *
 * The Remove control is opt-OUT rather than opt-in: the current-day board is
 * the surface that owns unfriending, and it keeps that behaviour by saying
 * nothing. A reuse site that has no business removing friendships says
 * `removable={false}` and gets a row that cannot become a second
 * friendship-removal surface — the social graph has exactly one place it is
 * edited, and adding rows elsewhere must not quietly add another.
 *
 * The `data-testid` values and the `friends__*` class names are permanent
 * internal identifiers (CONCEPTS.md); the e2e layer selects on them, so they
 * travel with the row rather than being renamed to match its new home.
 */
import { Component, Match, Show, Switch, createSignal } from 'solid-js';
import type { LeaderboardEntry } from '@mowkoban/api-contract';
import { formatTime } from '../attempt/share';
import { removeFriend } from './api';
import './leaderboard.css';

/* Removability and the removal callback are tied together in the type: a row
 * that shows Remove MUST tell its caller what was removed, or the friend
 * vanishes server-side while the list on screen still shows them. Suppressing
 * the control is the only way to be excused from supplying it. */
type LeaderboardRowProps = {
  entry: LeaderboardEntry;
  gated: boolean;
} & (
  | { removable?: true; onRemoved: (friendId: string) => void }
  | { removable: false; onRemoved?: never }
);

/**
 * Whether board fields must be withheld, given what the server said about the
 * viewer having played.
 *
 * It lives here, beside the `gated` prop it computes, because it FAILS CLOSED
 * and every surface has to fail closed the same way. `undefined` means the
 * server never answered — a request in flight, a failed load, an API that
 * predates the field — and absence is not permission: an earlier version read
 * one of these as the negation of the gated-notice condition and rendered
 * board fields the server never actually gated. Two boards now pass `gated`,
 * and a second spelling of this rule is a second chance to spell it wrong.
 */
export function boardGated(viewerPlayed: boolean | undefined): boolean {
  return viewerPlayed !== true;
}

/** One friend row: name, the result or the unplayed marker, remove.
 *
 * `gated` means "board fields are not confirmed safe to show" — either the
 * server withheld them because the viewer has not played, or the response
 * never said (an old API, a failed load). It is deliberately NOT the negation
 * of the notice's condition: absence must hide the board while leaving the
 * notice silent. The row then shows name and remove — and NOT the unplayed
 * marker, which asserts "this friend hasn't played" and would be a false claim
 * about a friend who has. */
export const LeaderboardRow: Component<LeaderboardRowProps> = (props) => {
  const [confirming, setConfirming] = createSignal(false);

  /* Absent means the default, which is the behaviour this row had before it
     was extracted: only an explicit `false` takes the control away. */
  const removable = () => props.removable !== false;

  /* The wire type says `boolean`, but the contract's docblock tells clients to
     model this as `boolean | undefined`: an API predating the field still
     serves this route, and absence there means UNKNOWN, not "not late".
     Widening it here is what lets the render below distinguish three states
     instead of the two the type admits — every read goes through this, so no
     truthiness check can quietly collapse UNKNOWN into "not late". */
  const late = (): boolean | undefined => props.entry.late as boolean | undefined;

  async function remove() {
    const friendId = props.entry.friendId;
    if (friendId === undefined) return; // the viewer's own row; nothing to remove
    try {
      await removeFriend(friendId);
      props.onRemoved?.(friendId);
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
        {/* Three-way, because `result: null` now has three causes: never
            played, gated, and played late. Both branches below sit INSIDE the
            not-gated guard, so a gated row still says nothing at all — the
            server withholds `late` along with the board fields, and a marker
            derived from a withheld field would be a claim we cannot make. */}
        {/* Switch rather than nested Show fallbacks: the three conditions are
            one decision, and as a fallback chain the branch checked FIRST read
            last, three levels down, with each comment stranded from the case it
            explains. Switch picks the first matching Match, so the precedence
            below is the same one the comments describe. */}
        <Switch>
          <Match when={late() === true}>
            {/* Checked BEFORE the result, not after: a late run contributes no
                board fields, so a row that carried both would be a contract
                violation, and printing its numbers would put an unranked score
                in a ranking. The marker is real markup rather than a ::after,
                for the same reason `(you)` is — a screen reader has to reach
                it, or a friend who played late is announced as a bare name. */}
            <span data-testid="late-marker" class="friends__late">
              late
            </span>
          </Match>
          <Match when={props.entry.result}>
            {(result) => (
              <span class="friends__result">
                {result().moves} moves (best {result().optimalMoves}) ·{' '}
                {formatTime(result().timeMs)}
              </span>
            )}
          </Match>
          <Match when={!props.entry.you && late() === false}>
            {/* Never on the viewer's own row. `gated` is false only when the
                server said viewerPlayed, so a missing result here is a server
                inconsistency — and "Not played yet" about the person reading
                it is the one wrong claim worth suppressing rather than
                surfacing. For a friend the same marker is a true, useful
                statement — but only when `late` actually says false. UNKNOWN
                (an old API that omits the field) stays silent: we would rather
                explain nothing than assert someone did not play a date they
                may well have played late. */}
            <span class="friends__unplayed">Not played yet</span>
          </Match>
        </Switch>
      </Show>
      {/* No rank numeral (KTD5): ordering conveys the ranking, while a numeral
          invites "1st of 3" screenshots that read as an achievement when the
          pool is a handful of friends. */}
      {/* The remove control exists for friends only — the viewer's entry
          carries no `friendId`, so the absence falls out of the type rather
          than depending on an `you` check a caller might forget (KTD11). */}
      <Show when={removable() && props.entry.friendId !== undefined}>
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
