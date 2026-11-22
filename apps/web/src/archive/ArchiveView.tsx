/* U14: the archive — every past day playable forever, clearly unofficial.
 *
 * List mode (`#/archive`, or `#/archive/YYYY-MM` for one month): past dates
 * descending from yesterday, ONE CALENDAR MONTH PER PAGE (the current date
 * never appears; see dates.ts for the range rule and the month grouping).
 * Played rows show the result deviation (+N) with a subtle late tag where the
 * server marked the result late; unplayed rows show a play affordance. The
 * list always renders one of three honest states: skeleton rows while loading,
 * an error + retry on failure, or the rows — never a blank view.
 *
 * The month on show comes from the ROUTE, not from a signal. A month key fails
 * `ISO_DATE`, so `selected()` at the bottom of this file stays undefined and
 * the list branch keeps rendering -- the month is readable from the route
 * without switching branches. That is what makes it survive opening a day: the
 * two branches are exclusive, so a day unmounts `ArchiveList` entirely and the
 * Back link remounts it fresh, destroying every signal it owns. A month held in
 * a signal would go with it; a month in the route is immune by construction.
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
 * plain hash navigation to the MONTH the date belongs to, so returning lands
 * on the page the player left rather than on the newest month (R7).
 *
 * Day mode also resolves sign-in for itself (ArchiveDay): it is the only
 * surface where a revealed board's route controls can render, and the list
 * branch it would otherwise borrow the answer from is never mounted at the
 * same time.
 */
import {
  Component,
  For,
  Match,
  Show,
  Switch,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
} from 'solid-js';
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
import { archiveDates, archiveMonths, ISO_DATE, monthKey, monthLabel } from './dates';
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
  const route = useCurrentRoute();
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
   * this identity's played Open Beta dates stay listed), folded into pages,
   * newest month first.
   *
   * MEMOISED, and not for tidiness. `archiveDates` walks the range one day at
   * a time from the current puzzle back to the floor, and since the thirty-day
   * window went away that range is unbounded: ~100 days now, ~1,100 in three
   * years. The readers below touch this chain up to eight times per ready
   * render, and as a plain accessor every touch re-walked the whole range and
   * allocated a fresh grouping — eight walks per render, again on every month
   * step. One walk per change of history instead.
   *
   * The list stays the source of truth: this only decides what is on screen,
   * and the fetch is never narrowed (R11 — route recovery consumes the whole
   * list). `results()` is the only dependency, so this recomputes when the
   * history lands and not again; stepping a month moves the ROUTE, which the
   * memo below reads and this one does not. `currentPuzzleDate()` is therefore
   * read once per load rather than per render, which is the right grain for
   * it: the clock is not reactive, so a mid-visit rollover never reached the
   * view reliably anyway, and the release that causes one remounts this list
   * through the router. */
  const months = createMemo(() => {
    const played = [...results().keys()];
    return archiveMonths(archiveDates(currentPuzzleDate(), played), played);
  });

  /** The page on show: its index into `months()`, its month, and the two
   * neighbours the step controls point at. One memo rather than four
   * accessors, so a render resolves the page once instead of re-deriving the
   * index for every reader of it.
   *
   * The route asks; this decides. A param that names no reachable month —
   * unparseable, a month the identity cannot reach, a future month, or an ISO
   * date that `selected()` rejected for being today or later — falls back to
   * the newest month rather than throwing or rendering nothing, mirroring how
   * `selected()` discards a malformed date.
   *
   * Index zero when there are no months at all, which is the launch-day case:
   * `archiveDates` lists nothing on the first official date, `archiveMonths`
   * returns `[]`, so `current` is undefined and every reader below has to
   * tolerate that rather than assume index zero exists. */
  const page = createMemo(() => {
    const list = months();
    const asked = route().param;
    const found = asked ? list.findIndex((m) => m.key === asked) : -1;
    const index = found >= 0 ? found : 0;
    /* Older is DOWN the array (it is newest-first), newer is up. Both read
       straight off the array so a missing neighbour is `undefined` and its
       control is simply not rendered -- absent, not disabled (KTD4). A
       negative index is undefined too, which is what covers the newest
       month. */
    return { index, current: list[index], older: list[index + 1], newer: list[index - 1] };
  });

  let pagerEl: HTMLElement | undefined;
  let headingEl: HTMLElement | undefined;

  /** Bring the pager back on screen when a step left it above the fold.
   *
   * Stepping from the bottom of a long month would otherwise leave the player
   * looking at rows with no heading, unable to tell which month replaced which
   * (KTD5). Guarded on the METHOD, not just on the element: jsdom implements
   * neither `scrollIntoView` nor layout, so under test this returns early
   * instead of throwing, and the zero-everywhere boxes it would read are
   * indistinguishable from "already in view" anyway. */
  function revealPager() {
    const el = pagerEl;
    if (!el || typeof el.scrollIntoView !== 'function') return;
    const box = el.getBoundingClientRect();
    if (box.top < 0 || box.bottom > window.innerHeight) el.scrollIntoView({ block: 'nearest' });
  }

  /**
   * Step `delta` months along from the page on show — the direction the
   * control used points in (+1 older, -1 newer).
   *
   * Navigation is a HASH change, not a signal write: that is what keeps the
   * month in the route, and therefore what keeps it across the remount that
   * opening a day causes.
   *
   * `delta` is here for R14. A step control steps again by the same delta, so
   * it survives this move only if the month one further on also exists; when
   * it does not, the element the player just activated is about to be removed
   * and focus would drop to `<body>` — the cost of absent-not-disabled. Focus
   * moves to the month heading FIRST, before the navigation, because the
   * heading outlives every step (the pager is not keyed on the month, only its
   * text changes) and moving it first leaves no moment where the activated
   * control is gone and nothing holds focus.
   *
   * Nothing is focused on an ordinary step: the heading is a polite live
   * region, so the new month is ANNOUNCED while focus stays where it is, and
   * stepping back several months costs no Tabs (R13).
   */
  function stepTo(delta: 1 | -1) {
    const list = months();
    const index = page().index + delta;
    const target = list[index];
    /* Kept deliberately. The control only renders when this month exists, but
       the list can in principle change between render and click, and a step
       into nothing would navigate to `#/archive/undefined`. */
    if (!target) return;
    if (list[index + delta] === undefined) headingEl?.focus();
    window.location.hash = `#/archive/${target.key}`;
    revealPager();
  }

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
        {/* The pager is a SIBLING above the list, never inside it:
            `.archive__list` is `overflow: hidden` and the e2e specs assert the
            standings panel is not clipped (KTD6). It is also confined to this
            arm — beside the skeleton it would shift the layout when results
            land, and beside the error panel it would state a played count of
            zero that the failed load cannot support.

            Non-keyed `Show`, deliberately: while a month is on show the nav and
            its heading are the SAME elements from step to step, which is what
            lets the live region announce a change and what gives `stepTo` a
            heading that still exists after the control it replaced is gone. */}
        <Show when={page().current}>
          {(current) => (
            <nav
              class="archive__pager"
              aria-label="Archive months"
              ref={(el) => (pagerEl = el)}
            >
              <Show when={page().older}>
                {(older) => (
                  <button
                    type="button"
                    class="archive__step archive__step--older"
                    aria-label={`Older month: ${monthLabel(older().key)}`}
                    onClick={() => stepTo(1)}
                  >
                    <span aria-hidden="true">&lsaquo;</span>
                  </button>
                )}
              </Show>
              {/* The live region wraps the month and its count together, so a
                  step announces "August 2026, 3 of 31 played" in one polite
                  utterance rather than two. */}
              <div class="archive__pager-label" aria-live="polite">
                <h3
                  class="archive__pager-month"
                  data-testid="archive-month"
                  /* R14's landing place. Not focusable by Tab — it is only ever
                     focused programmatically, when the control that was
                     activated is removed. */
                  tabindex="-1"
                  ref={(el) => (headingEl = el)}
                >
                  {monthLabel(current().key)}
                </h3>
                <p class="archive__pager-count" data-testid="archive-month-played">
                  {current().playedCount} of {current().dates.length} played
                </p>
              </div>
              <Show when={page().newer}>
                {(newer) => (
                  <button
                    type="button"
                    class="archive__step archive__step--newer"
                    aria-label={`Newer month: ${monthLabel(newer().key)}`}
                    onClick={() => stepTo(-1)}
                  >
                    <span aria-hidden="true">&rsaquo;</span>
                  </button>
                )}
              </Show>
            </nav>
          )}
        </Show>
        <ul data-testid="archive-list" class="archive__list">
          {/* One month's dates, filtered from the full list rather than fetched
              per month. Rows themselves are untouched: a step unmounts them, so
              an open standings panel closes and its board is discarded — an
              accepted cost, pinned by a test so it stays a decision. */}
          <For each={page().current?.dates ?? []}>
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
        {/* Carries the month this date belongs to, so returning lands on the
            page the player opened it from (R7). The list reads the month off
            the route, so this link alone is the whole mechanism. */}
        <a href={`#/archive/${monthKey(props.date)}`}>&larr; Back to archive</a>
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
