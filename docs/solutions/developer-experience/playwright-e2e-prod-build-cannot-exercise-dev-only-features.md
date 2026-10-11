---
title: Playwright e2e against a production build cannot exercise dev-only features — split a dev-server config
date: 2026-08-15
category: developer-experience
module: apps/web e2e testing (Playwright)
problem_type: developer_experience
component: testing_framework
severity: medium
applies_when:
  - "A Playwright (or similar) webServer boots a production build (`build && preview`) rather than the dev server"
  - "Feature code branches on `import.meta.env.DEV` (or another build-time flag the bundler dead-code-eliminates)"
  - "A dev-only module is registered via a DEV-gated dynamic import in an app entry point"
  - "A plan assumes e2e runs against the dev server without checking the harness's actual webServer command"
symptoms:
  - "Dev-only UI never appears in Playwright runs even though it works under `pnpm dev`"
  - "A DEV-gated dynamically-imported module is silently absent from the built bundle"
  - "Specs fail with ordinary-looking 'element not found' errors that masquerade as app bugs or flaky selectors"
tags: [playwright, vite, e2e-testing, import-meta-env, dead-code-elimination, dev-server, production-build, test-config]
---

# Playwright e2e against a production build cannot exercise dev-only features — split a dev-server config

## Context

PR #6 (DJRkod/mowkoban) shipped the visual theme system, which included two dev-only features: a theme switcher that force-shows in dev (`apps/web/src/layout/ThemeSwitcher.tsx` defaults its `devMode` prop from `import.meta.env.DEV`), and a dev-only color-inverted test theme registered in `apps/web/src/main.tsx` — `if (import.meta.env.DEV) { await import('./styles/theme-inverted.dev'); }`, awaited before `applyStoredTheme()` so there is no wrong-theme flash on boot.

The implementation plan said "e2e runs against the dev server." The existing harness, `apps/web/playwright.config.ts`, does not — its `webServer` command is `pnpm run build && pnpm exec vite preview --port 4173 --strictPort` (a production bundle served by `vite preview`). Vite dead-code-eliminates `if (import.meta.env.DEV)` branches in production builds, so under that harness `theme-inverted.dev` would never be bundled and the switcher would never render. Specs targeting these features would find "element not found" against an architecturally impossible setup — not a flaky test, a permanently broken one. A document-review feasibility pass caught this at full confidence before implementation began, and the config was split rather than shipped as planned.

## Guidance

**Decision rule: match the harness's build mode to the runtime mode of the feature under test.** If a feature is gated on `import.meta.env.DEV` (or any `MODE`-based branch a bundler dead-code-eliminates in production), no e2e config whose `webServer` builds a production artifact can ever exercise it — regardless of how correct the spec's selectors are. Conversely, prod-only assertions (e.g. "the switcher stays hidden in production") need the production harness, not the dev one.

The fix is a two-config split, not a spec-level workaround:

1. Keep the prod-preview harness for the bulk of e2e coverage, and exclude the DEV-gated spec from it:

   ```ts
   // apps/web/playwright.config.ts
   export default defineConfig({
     ...sharedE2eConfig(4173),
     testIgnore: '**/theme.spec.ts',
     webServer: sharedWebServer(
       4173,
       'pnpm run build && pnpm exec vite preview --port 4173 --strictPort',
     ),
   });
   ```

2. Add a second config that runs only that spec against the real Vite dev server:

   ```ts
   // apps/web/playwright.dev.config.ts
   export default defineConfig({
     ...sharedE2eConfig(4174),
     testMatch: '**/theme.spec.ts',
     webServer: sharedWebServer(4174, 'pnpm exec vite --port 4174 --strictPort'),
   });
   ```

3. Extract everything that must NOT drift between the two configs (projects, permissions, reporter, testDir/globalSetup) into `apps/web/playwright.shared.ts`, so only port, webServer command, and test matcher differ per harness.

4. Wire both into one command plus per-mode conveniences, in `apps/web/package.json`:

   ```json
   "e2e": "playwright test && playwright test -c playwright.dev.config.ts",
   "e2e:prod": "playwright test",
   "e2e:dev": "playwright test -c playwright.dev.config.ts"
   ```

   Known residual: `&&` short-circuits, so when the prod suite fails, the dev suite never runs in that invocation. Acceptable today; revisit if dev-only regressions start hiding behind failed prod runs.

   **Since this was written, a third harness joined** (as of 2026-09-15 the script chains `playwright.bench.config.ts` too — `apps/web/package.json:15`). It is the same rule applied a third time: the admin bench is a separate build under a `/test` base, so it needs a config whose `webServer` runs `pnpm run build:bench` rather than the ordinary production build. The mapping is kept in a comment at `apps/web/playwright.config.ts:19-24`, which is the current source of truth for which spec belongs to which harness. The `&&` short-circuit now spans three suites rather than two.

**`satisfies` typing note:** the shared helper functions return plain object literals both configs spread. In this session, annotating their return types directly (`: PlaywrightTestConfig`) produced TS2769, because Playwright's config type wants literal unions (`serviceWorkers: 'block'`, `browserName: 'chromium'`, `reporter: [['list']]`) and a return-type annotation widens those literals to `string`/`string[][]` during inference. `satisfies PlaywrightTestConfig` (and `satisfies NonNullable<PlaywrightTestConfig['webServer']>` for the webServer helper) checks the shape without widening:

```ts
export function sharedE2eConfig(port: number) {
  return {
    testDir: 'e2e',
    use: { baseURL: `http://localhost:${port}`, serviceWorkers: 'block' /* ... */ },
    projects: [/* ... */],
  } satisfies PlaywrightTestConfig;
}
```

## Why This Matters

The failure mode is silent and easy to misdiagnose: specs against DEV-gated features don't error out with a config problem — they fail with ordinary-looking assertion failures ("element not found," "theme did not change") that look like app bugs or flaky selectors rather than an unreachable code path. Without the catch, debugging cycles go to patching selectors or adding waits before anyone realizes the feature was never in the bundle at all — or the spec quietly gets skipped, making dev-only regressions permanently untestable. Catching this during document review, before any spec or CI wiring existed, avoided the entire detour.

## When to Apply

- Adding e2e coverage for behavior gated on `import.meta.env.DEV`, `import.meta.env.MODE`, or any bundler-level dead-code-elimination branch.
- Any time a `webServer` command contains a build step (`build`, `vite build`, `next build`, …) — treat that as a flag to check whether every spec routed through that config is compatible with a production artifact.
- When splitting harnesses, extract shared config into a typed helper module (with `satisfies`, not return-type annotations, when literal types matter) rather than duplicating config across files.

## Examples

**Before (impossible as planned):** the plan states "e2e runs against the dev server," but the only harness in the repo is prod-preview-only. Under that single config, `apps/web/e2e/theme.spec.ts` cannot pass: `theme-inverted.dev` is eliminated from the production bundle and the switcher's `devMode` default resolves false, so the switcher never renders.

**After (dual-config, matched to runtime mode):** `playwright.config.ts` ignores the theme spec and stays prod-preview; `playwright.dev.config.ts` runs only the theme spec against the dev server; `apps/web/e2e/theme-prod.spec.ts` holds the complementary prod-only assertions (switcher stays hidden with one registered theme), which are naturally verifiable under the prod config precisely because that is the mode they describe.

## Related

- [[a-harness-without-the-production-policy-proves-nothing]] — **the mirror of this entry, and read them as a pair.** This one is "the harness has something production lacks, so dev-only code is eliminated from the artifact under test." That one is "the harness LACKS something production has" — the live `vite preview` sent no CSP, so a theme whose stylesheet `style-src 'self'` blocks passed every test and was dead in production for three weeks. One rule, two directions: a harness proves something about its target only where the two agree, and both directions need checking.
- `docs/solutions/developer-experience/vite-config-cannot-import-source-only-workspace-ts.md` — same family: tooling executes code in a different mode/context than the app does at runtime ("config-time = plain Node" there; "e2e harness = production bundle" here). Different mechanism and fix.
- PR #6, `github.com/DJRkod/mowkoban` — the shipped dual-harness split.
