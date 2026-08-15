/* Theme registry (U1/U2): the single source of truth for visual themes.
 * Owns theme entries, the reactive active theme, localStorage persistence,
 * and root-attribute application (KTD1/KTD2/KTD4). PH is the built-in
 * default: its sprites are the existing 16 /tiles/*.png files, and while PH
 * is active NO data-theme attribute is set, so the default (unscoped) CSS in
 * tiles.css/board.css applies untouched. Non-default themes layer scoped
 * `[data-theme='<id>'] …` override blocks on top.
 * Dependency direction is one-way: themes.ts → tiles.ts, never the reverse. */
import { createSignal } from 'solid-js';
import { preloadTileArt, TILE_SPRITE_URLS } from './tiles';

/** The 16 named sprite slots every theme must fill (completeness guard, R2). */
export const SPRITE_SLOTS = [
  'mowed1',
  'mowed2',
  'mowed3',
  'mowed4',
  'grass1',
  'tallgrass1',
  'rock1',
  'rock2',
  'mowrioU',
  'mowrioD',
  'mowrioL',
  'mowrioR',
  'fenceLeft',
  'fenceRight',
  'fenceTop',
  'fenceBottom',
] as const;
export type SpriteSlot = (typeof SPRITE_SLOTS)[number];

/** A registered visual theme. `thumbnail` is a sprite URL (a Mowrio facing
 * left/right/down) for the switcher button; `css` is an optional scoped style
 * block the theme contributes (injected into document.head at registration). */
export interface Theme {
  id: string;
  name: string;
  thumbnail: string;
  sprites: Record<SpriteSlot, string>;
  css?: string;
}

/** localStorage key for the persisted theme id (KTD4). */
export const THEME_STORAGE_KEY = 'mowkoban:theme';

const DEFAULT_THEME_ID = 'ph';

/** PH's sprite record: the same 16 URLs as TILE_SPRITE_URLS, by slot name. */
const PH_SPRITES: Record<SpriteSlot, string> = {
  mowed1: '/tiles/mowed1.png',
  mowed2: '/tiles/mowed2.png',
  mowed3: '/tiles/mowed3.png',
  mowed4: '/tiles/mowed4.png',
  grass1: '/tiles/grass1.png',
  tallgrass1: '/tiles/tallgrass1.png',
  rock1: '/tiles/rock1.png',
  rock2: '/tiles/rock2.png',
  mowrioU: '/tiles/mowrio-u.png',
  mowrioD: '/tiles/mowrio-d.png',
  mowrioL: '/tiles/mowrio-l.png',
  mowrioR: '/tiles/mowrio-r.png',
  fenceLeft: '/tiles/fence-left.png',
  fenceRight: '/tiles/fence-right.png',
  fenceTop: '/tiles/fence-top.png',
  fenceBottom: '/tiles/fence-bottom.png',
};

// Registry state: insertion-ordered map plus a signal mirroring it so the
// switcher (a later unit) re-renders when themes register.
const registry = new Map<string, Theme>();
const [themes, setThemes] = createSignal<Theme[]>([]);
const [activeId, setActiveId] = createSignal<string>(DEFAULT_THEME_ID);

/** Reactive accessor for the active theme id (default 'ph'). */
export const activeThemeId = activeId;

/** Reactive list of registered themes, in registration order. */
export const themeList = themes;

/** Idempotently inject a theme's contributed css as a head <style> tag. */
function injectThemeCss(theme: Theme): void {
  if (!theme.css || typeof document === 'undefined') return;
  if (document.head.querySelector(`style[data-theme-css='${theme.id}']`)) return;
  const style = document.createElement('style');
  style.setAttribute('data-theme-css', theme.id);
  style.textContent = theme.css;
  document.head.appendChild(style);
}

/**
 * Register a theme. Throws if the id is already taken or any of the 16
 * sprite slots is missing/empty (R2 dev-time completeness guard).
 */
export function registerTheme(theme: Theme): void {
  if (registry.has(theme.id)) {
    throw new Error(`Theme id already registered: ${theme.id}`);
  }
  for (const slot of SPRITE_SLOTS) {
    if (!theme.sprites[slot]) {
      throw new Error(`Theme '${theme.id}' is missing sprite slot: ${slot}`);
    }
  }
  registry.set(theme.id, theme);
  setThemes([...registry.values()]);
  injectThemeCss(theme);
}

/** Reflect the active id on the document root: `data-theme` is REMOVED for
 * PH so the default unscoped CSS applies (KTD1). */
function applyRootAttribute(id: string): void {
  if (typeof document === 'undefined') return;
  if (id === DEFAULT_THEME_ID) {
    document.documentElement.removeAttribute('data-theme');
  } else {
    document.documentElement.setAttribute('data-theme', id);
  }
}

/**
 * Activate a registered theme: updates the signal, sets/removes the root
 * `data-theme` attribute, and persists the id. No-op for unknown or
 * already-active ids.
 */
export function setTheme(id: string): void {
  if (!registry.has(id) || id === activeId()) return;
  setActiveId(id);
  applyRootAttribute(id);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, id);
  } catch {
    /* storage unavailable: the theme still applies in memory */
  }
}

/**
 * Boot-time apply (main.tsx, before first render so there is no wrong-theme
 * flash): activates the persisted theme if it names a registered one,
 * otherwise silently stays on PH (AE4). Does not re-persist.
 */
export function applyStoredTheme(): void {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    return;
  }
  if (typeof stored !== 'string' || !registry.has(stored) || stored === activeId()) return;
  setActiveId(stored);
  applyRootAttribute(stored);
}

/** Deduplicated union of every registered theme's sprite URLs (KTD2). */
export function allThemeSpriteUrls(): string[] {
  const union = new Set<string>();
  for (const theme of registry.values()) {
    for (const slot of SPRITE_SLOTS) {
      union.add(theme.sprites[slot]);
    }
  }
  return [...union];
}

/** Every registered theme's contributed css block (manifest-test scrape). */
export function themeCssBlocks(): string[] {
  return [...registry.values()].flatMap((t) => (t.css ? [t.css] : []));
}

/** Warm EVERY registered theme's sprites (Ready screen, U2): switching
 * themes mid-attempt then needs zero new fetches. Fire-and-forget. */
export function preloadAllThemeArt(): void {
  preloadTileArt(allThemeSpriteUrls());
}

/** TEST ONLY: reset the module-global registry to just PH and clear the
 * active theme, root attribute, and injected theme styles. */
export function resetThemesForTest(): void {
  registry.clear();
  if (typeof document !== 'undefined') {
    for (const style of document.head.querySelectorAll('style[data-theme-css]')) {
      style.remove();
    }
    document.documentElement.removeAttribute('data-theme');
  }
  setThemes([]);
  setActiveId(DEFAULT_THEME_ID);
  registerBuiltInPh();
}

/** Register the built-in PH default (runs at module init). */
function registerBuiltInPh(): void {
  registerTheme({
    id: DEFAULT_THEME_ID,
    name: 'PH',
    thumbnail: PH_SPRITES.mowrioD,
    sprites: PH_SPRITES,
  });
}

// Sanity pin: PH's slot record must stay in lockstep with TILE_SPRITE_URLS.
if (Object.values(PH_SPRITES).length !== TILE_SPRITE_URLS.length) {
  throw new Error('PH sprite record out of sync with TILE_SPRITE_URLS');
}

registerBuiltInPh();
