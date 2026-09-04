/* U6: a past day's standings, disclosed from the Archive row itself.
 *
 * This component owns BOTH halves of one row's disclosure — the control and
 * the panel it opens — because they share a single piece of state and sit in
 * different places in the row's DOM. The control cannot nest inside the row
 * link (a button inside an anchor is invalid HTML, and a tap on it would
 * navigate away from the list, R9), so the caller hands us its `<a>` as
 * children and we place it in a flex wrapper with the control beside it; the
 * panel then follows as a sibling of that wrapper, which is what keeps the
 * row's date and result visible above the expanded standings (R10).
 *
 * The fetch is deliberately in the TOGGLE handler rather than on mount:
 * seventeen archive rows must not fire seventeen leaderboard requests to show
 * seventeen collapsed controls. And the panel stays MOUNTED while collapsed —
 * it hides behind `hidden`, not behind a `<Show>` — so reopening a row is free
 * with no cache to keep, invalidate or reason about. Rows are independent by
 * construction: there is no accordion coordination, so any number may be open.
 *
 * Rendering goes through the shared LeaderboardRow with `removable={false}`. A
 * frozen historical board must not quietly become a second surface where
 * friendships are removed — the social graph has exactly one place it is
 * edited (LeaderboardRow's own docblock).
 */
import { Component, For, Match, Show, Switch, createSignal } from 'solid-js';
import type { JSX } from 'solid-js';
import type { LeaderboardEntry } from '@mowkoban/api-contract';
import { reportArchiveStandingsOpen } from '../analytics';
import { fetchLeaderboard } from '../leaderboard/api';
import { LeaderboardRow, boardGated } from '../leaderboard/LeaderboardRow';
import './archive.css';

/**
 * R14. "There is no ranking to show for this day."
 *
 * Keyed on ON-TIME results held by someone OTHER than the viewer, which is a
 * stricter test than "the response carried only my row". A friend who played
 * the date late is still returned as an entry (result null, late true), and
 * nobody raced the viewer on a day whose only other player caught up
 * afterwards — so the note belongs there too.
 *
 * The copy this gates is written to stay true in exactly that case: it claims
 * nobody recorded an ON-TIME result, not that nobody played. That precision is
 * what lets the note coexist with a listed late row rather than replace it.
 */
function nobodyRanked(entries: readonly LeaderboardEntry[]): boolean {
  /* Two conditions, and they are not the same one twice: no friend RANKED
     (no board fields), and every friend's standing is KNOWN.

     A friend who played late did not rank, and we know it — the note is true
     of them and they are still listed and marked beside it. A friend whose
     `late` is absent (an API predating the field) did not rank either, but we
     cannot say why, and "nobody recorded an on-time result" would be a claim
     the response never supported. So unknown suppresses the note while known-
     late does not. An earlier version tested `late === false` here and
     silenced the note on precisely the day it was written for. */
  return entries.every(
    (entry) =>
      entry.you ||
      (entry.result === null && (entry.late as boolean | undefined) !== undefined),
  );
}

/**
 * Whether any row is worth rendering at all — a separate question from whether
 * anyone RANKED.
 *
 * A friend contributes something to look at when they hold a result, when they
 * played late (R12 requires that row be listed and marked, never rendered as
 * not-played), or when `late` is absent and their standing is simply unknown —
 * an older API that predates the field, where claiming they did not play would
 * be asserting more than the response supports.
 *
 * False only when the response carried nobody but the viewer, which is the
 * state where a list of one would read as a ranking (KTD6) — the same rule the
 * current-day board applies. A friend who simply did not play is still SHOWN,
 * as "Not played yet", exactly as on today's board; an earlier version dropped
 * those rows and left the panel silent about who was there.
 */
function someoneToList(entries: readonly LeaderboardEntry[]): boolean {
  return entries.some((entry) => !entry.you);
}

/** One Archive row's leaderboard control plus the panel it discloses.
 *
 * `children` is the row's own link. Taking it rather than rebuilding it keeps
 * the played/unplayed rows rendering the SAME link markup — the wrapper is the
 * only structural difference between them. */
export const ArchiveStandings: Component<{ date: string; children: JSX.Element }> = (props) => {
  const [expanded, setExpanded] = createSignal(false);
  /* 'idle' is not a rendered state; it is the record that nothing has been
     fetched yet, and it is what makes "fetch once" a property of the state
     machine rather than of a separate loaded flag. */
  const [state, setState] = createSignal<'idle' | 'loading' | 'error' | 'ready'>('idle');
  const [entries, setEntries] = createSignal<LeaderboardEntry[]>([]);
  /* Tri-state for the same reason LeaderboardView keeps one: board fields
     render only on an explicit `true`. The control only ever appears on a date
     the viewer has played, so the server should always say true here — but
     "should" is not the same as "did", and absence is not permission. */
  const [viewerPlayed, setViewerPlayed] = createSignal<boolean | undefined>();

  const panelId = () => `archive-standings-${props.date}`;

  async function load() {
    setState('loading');
    try {
      const board = await fetchLeaderboard(props.date);
      setEntries(board.entries);
      setViewerPlayed(board.viewerPlayed);
      setState('ready');
    } catch {
      setState('error');
    }
  }

  function toggle() {
    const opening = !expanded();
    setExpanded(opening);
    // Only ever on the first open. A collapse-and-reopen re-reveals the panel
    // that is still sitting in the DOM; an errored panel refetches from its own
    // Retry, so the user asks for the second request explicitly.
    if (opening && state() === 'idle') {
      /* U9's usage signal, and it counts the same thing the fetch does: the
         moment a viewer asked to SEE this day's standings. Re-revealing a
         panel that never left the DOM is not another ask, and a collapse is
         not an open at all — so this sits inside the first-open branch rather
         than beside setExpanded. Fired before load() because the ask happened
         whether or not the board comes back, and it can never throw. */
      reportArchiveStandingsOpen();
      void load();
    }
  }

  return (
    <>
      <div class="archive__row-head">
        {props.children}
        {/* The accessible name carries the date (R7): seventeen buttons all
            announced as "Leaderboard" are unusable by voice control and give a
            screen-reader user no way to tell one from the next. The visible
            label stays short because the row beside it already shows the date.
            `aria-expanded` reports the panel's state (R8) and is also what the
            stylesheet keys the accent colour and the caret rotation off, so the
            visual and the announced state cannot drift apart. */}
        <button
          type="button"
          class="archive__disclose"
          aria-label={`Leaderboard for ${props.date}`}
          aria-expanded={expanded()}
          aria-controls={panelId()}
          onClick={toggle}
        >
          <span class="archive__disclose-label">Leaderboard</span>
          {/* A text glyph, not a background-image: the repo admits no new
              sprite, and a sprite URL would have to be registered in the theme
              sprite-URL union (a test enforces that). aria-hidden because
              aria-expanded already says which way it points. */}
          <span class="archive__caret" aria-hidden="true">
            &#9662;
          </span>
        </button>
      </div>
      <div
        id={panelId()}
        data-testid="archive-standings"
        class="archive__panel"
        hidden={!expanded()}
      >
        <Switch>
          <Match when={state() === 'loading'}>
            {/* Compact lines sized to a standings row, NOT the list's own
                full-width `.archive__row--skeleton` — that is the scale of an
                archive row, and it is the wrong scale inside the panel one
                sits in. */}
            <div
              class="archive__panel-skeleton"
              aria-busy="true"
              aria-label={`Loading the leaderboard for ${props.date}`}
            >
              <span class="archive__panel-skeleton-line" />
              <span class="archive__panel-skeleton-line" />
            </div>
          </Match>
          <Match when={state() === 'error'}>
            {/* Bare retry, deliberately NOT wrapped in the shared
                `<div class="actions">`: shell.css gives `.actions` the
                viewport-bottom action-row treatment below 480px (auto margin,
                safe-area padding, sticky), which is nonsense a few rows down a
                list. */}
            <div class="archive__panel-error" role="alert">
              <span>Couldn't load this day's leaderboard.</span>
              <button type="button" class="archive__panel-retry" onClick={() => void load()}>
                Retry
              </button>
            </div>
          </Match>
          <Match when={state() === 'ready'}>
            {/* The note and the rows are NOT alternatives, and making them so
                was a real bug: on a day whose only other player caught up from
                the Archive, "no on-time result" is true (R14) AND that friend
                must still be listed as having played late (R12). Showing only
                the note satisfies R14 by suppressing the row R12 requires. So
                each renders on its own condition and they can appear together —
                the note explains why there is no ranking, the rows say who was
                there. */}
            {/* Gated too: a withheld board says nothing about anyone, so the
                note must not speak for it. Unreachable while the control only
                appears on rows the viewer played — but that is a coupling two
                files away, not a guard. */}
            <Show when={nobodyRanked(entries()) && !boardGated(viewerPlayed())}>
              {/* Past-tense and about this day, and pointedly NOT the
                  current-day board's onboarding line ("No friends yet. Your
                  invite link below is how it starts.") — that copy points at an
                  invite link which is not on this screen, and it reads as an
                  invitation to start something rather than a statement about a
                  day that is already over. */}
              <p class="archive__panel-note">
                Nobody you play with recorded an on-time result for this day.
              </p>
            </Show>
            <Show when={someoneToList(entries())}>
              <ul class="archive__standings">
                <For each={entries()}>
                  {(entry) => (
                    <LeaderboardRow
                      entry={entry}
                      gated={boardGated(viewerPlayed())}
                      removable={false}
                    />
                  )}
                </For>
              </ul>
            </Show>
          </Match>
        </Switch>
      </div>
    </>
  );
};
