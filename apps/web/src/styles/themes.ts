/* Theme registry (U1/U2): the single source of truth for visual themes.
 * Owns theme entries, the reactive active theme, localStorage persistence,
 * and root-attribute application (KTD1/KTD2/KTD4). PH is the built-in
 * default: its sprites are the existing 16 /tiles/*.png files, and while PH
 * is active NO data-theme attribute is set, so the default (unscoped) CSS in
 * tiles.css/board.css applies untouched. Non-default themes layer scoped
 * `[data-theme='<id>'] …` override blocks on top.
 * Dependency direction is one-way: themes.ts → tiles.ts, never the reverse. */
import { createSignal } from 'solid-js';
/* From the contract package rather than `attempt/date`: the puzzle date is a
 * shared rule, and reaching into a feature folder from `styles/` would invert
 * the dependency direction this file's header sets out. */
import { currentPuzzleDate as puzzleDateAt } from '@mowkoban/api-contract';
import {
  preloadTileArt,
  tileVariantClass,
  TILE_SPRITE_URLS,
  TILE_STATES,
  type TileState,
} from './tiles';

/** The variant-bearing tile states (R11, R12, KTD6). Each theme declares how
 * many drawings it provides for each of these, and the board only ever asks
 * for one inside that range. Taken from TILE_STATES rather than re-listed, so
 * a state added to the engine's tile vocabulary cannot end up undeclarable. */
export const VARIANT_STATES = TILE_STATES;

/** The position-semantic slots (R12, R14): four player facings and four fence
 * pieces. Each carries exactly one meaning — there is no second drawing of
 * "the fence hugging the left edge" — so every theme must supply all eight and
 * registration refuses a theme that is short one. This is the asymmetry KTD6
 * turns on: three mowed drawings instead of four is a theme's own choice,
 * while a missing fence piece has no fallback and is a hard blocker. */
export const POSITION_SLOTS = [
  'mowrioU',
  'mowrioD',
  'mowrioL',
  'mowrioR',
  'fenceLeft',
  'fenceRight',
  'fenceTop',
  'fenceBottom',
] as const;
export type PositionSlot = (typeof POSITION_SLOTS)[number];

/** A variant-bearing slot name: the state plus a 1-based index (`mowed3`). */
export type VariantSlot = `${TileState}${number}`;

/** Any slot name a theme's sprite record may carry. */
export type SpriteKey = PositionSlot | VariantSlot;

/**
 * A theme's sprite URLs by slot.
 *
 * The eight position-semantic slots are required at compile time. Variant
 * slots are open-ended — their count is the theme's own declaration — so the
 * type cannot express "exactly `variants[state]` of them", and `registerTheme`
 * is what proves a declared count is backed by art.
 *
 * Build a URL the way `TILE_SPRITE_URLS` does — prefixed with
 * `import.meta.env.BASE_URL`, never written root-absolute. `themeSpriteCss`
 * emits whatever string it is given verbatim, and Vite rewrites `url()` inside
 * a stylesheet to the build's base but not a string built in JS. A hardcoded
 * `/tiles/…` therefore works on the live build and silently points at the LIVE
 * origin under the bench's non-root base, which is the trap
 * `apps/web/src/styles/tiles.ts` already records.
 */
export type ThemeSprites = Record<PositionSlot, string> & {
  [slot: VariantSlot]: string | undefined;
};

/** The default theme's 16 slots, ordered 1:1 with `TILE_SPRITE_URLS` so the
 * two cannot drift. This is PH's slot list, NOT a set every theme must match —
 * that assumption is the one U1 removed. */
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
  /** How many drawings this theme provides per variant-bearing state (R11). */
  variants: Record<TileState, number>;
  sprites: ThemeSprites;
  css?: string;
}

/** localStorage key for the persisted choice (KTD4). */
export const THEME_STORAGE_KEY = 'mowkoban:theme';

const DEFAULT_THEME_ID = 'ph';

/**
 * A player's own theme choice, and the puzzle day they made it on (KTD7).
 *
 * The day is what lets an activation day's override be suppressed by a choice
 * made *that day* while leaving an older choice alone. `day` is null for a
 * choice migrated from the bare id every stored value carried before U5 — the
 * correct reading, since such a choice was definitely not made today.
 */
export interface StoredChoice {
  id: string;
  day: string | null;
}

/** `YYYY-MM-DD`, checked on the way OUT of storage. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** PH's variant counts: the numbers that used to be a module-level global
 * every board read, now the default theme's own declaration. */
export const PH_VARIANTS: Record<TileState, number> = {
  rock: 2,
  mowed: 4,
  grass: 1,
  tallgrass: 1,
};

/** PH's sprite record, derived from the manifest: SPRITE_SLOTS is ordered 1:1
 * with TILE_SPRITE_URLS, so the two cannot drift. Should the ordering ever
 * break, the `?? ''` leaves an empty slot and registerTheme's completeness
 * guard throws loudly at module init. */
export const PH_SPRITES = Object.fromEntries(
  SPRITE_SLOTS.map((slot, i) => [slot, TILE_SPRITE_URLS[i] ?? '']),
) as ThemeSprites;

/** The built-in PH default. A named value rather than an inline argument so
 * `activeTheme`'s last-resort fallback has something to return even before a
 * registration has run. */
const PH_THEME: Theme = {
  id: DEFAULT_THEME_ID,
  name: 'PH',
  thumbnail: PH_SPRITES.mowrioD,
  variants: PH_VARIANTS,
  sprites: PH_SPRITES,
};

// Registry state: insertion-ordered map plus a signal mirroring it so the
// switcher (a later unit) re-renders when themes register.
const registry = new Map<string, Theme>();
const [themes, setThemes] = createSignal<Theme[]>([]);
const [activeId, setActiveId] = createSignal<string>(DEFAULT_THEME_ID);
/* The player's own choice, kept SEPARATE from what is painted (KTD3/KTD8).
 * Under a seasonal override the two differ: the calendar paints one theme while
 * the player's choice still names another, and collapsing them is what would
 * either swallow a deliberate tap or overwrite a preference nobody changed. */
const [chosen, setChosen] = createSignal<StoredChoice | null>(null);

/** Reactive accessor for the active theme id (default 'ph'). */
export const activeThemeId = activeId;

/** Reactive list of registered themes, in registration order. */
export const themeList = themes;

/**
 * Each variant-bearing drawing a theme declares — the one place a variant
 * COUNT becomes concrete slot names. The registration guard, the preload union
 * and the generated CSS block all iterate this, so they cannot disagree about
 * what art a theme claims to have.
 *
 * Ascending per state, and that is load-bearing for the CSS in
 * `themeSpriteCss`: a tile carries the bare state class and its variant class
 * at once, and the two generated rules have identical specificity, so the
 * cascade falls through to source order. Emit variant 1 last and it wins —
 * every multi-variant tile under every theme silently paints variant 1, while
 * each rule read on its own still looks correct. `themes.test.tsx` pins the
 * order for exactly that reason.
 */
function declaredVariants(
  theme: Theme,
): { state: TileState; variant: number; slot: VariantSlot }[] {
  const declared: { state: TileState; variant: number; slot: VariantSlot }[] = [];
  for (const state of VARIANT_STATES) {
    for (let variant = 1; variant <= theme.variants[state]; variant += 1) {
      declared.push({ state, variant, slot: `${state}${variant}` });
    }
  }
  return declared;
}

/** Every slot a theme actually carries: its declared variant slots, then the
 * eight mandatory position-semantic ones. */
export function themeSlots(theme: Theme): SpriteKey[] {
  return [...declaredVariants(theme).map((d) => d.slot), ...POSITION_SLOTS];
}

/** Reactive accessor for the active theme entry. Falls back to the default
 * when the active id names nothing registered — which `setTheme` and
 * `applyStoredTheme` both already prevent — so a render can never throw over
 * a theme lookup. */
export function activeTheme(): Theme {
  const id = activeId();
  const list = themes();
  return list.find((t) => t.id === id) ?? list.find((t) => t.id === DEFAULT_THEME_ID) ?? PH_THEME;
}

/**
 * How many drawings the ACTIVE theme provides for a variant-bearing state.
 *
 * Read live, at lookup time. The per-cell rolls are stored as raw fractions
 * and multiplied by this, so switching to a theme with a different count
 * re-resolves every cell and the lawn visibly reshuffles. That is deliberate,
 * and it is the mechanism KTD4 exists for: a calendar-driven switch is held
 * until a scored run ends precisely because the repaint is visible, while a
 * switch the player asks for is never held.
 */
export function activeVariantCount(state: TileState): number {
  return activeTheme().variants[state];
}

/**
 * The board class each position-semantic slot paints through (U2).
 *
 * This map, plus `tileVariantClass` for the variant-bearing states, is the
 * whole theme contract: the set of global class names the board paints with IS
 * what a theme can restyle, and a surface painting with a name outside it is
 * silently unthemed. That is the governing doctrine in
 * `docs/solutions/design-patterns/theme-pass-through-reuse-class-names-for-new-surfaces.md`,
 * and the reason `themes.test.tsx` scrapes the stylesheets for sprite-painting
 * classes rather than trusting this map to be complete.
 */
const POSITION_SELECTORS: Record<PositionSlot, string> = {
  mowrioU: '.board__player--u',
  mowrioD: '.board__player--d',
  mowrioL: '.board__player--l',
  mowrioR: '.board__player--r',
  fenceLeft: '.board__fence--left',
  fenceRight: '.board__fence--right',
  fenceTop: '.board__fence--top',
  fenceBottom: '.board__fence--bottom',
};

/**
 * A theme's scoped sprite overrides, generated from its own sprite record.
 *
 * A theme author supplies art, not CSS. The default theme gets nothing: PH *is*
 * the bare unscoped rules in tiles.css/board.css, and no `data-theme` attribute
 * is set while it is active (KTD1), so a `[data-theme='ph']` block would be
 * dead weight.
 *
 * A theme declaring fewer variants than the default overrides fewer classes,
 * and U1 guarantees the board never resolves a variant the active theme did not
 * declare — so `.tile--mowed-4` under a three-mowed theme is unreachable.
 *
 * Note what would happen if it *were* reached, because it is not what you might
 * expect and it decides what a U1 regression looks like. The tile would carry
 * `tile--mowed tile--mowed-4`; the unscoped default `.tile--mowed-4` is (0,1,0)
 * while this theme's own `[data-theme='id'] .tile--mowed` is (0,2,0), so the
 * theme's *variant 1* wins. A regression therefore shows up as one drawing
 * repeating across the lawn, never as the default theme's art leaking through.
 */
export function themeSpriteCss(theme: Theme): string {
  if (theme.id === DEFAULT_THEME_ID) return '';
  const scope = `[data-theme='${theme.id}']`;
  const rules: string[] = [];
  const paint = (selector: string, url: string | undefined): void => {
    if (url) rules.push(`${scope} ${selector} {\n  background-image: url('${url}');\n}`);
  };
  // Source order carries the cascade here — see `declaredVariants`.
  for (const { state, variant, slot } of declaredVariants(theme)) {
    paint(`.${tileVariantClass(state, variant)}`, theme.sprites[slot]);
  }
  for (const slot of POSITION_SLOTS) {
    paint(POSITION_SELECTORS[slot], theme.sprites[slot]);
  }
  return rules.join('\n\n');
}

/** Everything a theme contributes to the document: its generated sprite
 * overrides, then any block it wrote itself (tints, filters). Order matters —
 * a theme's own block comes last so it can override its own generated art. */
function themeStyleBlock(theme: Theme): string {
  return [themeSpriteCss(theme), theme.css ?? ''].filter(Boolean).join('\n\n');
}

/** Idempotently inject a theme's style block as a head <style> tag. */
function injectThemeCss(theme: Theme): void {
  const css = themeStyleBlock(theme);
  if (!css || typeof document === 'undefined') return;
  if (document.head.querySelector(`style[data-theme-css='${theme.id}']`)) return;
  const style = document.createElement('style');
  style.setAttribute('data-theme-css', theme.id);
  style.textContent = css;
  document.head.appendChild(style);
}

/**
 * Register a theme. Throws, naming the offender, if the id is already taken,
 * a position-semantic slot is missing (R14), a declared variant count is not a
 * positive integer, or a declared count is not backed by art (R11/R13).
 *
 * Position slots are checked first and by name: a theme missing one cannot
 * render that element at all, and the message is the only thing standing
 * between an unexported sprite and a silently blank fence.
 */
export function registerTheme(theme: Theme): void {
  if (registry.has(theme.id)) {
    throw new Error(`Theme id already registered: ${theme.id}`);
  }
  for (const slot of POSITION_SLOTS) {
    if (!theme.sprites[slot]) {
      throw new Error(`Theme '${theme.id}' is missing sprite slot: ${slot}`);
    }
  }
  if (typeof theme.variants !== 'object' || theme.variants === null) {
    throw new Error(`Theme '${theme.id}' declares no variant counts`);
  }
  for (const state of VARIANT_STATES) {
    const count = theme.variants[state];
    if (!Number.isInteger(count) || count < 1) {
      throw new Error(
        `Theme '${theme.id}' declares an invalid variant count for ${state}: ${String(count)}`,
      );
    }
  }
  for (const { slot } of declaredVariants(theme)) {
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
export function setTheme(id: string, nowMs: number = Date.now()): void {
  if (!registry.has(id)) return;
  const day = puzzleDateAt(nowMs);
  const current = chosen();
  // Compare against the CHOSEN theme, not the painted one (KTD8). While the two
  // were always the same, an early return on the painted id was harmless noise
  // suppression; under the seasonal override they differ, and returning here
  // would silently swallow a player deliberately keeping the theme the calendar
  // put on their screen.
  if (current !== null && current.id === id && current.day === day) return;
  setChosen({ id, day });
  if (id !== activeId()) {
    setActiveId(id);
    applyRootAttribute(id);
  }
  try {
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ id, day }));
  } catch {
    /* storage unavailable: the choice still holds for this session */
  }
}

/**
 * Paint a theme WITHOUT recording a choice — the calendar's path.
 *
 * The override is computed, never written (KTD3), so nothing here touches the
 * stored choice or storage at all. That is what makes 1 November correct with
 * nothing to restore, and what leaves a player's own selection intact
 * underneath a seasonal takeover.
 */
export function paintTheme(id: string): void {
  if (!registry.has(id) || id === activeId()) return;
  setActiveId(id);
  applyRootAttribute(id);
}

/** Reactive: this player's own stored choice, or null if they never made one. */
export function chosenTheme(): StoredChoice | null {
  return chosen();
}

/**
 * Was the stored choice made on the puzzle date currently being served?
 *
 * Stamped and compared against the PUZZLE date, never the device's calendar
 * date (KTD7). West of Central those differ every evening, so a choice stamped
 * from the device clock would read as "not today" on the very reload it was
 * meant to survive — silently, and only for some players.
 */
export function isChoiceFromToday(nowMs: number = Date.now()): boolean {
  const current = chosen();
  return current !== null && current.day !== null && current.day === puzzleDateAt(nowMs);
}

/**
 * Boot-time apply (main.tsx, before first render so there is no wrong-theme
 * flash): activates the persisted theme if it names a registered one,
 * otherwise silently stays on PH (AE4). Does not re-persist.
 */
export function applyStoredTheme(): void {
  const choice = readStoredChoice();
  if (choice === null) return;
  // Recorded even when the theme it names is gone: it is the player's intent,
  // and resolution (U4) is what asks whether the theme is still registered. A
  // choice silently dropped here would come back as "no choice at all", which
  // reads the same as never having picked one.
  setChosen(choice);
  if (!registry.has(choice.id) || choice.id === activeId()) return;
  setActiveId(choice.id);
  applyRootAttribute(choice.id);
}

/**
 * The stored choice, or null for anything unrecognisable.
 *
 * A value that will not parse is read as a BARE ID rather than discarded: that
 * is exactly the shape every value written before U5 carries, and treating it as
 * a choice made on an unknown day both activates it and leaves it unable to
 * suppress an override. A genuinely corrupt value takes the same path and then
 * fails the registry check, which is the existing silent fallback.
 */
function readStoredChoice(): StoredChoice | null {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    return null;
  }
  if (typeof raw !== 'string' || raw === '') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { id: raw, day: null };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const { id, day } = parsed as { id?: unknown; day?: unknown };
  if (typeof id !== 'string' || id === '') return null;
  // A malformed or future day is kept as null rather than rejected: the choice
  // itself is still the player's, it simply cannot count as made today. A future
  // day needs no special case — it is not equal to the current puzzle date.
  return { id, day: typeof day === 'string' && ISO_DATE.test(day) ? day : null };
}

/** Deduplicated union of every registered theme's sprite URLs (KTD2). */
export function allThemeSpriteUrls(): string[] {
  const union = new Set<string>();
  for (const theme of registry.values()) {
    for (const slot of themeSlots(theme)) {
      const url = theme.sprites[slot];
      if (url) union.add(url);
    }
  }
  return [...union];
}

/** Every registered theme's full style block — generated sprite overrides
 * included (manifest-test scrape).
 *
 * What the generated half does NOT buy: `tiles.test.tsx`'s union-completeness
 * check scrapes these blocks for `url('/tiles/…')` and requires each in the
 * preload union, but both sides now iterate `declaredVariants` over the same
 * `theme.sprites`, so for the generated half that check is true by
 * construction. It earns its keep on the parts that are still authored by
 * hand — `tiles.css`, `board.css`, and a theme's own `css` block. */
export function themeCssBlocks(): string[] {
  return [...registry.values()].flatMap((t) => {
    const css = themeStyleBlock(t);
    return css ? [css] : [];
  });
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
  setChosen(null);
  registerBuiltInPh();
}

/** Register the built-in PH default (runs at module init). */
function registerBuiltInPh(): void {
  registerTheme(PH_THEME);
}

registerBuiltInPh();
