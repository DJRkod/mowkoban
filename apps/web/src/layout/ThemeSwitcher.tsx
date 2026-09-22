/* ThemeSwitcher (U3): the topbar theme-switching surface (KTD6).
 *
 * One thumbnail button per registered theme, in registration order. Hidden
 * entirely (renders nothing) unless at least two themes are registered or
 * the app runs in dev mode (R4). Clicking a button only calls setTheme —
 * no other state is touched, so a running attempt is unaffected (R8).
 * Real <button> elements give native Enter/Space keyboard activation (R7).
 */
import { Component, Show, For } from 'solid-js';
import { activeThemeId, listedThemes, setTheme } from '../styles/themes';

export const ThemeSwitcher: Component<{
  /** Overrides the dev-visibility check; defaults to `import.meta.env.DEV`.
   * Tests pass this explicitly so visibility is deterministic. */
  devMode?: boolean;
  /** The current instant, from a ticking source. `App` supplies one so the
   * picker appears at the activation instant without a reload; the fallback is a
   * single read, which is correct for a short-lived mount but goes stale exactly
   * at a boundary. */
  nowMs?: number;
}> = (props) => {
  /* LISTED, not registered (U3). A registered theme may be fully present —
   * styles in the document, art precached — and still not be something this
   * player may pick: before its first Halloween, or afterwards if they never
   * finished the puzzle. Counting registered themes here is what would leak an
   * unearned theme into the picker. */
  const listed = () => listedThemes(props.nowMs ?? Date.now());
  const visible = () => listed().length >= 2 || (props.devMode ?? import.meta.env.DEV);
  return (
    <Show when={visible()}>
      <div class="topbar__themes" role="group" aria-label="Theme">
        <For each={listed()}>
          {(theme) => (
            <button
              type="button"
              aria-label={theme.name}
              aria-pressed={activeThemeId() === theme.id}
              title={theme.name}
              onClick={() => setTheme(theme.id)}
            >
              <img src={theme.thumbnail} alt="" />
            </button>
          )}
        </For>
      </div>
    </Show>
  );
};
