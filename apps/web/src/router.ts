/* Tiny hash-based view switcher — deliberately not a router dependency.
 * Routes are `#/name`; the empty hash (or any unknown hash) is the Today view. */
import { createSignal, onCleanup } from 'solid-js';

export const VIEW_NAMES = ['today', 'stats', 'archive', 'friends', 'account'] as const;
export type ViewName = (typeof VIEW_NAMES)[number];

function parseHash(hash: string): ViewName {
  const name = hash.replace(/^#\/?/, '');
  return (VIEW_NAMES as readonly string[]).includes(name) ? (name as ViewName) : 'today';
}

/** Reactive current view, driven by location.hash. Call inside a component. */
export function useCurrentView(): () => ViewName {
  const [view, setView] = createSignal<ViewName>(parseHash(window.location.hash));
  const onHashChange = () => setView(parseHash(window.location.hash));
  window.addEventListener('hashchange', onHashChange);
  onCleanup(() => window.removeEventListener('hashchange', onHashChange));
  return view;
}

/** Href for a nav link to a view. */
export function viewHref(name: ViewName): string {
  return name === 'today' ? '#/' : `#/${name}`;
}
