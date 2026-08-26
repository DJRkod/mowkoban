/* U14: the archive — every past day playable forever, clearly unofficial.
 *
 * List mode (`#/archive`): past dates descending from yesterday (the current
 * date never appears; see dates.ts for the range rule). Played rows show the
 * result deviation (+N) with a subtle late tag where the server marked the
 * result late; unplayed rows show a play affordance. The list always renders
 * one of three honest states: skeleton rows while loading, an error + retry
 * on failure, or the rows — never a blank view.
 *
 * Day mode (`#/archive/YYYY-MM-DD`): mounts the SAME AttemptFlow as today
 * (behind its own Ready screen; an existing result short-circuits straight to
 * the recap). Submissions carry the archived date, so the server labels them
 * late (R17) — the banner sets the expectation up front. Back navigation is
 * plain hash navigation to `#/archive`.
 */
import { Component, For, Match, Show, Switch, createSignal, onMount } from 'solid-js';
import { isBetaDate } from '@mowkoban/api-contract';
import type { ResultListEntry } from '@mowkoban/api-contract';
import { AttemptFlow } from '../attempt/AttemptFlow';
import { currentPuzzleDate } from '../attempt/date';
import { useCurrentRoute } from '../router';
import { fetchResults } from './api';
import { archiveDates, ISO_DATE } from './dates';
import './archive.css';

const SKELETON_ROWS = 6;

const ArchiveList: Component = () => {
  const [state, setState] = createSignal<'loading' | 'error' | 'ready'>('loading');
  const [results, setResults] = createSignal<ReadonlyMap<string, ResultListEntry>>(new Map());

  async function load() {
    setState('loading');
    try {
      const entries = await fetchResults();
      setResults(new Map(entries.map((e) => [e.date, e])));
      setState('ready');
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
              return (
                <li class="archive__row" data-date={date}>
                  <a href={`#/archive/${date}`} class="archive__link">
                    <span class="archive__date">{date}</span>
                    <Show
                      when={entry}
                      keyed
                      fallback={<span class="archive__play">Play</span>}
                    >
                      {(r) => (
                        <span class="archive__result">
                          +{r.moves - r.optimalMoves}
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
                </li>
              );
            }}
          </For>
        </ul>
      </Match>
    </Switch>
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
        {(date) => (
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
            <Show when={isBetaDate(date)}>
              <p class="archive__unofficial">
                Open Beta date. Results don't count toward streaks or history.
              </p>
            </Show>
            <AttemptFlow date={date} />
          </>
        )}
      </Show>
    </section>
  );
};
