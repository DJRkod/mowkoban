/* U14: the archive — every past day playable forever, clearly unofficial.
 *
 * List mode (`#/archive`): past dates descending from yesterday (the current
 * date never appears; see dates.ts for the range rule). Played rows show the
 * result deviation (+N) with a subtle late tag where the server marked the
 * result late; unplayed rows show a play affordance. The list always renders
 * one of three honest states: skeleton rows while loading, an error + retry
 * on failure, or the rows — never a blank view.
 *
 * A played row on an OFFICIAL date also carries a Leaderboard control for a
 * signed-in viewer, disclosing that day's standings in place (ArchiveStandings).
 * The three conditions are documented at the `disclosable` predicate below;
 * every other row keeps exactly the markup it had.
 *
 * Day mode (`#/archive/YYYY-MM-DD`): mounts the SAME AttemptFlow as today
 * (behind its own Ready screen; an existing result short-circuits straight to
 * the recap). Submissions carry the archived date, so the server labels them
 * late (R17) — the banner sets the expectation up front. Back navigation is
 * plain hash navigation to `#/archive`.
 *
 * Day mode also resolves sign-in for itself (ArchiveDay): it is the only
 * surface where a revealed board's route controls can render, and the list
 * branch it would otherwise borrow the answer from is never mounted at the
 * same time.
 */
import { Component, For, Match, Show, Switch, createSignal, onCleanup, onMount } from 'solid-js';
import { isBetaDate } from '@mowkoban/api-contract';
import type { ResultListEntry } from '@mowkoban/api-contract';
import { AttemptFlow } from '../attempt/AttemptFlow';
import { currentPuzzleDate } from '../attempt/date';
import { recoverOwnRoutes } from '../attempt/routeRecovery';
import { shownScore } from '../attempt/share';
import { fetchSignedIn } from '../leaderboard/api';
import { useCurrentRoute } from '../router';
import { fetchResults } from './api';
import { ArchiveStandings } from './ArchiveStandings';
import { archiveDates, ISO_DATE } from './dates';
import './archive.css';

const SKELETON_ROWS = 6;

/**
 * How long the day view waits for `/me` before deciding the viewer is anonymous.
 *
 * Exported so a test can pin the wait it drives rather than guess at it, in the
 * same spirit as `bench/gate.ts`'s injectable timeout. Long enough that a slow
 * but live connection still answers, short enough that a wedged one does not
 * cost the visit.
 */
export const SIGNED_IN_TIMEOUT_MS = 5000;

const ArchiveList: Component = () => {
  const [state, setState] = createSignal<'loading' | 'error' | 'ready'>('loading');
  const [results, setResults] = createSignal<ReadonlyMap<string, ResultListEntry>>(new Map());
  /* Resolved with the list itself, so a row is built once knowing whether it
     carries a control. The list works signed OUT via the anonymous identity,
     but GET /leaderboard requires a session — an anonymous player offered this
     control would be opening a panel straight into a 401. */
  const [signedIn, setSignedIn] = createSignal(false);

  async function load() {
    setState('loading');
    try {
      /* Both, before the list renders. Loading them independently made the
         signed-in answer arrive after first paint, so every played row was
         built once as a plain link and then torn down and rebuilt inside the
         disclosure wrapper when /me landed — up to seventeen anchors discarded
         one frame in, with the controls visibly popping in behind them. The
         cost is waiting for the slower of two parallel same-origin calls; /me
         is a session-presence check and is rarely that one.

         A failed /me still costs only the controls: fetchSignedIn swallows its
         own failures and resolves false, so it cannot reject and cannot take
         the list down with it. */
      const [entries, signed] = await Promise.all([fetchResults(), fetchSignedIn()]);
      setResults(new Map(entries.map((e) => [e.date, e])));
      setSignedIn(signed);
      setState('ready');
      /* Own-route recovery (U5), fed the two answers this load already has so
         it costs no extra request. Returns immediately and cannot throw, so it
         sits after the state is set rather than racing it — nothing rendered
         above waits on it, and a failed offer can never land the list in its
         error state. */
      recoverOwnRoutes({ signedIn: signed, results: entries });
    } catch {
      setState('error');
    }
  }
  onMount(() => void load());

  /** Yesterday down to the range start (floored at the first official date;
   * this identity's played Open Beta dates stay listed). */
  const dates = () => archiveDates(currentPuzzleDate(), [...results().keys()]);

  return (
    <Switch>
      <Match when={state() === 'loading'}>
        <ul data-testid="archive-loading" aria-busy="true" aria-label="Loading archive" class="archive__list">
          <For each={Array.from({ length: SKELETON_ROWS })}>
            {() => (
              <li class="archive__row archive__row--skeleton">
                <span class="archive__skeleton" />
              </li>
            )}
          </For>
        </ul>
      </Match>
      <Match when={state() === 'error'}>
        <div data-testid="archive-error" role="alert">
          <p>Couldn't load the archive. Check your connection.</p>
          <div class="actions">
            <button type="button" onClick={() => void load()}>
              Retry
            </button>
          </div>
        </div>
      </Match>
      <Match when={state() === 'ready'}>
        <ul data-testid="archive-list" class="archive__list">
          <For each={dates()}>
            {(date) => {
              const entry = results().get(date);
              /* The row's link, built once and rendered in exactly one of two
                 places. Extracted so the disclosable and plain rows cannot
                 drift into two different links. */
              const link = () => (
                <a href={`#/archive/${date}`} class="archive__link">
                  <span class="archive__date">{date}</span>
                  <Show
                    when={entry}
                    keyed
                    fallback={<span class="archive__play">Play</span>}
                  >
                    {(r) => (
                      <span class="archive__result">
                        {/* Clamped: a run that beat the stored optimum must
                            not render `+-1` here either. */}
                        +{shownScore(r.moves, r.optimalMoves).over}
                        <Show when={r.beta}>
                          {' '}
                          <span class="archive__beta">beta</span>
                        </Show>
                        <Show when={r.late}>
                          {' '}
                          <span class="archive__late">late</span>
                        </Show>
                      </span>
                    )}
                  </Show>
                </a>
              );
              /* Three conditions, each removing a way the panel could mislead:
                 signed in (otherwise the fetch 401s, see the signal above);
                 played (the leaderboard is gated on the viewer holding a result,
                 and an unplayed row's business is the Play affordance); and
                 OFFICIAL, which is R18 and is load-bearing.

                 The late-result exclusion is what makes a past board
                 trustworthy — a catch-up run recorded weeks later must not rank
                 against people who played on the day. That exclusion reads
                 `row.late && !isBetaDate(date)` server-side
                 (score/boardResult.ts), so on a beta date it does not apply and
                 an archive catch-up run WOULD rank. Rather than special-case a
                 shared display rule that is correct for its own reasons, the
                 control simply never appears on those dates. */
              const disclosable = () => signedIn() && entry !== undefined && !isBetaDate(date);
              return (
                <li class="archive__row" data-date={date}>
                  <Show when={disclosable()} fallback={link()}>
                    <ArchiveStandings date={date}>{link()}</ArchiveStandings>
                  </Show>
                </li>
              );
            }}
          </For>
        </ul>
      </Match>
    </Switch>
  );
};

/* Day mode's own body, a component rather than inline JSX for one reason: it
 * needs `signedIn`, and there is nothing to thread it from.
 *
 * `ArchiveList` above resolves sign-in too, but the two are the mutually
 * exclusive branches of one `<Show>` — the list is the fallback for exactly
 * the states this is not mounted in — so they never coexist and share no
 * state. The day branch has to ask for itself.
 *
 * The cost is one `/me` per day opened, made in parallel with nothing: unlike
 * the list, this view has no fetch to ride along with. It is also load-bearing
 * rather than decorative. `signedIn` starts `undefined`, and AttemptFlow reads
 * that as "still asking" and HOLDS both the own-route toggle and the absence
 * hint until it resolves (R21). Defaulting it to `false` here would paint the
 * anonymous answer first and correct it a moment later, which is the flip R21
 * exists to prevent — so the signal starts undefined and is only ever written
 * with a real answer.
 *
 * `fetchSignedIn` swallows its own failures and resolves false, so this cannot
 * reject and cannot take the day view down with it. A failed /me costs the
 * server-sourced route and the hint, not the board.
 *
 * It is BOUNDED for the same reason the bench gate is (bench/gate.ts): the
 * swallow covers every way the call can fail, and none of the ways it can fail
 * to finish. Because `undefined` means "still asking" and holds the toggle AND
 * the hint shut, a connection that stalls without ever rejecting would leave
 * the own-route feature invisible for the whole visit, with no fallback and
 * nothing on screen saying anything is wrong. The abort rejects the fetch,
 * which `fetchSignedIn` already resolves to `false` — the answer an
 * unreachable session endpoint should give — so the hold ends either way.
 *
 * TodayView makes no such call and must not start. Route controls render only
 * under `finishedRevealed()`, and a date's route reveals only when its
 * SUCCESSOR releases — the same instant it stops being the current puzzle and
 * lands here. TodayView always mounts with `currentPuzzleDate()`, so neither
 * the toggle nor the hint can ever render there, and a `/me` on that surface
 * would be a cold-start round trip answering a question nothing asks. */
const ArchiveDay: Component<{ date: string }> = (props) => {
  const [signedIn, setSignedIn] = createSignal<boolean | undefined>(undefined);
  onMount(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SIGNED_IN_TIMEOUT_MS);
    // Cleared on settle AND on unmount: a day closed inside the window must
    // not leave a live timer behind, and must not abort nothing later.
    onCleanup(() => clearTimeout(timer));
    void fetchSignedIn(controller.signal)
      .then((signed) => {
        setSignedIn(signed);
        /* Recovery fires HERE too, not only from the list (R5).
         *
         * The Archive is two components behind one route and `Show` renders
         * exactly one: the list for #/archive, this for #/archive/<date>. The
         * only Archive trigger used to live in the list's load, so a day
         * opened directly -- a bookmark, a shared link, a reload with a day
         * already open, a browser restoring the last URL -- never offered
         * anything. That made the one view a player opens TO SEE THEIR ROUTE
         * the one view that could not go and get it: this device drew its
         * local copy and looked correct, while every other device the player
         * owned showed nothing, with no way to start the transfer from the
         * screen they were looking at. Reported from production on
         * 2026-09-15, hours after the feature shipped.
         *
         * No `results` is passed, so recovery fetches its own list the way
         * the Leaderboard does — this view has no list to lend it. That costs
         * nothing on a device with nothing left to offer, because the judged
         * set is consulted before the fetch (routeRecovery.ts). */
        recoverOwnRoutes({ signedIn: signed });
      })
      .finally(() => clearTimeout(timer));
  });

  return (
    <>
      <p>
        <a href="#/archive">&larr; Back to archive</a>
      </p>
      {/* R1: no lateness banner. It was written for a player about to
          START an archive run, but this view is also what a player
          revisiting a weeks-old result sees, where the warning is moot.
          The claim itself survives where it stays true at any distance:
          the result screen's "counts as late" line, and the late tag on
          the list row.

          Open Beta keeps its banner — a different claim (these dates
          never count at all, late or not) that is true whenever it
          renders, so nothing about R1 reaches it. */}
      <Show when={isBetaDate(props.date)}>
        <p class="archive__unofficial">
          Open Beta date. Results don't count toward streaks or history.
        </p>
      </Show>
      <AttemptFlow date={props.date} signedIn={signedIn()} />
    </>
  );
};

export const ArchiveView: Component = () => {
  const route = useCurrentRoute();
  /** Only a valid ISO date strictly before today opens day mode; anything
   * else (garbage, today, the future) falls back to the list. */
  const selected = () => {
    const param = route().param;
    return param && ISO_DATE.test(param) && param < currentPuzzleDate() ? param : undefined;
  };
  return (
    <section data-testid="view-archive" class="archive">
      <Show when={selected()} keyed fallback={<><h2>Archive</h2><ArchiveList /></>}>
        {(date) => <ArchiveDay date={date} />}
      </Show>
    </section>
  );
};
