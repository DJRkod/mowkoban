---
title: Prove verification guards are falsifiable
date: 2026-08-15
category: best-practices
module: test-verification
problem_type: best_practice
component: testing_framework
severity: medium
applies_when:
  - "Writing an e2e or unit test that asserts an invariant is upheld (e.g. zero network requests, a cache hit, no re-render)"
  - "Writing a completeness or coverage test that scrapes a registry, module graph, or manifest built at runtime"
  - "Reviewing a PR that adds a new regression guard for a previously-fixed bug"
tags: [falsifiability, code-review, mutation-testing, test-quality, verification-guards, e2e-tests, vitest, silent-pass]
---

# Prove verification guards are falsifiable

## Context

PR #6 (DJRkod/mowkoban) shipped the theme-system feature that protects the repo's preload-before-timer invariant — the attempt clock must never start ticking while board art is still loading (see `docs/solutions/ui-bugs/attempt-timer-starts-before-css-tile-art-loads.md`). Two automated guards exist specifically to keep that invariant from regressing: an e2e spec asserting the preload union works across theme switches, and a vitest completeness test asserting every theme's CSS-referenced sprites are covered by the preload manifest.

During the PR's multi-persona code review, an adversarial reviewer asked "can this guard go green while the thing it claims to verify is broken?" for both guards — and for both, the answer was yes.

**Guard 1 (`apps/web/e2e/theme.spec.ts`)**: the spec's original claim was "zero `/tiles/` requests after a mid-attempt theme switch," meant to prove `preloadAllThemeArt()` had already warmed both themes' sprites. But the repo's only second theme, the dev-only `theme-inverted.dev.ts`, sets `sprites: PH_SPRITES` verbatim — it is a pure CSS `filter: invert(1)` reskin with no new sprite URLs. Since PH's 16 sprites were already fetched rendering the board itself, "zero new `/tiles/` requests after switching" held true with `preloadAllThemeArt()` deleted entirely.

**Guard 2 (`apps/web/test/tiles.test.tsx`)**: the manifest-completeness test — the one AGENTS.md cites as enforcing the sprite-manifest invariant — scraped `allThemeSpriteUrls()` / `themeCssBlocks()` from the theme registry. Registration is an import side effect, and the test file's only import was `themes.ts` (which registers PH), so any theme module the test didn't explicitly import stayed invisible to the registry the test inspected — its CSS could reference sprites missing from the preload union and the guard would never see it.

## Guidance

When writing or reviewing a guard for an invariant, do three things:

1. **Ask "what change would make this fail?" and run that mutation once.** Disable the protected mechanism, watch the guard turn red, then restore it. This is the single move that catches vacuous guards before they ship. For Guard 1, the fix was verified by commenting out `preloadAllThemeArt()` in `AttemptFlow.tsx`, confirming the strengthened spec failed on both Playwright projects, then reverting.

2. **Audit the guard's fixtures for a case that could actually trip it.** A guard is only as strong as the data it runs against:
   - For network/behavior assertions: does the fixture include a case with a *distinct* signature (e.g., a second theme with URLs that differ from the first), not just a duplicate of the first case?
   - For completeness/manifest tests: is every module that could violate the invariant actually inside the test's import graph, or could a same-shaped-but-separate file bypass it silently?

3. **In code review, ask "silent-pass verification fidelity" questions explicitly**: "Can this go green while the real thing is red?" Apply it to any CI gate, coverage gate, test harness/mock, or completeness/manifest check — not just to new feature tests.

### Recipe: strengthening a vacuous e2e assertion (Guard 1)

Before: only asserted absence of new requests post-switch — silent given URL-identical themes.

After (`apps/web/e2e/theme.spec.ts`): capture requests from page load, and before pressing Start, `expect.poll` that all 16 sprite URLs were each independently requested — proving the preload itself ran — then *keep* the original zero-after-switch assertion as the second half of the proof:

```ts
const allRequests: string[] = [];
page.on('request', (request: Request) => allRequests.push(request.url()));
await page.goto('/');

await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
await expect
  .poll(
    () => SPRITE_PATHS.filter((path) => allRequests.some((url) => url.includes(path))).length,
    { timeout: 10_000, message: 'Ready-screen preload must fetch all 16 sprites before Start' },
  )
  .toBe(SPRITE_PATHS.length);
```

### Recipe: closing a module-graph blind spot in a completeness test (Guard 2)

Before: the test imported only `themes.ts`; any theme registered from a separate file was invisible to the scrape.

After (`apps/web/test/tiles.test.tsx`): eagerly glob-import every theme module into the test's own import graph, assert the glob actually matched something (so a future zero-match doesn't silently reopen the blind spot), and force-register the theme so the check is order-independent:

```ts
const themeModules = import.meta.glob('../src/styles/theme-*.ts', { eager: true });
// ...
expect(Object.keys(themeModules).length).toBeGreaterThanOrEqual(1);
registerInvertedTheme();
expect(themeCssBlocks().length).toBeGreaterThanOrEqual(1);
```

## Why This Matters

A guard that cannot fail certifies nothing — it is worse than no guard, because it produces the same green checkmark whether the invariant holds or was silently deleted, and the team believes it is protected. Both guards here passed with the protected mechanism entirely missing: Guard 1 passed with `preloadAllThemeArt()` deleted from `AttemptFlow.tsx`; Guard 2 passed (and would keep passing) for any theme module outside its accidental import graph. Neither guard was testing what its comment or AGENTS.md citation claimed it tested.

## When to Apply

Apply this whenever writing or reviewing anything whose job is to fail when an invariant breaks:

- e2e specs that assert on network activity, absence of side effects, or "nothing changed" outcomes
- completeness/manifest tests that scrape a registry, a glob, or a generated list and assert coverage
- CI gates and coverage gates (does the gate actually run on the changed code path, or can changed code silently sit outside its scope?)
- test harnesses and mocks that could mask a production code path failing (does the mock's behavior track a real invariant, or could it return success unconditionally?)
- deployed operational monitors — alarms, health checks, watchdogs — that can exist without ever being able to fire: an alarm with no wired action chain, or one watching a metric nothing emits, is the runtime form of a vacuous guard (see `docs/solutions/integration-issues/cloudwatch-alarms-no-actions-and-unemitted-metric.md` for the CloudWatch instance and its three-leg existence proof)
- verification runs whose *environment* cannot reproduce the failure — a guard executed only where the bug physically cannot occur is vacuous even with sound assertion logic. Timing thresholds are the sharp case: a 2.5s give-up timer raced a ~3s iframe swap that only headed real Chrome exhibits, so every headless verification passed while every real-browser load failed (see `docs/solutions/integration-issues/google-gis-signin-button-strict-csp-embed.md`, root cause 5 — caught only by per-animation-frame sampling in headed Chrome)
- verification runs whose *command* is not the gate's command — the assertion logic and the environment can both be perfect and the run still certify nothing, because what executed was a different check wearing the gate's name. A workspace fan-out substituted for a root-level tool invocation is the sharp case: `pnpm -r --if-present run lint` exits 0 having linted zero files, while the gate it stood in for covers 169 (see `docs/solutions/best-practices/local-rehearsal-of-a-ci-gate-is-not-the-gate.md`)
- guards whose *corpus is enumerated by hand* — the same blind spot as Guard 2 below, on a different axis, and Guard 2's own file still has it. `apps/web/test/tiles.test.tsx` closed its module-graph hole with an eager glob, but its CSS corpus is still three named sources read by `readFileSync` (`:20`, `:120-121`): `tiles.css`, `board.css`, and the registered themes' contributed blocks. A fourth stylesheet is invisible to it, so AGENTS.md's "every sprite referenced in CSS" is enforced only over the files someone remembered to list. A guard can be strengthened along one axis and stay vacuous along its twin; when you fix an enumeration blind spot, ask what *else* that test enumerates. The complementary move is a negative assertion in the new file — "this stylesheet declares no `background-image`" — which keeps a hand-enumerated corpus complete without extending it (see `docs/solutions/design-patterns/theme-pass-through-reuse-class-names-for-new-surfaces.md`)
- operator-facing pre-flight gates whose *data source* is a fixture — the assertion logic can be perfect and the gate still certify nothing, because it is reading the wrong world. A pre-flight count wired to an in-memory fake reports zeros, and zeros read as "nothing to worry about" at exactly the moment an operator is authorizing destructive writes (see `docs/solutions/design-patterns/rerunnable-production-data-resize-pipeline-command.md`, element 2 — a CLI convention that swapped in fakes for every other command had to be deliberately broken so this command's gate counted real rows)

## Examples

**Guard 1 — before/after**

- Before: `expect(tileRequests).toEqual([])` after a switch to a theme whose sprite URLs are byte-identical to the already-loaded theme. Green with the preload call deleted.
- After: `expect.poll` before Start that all 16 `SPRITE_PATHS` were independently requested (proves preload ran), *plus* the original zero-after-switch check (proves the switch itself doesn't re-fetch). Verified by mutation: commenting out `preloadAllThemeArt()` turns this red on both Playwright projects.

**Guard 2 — before/after**

- Before: `import { allThemeSpriteUrls, themeCssBlocks } from '../src/styles/themes'` only — any theme file not explicitly imported here (`theme-inverted.dev.ts`, any future `theme-<name>.ts`) never registers, so its CSS is never scraped and can reference missing sprites undetected.
- After: `import.meta.glob('../src/styles/theme-*.ts', { eager: true })` pulls every theme module into the graph; asserting the glob matched at least one file guards the glob itself from silently matching zero; `registerInvertedTheme()` plus a `themeCssBlocks()` count assertion proves the inverted theme's CSS actually entered the scrape (its sprite URLs alone wouldn't show a difference, since it reuses PH's).

## Related

- `docs/solutions/ui-bugs/attempt-timer-starts-before-css-tile-art-loads.md` — the invariant both guards protect; its Prevention section describes the original (pre-PR #6) shape of Guard 2.
- `docs/solutions/developer-experience/playwright-e2e-prod-build-cannot-exercise-dev-only-features.md` — same PR, orthogonal lesson about which harness can run Guard 1 at all.
- PR #6, `github.com/DJRkod/mowkoban` — both guard fixes and the mutation verification.
- `docs/solutions/integration-issues/cloudwatch-alarms-no-actions-and-unemitted-metric.md` — same principle applied to operational monitoring: CloudWatch alarms deployed with no actions and an unemitted metric, fixed via a wired action chain, a real emitter, and deliberate missing-data semantics (each with its own existence proof).
- `docs/solutions/integration-issues/google-gis-signin-button-strict-csp-embed.md` — the environment-fidelity instance: headless verification of a headed-Chrome-only timing bug passed for three fix rounds while users kept seeing the failure; the falsifiable version was per-frame rAF sampling in the reproducing environment.
- `docs/solutions/best-practices/local-rehearsal-of-a-ci-gate-is-not-the-gate.md` — the command-fidelity instance, and the one where nothing in the repository was defective: the gate, the workflow, and the stated bar were all correct, and the verification still certified nothing because the operator ran a different command. Two pnpm behaviours combine to make the substitute silently empty — `-r` never addresses the root project where the script lives, and `--if-present` converts the resulting misses into exit 0.
- `docs/solutions/design-patterns/theme-pass-through-reuse-class-names-for-new-surfaces.md` — the negative-assertion form: rather than widening a hand-enumerated corpus to cover a new file, the new file asserts it contributes nothing to enumerate. Also the doc that surfaced the remaining `readFileSync` blind spot in Guard 2's own test file.
- `docs/solutions/design-patterns/rerunnable-production-data-resize-pipeline-command.md` — the data-source-fidelity instance, and the applied form of this principle at the moment of a destructive production rewrite: the pre-flight gate had to be re-pointed from in-memory fakes to the real table, and dry-run/real parity is itself pinned by a test so the gate cannot silently drift from the run it authorizes.
