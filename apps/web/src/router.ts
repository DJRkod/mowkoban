/* Tiny hash-based view switcher — deliberately not a router dependency.
 * Routes are `#/name`; the empty hash (or any unknown hash) is the Today view.
 *
 * U14 extension: a route may carry one extra path segment as a parameter —
 * `#/archive/2026-08-13` is the archive view with param '2026-08-13'. The view
 * name is still the first segment, so existing `#/name` routes and the
 * unknown-hash fallback behave exactly as before; the param is opaque here and
 * validated by the consuming view. */
import { createSignal, onCleanup } from 'solid-js';

export const VIEW_NAMES = [
  'today',
  'stats',
  'archive',
  'friends',
  'account',
  'about',
  'privacy',
  'tutorial',
] as const;
export type ViewName = (typeof VIEW_NAMES)[number];

export interface Route {
  view: ViewName;
  /** Remaining path after the view segment (e.g. an archive date), if any. */
  param?: string;
}

function parseHash(hash: string): Route {
  const path = hash.replace(/^#\/?/, '');
  const slash = path.indexOf('/');
  const head = slash < 0 ? path : path.slice(0, slash);
  if (!(VIEW_NAMES as readonly string[]).includes(head)) return { view: 'today' };
  const param = slash < 0 ? '' : path.slice(slash + 1);
  return { view: head as ViewName, ...(param ? { param } : {}) };
}

/** Reactive current route (view + optional param), driven by location.hash. */
export function useCurrentRoute(): () => Route {
  const [route, setRoute] = createSignal<Route>(parseHash(window.location.hash));
  const onHashChange = () => setRoute(parseHash(window.location.hash));
  window.addEventListener('hashchange', onHashChange);
  onCleanup(() => window.removeEventListener('hashchange', onHashChange));
  return route;
}

/** Reactive current view, driven by location.hash. Call inside a component. */
export function useCurrentView(): () => ViewName {
  const route = useCurrentRoute();
  return () => route().view;
}

/** Href for a nav link to a view. */
export function viewHref(name: ViewName): string {
  return name === 'today' ? '#/' : `#/${name}`;
}
