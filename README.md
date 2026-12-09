# Mowkoban

A daily lawn-mowing puzzle at [mowkoban.com](https://mowkoban.com). One board per calendar day, one scored attempt — no undo, timed, scored as moves over the known-optimal route. Mow every blade; tall grass takes two passes; rocks and fences are in your way.

## Run the prototype

Requires Node 24+ (pnpm comes via corepack).

```sh
git clone https://github.com/DJRkod/mowkoban.git
cd mowkoban
corepack enable && pnpm install
pnpm --filter @mowkoban/web dev
```

Open http://localhost:5173 — the game is **fully playable with no backend**: the dev server ships a mock API (`apps/web/dev/mock-api.ts`, dev-only, never bundled) serving a pregenerated level plus the attempt/submit/result endpoints. To get a different practice lawn, edit and re-run `apps/web/dev/generate-fixture.ts` (see its header).

## Checks

```sh
pnpm typecheck   # strict TS across all packages
pnpm lint
pnpm test        # unit + property tests (includes the 500-level optimality proof)
pnpm --filter @mowkoban/web e2e   # Playwright, mobile + desktop projects
```

## Layout

| Path | What it is |
|---|---|
| `packages/game-core` | Rules engine + level generator. A generated level is built from a known route, so a zero-waste board's optimum is known by construction; a board generated with deliberate waste has that route invalidated and its optimum proved separately. The server replays every submission against this same engine. |
| `packages/api-contract` | Shared request/response types and the error envelope (`/api/v1`). |
| `apps/web` | SolidJS PWA: board, daily attempt flow, replay, share card, archive, stats, friends, account. |
| `services/api` | Lambda API: referee, sessions (Google sign-in), claim-on-sign-in, streaks, friends, deletion. |
| `services/pipeline` | Offline puzzle-bank CLI: generate → validate → assign calendar → publish → verify → recalibrate. |
| `infra` | AWS CDK stacks: CloudFront + S3, API Gateway + Lambda, DynamoDB, EventBridge jobs. |
| `docs/plans/` | The implementation plan the product was built from. |
| `docs/runbook.md` | Deploy sequence, post-deploy verification checklist, operations. |

Two rules worth knowing before touching code: the optimal move count is never shown before a recorded result exists (no optimal counts in any pre-result payload or UI), and the date-window math intentionally exists in two runtimes, pinned by shared vectors in `packages/game-core/src/window-vectors.json` — don't consolidate it.

## Licence

Two licences, because the code and the art are not the same kind of thing.

| What | Licence |
|---|---|
| Code, tests, docs, plans, infrastructure | [MIT](LICENSE) |
| Art — sprites, editable masters, the app icon, mockup renders | [CC BY-NC 4.0](LICENSE-ART) |

So: fork it, read it, learn from it, build on it. The art comes with you for
anything non-commercial, with credit. `LICENSE-ART` lists exactly which paths
it covers and why the split exists.

No third-party assets are vendored here — no fonts, no stock images, no
licensed audio — so both licences cover only work that was the copyright
holder's to license.
