---
title: vite.config cannot import source-only TS workspace packages — bake data to JSON
date: 2026-08-15
category: developer-experience
module: apps/web dev tooling / pnpm workspace
problem_type: developer_experience
component: tooling
applies_when:
  - "A Vite plugin or vite.config.ts needs code or data from a workspace package whose exports point at .ts source"
  - "A config-time import of a workspace package fails with ERR_MODULE_NOT_FOUND on a .js specifier that only exists as .ts"
severity: low
tags: [vite, pnpm-workspace, typescript, esm, dev-server, fixtures]
---

# vite.config cannot import source-only TS workspace packages — bake data to JSON

## Context

Mowkoban's dev server needed a mock API plugin (`apps/web/dev/mock-api.ts`, wired into `vite.config.ts`) that serves a generated puzzle level. The natural implementation — `import { generateLevel } from '@mowkoban/game-core/generate'` inside the plugin — crashed config loading with `ERR_MODULE_NOT_FOUND: Cannot find module '...packages/game-core/src/generate/prng.js'`, even though the same import works everywhere in the app itself.

The trap: `@mowkoban/game-core` is a deliberately source-only package (its `exports` map points at `./src/*.ts`, and its internal imports use NodeNext-style `./x.js` specifiers that only resolve after TS-aware handling). Vite's **app** pipeline transpiles that fine — but `vite.config.ts` and its imports are loaded by **plain Node** (esbuild bundles the config file and its *relative* imports, while workspace packages under `node_modules` stay external and hit Node's real ESM resolver, which finds no `prng.js` on disk).

## Guidance

When config-time code needs a workspace package's *output* rather than its live code, pregenerate the data and import it as JSON:

1. Write a small generation script that imports the TS source by explicit relative `.ts` path and dumps JSON — `apps/web/dev/generate-fixture.ts` does exactly this, run with `tsx` (available via the pipeline package): it calls `generateLevel(...)` and writes `apps/web/dev/fixture.json`.
2. Import the JSON **relatively** from the plugin (`import fixture from './fixture.json'`) — relative imports of the config are bundled by esbuild, so JSON resolves at config load with no Node ESM involvement.
3. Exclude the generation script from the package's `tsconfig` (`"exclude": ["dev/generate-fixture.ts"]`) — its explicit `.ts` import path violates `allowImportingTsExtensions` under normal typecheck.
4. Document the regeneration command in the script header so the fixture is refreshable, not magic.

## Why This Matters

The failure is confusing because the *same import works in app code* — the difference is which loader runs it, not whether the code is correct. Recognizing "config-time = plain Node, app-time = Vite pipeline" turns an apparently broken package into a simple staging problem. Baking to JSON also keeps heavyweight generation out of every dev-server boot.

## When to Apply

- Any `vite.config.ts` / Vite plugin (or other config-time context: eslint configs, scripts run by Node directly) that wants code from a source-only TS workspace package.
- Not needed when the package ships compiled JS (`dist/`), or when the import can move into app code that Vite transforms.

## Examples

Before (crashes at config load):

```ts
// apps/web/dev/mock-api.ts
import { generateLevel } from '@mowkoban/game-core/generate'; // ERR_MODULE_NOT_FOUND at vite.config load
```

After (loads instantly, regenerable):

```ts
// apps/web/dev/mock-api.ts
/* Pregenerated with game-core's generateLevel — see dev/generate-fixture.ts. */
import fixture from './fixture.json';
```

Regeneration (from the repo root, using the pipeline package's tsx):

```sh
pnpm --filter @mowkoban/pipeline exec tsx <repo>/apps/web/dev/generate-fixture.ts
```
