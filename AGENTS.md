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
- Every sprite referenced in CSS — static files or theme-contributed `css` blocks — must appear in the theme registry's sprite-URL union (`apps/web/src/styles/themes.ts`; PH's list stays `TILE_SPRITE_URLS` in `apps/web/src/styles/tiles.ts`) — a test enforces this (see docs/solutions/ui-bugs/).
- Themes never ship AI-generated art, and the theme switcher stays hidden in production until a second real theme registers (dev builds force it visible with the inverted test theme).

## Checks

`pnpm typecheck` · `pnpm lint` · `pnpm test` · `pnpm --filter @mowkoban/web e2e` — all green is the bar for every change.

Run them as written; a fan-out or filtered subset is not the gate (see `docs/solutions/best-practices/`). Prerequisites are Node 24+ and pnpm via corepack, per `README.md` — nothing in the project needs Python, which is an agent-tooling dependency only. Some environments keep Node, `gh`, `aws`, or `python3` off the default PATH or behind shims, and none of those paths are recorded in this repo because they are per-machine. If a tool looks unavailable, establish whether it is *absent* or merely *unresolved* before working around it or writing the limitation down: a stub that resolves and refuses reads like a broken tool and is usually a missing one.
