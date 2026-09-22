/* App shell (U7): top bar, routed main region, collapsed ad slot.
 *
 * Mounting points for later units:
 *   - U8/U9 replace the Today placeholder by passing `views={{ today: TodayView }}`
 *     to <App/> (or by editing DEFAULT_VIEWS). Each view is a plain Solid
 *     component rendered inside <main class="content">.
 *   - The `.actions` class (src/layout/shell.css) is the thumb-reachable
 *     primary-action row a view should use for its main buttons.
 *   - The top bar date slot is `[data-slot="date"]`; U9 fills it with the
 *     puzzle date.
 */
import { Component, Show, For, createSignal, createEffect, onMount, onCleanup } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { adsEnabled } from './config';
import { isBetaNow, localCalendarDate } from './attempt/date';
import { useNowTick } from './attempt/NextPuzzle';
import { resolveTheme } from './styles/season';
import { confirmEarnedFromServer } from './styles/unlock';
import { listableSeasons } from './styles/themes';
import { fetchResults } from './archive/api';
import { useCurrentView, viewHref, ViewName } from './router';
import { AccountView } from './account/AccountView';
import { AboutView } from './about/AboutView';
import { PrivacyView } from './legal/PrivacyView';
import { ArchiveView } from './archive/ArchiveView';
import { LeaderboardView } from './leaderboard/LeaderboardView';
import { TodayView } from './attempt/TodayView';
import { StatsView } from './stats/StatsView';
import { ThemeSwitcher } from './layout/ThemeSwitcher';
import { TutorialView } from './tutorial/TutorialView';
import './layout/shell.css';
import './styles/tiles.css';

/* `tutorial` is deliberately absent here: it is reached from How to Play on
 * the Ready screen, not from the top bar — it is a first-run aid, not a
 * standing destination. */
const NAV_ITEMS: { name: ViewName; label: string }[] = [
  { name: 'stats', label: 'Stats' },
  { name: 'archive', label: 'Archive' },
  { name: 'leaderboard', label: 'Leaderboard' },
  { name: 'account', label: 'Account' },
  { name: 'about', label: 'About' },
];

/** The name -> component map the shell mounts. Exported so the hidden-optimal
 * view sweep reads components from the same registry rather than keeping its
 * own hand-written copy, which would drift the moment two names share one
 * component. */
export const DEFAULT_VIEWS: Record<ViewName, Component> = {
  today: TodayView,
  stats: StatsView,
  archive: ArchiveView,
  leaderboard: LeaderboardView,
  // Same component behind the alias, so `#/friends` and
  // `#/friends/invite/<token>` keep resolving forever (router.ts KTD1).
  friends: LeaderboardView,
  account: AccountView,
  about: AboutView,
  privacy: PrivacyView,
  tutorial: TutorialView,
};

/** Open Beta topbar badge (U4/KTD4): ambient, CLIENT-derived from the local
 * date (recorded-outcome messaging instead renders only from the server's
 * `beta` wire field). Rendered as its own element BESIDE the mode slot —
 * never inside it, because Replay writes that slot imperatively and clears
 * it on cleanup (AE5: badge and "Replay — not scored" must coexist). */
export const BetaBadge: Component<{
  /** Overrides the client date; defaults to `localCalendarDate()`. Tests pass
   * this explicitly so both sides of the boundary are deterministic. */
  today?: string | undefined;
}> = (props) => {
  // Live client date so a tab left open across the beta's final midnight drops
  // the badge without a reload (R9/AE4). Deliberately the VIEWER's calendar
  // date, not the current puzzle: the badge is a statement about the reader's
  // own date, and the two diverge every evening west of Central.
  const [date, setDate] = createSignal(localCalendarDate());
  const recheck = () => setDate(localCalendarDate());

  onMount(() => {
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('focus', recheck);
  });
  onCleanup(() => {
    document.removeEventListener('visibilitychange', recheck);
    window.removeEventListener('focus', recheck);
  });

  return (
    <Show when={isBetaNow(props.today ?? date())}>
      <a class="topbar__beta" href="#/about">
        Open Beta
      </a>
    </Show>
  );
};

/** R23: renders nothing at all (zero height) unless ads are enabled. */
const AdSlot: Component = () => (
  <Show when={adsEnabled}>
    <aside class="ad-slot" data-region="ad-slot" aria-hidden="true" />
  </Show>
);

export const App: Component<{
  views?: Partial<Record<ViewName, Component>>;
  /** Client date override for the beta badge (tests); defaults to today. */
  today?: string;
}> = (props) => {
  const view = useCurrentView();
  const views = { ...DEFAULT_VIEWS, ...props.views };

  /* The ONE clock subscription for seasonal resolution (U4).
   *
   * It lives here rather than in season.ts because `useNowTick` arms its interval
   * in onMount and is a per-caller factory: called from module scope it returns a
   * signal that never advances, so an open session would never repaint. And it
   * cannot live on an attempt screen — its existing callers are all attempt
   * surfaces, so a player sitting on Archive or Leaderboard at midnight would
   * have no subscriber at all.
   *
   * Boot resolution already happened in main.tsx before first render; this is
   * what carries a session ACROSS a boundary. */
  const nowMs = useNowTick();
  createEffect(() => resolveTheme(nowMs()));

  /* Confirm the unlock against the player's account once per session (R26).
   *
   * This is what carries an earned theme to a second device. It is deliberately a
   * boot read rather than a hook into the Archive's existing fetch, which the plan
   * preferred: the Archive only fetches if the player opens the Archive, so a
   * signed-in player on a new phone who never goes there would never be offered a
   * theme they had earned. The cost is bounded at both ends — `listableSeasons` is
   * empty until a theme's first-listed date, and `confirmEarnedFromServer` skips
   * the request entirely once every season it is asked about is already earned, so
   * an earned theme costs no request ever again. */
  onMount(() => {
    void confirmEarnedFromServer(listableSeasons(), fetchResults);
  });

  return (
    <div class="shell">
      <header class="topbar">
        <h1 class="topbar__title">
          <a href={viewHref('today')} style={{ color: 'inherit', 'text-decoration': 'none' }}>
            Mowkoban
          </a>
        </h1>
        <span class="topbar__date" data-slot="date" />
        {/* Mode badge (e.g. "Replay (not scored)"); views fill it like the
            date slot. Empty = hidden, so it costs no space normally. */}
        <span class="topbar__mode" data-slot="mode" />
        <BetaBadge today={props.today} />
        <ThemeSwitcher nowMs={nowMs()} />
        <nav class="topbar__nav" aria-label="Main">
          <For each={NAV_ITEMS}>{(item) => <a href={viewHref(item.name)}>{item.label}</a>}</For>
        </nav>
      </header>
      <main class="content">
        <Dynamic component={views[view()]} />
      </main>
      <AdSlot />
      <footer class="shell__footer">
        <a href={viewHref('privacy')}>Privacy</a>
      </footer>
    </div>
  );
};
