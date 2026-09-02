---
title: Admin Test Page - Plan
type: feat
date: 2026-09-01
topic: admin-test-page
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Admin Test Page - Plan

## Goal Capsule

- **Objective.** Give the owner a gated copy of Mowkoban at `mowkoban.com/test` where a change can be played by hand — at a chosen viewport and on board states the live site cannot currently produce — before that change reaches anyone else.
- **Product authority.** The Product Contract below is authoritative for what gets built. This plan owns how. Where research contradicted a product decision, that appears as an explicit Key Technical Decision, never as a silent rewrite.
- **Product Contract preservation.** Changed in one place: the Scope Boundaries item excluding a separate bucket was narrowed to exclude a separate host and a second distribution, because KTD2 uses a bucket of its own to make R14 and R15 structural. Surfaced and confirmed before this plan was written. Every R/A/F/AE ID and its text carries forward unchanged.
- **Authority hierarchy.** Product Contract > Planning Contract > Implementation Units. Repo conventions in `AGENTS.md` and the cardinal invariants it names override any unit detail that conflicts with them.
- **Execution profile.** Mostly additive: one new build target, one new CDK construct, one guarded change to a live-site file (`apps/web/src/sw.ts`). The live web app's behavior is otherwise untouched.
- **Stop conditions.** Stop and ask if a unit would relax the bundle guard, weaken the live site's content security policy, or make the live deploy responsible for not erasing the bench. Each of those would trade a structural guarantee for a procedural one, which is the failure this plan exists to avoid.
- **Tail ownership.** Deploying the bench and the live site stays manual, per the Product Contract's scope boundary. This plan delivers the commands and the runbook section; it does not add a deploy step to CI.

---

## Product Contract

### Summary

A gated copy of the app at `mowkoban.com/test`, running on a fake backend so nothing it does can reach the live game. It renders the app at genuine phone, tablet and desktop viewports on one click, can summon board states the live site will not serve for months, and names the exact build it is showing. Only accounts on the owner allowlist get in; everyone else gets an Access denied message.

### Problem Frame

Roughly a hundred people play Mowkoban every day, and the only place a change can currently be touched by a human is production. The owner does not run commands, so there is no local build to open; the sequence today is that an agent finishes a change, checks pass, and the next thing that happens is the change going live for every player at once.

Nothing has broken yet. That is the point — the exposure is a live one and the cost of learning about it the usual way is losing the daily habit that a hundred people have built. Pushing to production without anyone having put hands on the result is also simply below the standard this project is held to, whether or not it has yet produced an incident.

The gap is narrow and specific. Automated checks already run on every push: types, lint, unit suites and a Playwright end-to-end suite across six viewport projects. What none of them do is let a person look at the result and say whether it is right. "Do the arrows display nicely" is not a question a test suite answers.

### Key Decisions

- **A path on the live host, not a subdomain.** (session-settled: user-directed — chosen over `test.mowkoban.com`: the session cookie is `__Host-session`, and the `__Host-` prefix forbids a `Domain` attribute, so the cookie never travels to another host and the existing owner gate could not be reused there.) Staying on `mowkoban.com` means the gate works with no new authentication of any kind.

- **A fake backend, never the live one.** (session-settled: user-directed — chosen over the live backend, and over a live-but-read-only mode: a test play must never consume the owner's daily attempt or move the leaderboard and all-player average that everyone else sees.) The fake also buys control: any board size, any date, any completion state, on demand.

- **A bench, not a bare preview.** (session-settled: user-approved — chosen over a minimal preview copy: today's board is a weekday size, so a plain preview answers the easy case and leaves the hard one invisible.) The states that break layouts are the ones the live site produces rarely or not yet.

- **The gate runs in the page, not at the edge.** Nothing in the test build is secret: no real results, no real puzzles, and the hidden-optimal rule has no server to enforce because there is no server. The gate protects an unreleased design, not data, so edge-enforced authentication would buy machinery against a threat that does not exist here. The consequence is stated plainly rather than papered over — someone who guesses the URL can still fetch the files, and will not get a usable page.

- **Genuine viewports, not a scaled preview.** Everything that decides the app's responsive layout — orientation, viewport height, dynamic viewport units, container queries — resolves against a real viewport. Shrinking a container with a CSS transform changes none of it, so a scaled preview would render the desktop layout at reduced size and look entirely convincing while being wrong. This is the failure written up in `proxy-holds-while-the-property-fails.md`, which is banked on the `feat/mobile-arrow-pad` branch and reaches `docs/solutions/` when that branch merges.

- **The live publish and the test publish must not be able to touch each other.** Two live hazards make this a correctness property of the bench rather than deployment hygiene. The live publish deletes anything in the site bucket not present in the build output, which would erase a test build sharing that bucket. And the service worker registers at the site root, so it controls every path on the origin and can serve cached live assets under the test URL. A bench that can silently show a stale live build is worse than no bench, because a vetting pass would return a confident wrong answer.

### Actors

- A1. Owner — an account whose Google `sub` is on the `OWNER_SUB` allowlist. Vets a change and decides whether it goes live.
- A2. Non-owner visitor — anyone else who reaches the URL, signed in or not. Sees only the Access denied message.
- A3. Implementing agent — publishes a vouched change to the test surface, and publishes to the live site after the owner's go.

### Key Flows

- F1. Vetting a change
  - **Trigger:** A3 has finished a change and the automated checks pass.
  - **Actors:** A3, A1
  - **Steps:** A3 publishes the build to the test surface and tells A1 what changed. A1 opens the URL, is admitted by the gate, and confirms which build is loaded. A1 switches to the viewport that matters and summons the board state that matters. A1 decides.
  - **Outcome:** A1 gives a go or sends it back. Nothing has reached the live site either way.
  - **Covered by:** R1, R5, R6, R8, R11, R13

- F2. Someone else finds the URL
  - **Trigger:** A2 navigates to the test URL, by guess or by a shared link.
  - **Actors:** A2
  - **Steps:** The page loads and checks whether the visitor is an owner. The check fails, whether because there is no session or because the account is not on the allowlist.
  - **Outcome:** An Access denied message. No part of the bench renders and no unreleased design is shown.
  - **Covered by:** R1, R2

- F3. Promotion order
  - **Trigger:** A1 has given a go on a change already on the test surface.
  - **Actors:** A3, A1
  - **Steps:** A3 publishes the same build to the live site. The test surface is unaffected by that publish and keeps holding whatever it held.
  - **Outcome:** The change is live, and it is the build A1 looked at.
  - **Covered by:** R13, R14, R15

```mermaid
flowchart TB
  A[Change on a branch] --> B[Automated checks]
  B --> C[Agent vouches]
  C --> D[Publish to the test surface]
  D --> E{Owner vets it}
  E -->|not right| A
  E -->|go| F[Publish to the live site]
```

### Requirements

**Access and visibility**

- R1. The test surface admits only accounts on the same owner allowlist that `GET /api/v1/owner/stats` admits.
- R2. Every other visitor gets an Access denied message and no part of the bench.
- R3. Nothing on the live site links to the test surface; it is reachable only by typing the URL.
- R4. The test surface is excluded from search indexing.

**Fidelity of what is shown**

- R5. The bench renders the app at genuine viewport dimensions, so viewport-conditional layout resolves exactly as it would on a device of that size.
- R6. The bench offers one-click presets covering at least phone portrait, phone landscape, and desktop.
- R7. The test surface is usable on a real phone at that phone's own viewport, not only through the presets.
- R8. The bench names the build it is showing, identifying the branch and commit.
- R9. The test surface never serves any asset belonging to the live build.

**Backing data**

- R10. The played game runs entirely against a fake backend shipped inside the test build; no request it makes reaches the live API or its data.
- R11. Scenario controls put the game into states the live site cannot currently produce, including the largest board the calendar can ever serve and a finished day's recap.
- R12. The bench covers the whole app rather than only the puzzle screens; archive, leaderboard, stats and account all render against the fake backend.

**Promotion order**

- R13. A vouched change is published to the test surface before it is published to the live site.
- R14. Publishing the live site cannot remove or alter what is on the test surface.
- R15. Publishing to the test surface cannot alter the live site.

### Acceptance Examples

- AE1. **Covers R2.** **Given** a visitor with no session, **when** they open the test URL, **then** they get Access denied and no bench.
- AE2. **Covers R1, R2.** **Given** a visitor signed in to Mowkoban whose account is not on the owner allowlist, **when** they open the test URL, **then** they get Access denied.
- AE3. **Covers R5, R6.** **Given** the owner is on the bench looking at a board that carries the arrow pad, **when** they select the phone-portrait preset, **then** the pad renders in the same layout a real phone of that size would produce.
- AE4. **Covers R11.** **Given** the live site is serving a weekday-sized board, **when** the owner asks the bench for the largest board the calendar can serve, **then** a 16x16 board renders.
- AE5. **Covers R14.** **Given** the test surface holds an unreleased build, **when** the live site is published, **then** the test surface still holds that unreleased build.
- AE6. **Covers R2, R7.** **Given** the owner has only ever signed in on their desktop, **when** they open the test URL on their phone, **then** they get Access denied until they sign in to Mowkoban on that phone.

### Success Criteria

- The owner can answer "does this look right on the hardest board a player can be served" without leaving the desktop, and without waiting for the calendar to reach that board.
- What the owner vets is the same build that later goes live, differing only in what is behind it.
- A vetting pass refers to a specific commit rather than to "the current version".

### Scope Boundaries

- Real data on the test surface, in any form — including a read-only mode against the live API.
- Access control enforced at the edge, by signed cookies or edge functions.
- A separate host or a second CloudFront distribution for the test surface. The bench does get its own S3 bucket and its own behavior on the existing distribution — see KTD2 — because that is what makes the isolation structural; what stays excluded is a second host and a second distribution.
- Automating the test publish in CI. It stays a step an agent runs after vouching.
- Feature flags or staged rollout on the live site.
- Vetting anything other than the web client. Because the backend is faked, this surface says nothing about whether an API or puzzle-pipeline change is correct.

### Dependencies / Assumptions

- The owner is signed in to Mowkoban on whichever device they open the test surface from. The session cookie is host-only by specification, so it cannot be inherited from another host, and signing in on one device does not sign in another.
- The `OWNER_SUB` allowlist in SSM remains the only definition of an administrator. This plan introduces no second admin list and no bespoke admin secret.
- The app currently has no pointer, hover, or touch media queries, so a framed viewport reproduces the arrow pad's layout faithfully. If pointer-conditional CSS is added later, the presets stop being faithful for it and this assumption needs revisiting.
- Anything that depends on a device's own chrome is not reproduced by the presets: dynamic viewport height changing as a mobile URL bar hides, device pixel ratio, and real touch input. R7 exists because of this, not as a convenience.
- Nothing in the test build is confidential, which is what makes an in-page gate proportionate. If the test build ever ships real puzzle solutions or real player data, that reasoning no longer holds.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Board states come from fixtures generated at build time, not from a generator running in the browser.** `apps/web/scripts/bundle-guard.mjs` fails any build whose output contains `generateLevel`, `attachLoops`, `splitmix32` or `levelSignature`, or whose source maps reach into `game-core/src/generate/`, `difficulty/`, `signature.ts` or `validate.ts`. That guard defends the cardinal rule in `AGENTS.md` that no solution data ships to a client. The bench's files are publicly downloadable, so it is a client. Generating the scenario boards at build time — the pattern `apps/web/dev/generate-fixture.ts` already uses — keeps the generator out and satisfies R11 with a fixed set covering sizes 6x6 through 16x16. The fixtures carry their own optima, which is harmless because bench boards are never calendar puzzles. The guard is extended to the bench output rather than relaxed for it (U9).

- KTD2. **The bench gets its own S3 bucket and its own CloudFront behavior on the existing distribution.** R14 and R15 become structural instead of procedural: the live publish syncs `apps/web/dist/` to the site bucket with `--delete` (`docs/runbook.md` section 1 step 4), and a bench living under a prefix in that bucket would be erased on every deploy unless someone remembered an exclude. A separate bucket removes the class. The same behavior also carries the bench's own `ResponseHeadersPolicy`, which is what makes KTD3 possible without touching the live site's policy.

- KTD3. **The framed app is embeddable; the live site stays un-embeddable.** `infra/lib/edge-stack.ts:26` sets `frame-ancestors 'none'` for the whole distribution, which blocks even same-origin framing — so the viewport frame R5 requires cannot work under the live policy. The bench behavior gets a policy identical to the live one except `frame-ancestors 'self'`. The live site's clickjacking protection is unchanged because it is a different behavior with a different policy.

- KTD4. **The bench is a separate Vite build mode with its own output directory and `base`.** `vite build --mode bench` emits to `apps/web/dist-bench/` with `base: '/test/'`, so the live `dist/` is never touched and the two builds cannot collide. Bench-only code is gated on a build-time flag distinct from `import.meta.env.DEV`, because the bench is a production-mode build and a `DEV` gate would be dead-code-eliminated out of it — the trap recorded in `docs/solutions/developer-experience/playwright-e2e-prod-build-cannot-exercise-dev-only-features.md`. The same flag keeps every line of bench code out of the live bundle.

- KTD5. **Both bench entry points run the gate independently.** The shell and the framed app are separate HTML documents, so a visitor can navigate straight to the inner app URL. Gating only the shell would leave that door open and fail R2. The cost is a second identical check on the frame's boot, which is one request against an endpoint the owner is already authorized for.

- KTD6. **The fake backend is an in-page network interceptor, not a rebuilt app.** The app's data layer is unchanged; the bench installs a fetch interceptor before the app boots, serving `/puzzles/*.json` and `/api/v1/*` from the baked fixtures and in-memory state. This is what makes the success criterion "what you vet is the same build that goes live" true — the vetted bundle differs from the live one only in what answers its requests. The interceptor exempts `GET /api/v1/owner/stats`, which is the one call that must reach the real API (KTD5).

- KTD7. **The bench behavior matches `/test/*`, and the bare `/test` is redirected into it.** A `test*` pattern would be simpler and is wrong: CloudFront path patterns support only `*`, so `test*` also captures `/testing`, `/tests`, and any future live path beginning with those letters, silently routing them to the bench bucket. `/test/*` matches exactly what it should but never matches `/test` itself, and `defaultRootObject` applies only at the distribution root — so a viewer-request function on the default behavior redirects the single exact path `/test` to `/test/`, passing everything else through untouched. A second function on the bench behavior strips the prefix and maps an empty remainder to `/index.html`. `infra/lib/date-gate.js` plus `infra/test/date-gate.test.ts` is the established pattern for a tested CloudFront Function here.

- KTD9. **The bench behavior disables edge caching.** A short TTL would be the cautious-looking choice and is the wrong one: the bench is read by one person a few times a day, so caching buys nothing measurable, while any window in which the edge holds a previous bench build is precisely the stale-artifact failure R9 exists to prevent. The publish step still invalidates, but correctness does not depend on the invalidation winning a race.

- KTD8. **The live service worker learns to ignore `/test`.** The worker registers at `/sw.js` with root scope (`apps/web/src/main.tsx:33-35`), so it controls the bench URL for anyone who has ever loaded the live site, and its navigation strategy falls back to the cached live shell. Its fetch handler gets an early return for paths under `/test`, and `CACHE_VERSION` is bumped so installed workers pick the change up. This is the one change in the plan that ships to the live site, and it is what R9 rests on.

### High-Level Technical Design

**Edge routing.** One distribution, four behaviors. The bench and the live site share an origin — which is the whole reason the gate works — but share no storage.

```mermaid
flowchart TB
  B[Browser] --> CF[CloudFront distribution]
  CF -->|default| SITE[Site bucket, live app]
  CF -->|puzzles star, date gate| PUZ[Puzzles bucket]
  CF -->|api star| API[API Gateway and Lambda]
  CF -->|test star, prefix rewrite| BENCH[Bench bucket]
  BENCH -.->|frame-ancestors self| POL[Bench headers policy]
  SITE -.->|frame-ancestors none| LIVEPOL[Live headers policy]
```

**Bench boot.** Both documents gate before rendering anything; only the framed one installs the fake backend.

```mermaid
flowchart TB
  L[Bench document loads] --> G[GET api v1 owner stats with session cookie]
  G -->|200| K{Which document}
  G -->|401 or 403 or network error| D[Render Access denied and stop]
  K -->|shell| S[Render presets, scenario controls, build identity, frame]
  K -->|framed app| M[Install fetch interceptor over fixtures]
  M --> R[Boot the app unchanged]
  S --> F[Frame loads the app document at the chosen size and scenario]
```

**Unit dependencies.**

```mermaid
flowchart TB
  U1[U1 build mode] --> U5[U5 bench shell]
  U1 --> U6[U6 builds stay separate]
  U1 --> U9[U9 bundle guard]
  U2[U2 owner gate] --> U5
  U3[U3 scenario fixtures] --> U4[U4 fake backend]
  U4 --> U5
  U5 --> U10[U10 e2e coverage]
  U6 --> U10
  U7[U7 live sw ignores test] --> U10
  U8[U8 bench edge infra] --> U11[U11 deploy procedure]
  U9 --> U11
  U10 --> U11
```

### Assumptions

- The bench's own e2e harness serves `apps/web/dist-bench/` locally, so its specs exercise the real bench artifact rather than a dev-server approximation. Anything the specs prove about the gate depends on Playwright routing `GET /api/v1/owner/stats`, because no API exists in that harness.
- The owner-stats endpoint is a reasonable gate probe on every bench load. It reads thirty days of counters, so it is not free, but it is called once per document by a single-digit number of users per day.
- `@mowkoban/game-core` is dependency-free and safe in any runtime, so the build-time fixture generator can call `generateLevel` from `@mowkoban/game-core/generate` directly under Node.

### Sequencing

U1 through U4 are independent foundations and can land in any order. U5 needs all four. U6 and U7 are small and can land alongside. U8 is CDK-only and touches no web code, so it can land first or last. U9, U10 and U11 close the loop and should land after the surfaces they verify and document.

---

## Implementation Units

| U-ID | Title | Files touched | Depends on |
|---|---|---|---|
| U1 | Bench build mode and entry points | `apps/web/vite.config.ts`, `apps/web/bench.html`, `apps/web/app.html` | — |
| U2 | Owner gate and Access denied surface | `apps/web/src/bench/gate.ts`, `apps/web/src/bench/Denied.tsx` | — |
| U3 | Scenario fixtures generated at build time | `apps/web/scripts/generate-bench-fixtures.mjs` | — |
| U4 | In-page fake backend | `apps/web/src/bench/fakeBackend.ts` | U3 |
| U5 | Bench shell: presets, scenarios, build identity | `apps/web/src/bench/BenchShell.tsx`, `apps/web/src/bench/bench.css` | U1, U2, U4 |
| U6 | Keep the two builds from reaching into each other | `apps/web/src/main.tsx`, `apps/web/src/analytics.ts` | U1 |
| U7 | Live service worker ignores `/test` | `apps/web/src/sw.ts` | — |
| U8 | Bench bucket, behavior, headers policy, prefix routing | `infra/lib/edge-stack.ts`, `infra/lib/test-prefix.js`, `infra/lib/test-redirect.js` | — |
| U9 | Bundle guard covers the bench output | `apps/web/scripts/bundle-guard.mjs` | U1 |
| U10 | Bench e2e harness and specs | `apps/web/playwright.bench.config.ts`, `apps/web/e2e/bench.spec.ts` | U5, U6, U7 |
| U11 | Deploy procedure and runbook | `docs/runbook.md` | U8, U9, U10 |

### U1. Bench build mode and entry points

- **Goal:** A second Vite build target that emits the bench to its own directory under its own base path, with a build-time flag that keeps bench code out of the live bundle.
- **Requirements:** R9, R15. Enables R5 by giving the framed app its own document.
- **Dependencies:** none.
- **Files:** `apps/web/vite.config.ts`, `apps/web/bench.html` (new, the shell), `apps/web/app.html` (new, the framed app), `apps/web/package.json`, `apps/web/test/bench-build.test.ts`.
- **Approach:** Add a `bench` mode that sets `base: '/test/'`, `build.outDir: 'dist-bench'`, and rollup inputs for the two new HTML documents instead of the live `index.html`. Define a build-time boolean the bench code branches on; it must not be `import.meta.env.DEV`, which a production-mode build eliminates (KTD4). Both new documents carry `<meta name="robots" content="noindex">`, matching what the owner-stats page already does at `services/api/src/counters/routes.ts:235` — R4 has no `robots.txt` to edit because the repo has none. Add a `build:bench` script.
- **Patterns to follow:** the existing multi-input rollup config in `apps/web/vite.config.ts` (`main` plus `sw`) already demonstrates multiple entries with per-entry file naming.
- **Test scenarios:**
  - The live build's output contains no reference to the bench entry modules.
  - The bench build emits both documents and their assets under `dist-bench/`, with asset URLs prefixed `/test/`.
  - The live build's `dist/` is unchanged by running the bench build.
  - Both bench documents carry a `noindex` robots meta tag. Covers R4.
- **Verification:** `pnpm --filter @mowkoban/web build` and the bench build both succeed and write to different directories; grepping the live output for a bench-only identifier finds nothing.

### U2. Owner gate and Access denied surface

- **Goal:** One module that decides whether the visitor is an owner, and one surface shown when they are not.
- **Requirements:** R1, R2. Covers AE1, AE2, AE6.
- **Dependencies:** none.
- **Files:** `apps/web/src/bench/gate.ts`, `apps/web/src/bench/Denied.tsx`, `apps/web/test/bench-gate.test.ts`.
- **Approach:** Request `GET /api/v1/owner/stats` with `Accept: application/json` and same-origin credentials. A 200 admits; 401, 403, a network failure, or any other status denies. Deny is the default on anything unexpected, so a failure to reach the API never opens the page. The denied surface says the page is restricted and tells the visitor to sign in on the main site, without naming what is behind the gate or echoing anything from the response body. The prefix comes from `API_PREFIX` in `@mowkoban/api-contract`, not a hardcoded string.
- **Patterns to follow:** `apps/web/src/account/api.ts` for the app's existing fetch and credential conventions.
- **Execution note:** The deny-by-default behavior is the security-bearing part; prove it with a failing test for each non-200 path before wiring the happy path.
- **Test scenarios:**
  - A 200 response admits. Covers R1.
  - A 401 response denies. Covers AE1.
  - A 403 response denies. Covers AE2.
  - A network rejection denies rather than throwing or admitting.
  - An unexpected 500 denies.
  - The denied surface renders no part of the bench and includes no text from the API response.
- **Verification:** `pnpm --filter @mowkoban/web test` covers every branch above; the denied surface renders standalone in a component test.

### U3. Scenario fixtures generated at build time

- **Goal:** A generated JSON fixture set covering every board size the calendar can serve plus the named scenario states, produced by a build script so no generator code ships.
- **Requirements:** R11. Covers AE4.
- **Dependencies:** none.
- **Files:** `apps/web/scripts/generate-bench-fixtures.mjs`, `apps/web/dev/bench-fixtures.json` (generated, committed).
- **Approach:** Call `generateLevel` from `@mowkoban/game-core/generate` under Node for sizes 6x6 through 16x16 with fixed seeds, and emit each level plus its optimum. Add the states the bench needs to summon: an unplayed board, a finished day with a recorded result for the recap, a played archive list, and a leaderboard page. Fixed seeds keep the file stable across runs so a regeneration produces a reviewable diff rather than noise. 16 is the ceiling by construction — a month has at most five Sundays (`packages/game-core/src/difficulty/bucket.ts:108-124`).
- **Patterns to follow:** `apps/web/dev/generate-fixture.ts`, which already bakes a generated level to JSON for exactly this reason (`docs/solutions/developer-experience/vite-config-cannot-import-source-only-workspace-ts.md`).
- **Test scenarios:**
  - The generated file contains one entry per size 6 through 16.
  - Regenerating with the same seeds produces an identical file.
  - Every generated level passes the engine's own validity check.
  - The 16x16 entry has 16 columns and 16 rows. Covers AE4.
- **Verification:** `pnpm --filter @mowkoban/web test` asserts the committed fixture's shape and size coverage; running the script twice leaves the working tree clean.

### U4. In-page fake backend

- **Goal:** A fetch interceptor that answers every request the app makes from the fixtures and in-memory state, so no request reaches the live API.
- **Requirements:** R10, R12.
- **Dependencies:** U3.
- **Files:** `apps/web/src/bench/fakeBackend.ts`, `apps/web/test/bench-fake-backend.test.ts`.
- **Approach:** Install over `window.fetch` before the app boots. Serve `/puzzles/<date>.json` from the fixture selected by the current scenario, and handle the `/api/v1/*` surface the app uses: result, results, attempt, score submit, leaderboard, stats, beacon, and the account and auth reads. Exempt `GET /api/v1/owner/stats` so the gate reaches the real API (KTD6). Submitting scores against the fixture's optimum and records the result in memory, so the recap and archive reflect what was just played. Only the stripped level is handed to the app; the optimum stays inside the interceptor, preserving the hidden-optimal rule even here.
- **Patterns to follow:** `apps/web/e2e/support/mocks.ts` and `apps/web/dev/mock-api.ts` already implement this surface twice, against Playwright routes and Vite middleware respectively. Mirror their handler map and response shapes rather than inventing a third contract.
- **Test scenarios:**
  - A puzzle request returns the fixture level for the active scenario and contains no solution field.
  - A result request returns 404 before a submit and the recorded result after one.
  - A score submit scores against the fixture optimum and records the date.
  - Leaderboard, stats, and archive requests return well-formed contract shapes. Covers R12.
  - A request to `/api/v1/owner/stats` passes through uninterrupted.
  - No handled request produces a real network call.
- **Verification:** `pnpm --filter @mowkoban/web test`; a spec asserts that with the interceptor installed, no request other than the owner-stats probe escapes to the network.

### U5. Bench shell: presets, scenarios, build identity

- **Goal:** The page the owner actually uses — gate, viewport presets, scenario controls, build identity, and the frame the app renders in.
- **Requirements:** R5, R6, R8, R11. Covers AE3.
- **Dependencies:** U1, U2, U4.
- **Files:** `apps/web/src/bench/BenchShell.tsx`, `apps/web/src/bench/bench.css`, `apps/web/src/bench/entry-shell.tsx`, `apps/web/src/bench/entry-app.tsx`, `apps/web/test/bench-shell.test.tsx`.
- **Approach:** The shell gates, then renders controls and an iframe pointing at the app document. Preset buttons set the iframe's pixel dimensions; because the frame establishes its own viewport, the app's media queries and dynamic viewport units resolve against those dimensions rather than the outer window (KTD3). Presets cover at least phone portrait, phone landscape, and desktop; the sizes should match the Playwright projects in `apps/web/playwright.shared.ts` so what the owner sees and what CI checks are the same viewports. Scenario buttons reload the frame with the scenario in its URL, since the app boots from its data. Build identity comes from values injected at build time and is displayed as static text. The app entry gates, installs the fake backend, then renders `App` unchanged.
- **Patterns to follow:** `apps/web/src/main.tsx` for the async boot ordering that avoids a wrong-theme flash; the shell must not restyle the framed app.
- **Test scenarios:**
  - Selecting the phone-portrait preset sets the frame to that pixel size and the framed app reports a matching viewport. Covers AE3, R5.
  - Presets exist for phone portrait, phone landscape, and desktop. Covers R6.
  - The shell displays a branch and commit string. Covers R8.
  - Selecting the largest-board scenario loads a 16x16 board in the frame. Covers AE4.
  - Selecting the finished-day scenario renders the recap.
  - The shell renders nothing but the denied surface when the gate refuses.
- **Verification:** covered by the bench e2e specs in U10; the shell's own unit tests cover preset state and build-identity rendering.

### U6. Keep the two builds from reaching into each other

- **Goal:** Opening the bench neither registers the live service worker nor writes to the live counters, and no live-site surface links to the bench.
- **Requirements:** R3, R9, R10, R15.
- **Dependencies:** U1.
- **Files:** `apps/web/src/main.tsx`, `apps/web/src/analytics.ts`, `apps/web/test/bench-side-effects.test.ts`, `apps/web/test/no-bench-links.test.ts`.
- **Approach:** Two guards, both keyed on the U1 build flag. The service-worker registration at `apps/web/src/main.tsx:33-35` fires on `import.meta.env.PROD`, which is true in the bench build — it must additionally require that the build is not the bench, or the bench would install the live worker at root scope. `reportBoot()` fires a visit beacon on every load; left alone the bench would inflate the daily play and visit counts on the owner-stats page, which is the same page the owner reads to judge whether a change helped. Suppress it in the bench build. The interceptor in U4 would also swallow the beacon, but relying on that alone leaves the outcome dependent on interceptor install order, so the suppression is explicit.
- **R3 guard.** R3 is a negative requirement — easy to satisfy today because nothing links to the bench, and easy to break later by someone adding a convenience link. Assert it: no source file under `apps/web/src/` outside `apps/web/src/bench/` contains a link or navigation target under `/test`. A requirement with no test is a requirement that holds only until someone forgets.
- **Test scenarios:**
  - The bench build registers no service worker.
  - The live build still registers the service worker.
  - The bench build fires no visit beacon on boot. Covers R10.
  - The live build still fires the visit beacon.
  - No live-app source file references a `/test` navigation target. Covers R3.
  - Adding such a reference makes that test fail — prove the guard is falsifiable before trusting it.
- **Verification:** `pnpm --filter @mowkoban/web test`; a bench e2e spec asserts no service worker controls the bench document.

### U7. Live service worker ignores `/test`

- **Goal:** The live service worker never answers a request under `/test`, so the bench can never be served a cached live asset.
- **Requirements:** R9. Covers AE5 in part.
- **Dependencies:** none.
- **Files:** `apps/web/src/sw.ts`, `apps/web/e2e/offline-shell.spec.ts`.
- **Approach:** Return early from the fetch handler — declining to call `respondWith` — for any same-origin request whose path is `/test` or begins with `/test/`, so the browser handles it normally. Bump `CACHE_VERSION`, since every already-installed worker must pick this up; the existing activate handler deletes older versions. Leave every other strategy untouched.
- **Patterns to follow:** the existing `/api/*` bypass in `apps/web/src/sw.ts` is the same shape — a path the worker deliberately declines.
- **Execution note:** This is the only change that ships to the live site. Add the failing test for the `/test` bypass before changing the handler, and confirm the existing offline-shell coverage still passes afterwards.
- **Test scenarios:**
  - A request for `/test` is not handled by the worker.
  - A request for `/test/assets/anything.js` is not handled by the worker.
  - A request for `/testing-page` is still handled normally — the bypass matches the path segment, not the prefix string.
  - The shell, puzzle, and API strategies are unchanged.
  - `CACHE_VERSION` differs from the previous release, and activation removes the older cache.
- **Verification:** `pnpm --filter @mowkoban/web test` and `pnpm --filter @mowkoban/web e2e:prod`, including the existing `offline-shell.spec.ts`.

### U8. Bench bucket, behavior, headers policy, prefix routing

- **Goal:** The edge serves the bench from its own storage under `/test`, with a policy that permits same-origin framing and leaves the live site's policy untouched.
- **Requirements:** R5, R14, R15.
- **Dependencies:** none.
- **Files:** `infra/lib/edge-stack.ts`, `infra/lib/test-prefix.js`, `infra/lib/test-redirect.js`, `infra/test/test-prefix.test.ts`, `infra/test/test-redirect.test.ts`, `infra/test/synth.test.ts`.
- **Approach:** Add a `TestBucket` with the same defaults as the existing buckets — block all public access, S3-managed encryption, enforced SSL, origin-access-control reads. Add a `/test/*` behavior on the existing distribution pointing at it, with caching disabled (KTD9) and its own `ResponseHeadersPolicy` identical to the live one except `frame-ancestors 'self'` (KTD3). Attach a viewer-request function that strips the `/test` prefix and maps an empty remainder to `/index.html`, and a second viewer-request function on the default behavior that redirects the single exact path `/test` to `/test/` (KTD7). Emit a `TestBucketName` output so the publish step reads it from the stack rather than the console.
- **Patterns to follow:** `infra/lib/edge-stack.ts` already builds two buckets, a behavior with a CloudFront Function (`puzzles/*` plus `date-gate.js`), and named `CfnOutput`s that the deploy steps consume. `infra/test/date-gate.test.ts` is the pattern for unit-testing the function's request rewriting.
- **Execution note:** The default-behavior redirect runs on every live request. Write its passthrough tests first — the failure that matters is not the redirect misfiring but the function touching a request it should have ignored.
- **Test scenarios:**
  - `/test/` rewrites to `/index.html`.
  - `/test/assets/app-abc123.js` rewrites to `/assets/app-abc123.js`.
  - The bare `/test` redirects to `/test/`.
  - `/testing-page` is left untouched by the redirect function and never reaches the bench bucket — the pattern matches the path segment, not the prefix string. This is the shadowing case; prove it before trusting the pattern.
  - `/`, `/index.html`, `/puzzles/2026-09-01.json` and `/api/v1/result` all pass through the redirect function unmodified.
  - The synth snapshot shows a distinct bucket, a `/test/*` behavior, and two different response-headers policies.
  - The live default behavior still carries `frame-ancestors 'none'`.
- **Verification:** `pnpm --filter @mowkoban/infra run test` and `pnpm --filter @mowkoban/infra exec cdk synth`; the diff shows no change to the default behavior or the site bucket.

### U9. Bundle guard covers the bench output

- **Goal:** The generator and signature code is proven absent from the bench build too, not just the live one.
- **Requirements:** supports KTD1 and the cardinal invariant in `AGENTS.md`.
- **Dependencies:** U1.
- **Files:** `apps/web/scripts/bundle-guard.mjs`, `apps/web/package.json`.
- **Approach:** Parameterize the guard's target directory so it can run against `dist/` or `dist-bench/`. Keep the forbidden identifiers and source-map patterns identical for both. Apply the gzip budget only to the live bundle — the bench has no performance contract and a shared budget would be a meaningless number that either blocks nothing or blocks the wrong thing. Add a script that runs the guard against the bench output.
- **Patterns to follow:** the existing guard's two-check structure; extend it rather than writing a second script, so the forbidden list can never drift between the two targets.
- **Test scenarios:**
  - The guard run against the live output still passes and still enforces the gzip budget.
  - The guard run against the bench output passes and does not enforce the gzip budget.
  - A bench build that imports `generateLevel` fails the guard. This is the falsifying case — prove it fails before trusting that it passes.
  - The forbidden identifier list is shared, not duplicated.
- **Verification:** `pnpm --filter @mowkoban/web run bundle-guard` and the new bench-guard script both exit 0 on a clean build; a deliberate temporary import makes the bench guard exit 1.

### U10. Bench e2e harness and specs

- **Goal:** End-to-end coverage that runs against the real bench artifact, proving the gate, the presets, and the absence of live-site side effects.
- **Requirements:** R1, R2, R5, R6, R9, R11. Covers AE1, AE2, AE3, AE4.
- **Dependencies:** U5, U6, U7.
- **Files:** `apps/web/playwright.bench.config.ts`, `apps/web/e2e/bench.spec.ts`, `apps/web/playwright.shared.ts`, `apps/web/package.json`.
- **Approach:** A third Playwright config whose `webServer` builds the bench and previews `dist-bench/`, spreading `sharedE2eConfig` so projects and permissions cannot drift. The bench build is the only artifact that can exercise bench behavior, exactly as the prod and dev configs each exist for the mode they describe. Because no API runs in this harness, each spec routes `GET /api/v1/owner/stats` to the status it is testing. Add the config to the `e2e` script.
- **Patterns to follow:** `apps/web/playwright.shared.ts` and the two existing configs; the reasoning is recorded in `docs/solutions/developer-experience/playwright-e2e-prod-build-cannot-exercise-dev-only-features.md`. Note the existing residual there: `&&` between configs short-circuits, so a failing earlier suite skips the later ones. Adding a third inherits that; call it out rather than silently extending the chain.
- **Test scenarios:**
  - With the owner-stats route returning 403, the bench shows Access denied and renders no frame. Covers AE2.
  - With it returning 401, the same. Covers AE1.
  - Navigating directly to the framed app document with a 403 also shows Access denied — the second door is closed. Covers R2, KTD5.
  - With a 200, the shell renders and the frame loads the app.
  - Selecting the phone-portrait preset makes the framed document report that viewport, and the arrow pad renders in its phone layout. Covers AE3, R5.
  - Selecting the largest-board scenario renders a 16x16 board in the frame. Covers AE4.
  - No service worker controls the bench document. Covers R9.
  - The build identity string is present and non-empty. Covers R8.
- **Verification:** `pnpm --filter @mowkoban/web e2e` runs all three harnesses green, and the same command is what CI runs.

### U11. Deploy procedure and runbook

- **Goal:** The promotion order is written down as commands an agent runs, with the isolation guarantees stated where someone will read them.
- **Requirements:** R13, R14, R15. Covers AE5.
- **Dependencies:** U8, U9, U10.
- **Files:** `docs/runbook.md`.
- **Approach:** Add a section for publishing the bench: build with the bench mode, run the bench bundle guard, and sync `apps/web/dist-bench/` to the bucket named by the `TestBucketName` output. No invalidation step — KTD9 disables edge caching on that behavior, so an invalidation would be a no-op, and printing one in the runbook would imply a staleness risk the design removed. State the promotion order from F3 — the bench first, the live site only after the owner's go. Record why the two publishes cannot interfere: different buckets, different invalidation paths, and a live sync whose `--delete` cannot reach the bench. Add a line to the existing live-deploy step noting that it no longer risks the bench, so nobody reintroduces a shared prefix later. Note that the bench carries no CDK context values of its own, so the context-loss warning in section 1 step 2 applies unchanged.
- **Test expectation: none — documentation.** The guarantees it describes are tested in U8 and U9.
- **Verification:** a reader following only the runbook can publish the bench and then the live site without consulting the plan; the isolation claims match what `infra/lib/edge-stack.ts` actually builds.

---

## Verification Contract

| Gate | Command | Applies to | Done signal |
|---|---|---|---|
| Types | `pnpm typecheck` | all units | exit 0 across every workspace |
| Lint | `pnpm lint` | all units | exit 0 |
| Unit tests | `pnpm test` | U2, U3, U4, U6, U7, U8, U9 | exit 0 across every workspace |
| End-to-end | `pnpm --filter @mowkoban/web e2e` | U5, U6, U7, U10 | all three harnesses green |
| Live bundle guard | `pnpm --filter @mowkoban/web run bundle-guard` | U1, U9 | exit 0, gzip budget respected |
| Bench bundle guard | the new bench-guard script from U9 | U1, U3, U9 | exit 0, no generator identifiers or source maps |
| Infra synth | `pnpm --filter @mowkoban/infra exec cdk synth` | U8 | synth succeeds with no AWS credentials |

Run the four repo-wide gates as written. A filtered subset is not the gate — see `docs/solutions/best-practices/local-rehearsal-of-a-ci-gate-is-not-the-gate.md`. There is no root `verify` script.

The falsification bar for this plan's two new guards: the bench bundle guard must be observed failing on a deliberate `generateLevel` import (U9), and the service-worker bypass must be observed failing before the bypass exists (U7). A guard that has never been seen red is not yet evidence.

---

## Definition of Done

**Global**

- Every gate in the Verification Contract passes locally and in CI.
- The live site's rendered behavior is unchanged except for the service-worker bypass in U7, and `apps/web/dist/` is byte-identical to a build from before this work aside from that change.
- The live distribution's default behavior still sends `frame-ancestors 'none'`.
- No generator or signature code appears in either build output.
- `cdk diff` against the deployed stack shows additions only — a new bucket, a new behavior, a new function, a new policy, a new output — and no destroy line on the site bucket, the puzzles bucket, or the default behavior.
- Abandoned experiments are removed. A bench is easy to leave half-built behind a flag; nothing that is not reachable from the shipped shell stays in the tree.

**Per unit**

- Each unit's own test scenarios pass, and each requirement it names is exercised by at least one of them.
- Acceptance Examples covered by automated tests: AE1 and AE2 in U2 and U10, AE3 in U5 and U10, AE4 in U3, U5 and U10, AE6 by the gate's deny-by-default behavior in U2.

**Verified by hand, not by a test — say so rather than implying coverage**

- AE5 is guaranteed by construction, not by an assertion. U8's synth tests prove the stack declares two separate buckets; they cannot prove that a live publish leaves the bench untouched, because that depends on the command an operator runs. Treating the synth snapshot as coverage for AE5 would be asserting a metric that stays green while the property fails. The real guarantee is that the live sync names the site bucket and `--delete` cannot cross a bucket boundary. Confirm it once, at the first deploy after this lands: publish the bench, publish the live site, then re-fetch the bench and confirm the unreleased build is still there.
- R7 needs a real phone. Open the bench URL on a signed-in phone and confirm the app is usable at that device's own viewport. No harness reproduces device pixel ratio, touch input, or the URL-bar collapse that moves `dvh`, which is the whole reason R7 is a separate requirement from R5.

**Ready to hand over**

- The runbook section in U11 is sufficient on its own to publish the bench and then the live site.
- The owner can open `mowkoban.com/test`, be admitted, switch to a phone preset, summon a 16x16 board, and see which commit is loaded.

---

## Risks & Dependencies

- **The service-worker change reaches every existing player.** U7 bumps `CACHE_VERSION`, which invalidates the shell cache for everyone and makes the next load slower. That is the intended cost of the bypass, but it is a live-user-visible effect from a change made for an internal tool, and it should ship with the same care as any other live deploy.
- **The gate is only as good as the endpoint it probes.** If `GET /api/v1/owner/stats` changes shape or moves, the bench denies everyone. That fails closed, which is the right direction, but it would be a confusing outage. The gate reads `API_PREFIX` from the contract package so a prefix change cannot silently desynchronize it.
- **The bench can drift from the live app.** The fake backend duplicates a response surface that already exists twice in the repo. If a contract shape changes and only the two existing copies are updated, the bench renders stale shapes and vets the wrong thing. Mirroring `apps/web/e2e/support/mocks.ts` closely keeps the drift visible; a shared handler map would be better and is worth revisiting if the third copy proves burdensome.
- **`pnpm e2e` grows a third harness behind `&&`.** A failing prod suite already skips the dev suite; it will now also skip the bench suite. The residual is recorded in `docs/solutions/developer-experience/playwright-e2e-prod-build-cannot-exercise-dev-only-features.md` and is not worsened in kind, only in degree.
- **Deploying the bench requires an AWS session.** Publishing is a manual step and depends on the owner running `aws login` in their own terminal, per the standing credential practice.

---

## System-Wide Impact

- **Cardinal invariants.** The hidden-optimal rule extends to a second shipped artifact. U9 is what keeps that true mechanically rather than by intention.
- **Security posture.** One behavior on the distribution will permit same-origin framing. Scoped to the bench bucket, it cannot affect the live app, but it is the first exception to a policy that has been uniform, and the synth test in U8 is what stops it spreading.
- **Analytics.** The counters the owner reads stay clean only because U6 suppresses the bench's beacon. Any future boot-time signal added to the app inherits the same obligation.
- **Deploy surface.** The project gains a second publish target. The runbook, not tribal memory, is where that lives.

---

## Sources / Research

- `services/api/src/counters/routes.ts:137-150` — the owner gate: the allowlist check, and the 403 that tells a signed-in visitor their own Google `sub` so access can be granted without any email lookup.
- `services/api/src/counters/routes.ts:235` — the `noindex` robots meta tag the bench documents mirror for R4.
- `services/api/src/lib/config.ts:25-31` — how `OWNER_SUB` is sourced from SSM and parsed into the allowlist.
- `services/api/src/auth/sessions.ts:22` — the session cookie is `__Host-session`; the prefix is why a subdomain cannot reuse the gate.
- `packages/api-contract/src/index.ts:11` — `API_PREFIX` is `/api/v1`; the gate reads it rather than hardcoding.
- `infra/lib/edge-stack.ts:18-27` — the site-wide content security policy, including the `frame-ancestors 'none'` that KTD3 works around without touching.
- `infra/lib/edge-stack.ts:134-183` — the distribution's behavior split and the `CfnOutput`s the deploy steps consume.
- `infra/lib/date-gate.js` and `infra/test/date-gate.test.ts` — the pattern for a tested CloudFront Function, which U8's prefix rewrite follows.
- `apps/web/src/main.tsx:33-35` — the service worker registered at root scope, which is why R9 and U7 exist.
- `apps/web/scripts/bundle-guard.mjs` — the guard that forbids generator and signature code in a shipped bundle; the reason KTD1 chose fixtures over a browser-side generator.
- `apps/web/dev/mock-api.ts` and `apps/web/e2e/support/mocks.ts` — the fake-backend response surface, already implemented twice; U4 mirrors rather than reinvents it.
- `apps/web/dev/generate-fixture.ts` — the build-time fixture-baking pattern U3 follows.
- `apps/web/playwright.shared.ts` — the shared harness fields and the six viewport projects whose sizes U5's presets should match.
- `packages/game-core/package.json` — `@mowkoban/game-core/generate` exports `generateLevel`; the package is dependency-free and safe under Node for U3.
- `packages/game-core/src/difficulty/bucket.ts:108-124` — the size ramp that makes 16x16 the largest board the calendar can ever serve.
- `docs/runbook.md` section 1 step 4 — the live publish, including the `--delete` that KTD2 removes as a hazard.
- `docs/solutions/developer-experience/playwright-e2e-prod-build-cannot-exercise-dev-only-features.md` — why the bench flag must not be `import.meta.env.DEV` and why U10 needs its own harness.
- `docs/solutions/developer-experience/vite-config-cannot-import-source-only-workspace-ts.md` — why fixtures are baked to JSON rather than imported at config time.
- `proxy-holds-while-the-property-fails.md` — why a scaled preview would have been a confident wrong answer. Currently on the `feat/mobile-arrow-pad` branch, not yet in `docs/solutions/` on this one.
- `docs/solutions/best-practices/local-rehearsal-of-a-ci-gate-is-not-the-gate.md` — why the Verification Contract names the repo-wide commands rather than filtered subsets.
- `docs/solutions/design-patterns/owner-access-sub-allowlist-self-service-grant.md` — the existing owner-grant pattern the gate reuses unchanged.
- Issue #23 in `DJRkod/mowkoban` — 16x16 legibility on phones, due before 2026-11-29. R11 and U3 exist partly so that board can be looked at before then.
