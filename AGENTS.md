# Agent Notes — Mowkoban

Daily lawn-mowing puzzle at mowkoban.com. pnpm monorepo: `packages/game-core` (rules engine + generator), `packages/api-contract`, `apps/web` (SolidJS PWA), `services/api` (Lambda), `services/pipeline` (puzzle-bank CLI), `infra` (CDK). See `README.md` for the quickstart and layout; `docs/runbook.md` for deploy/operations.

## Knowledge store

- `docs/solutions/` — documented solutions to past problems (bugs, best practices, workflow patterns), organized by category with YAML frontmatter (`module`, `tags`, `problem_type`). Relevant when implementing or debugging in documented areas.
- `CONCEPTS.md` — shared domain vocabulary (entities, named processes, status concepts). Relevant when orienting to the codebase or discussing domain concepts; the settled terms there (e.g. "optimal", never "par") govern user-facing wording.
- `docs/plans/` — the implementation plan the product was built from (decision artifact, not a progress tracker).

## Invariants that trip newcomers

- The optimal move count is hidden until a recorded result exists — no pre-result payload or UI may reveal it, and no solution data ever ships in client puzzle payloads.
- Date-window math intentionally exists in two runtimes, pinned by `packages/game-core/src/window-vectors.json` — do not consolidate.
- Replay mode renders no annotations of any kind.
- Board sprites must appear in `TILE_SPRITE_URLS` (`apps/web/src/styles/tiles.ts`) when added to CSS — a test enforces this (see docs/solutions/ui-bugs/).

## Checks

`pnpm typecheck` · `pnpm lint` · `pnpm test` · `pnpm --filter @mowkoban/web e2e` — all green is the bar for every change.
