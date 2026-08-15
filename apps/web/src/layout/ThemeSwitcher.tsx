/* ThemeSwitcher (U3): the topbar theme-switching surface (KTD6).
 *
 * One thumbnail button per registered theme, in registration order. Hidden
 * entirely (renders nothing) unless at least two themes are registered or
 * the app runs in dev mode (R4). Clicking a button only calls setTheme —
 * no other state is touched, so a running attempt is unaffected (R8).
 * Real <button> elements give native Enter/Space keyboard activation (R7).
 */
import { Component, Show, For } from 'solid-js';
import { activeThemeId, themeList, setTheme } from '../styles/themes';

export const ThemeSwitcher: Component<{
  /** Overrides the dev-visibility check; defaults to `import.meta.env.DEV`.
   * Tests pass this explicitly so visibility is deterministic. */
  devMode?: boolean;
}> = (props) => {
  const visible = () => themeList().length >= 2 || (props.devMode ?? import.meta.env.DEV);
  return (
    <Show when={visible()}>
      <div class="topbar__themes" role="group" aria-label="Theme">
        <For each={themeList()}>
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
