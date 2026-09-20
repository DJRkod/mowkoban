---
title: Attempt timer starts before CSS tile art loads
date: 2026-08-15
category: ui-bugs
module: apps/web attempt flow / tile art
problem_type: ui_bug
component: frontend_stimulus
symptoms:
  - "Daily-attempt timer visibly started ~1.5 seconds before the level appeared on a cold cache"
  - "Board area rendered blank after pressing Start while the clock was already running"
  - "Playwright network trace showed zero /tiles/ requests during the Ready screen; all 16 sprite fetches fired only after the Start click"
root_cause: async_timing
resolution_type: code_fix
severity: medium
last_updated: 2026-08-15
tags: [css-background-image, lazy-loading, asset-preload, service-worker, precache, timer, solidjs, pwa]
---

# Attempt timer starts before CSS tile art loads

## Problem

Mowkoban's scored daily attempt is timed, and the board is deliberately hidden until the player presses Start (product rule: no board preview before the clock). On a cold cache, the timer visibly started running ~1.5 seconds before the level appeared on screen — the player was being charged time for art they could not yet see.

## Symptoms

- On a first visit (or any cold cache), pressing Start showed a running clock over an empty/blank board area for roughly 1.5 seconds before the lawn rendered.
- The gap disappeared on reload (sprites now in the HTTP cache), which made it easy to miss in local testing and worst for exactly the players a daily puzzle wants to impress: first-timers.
- The clock itself was correct — `start()` stamps `startedAtEpochMs = Date.now()` and the elapsed display ticks from that — so this looked like "slow level load," not a timer bug.

## What Didn't Work

Diagnosis went directly via a network-trace prediction rather than trial-and-error fixes, but several candidate explanations were considered and ruled out first:

- **Slow puzzle fetch** — ruled out: the level JSON is fetched during the `loading` phase, before the Ready screen ever shows (`load()` runs in the top-level `onMount` in `apps/web/src/attempt/AttemptFlow.tsx`), so by the time Start is pressable the puzzle data is already in memory.
- **Expensive board mount / SolidJS render cost** — implausible for a small grid, and would not explain why the delay vanished on warm cache.
- **Timer stamped too early** — the clock semantics were checked and were exactly as designed: `start()` sets the epoch synchronously and then mounts the board. Nothing was starting the clock "early"; something after the stamp was slow.

The winning hypothesis — lazily fetched CSS background-images — was confirmed by prediction *before* writing the fix: a Playwright script logged all network requests and showed **zero** `/tiles/` requests while the Ready screen was up, then all 16 sprite requests firing ~40ms after the Start click (fast on localhost; seconds on real cold-cache networks). That is the signature of lazy background-image loading, not slow data or slow rendering.

## Solution

All tile art is CSS background-images — 16 pixel-art PNGs under `apps/web/public/tiles/`, referenced by `.tile--*` rules in `apps/web/src/styles/tiles.css` and the fence/player rules in `apps/web/src/board/board.css`. Browsers fetch a CSS background-image lazily: only when an element first renders using it. Because the board is hidden pre-Start, nothing referenced the sprites during the Ready screen, so the fetch+decode happened *after* the clock was already stamped.

The fix (shipped in PR #4 of `DJRkod/mowkoban`) deliberately did **not** change clock semantics — the clock still stamps at Start. Instead it makes the art already-cached by the time Start is pressed, in two layers.

**Layer 1 — preload during idle time.** `apps/web/src/styles/tiles.ts` gained a canonical sprite manifest and a fire-and-forget warmer. Since the theme system landed (PR #6), the warmer takes the URL list as a parameter — `TILE_SPRITE_URLS` remains PH's manifest and the default — and the theme registry (`apps/web/src/styles/themes.ts`) supplies the union of every registered theme's sprites via `preloadAllThemeArt()`:

```ts
/** Every sprite the board can render (tiles.css + board.css). */
export const TILE_SPRITE_URLS = [
  '/tiles/mowed1.png',
  '/tiles/mowed2.png',
  // ... 16 URLs total: mowed 1-4, grass1, tallgrass1, rock1-2,
  // mowrio-u/d/l/r, fence-left/right/top/bottom
] as const;

let preloaded = false;

/** Warm the sprite cache BEFORE the board first renders. Fire-and-forget;
 * the once-flag makes repeated calls a no-op. */
export function preloadTileArt(urls: readonly string[] = TILE_SPRITE_URLS): void {
  if (preloaded || typeof Image === 'undefined') return;
  preloaded = true;
  for (const url of new Set(urls)) {
    const img = new Image();
    img.src = url;
  }
}
```

Setting `src` on a detached `Image()` triggers a real fetch that lands in the HTTP cache; when the board later renders and the CSS rules resolve the same URLs, they hit cache. The module-level `preloaded` flag makes repeated calls a no-op, and the `typeof Image === 'undefined'` guard keeps it safe in non-DOM environments (SSR/tests).

The warm-up is called from `AttemptFlow`'s **top-level** `onMount` in `apps/web/src/attempt/AttemptFlow.tsx` (as `preloadAllThemeArt()`), before the attempt loads. It originally lived in the Ready screen's `onMount`, but a PR #6 review pass found that resumed mid-attempt sessions skip the Ready screen entirely — so the call moved up to the shared mount path, covering both fresh and resumed sessions.

**Layer 2 — service worker precache.** `apps/web/src/sw.ts` added all 16 `/tiles/*.png` to `SHELL_URLS` (cache-first, versioned) and bumped `CACHE_VERSION` from `'v1'` to `'v2'` so existing installs re-precache. The snippet below is **as shipped in this change**; the constant has since been bumped twice for unrelated reasons and reads `'v4'` today. The bump-with-the-list rule is what matters, not the value:

```ts
const CACHE_VERSION = 'v2';
const CACHE_NAME = `mowkoban-${CACHE_VERSION}`;

const SHELL_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  // Board sprites: precached so a return visit renders the lawn with zero
  // fetches — the timer must never run while art is still loading.
  '/tiles/mowed1.png',
  // ... all 16 sprites
```

Return visits therefore render the lawn with zero network fetches even before the Ready-screen preload runs.

## Why This Works

The root cause was a timing mismatch between two independent mechanisms:

1. `start()` stamps `startedAtEpochMs = Date.now()` **synchronously**, then mounts the board (`apps/web/src/attempt/AttemptFlow.tsx`).
2. The browser only fetches a CSS `background-image` when an element **first renders** with the rule applied. The product rule "no board preview before Start" guaranteed that first render happened *after* the stamp.

So on a cold cache, the visible "level load" was fetch+decode of 16 PNGs charged against a clock that was already running. The fix moves the fetches to a window where they are free: the Ready screen, which every player sits on before Start (layer 1), and the service worker install step, which happens before any attempt at all (layer 2). Neither layer touches the timing model — the stamp-at-Start semantics stay exact, which matters for a competitive daily leaderboard — the art is simply guaranteed to be local by the time the stamp happens.

The two layers are complementary, not redundant: the preload covers first visits and any browser where the service worker has not installed yet; the precache covers return visits, offline play, and cases where the player hammers Start before the preload finishes.

## Prevention

- **Regression test with a completeness check** (`apps/web/test/tiles.test.tsx`): stubs the global `Image` class and asserts preload coverage and idempotence. Since PR #6 the check is theme-aware: it eagerly imports every theme module (`import.meta.glob('../src/styles/theme-*.ts', { eager: true })`, asserting the glob matched), then parses `tiles.css`, `board.css`, **and every registered theme's contributed CSS** for `url('/tiles/...')` references and asserts each appears in the registry union (`allThemeSpriteUrls()`). Adding a sprite to any CSS without covering it in a theme's sprite record fails the build. (The eager glob exists because the test was originally blind to theme modules outside its own import graph — see `docs/solutions/best-practices/falsifiable-verification-guards.md` for how that blind spot was found and closed.)
- **Single manifest as source of truth**: `TILE_SPRITE_URLS` in `apps/web/src/styles/tiles.ts` remains PH's canonical list; the theme registry's sprite-URL union generalizes it across themes, and both the preloader and the test consume the union. The service worker's `SHELL_URLS` mirrors the production sprite set. New sprites go in a theme's sprite record first, and the test enforces the CSS side.
- **General principle**: any asset referenced only via CSS on an element that is hidden until a timed or latency-sensitive moment will load *at* that moment. Either preload it during idle time or precache it — never assume the browser fetched it just because the stylesheet shipped.
- **Diagnose by prediction**: the network-trace-before-fix approach (predict "zero /tiles/ requests during Ready, a burst after Start", then observe exactly that) confirmed the mechanism in one pass and is worth repeating for any "X appears late" symptom — trace what the network actually does around the trigger before changing code.

## Related Issues

- PR #4, `github.com/DJRkod/mowkoban` — the shipped fix (preload + precache + regression test).
- PR #6, `github.com/DJRkod/mowkoban` — generalized the preload to the theme-registry union, moved the call to AttemptFlow's top-level mount (covers resumed sessions), and hardened the completeness test's module-graph coverage.
- `docs/solutions/design-patterns/theme-pass-through-reuse-class-names-for-new-surfaces.md` — why the sprite-URL union has not needed widening as the app grew a new art-bearing surface: the tutorial legend paints with the board's existing classes and adds zero URLs, so it satisfies this invariant vacuously rather than by being covered. Note the completeness test's CSS corpus is the three named sources above, so a surface that *did* mint its own `url()` would sit outside it.
- `docs/solutions/integration-issues/google-gis-signin-button-strict-csp-embed.md` — this app's second instance of async browser loading racing a user-visible moment (the GIS sign-in button's fallback flash), diagnosed with the same trace-what-the-browser-actually-does method: per-animation-frame rAF sampling there, the network trace here.
