/* U13: the personal stats page, registered as the 'stats' view.
 *
 * Fetches GET /api/v1/stats once on mount and renders games played, average
 * over optimal (+N.N), best, streak, and the over-optimal distribution as a
 * CSS-only horizontal bar list. Below one completed game (or when the fetch
 * fails) it shows the play-your-first-puzzle prompt instead of aggregates. */
import { Component, For, Match, Switch, createSignal, onMount } from 'solid-js';
import type { StatsResponse } from '@mowkoban/api-contract';
import { viewHref } from '../router';
import { fetchStats } from './api';
import './stats.css';

const BUCKET_LABELS = ['+0', '+1', '+2', '+3', '+4', '+5+'];

export const StatsView: Component = () => {
  const [stats, setStats] = createSignal<StatsResponse | null>(null);
  const [loaded, setLoaded] = createSignal(false);

  onMount(async () => {
    setStats(await fetchStats());
    setLoaded(true);
  });

  const hasGames = () => (stats()?.gamesPlayed ?? 0) > 0;
  const maxBucket = () => Math.max(1, ...(stats()?.distribution ?? []));

  return (
    <section data-testid="view-stats" class="stats">
      <h2>Stats</h2>
      <Switch>
        <Match when={!loaded()}>
          <p>Loading…</p>
        </Match>
        <Match when={!hasGames()}>
          <p data-testid="stats-empty" class="stats__empty">
            No games yet — <a href={viewHref('today')}>Play your first puzzle</a> to start your
            stats and streak.
          </p>
        </Match>
        <Match when={hasGames()}>
          <dl class="stats__grid">
            <div>
              <dt>Games played</dt>
              <dd data-testid="stats-games">{stats()!.gamesPlayed}</dd>
            </div>
            <div>
              <dt>Average</dt>
              <dd data-testid="stats-average">+{(stats()!.averageOverOptimal ?? 0).toFixed(1)}</dd>
            </div>
            <div>
              <dt>Best</dt>
              <dd data-testid="stats-best">+{stats()!.best ?? 0}</dd>
            </div>
            <div>
              <dt>Streak</dt>
              <dd data-testid="stats-streak">🔥 {stats()!.streak}</dd>
            </div>
          </dl>
          <h3>Moves over optimal</h3>
          <ul class="stats__dist">
            <For each={stats()!.distribution}>
              {(count, i) => (
                <li data-testid="stats-bucket">
                  <span class="stats__label">{BUCKET_LABELS[i()]}</span>
                  <span class="stats__track">
                    <span class="stats__bar" style={{ width: `${(count / maxBucket()) * 100}%` }} />
                  </span>
                  <span class="stats__count">{count}</span>
                </li>
              )}
            </For>
          </ul>
        </Match>
      </Switch>
    </section>
  );
};
