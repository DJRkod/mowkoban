---
title: Embedding the Google GIS Sign-In button on a CSP-strict site (six stacked root causes)
date: 2026-08-16
category: integration-issues
module: web-account-signin
problem_type: integration_issue
component: authentication
severity: high
symptoms:
  - "GIS gsi/button iframe returned 400 'The given origin is not allowed for the given client ID' even though OAuth Console origin config was correct (Referrer-Policy: same-origin sent no cross-origin referrer)"
  - "Sign-in button rendered as unstyled fallback markup: container-width giant G logo, duplicated label text (CSP with no style-src blocked https://accounts.google.com/gsi/style)"
  - "Opaque white rectangle painted behind the sign-in iframe on the dark page (color-scheme mismatch in Chromium)"
  - "Unstyled GIS fallback markup flashed before the styled iframe swapped in; a one-shot hide/reveal raced GIS re-injection across re-renders"
  - "Flash reproduced only in headed Chrome (~3s iframe swap via FedCM checks/cold cache); headless Chromium and Firefox swapped <1s so verification kept passing"
root_cause: config_error
resolution_type: code_fix
related_components:
  - "infra/lib/edge-stack.ts"
  - "apps/web/src/account/gis.ts"
  - "apps/web/src/layout/shell.css"
tags:
  - "google-identity-services"
  - "csp"
  - "referrer-policy"
  - "color-scheme"
  - "iframe"
  - "mutationobserver"
  - "oauth"
  - "headed-vs-headless"
---


# Embedding the Google GIS Sign-In Button on a CSP-Strict Site: Six Stacked Root Causes

## Problem

One user-visible complaint — "the sign-in button is broken/ugly/slow" on mowkoban.com — decomposed into **six independent, stacked root causes**, fixed across merged PRs #13–#21 in DJRkod/mowkoban. Each fix revealed the next layer. The site serves a strict Content-Security-Policy and security headers from a CloudFront ResponseHeadersPolicy (`infra/lib/edge-stack.ts`), and Google Identity Services (GIS) `renderButton` has several undocumented behaviors (async fallback injection, re-renders, cross-origin iframe quirks) that interact badly with strict CSP, restrictive Referrer-Policy, and `color-scheme`.

The GIS button flow is loaded lazily by `apps/web/src/account/gis.ts` (button flow only, no One Tap/FedCM dependence — `gis.ts:1-6`). The GIS script injects, next to the real cross-origin iframe button, a plain-HTML **fallback button** whose inline sizing styles a strict CSP blocks — that fallback is at the center of causes 1, 4, 5, and 6.

## Symptoms

1. Button rendered as a giant Google "G" filling the container, with raw duplicated text: "Sign in with GoogleSign in with Google. Opens in new tab".
2. Console error from the GIS iframe request: `[GSI_LOGGER]: The given origin is not allowed for the given client ID` (HTTP 400) — even though the OAuth client's Authorized JavaScript origins in Google Cloud Console were correct.
3. In dark mode: the blue pill button sat on an opaque white rectangle.
4. A giant-G flash for a few frames before the real iframe button appeared — reproducible only in the user's real headed Chrome; every headless Playwright run (Chromium and Firefox) passed.
5. After fixing the flash: ~7 seconds of blank space before any sign-in UI in headed Chrome.

## Root causes and fixes (in the order they were peeled)

### 1. CSP with no `style-src` blocked the GIS stylesheet (PR #13)

`default-src 'self'` governs styles when no `style-src` is present, so `https://accounts.google.com/gsi/style` was blocked and GIS's markup rendered completely unstyled — the giant G and duplicated label text.

Fix in the CSP source list — at the time in `infra/lib/edge-stack.ts`, since extracted to `infra/lib/csp.ts` as a function with a bench variant:

```ts
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' https://accounts.google.com/gsi/client",
  "frame-src https://accounts.google.com/gsi/",
  "connect-src 'self' https://accounts.google.com/gsi/",
  // Without style-src, default-src 'self' blocks the GIS button stylesheet
  // and the button renders as unstyled fallback markup (giant G, raw text).
  "style-src 'self' https://accounts.google.com/gsi/style",
  "frame-ancestors 'none'",
].join("; ");
```

### 2. `Referrer-Policy: same-origin` starved Google of the embedding origin (PR #14)

`same-origin` sends **no** referrer on cross-origin requests. The `accounts.google.com/gsi/button` iframe request therefore arrived with no embedding origin, and Google returned 400 with the **misleading** error "The given origin is not allowed for the given client ID." The OAuth client's Authorized JavaScript origins were configured correctly the whole time; hours were nearly lost re-checking Google Cloud Console. The error actually means "no referrer received."

Fix in `infra/lib/edge-stack.ts:88-95` — use the browser default, which sends origin-only cross-site:

```ts
referrerPolicy: {
  // Not SAME_ORIGIN: the GIS button iframe needs the embedding
  // origin in the Referer, or accounts.google.com/gsi/button
  // rejects it 400 ("origin is not allowed") and GIS falls back
  // to unstyled markup. This policy sends origin-only cross-site.
  referrerPolicy:
    cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
  override: true,
},
```

### 3. `color-scheme` mismatch painted a white box behind the iframe (PR #16)

The page sets `color-scheme: light dark`. In dark mode the page resolves dark, but the GIS iframe content is always light. Chromium's scheme-mismatch safety behavior paints an **opaque white canvas** behind a transparent cross-origin iframe whose scheme differs from its embedder — the "blue pill on a white box."

Fix: scope `color-scheme: light` to the button container, `apps/web/src/layout/shell.css:367-376`:

```css
/* The GIS button iframe content is always light. When the page resolves to
 * dark, the color-scheme mismatch makes Chromium paint an opaque white canvas
 * behind the (transparent) iframe — a white box under the pill. Matching the
 * container's scheme to the iframe's keeps it transparent. */
[data-testid='gis-button'] {
  color-scheme: light;
  /* Reserve the rendered button's height so the pending-state hide (below)
   * and the iframe swap-in cause no layout shift. */
  min-height: 44px;
}
```

### 4. Async, repeated fallback injection required a *continuous* hide invariant (PRs #17, #18, #19)

GIS `renderButton` injects **both** the plain-HTML fallback button and the real iframe — asynchronously, and possibly **repeatedly** (e.g. the personalized-button path re-renders after fetching session state) — removing the fallback only once the iframe loads. Because the fallback's inline sizing styles are CSP-blocked (no `unsafe-inline`), it flashes as a container-width giant G.

See "What Didn't Work" below for the two failed attempts (#17, #18). The correct invariant (PR #19): **continuously, whenever fallback markup (`[role=button]`/`svg`) is present in the container, the container is hidden.** MutationObserver callbacks run pre-paint, so every re-hide lands before a frame can show. Implemented in `apps/web/src/account/gis.ts:97-122`:

```ts
export function suppressFallbackFlash(container: HTMLElement, timeoutMs = 400): void {
  let gaveUp = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const sync = () => {
    if (gaveUp) return;
    // The fallback is the [role=button] markup (its giant logo is an svg);
    // the real button is the iframe, opaque to selectors.
    if (container.querySelector('[role="button"], svg')) {
      container.classList.add('gis-button--pending');
      timer ??= setTimeout(() => {
        gaveUp = true;
        observer.disconnect();
        container.classList.remove('gis-button--pending');
      }, timeoutMs);
    } else {
      container.classList.remove('gis-button--pending');
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    }
  };
  const observer = new MutationObserver(sync);
  observer.observe(container, { childList: true, subtree: true });
  sync();
}
```

The hide itself is CSS, `apps/web/src/layout/shell.css:378-382`:

```css
/* While GIS fallback markup is present, gis.ts holds this class so the
 * unstyled fallback never paints (it re-applies on every GIS re-render). */
.gis-button--pending > * {
  visibility: hidden;
}
```

A note on why GIS falls back to a bare icon at all when the container is unmeasured — `gis.ts:62-73` passes explicit sizing so GIS never collapses to the "big G" icon variant:

```ts
// Explicit width + text force the full "Sign in with Google" button: GIS
// measures the container at render time, and a not-yet-laid-out (or
// zero-width) container makes it fall back to the bare icon ("big G").
id.renderButton(container, {
  type: 'standard',
  theme: 'filled_blue',
  size: 'large',
  text: 'signin_with',
  shape: 'pill',
  logo_alignment: 'left',
  width: 320,
});
```

### 5. The anti-flash "give-up" backstop itself caused the flash — a threshold effect invisible to headless testing (PR #20)

The suppression logic kept a give-up backstop (then 2.5s) so a dead iframe would still reveal the usable fallback. But in the user's **headed** Chrome, the iframe swap takes ~3s (FedCM checks, cold cache — incognito is always cold), so the backstop fired ~60ms **before** the swap and revealed the giant G every single time. Headless Chromium and Firefox swap in under 1s, so every verification run passed while the user's browser flashed on every load.

The bug was caught only by per-animation-frame `requestAnimationFrame` sampling in **real headed Chrome** (Playwright `channel: 'chrome'`), which recorded the giant G visible at ~2.9s with the hide class already removed.

Fix (PR #20): raise the backstop to 8s, plus defense in depth — CSS-cap the fallback logo so a giant G becomes geometrically impossible even if every timing assumption fails (`shell.css:406-412`, now sized at 20px within the styled pill):

```css
[data-testid='gis-button'] [role='button'] svg {
  max-width: 20px;
  max-height: 20px;
  background: #fff;
  border-radius: 50%;
  padding: 2px;
}
```

### 6. Reframe: the fallback is a real button — style it and show it fast (PR #21)

With the flash gone, all sign-in UI was blocked on the iframe swap: ~7s of blank space in the user's Chrome (the personalized "Sign in as…" button fetch is slow). The reframe: the GIS fallback markup is a **real, clickable popup-flow sign-in button** — it only looked broken because its layout comes from CSP-blocked inline styles.

Fix: style the fallback in our own CSS as a Google-blue pill matching the real button's footprint (320x40), visually hide its duplicated a11y label span but keep it as the `aria-labelledby` target, and cut the give-up to 400ms. `apps/web/src/layout/shell.css:384-423`:

```css
/* The GIS fallback markup is a real, clickable sign-in button (popup flow),
 * but its own sizing/layout comes from CSP-blocked inline styles, so we style
 * it ourselves into a Google-blue pill matching the real button's footprint.
 * It shows ~0.4s after mount and is replaced in place whenever GIS's iframe
 * button (possibly personalized, possibly seconds later) finally swaps in. */
[data-testid='gis-button'] [role='button'] {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  width: 320px;
  max-width: 100%;
  height: 40px;
  background: #1a73e8;
  color: #fff;
  border-radius: 20px;
  font-family: 'Roboto', system-ui, sans-serif;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
}

/* The fallback duplicates its label in an a11y span (#button-label,
 * aria-labelledby target). Keep it for screen readers, hide it visually. */
[data-testid='gis-button'] [role='button'] #button-label {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
```

The give-up timeout default is now 400ms (`gis.ts:97`), with the rationale documented at `gis.ts:92-96`: the revealed fallback is a styled, fully clickable sign-in button, so showing it quickly beats hiding everything while GIS's iframe dawdles (3-7s in headed Chrome). **Result: first visible clickable button at 698ms (was ~7s); the iframe button replaces it in place whenever it arrives.**

## What Didn't Work

- **Re-checking Google Cloud Console OAuth origins** in response to "The given origin is not allowed for the given client ID." The origins were correct; the real cause was `Referrer-Policy: same-origin` withholding the referrer. GIS's error blames the wrong configuration.
- **PR #17 — hide class added after `renderButton` + listen for iframe `load`.** Raced GIS's asynchronous fallback injection (the fallback can appear after your hide code has already run its course), AND the iframe `load` event can fire early for `about:blank`, revealing prematurely. Still flashed.
- **PR #18 — hide from first paint, one-shot reveal on first fallback removal.** Still flashed: the reveal was permanent, but GIS can re-render (personalized-button path) and inject fresh fallback markup after the one-shot reveal has fired.
- **The 2.5s give-up backstop (pre-#20).** A timer chosen to be "safely longer than the swap" measured in headless browsers. Headed Chrome's swap is ~3s; the backstop lost the race by ~60ms and *was itself* the remaining flash. Every headless verification passed.
- **`curl`-ing response headers as "verification."** Confirms the header is present; says nothing about how GIS behaves under it. Root causes 2–4 were only visible by rendering the live page.

## Why This Works

- **CSP source lists are per-directive with fallback to `default-src`**: an explicit `style-src` allowlisting `https://accounts.google.com/gsi/style` restores GIS's stylesheet without loosening anything else (the `style-src` line in `infra/lib/csp.ts`, which kept its comment through the move).
- **`strict-origin-when-cross-origin`** sends origin-only on cross-site requests — exactly the piece of information Google's iframe endpoint validates against Authorized JavaScript origins (`edge-stack.ts:88-95`).
- **`color-scheme: light` on the container** matches the embedder's resolved scheme to the iframe's, so Chromium keeps the cross-origin iframe transparent instead of backstopping it with opaque white (`shell.css:371-372`).
- **MutationObserver runs as a microtask checkpoint before the next paint**, so a hide applied in the observer callback is guaranteed to land before any frame that could show the newly injected fallback — enforcing the invariant *continuously* across arbitrarily many GIS re-renders, which no event-ordering or one-shot scheme can do (`gis.ts:87-96` comment, `gis.ts:119-121`).
- **Styling the fallback ourselves removes the timing problem's stakes entirely**: both possible DOM states (fallback, iframe) are now presentable, so the give-up timer stops being a correctness knob and becomes a UX knob (400ms), and the CSS size cap makes the giant G geometrically impossible regardless of timing (`shell.css:389-412`).
- **Reserved `min-height: 44px`** on the container means hide/reveal/swap cause no layout shift (`shell.css:373-375`).

## Prevention

1. **Rendering the live page is the only verification for header-driven behavior.** `curl` on response headers proves delivery, not effect. Headless Playwright against the deployed site caught root causes 2–4; only **headed real Chrome** (`channel: 'chrome'`) with per-animation-frame rAF sampling caught cause 5.
2. **"Verified live" must mean the environment that reproduces.** Headed vs headless, signed-into-Google vs not, warm vs cold cache (incognito is always cold). Threshold effects — a 2.5s timer vs a 3s swap — pass everywhere except where they fail.
3. **Distrust GIS error messages' attribution.** "The given origin is not allowed for the given client ID" can mean "no referrer received" (a Referrer-Policy problem on *your* side), not an OAuth-console misconfiguration.
4. **Deploy-only behaviors ship silently past CI.** CSP and response headers come from CloudFront (`infra/lib/edge-stack.ts:76-103`); the Vite dev server and Playwright e2e harnesses never see them, so this entire failure class is invisible before deploy. Any change to the CSP array or ResponseHeadersPolicy needs a post-deploy live-page check.
5. **When a third party injects markup asynchronously and repeatedly, enforce state as a continuous invariant, not an event sequence.** One-shot listeners and post-hoc class toggles lose races you cannot see; a MutationObserver-maintained invariant ("fallback present ⇒ hidden") cannot.
6. **Add geometric defense in depth.** Even with correct timing logic, CSS-capping the fallback logo (`shell.css:406-408`) makes the worst symptom impossible if timing assumptions rot.
7. **Deploy-process trap hit during this saga:** rebuilding `apps/web` without `VITE_GOOGLE_CLIENT_ID` briefly shipped the dev placeholder client ID to production (the runbook's step 4 requires the variable). Caught within a minute — by live-page verification, reinforcing point 1.
8. **Regression coverage exists:** `apps/web/test/account.test.tsx:103-144` ("hides GIS fallback markup whenever present, including re-renders (no giant-G flash)") drives the full cycle — async injection ⇒ hidden, iframe swap (fallback removal) ⇒ revealed, personalized-path re-injection ⇒ re-hidden, second removal ⇒ revealed — asserting the `gis-button--pending` class at every step.

## References

- PRs (all merged to main, DJRkod/mowkoban): #13 (style-src), #14 (Referrer-Policy), #16 (color-scheme), #17 and #18 (failed flash fixes), #19 (continuous MutationObserver invariant), #20 (8s backstop + logo size cap, headed-Chrome rAF diagnosis), #21 (styled fallback pill, 400ms give-up, 698ms first button).
- Code: `infra/lib/edge-stack.ts` (CSP array lines 18–27, referrerPolicy lines 88–95), `apps/web/src/account/gis.ts` (renderButton options lines 62–73, suppressFallbackFlash lines 97–122), `apps/web/src/layout/shell.css` (lines 367–423), `apps/web/test/account.test.tsx` (lines 103–144).
- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the 2.5s-backstop miss is that doc's principle in environment form: verification that cannot fail in the environment where the bug lives certifies nothing; headed-Chrome per-frame rAF sampling was the falsifiable version.
- `docs/solutions/ui-bugs/attempt-timer-starts-before-css-tile-art-loads.md` — sibling ui-timing learning in this app: "trace what the browser actually does around the trigger" (network trace there, per-frame rAF sampling here) is the shared diagnostic method for late/flashing UI.
- `docs/solutions/developer-experience/playwright-e2e-prod-build-cannot-exercise-dev-only-features.md` — same decision rule: match the harness's mode to the mode where the behavior lives (prod-vs-dev build there, headless-vs-headed browser here).
