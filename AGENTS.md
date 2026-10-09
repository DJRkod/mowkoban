# Agent Notes — Mowkoban

Daily lawn-mowing puzzle at mowkoban.com. pnpm monorepo: `packages/game-core` (rules engine + generator), `packages/api-contract`, `apps/web` (SolidJS PWA), `services/api` (Lambda), `services/pipeline` (puzzle-bank CLI), `infra` (CDK). See `README.md` for the quickstart and layout; `docs/runbook.md` for deploy/operations.

## Knowledge store

- `docs/solutions/` — documented solutions to past problems (bugs, best practices, workflow patterns), organized by category with YAML frontmatter (`module`, `tags`, `problem_type`). Relevant when implementing or debugging in documented areas.
- `CONCEPTS.md` — shared domain vocabulary (entities, named processes, status concepts). Relevant when orienting to the codebase or discussing domain concepts; the settled terms there (e.g. "optimal", never "par") govern user-facing wording.
- `docs/plans/` — the implementation plan the product was built from (decision artifact, not a progress tracker).
- `mockups/` — design options rendered for a decision, one subdirectory per decision (`mockups/arrow-pad/`, `mockups/landscape/`), each with a README mapping every file to the option it shows.

## Mockups belong in `mockups/`

Every visual option built to inform a decision is committed under `mockups/<decision>/`, never left in a temp or scratch directory. A mockup is evidence for a choice someone has to live with: it has to still be there when the choice is revisited, reviewed on the branch, or questioned months later. A screenshot that only ever existed in a chat message cannot be diffed, cited in a plan, or checked against what actually shipped.

Two rules make them worth keeping:

- **Render, do not draw.** Inject the option into the running app at a real viewport and screenshot it, so the art, theme tokens, fonts and layout are the product's own. A hand-drawn approximation can flatter an option that the real cascade would break — the arrow-pad set caught a lawn collapsing to `0x0` and a pad overlapping the action row precisely because the renders were real.
- **Measure, do not estimate.** Read sizes, spacing and hit-targets off the rendered DOM and put them in the README next to each file. Numbers in a README are checkable later; impressions in a chat message are not.

Keep the capture harness disposable — it is scratch, not a deliverable — but note in the README how the set was produced. Never generate mockups with `vite preview`: it rebuilds `dist/` and overwrites the deployed bundle (`docs/runbook.md` §7); use the dev server.

## Invariants that trip newcomers

- The optimal move count is hidden until a recorded result exists — no pre-result payload or UI may reveal it, and no solution data ever ships in client puzzle payloads.
- The solvers are operator-only. `packages/game-core/src/solve/` is on the bundle guard's forbidden list beside `generate/`, `difficulty/` and `signature`, and the integer program lives in `services/pipeline` so its WebAssembly solver cannot enter a package `apps/web` imports. Both methods in `Algorithm/Mowkoban 2.0.nb` are ported and both are needed: the search is blind on an open silhouette, the integer program settles one in seconds (see `docs/solutions/best-practices/`).
- Date-window math intentionally exists in two runtimes, pinned by `packages/game-core/src/window-vectors.json` — do not consolidate.
- Replay mode renders no annotations of any kind.
- Every sprite referenced in CSS — static files, a theme's own `css` block, or the scoped rules generated from a theme's sprite record — must appear in the theme registry's sprite-URL union (`apps/web/src/styles/themes.ts`; PH's list stays `TILE_SPRITE_URLS` in `apps/web/src/styles/tiles.ts`) — a test enforces this for the hand-written sources (see docs/solutions/ui-bugs/); the generated rules draw from the same record the union does, so they agree by construction rather than by test.
- Themes never ship AI-generated art, and the theme switcher stays hidden in production until a second real theme registers (dev builds force it visible with the inverted test theme).

## Checks

`pnpm typecheck` · `pnpm lint` · `pnpm test` · `pnpm --filter @mowkoban/web e2e` — all green is the bar for every change.

Run them as written; a fan-out or filtered subset is not the gate (see `docs/solutions/best-practices/`). Prerequisites are Node 24+ and pnpm via corepack, per `README.md` — nothing in the project needs Python, which is an agent-tooling dependency only. Some environments keep Node, `gh`, `aws`, or `python3` off the default PATH or behind shims, and none of those paths are recorded in this repo because they are per-machine. If a tool looks unavailable, establish whether it is *absent* or merely *unresolved* before working around it or writing the limitation down: a stub that resolves and refuses reads like a broken tool and is usually a missing one.
