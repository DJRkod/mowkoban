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
import { isSeasonEarned } from './unlock';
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
 * left/right/down) for the switcher button.
 *
 * `css` is an optional scoped style block, injected into document.head at
 * registration. A REAL THEME MUST NOT USE IT. The site's CSP is
 * `style-src 'self'` with no 'unsafe-inline', so an injected <style> element
 * lands in the DOM and is never applied: the theme sets its attribute and
 * paints nothing, silently, in production only. Halloween shipped that way and
 * would have done it on 31 October.
 *
 * Ship a theme's rules as a real stylesheet imported by its module instead --
 * `theme-halloween.css` is the pattern, and Vite rewrites its `url()` values
 * for the build's base, which is the problem that pushed the old design into
 * building URL strings in JS in the first place.
 *
 * The field survives for the development-only inverted theme, which never
 * reaches a production build and runs against a dev server that sends no CSP. */
export interface Theme {
  id: string;
  name: string;
  thumbnail: string;
  /** How many drawings this theme provides per variant-bearing state (R11). */
  variants: Record<TileState, number>;
  sprites: ThemeSprites;
  css?: string;
  /** Seasonal behaviour. Absent for an ordinary theme, which is always listed
   * and never takes over. */
  season?: ThemeSeason;
}

/**
 * When a theme takes over, when it may be offered, and what it does to a
 * player's own choice (KTD12).
 *
 * The two dates are different shapes and cannot be one field. `activation` is a
 * recurring month-day — true every year — while `firstListed` is an absolute
 * puzzle date, true from then on. Collapsing them makes the picker vanish every
 * 1 November and reappear each October, which breaks R8.
 *
 * `policy` exists so a later seasonal theme that should yield to an explicit
 * preference is a value rather than a change to the resolver.
 */
export interface ThemeSeason {
  /** Recurring month-day the theme takes over, `MM-DD`. */
  activation: string;
  /** Absolute puzzle date from which the theme may appear in the picker. */
  firstListed: string;
  /** `override` takes over whatever the player chose; `when-unchosen` applies
   * only to a player who has expressed no preference. */
  policy: 'override' | 'when-unchosen';
}

/** `MM-DD`. */
const MONTH_DAY = /^\d{2}-\d{2}$/;

/** Is this puzzle date one of the theme's activation days? A month-day equality,
 * never a duration — a puzzle day is 23 or 25 hours twice a year (KTD2). */
export function isActivationDate(theme: Theme, puzzleDate: string): boolean {
  if (!theme.season || !ISO_DATE.test(puzzleDate)) return false;
  return puzzleDate.slice(5) === theme.season.activation;
}

/**
 * May this player be offered this theme right now?
 *
 * Two independent sufficient conditions, combined with OR, both gated behind the
 * absolute first-listed threshold:
 *
 *   1. it is one of the theme's activation days — everyone is being painted it,
 *      so everyone must be able to switch back to it (R25); or
 *   2. the player has earned it by finishing its puzzle (R24).
 *
 * Read as AND, this makes the escape hatch one-way on the activation day itself:
 * the theme is painted for everyone, nobody can have finished that day's board
 * yet, so a player who switches away cannot switch back. That is the same
 * failure the first-listed/activation invariant forbids, reached by a different
 * route, and it is why these are `||`.
 */
export function isThemeListed(theme: Theme, nowMs: number = Date.now()): boolean {
  const season = theme.season;
  if (!season) return true;
  /* The admin bench lists every theme the build carries, seasonal or not.
   *
   * Its whole job is to look at something before it is live. A theme that is
   * registered, styled and precached but not yet offered is exactly what an
   * owner needs to open on a phone AHEAD of its date — and `firstListed` would
   * otherwise hide it until the morning it stops needing review. The bench is
   * gated to the owner allowlist and nothing links to it, so this reveals
   * nothing a visitor could reach.
   *
   * `__BENCH__`, never `import.meta.env.DEV`: the bench is a PRODUCTION-mode
   * build, so a DEV gate is eliminated from the one artifact that needs it
   * (`build-modes.ts` records that trap). In the live build this compiles to
   * `if (false)` and drops out, which `e2e/theme-prod.spec.ts` pins from the
   * artifact side — before its date the production topbar still offers no
   * theme control at all.
   *
   * The switcher then reveals itself as a CONSEQUENCE rather than a second
   * change, because `ThemeSwitcher` shows itself once two themes are listed.
   */
  if (__BENCH__) return true;
  const puzzleDate = puzzleDateAt(nowMs);
  if (puzzleDate < season.firstListed) return false;
  return isActivationDate(theme, puzzleDate) || isSeasonEarned(season.activation);
}

/**
 * Month-days of registered seasonal themes whose first-listed date has arrived.
 *
 * The set worth asking the server about, and worth recording when a run is
 * finished. Before a theme's first-listed date this is empty, so the app makes no
 * unlock request at all in the weeks between shipping the art and revealing it.
 */
export function listableSeasons(nowMs: number = Date.now()): string[] {
  const puzzleDate = puzzleDateAt(nowMs);
  return themes().flatMap((theme) =>
    theme.season && puzzleDate >= theme.season.firstListed ? [theme.season.activation] : [],
  );
}

/**
 * The themes a player may currently pick, in registration order.
 *
 * Reactive on the registry AND on the unlock, so finishing the puzzle mid-session
 * makes the theme appear without a reload. It is NOT reactive on the clock — a
 * date read is just a number — so a caller that must survive midnight passes a
 * ticking value (U4 gives `App` that one subscription).
 */
export function listedThemes(nowMs: number = Date.now()): Theme[] {
  return themes().filter((theme) => isThemeListed(theme, nowMs));
}

/** localStorage key for the persisted choice (KTD4). */
export const THEME_STORAGE_KEY = 'mowkoban:theme';

/** The shipped default. Exported because the resolver (season.ts) needs a name
 * to fall back to, and duplicating the literal there is how the two drift. */
export const DEFAULT_THEME_ID = 'ph';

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
 * Reject seasonal data that cannot mean what it says.
 *
 * The cross-field rule is the important one: a theme's activation day, in the
 * year it is first listed, must fall on or after its first-listed date. Without
 * it a theme can take over every board while being absent from the picker — the
 * override paints and the escape hatch is unreachable, which is worse than
 * having no control at all.
 */
function validateSeason(theme: Theme): void {
  const season = theme.season;
  if (!season) return;
  if (!MONTH_DAY.test(season.activation)) {
    throw new Error(
      `Theme '${theme.id}' has a malformed activation month-day: ${season.activation}`,
    );
  }
  if (!ISO_DATE.test(season.firstListed)) {
    throw new Error(
      `Theme '${theme.id}' has a malformed first-listed date: ${season.firstListed}`,
    );
  }
  if (season.policy !== 'override' && season.policy !== 'when-unchosen') {
    throw new Error(`Theme '${theme.id}' has an unknown season policy: ${String(season.policy)}`);
  }
  const activationThatYear = `${season.firstListed.slice(0, 4)}-${season.activation}`;
  if (activationThatYear < season.firstListed) {
    throw new Error(
      `Theme '${theme.id}' activates on ${activationThatYear}, before it is first listed on ${season.firstListed}`,
    );
  }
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
  validateSeason(theme);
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
  const theme = registry.get(id);
  // Not offered means not selectable. Without this a stale picker, a replayed
  // click, or a hand-called setTheme could paint a theme the player has not
  // earned, which is the one thing the earning rule exists to prevent.
  if (!theme || !isThemeListed(theme, nowMs)) return;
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
export function applyStoredTheme(nowMs: number = Date.now()): void {
  const choice = readStoredChoice();
  if (choice === null) return;
  // Recorded even when the theme it names is gone: it is the player's intent,
  // and resolution (U4) is what asks whether the theme is still registered. A
  // choice silently dropped here would come back as "no choice at all", which
  // reads the same as never having picked one.
  setChosen(choice);
  const theme = registry.get(choice.id);
  // R27: a choice naming a theme the player has not earned is REMEMBERED but not
  // painted. Remembering matters — earning it later restores their own
  // preference instead of having silently discarded it.
  if (!theme || !isThemeListed(theme, nowMs) || choice.id === activeId()) return;
  setActiveId(choice.id);
  applyRootAttribute(choice.id);
}

/**
 * Load the stored choice into memory WITHOUT painting anything.
 *
 * The seasonal resolver decides what to paint, but it can only do that once the
 * player's own choice is in memory — and nothing else puts it there. Missing this
 * meant the resolver ran against a null choice at boot and every player silently
 * lost their theme on reload; the browser suite caught it, the unit suite did not.
 */
export function loadStoredChoice(): void {
  setChosen(readStoredChoice());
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
