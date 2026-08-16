---
title: Open Beta Go-Live - Plan
type: feat
date: 2026-08-15
topic: open-beta-go-live
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Open Beta Go-Live - Plan

## Goal Capsule

- **Objective:** Bring Mowkoban fully online at mowkoban.com this weekend (2026-08-15/16) as a public Open Beta, then flip automatically to full launch with Monday 2026-08-17's puzzle. Includes the About page, beta-flagged result handling, the beta notice, the weekday grid-size difficulty ramp (Mon 6x6 → Sun 12x12), real API and publish Lambdas (currently stubs), the production `/solution` endpoint, and the AWS deployment itself.
- **Product authority:** The owner (Roger/Raymond Burt) holds go/no-go on launch and supplies the external accounts (AWS, Squarespace DNS, Google OAuth). This plan's Product Contract is the behavior authority; repo conventions govern style.
- **Execution profile:** Code units (U1–U9) are buildable and verifiable locally without AWS. U10 is the operational go-live run and requires the owner online for credentials, the Squarespace nameserver change, and the Google OAuth client.
- **Stop conditions:** Stop and surface — do not guess — if: AWS credentials or the OAuth client cannot be obtained; `cdk deploy` fails in a way the runbook doesn't cover; a D-check fails against the live stage; or generation cannot produce valid 11x11/12x12 boards within reasonable runtime (see U6).

---

## Product Contract

Product Contract preservation: changed — added R16–R20 and AE7–AE8 (weekday size ramp, notice surfaces, beta-result visibility — all user-confirmed in session); reworded AE6 (beta and lateness are independent flags; the beta note takes display precedence). R1–R15, AE1–AE5, and all Key Decisions unchanged.

### Summary

Deploy the full stack to AWS and serve it at mowkoban.com, live for everyone through the weekend as an Open Beta: every feature works, but results on puzzle dates before 2026-08-17 are flagged beta and never count toward streaks, stats, or history. A topbar "Open Beta" badge and a result-screen note explain this until Monday's puzzle — the first official one — flips everything over with no human action. An About page crediting the authors lands to the right of Account, and the weekly difficulty ramp becomes grid size: Monday 6x6 through Sunday 12x12.

### Key Decisions

- **Launch flips by puzzle date, not by redeploy.** The single boundary — puzzle dates before 2026-08-17 are beta — drives the badge, the result note, and result flagging. Nobody deploys anything on Monday. (session-settled: user-directed — chosen over a manual Monday redeploy and over auto-flip-with-override: no one has to be awake, one boundary decides everything.)
- **Beta results record, flagged.** Scores submit through the real pipeline and are marked beta, permanently excluded from streaks/stats/history the way late results already are. (session-settled: user-directed — chosen over not submitting at all and over record-then-wipe: the developer beta exercises the real submit path while launch data stays clean.)
- **Beta notice is the topbar badge plus a result-screen note.** Reuses the established mode-badge visual style; no banner, no interstitial. (session-settled: user-directed — chosen over a full-width banner and a one-time modal: always visible, zero layout invention.)
- **DNS delegates from Squarespace to Route 53 now.** One-time nameserver change today; site usable at the CloudFront URL immediately and at mowkoban.com once propagation lands. Squarespace remains registrar only. (session-settled: user-directed — chosen over a CloudFront-URL-only beta and over manual Squarespace records: propagation burns off during the beta window instead of on launch morning, and Squarespace cannot host the app or its backend.)
- **PH theme ships publicly as real art.** The PH theme is hand-authored, not a placeholder in the prohibited sense; the runbook's cutover rule is reworded to what it always meant — no AI-generated art is ever served. (session-settled: user-directed — the user corrected the runbook's framing; chosen over holding launch for new art.)
- **One plan owns the whole go-live.** (session-settled: user-directed — chosen over splitting product changes from the deployment track.)
- **The weekly difficulty ramp is grid size.** One square board size per weekday — Monday 6x6 through Sunday 12x12 — replacing score-percentile bucketing; the seed algorithm is the Mathematica generator in `Algorithm/Mowkoban.nb`, already ported to the TypeScript pipeline. (session-settled: user-directed — grid size chosen over the existing score-percentile ramp: "increase grid size by 1" per day is the intended difficulty model.)
- **Beta days obey the weekday size rule.** Saturday 2026-08-15 serves 11x11, Sunday 2026-08-16 serves 12x12. (session-settled: user-directed — chosen over gentler special-case beta boards.)

### Requirements

**About page**

- R1. An About view exists, reachable from a topbar nav entry labeled "About" placed immediately to the right of Account.
- R2. The About page reads: "Art and code by Roger Burt and Raymond Burt. Inspired by https://pudding.cool/2026/06/mow/" — with the URL rendered as a working link.

**Open Beta result handling**

- R3. A result for any puzzle date before 2026-08-17 is recorded flagged as beta and is permanently excluded from streak derivation, stats aggregates, and history — the same never-counts treatment late results receive today.
- R4. Beta status is decided server-side from the puzzle date; clients display beta state but never decide it.
- R5. Beta exclusion survives account claiming: a beta result claimed into an account still never counts.
- R6. Every other feature is fully live during the beta — scored play, sign-in, claiming, stats, archive, friends, sharing. Nothing is disabled or degraded.
- R20. Beta results stay visible to their player (archive list and recap, tagged as beta) and to friends during the beta weekend; the exclusion applies to counting only, never to display.

**Beta notice**

- R7. While the current puzzle date is before 2026-08-17, a persistent "Open Beta" badge shows in the topbar on every view, in the existing mode-badge visual style.
- R8. During the beta, the result screen tells the player their result will not count toward streaks or history.
- R9. From 2026-08-17 onward the badge and the result note are absent, with no deploy or human action required.
- R19. The badge links to the About page, and the pre-game Ready screen carries a one-line beta explanation, so a first-time visitor learns what "Open Beta" means before finishing a puzzle.

**Launch flip**

- R10. Monday 2026-08-17's puzzle is the first official puzzle. The same puzzle-date boundary that flags beta results also controls the notice, so counting and messaging can never disagree.

**Difficulty ramp**

- R16. Each weekday serves one square board size: Monday 6x6, Tuesday 7x7, Wednesday 8x8, Thursday 9x9, Friday 10x10, Saturday 11x11, Sunday 12x12.
- R17. The beta days follow the same rule: 2026-08-15 (Saturday) is 11x11, 2026-08-16 (Sunday) is 12x12.
- R18. The generator produces valid, solver-verified boards at the new 11x11 and 12x12 sizes before any are banked or published.

**Deployment and DNS**

- R11. The full stack — infrastructure, API, web app, and a published puzzle calendar covering the beta days onward — is deployed to AWS following the launch runbook sequence (docs/runbook.md).
- R12. mowkoban.com is served via a Route 53 hosted zone; the nameserver delegation from Squarespace is initiated at the start of execution, and the site is reachable at its CloudFront URL while propagation completes.
- R13. A real Google OAuth client (created by the owner during execution) replaces the dev fallback client ID, with mowkoban.com as an authorized origin, so sign-in and claiming work from day one of the beta.
- R14. The runbook's deployed-stage checks (D1–D17, all currently PENDING-DEPLOY) are executed against the live stage and recorded.
- R15. The runbook's cutover rule is reworded from "placeholder assets are never publicly served" to the intended prohibition — AI-generated art is never served — and notes that the hand-authored PH theme is approved for public serving.

### Key Flows

- F1. Beta play
  - **Trigger:** A visitor completes and submits a puzzle on 2026-08-15 or 16.
  - **Steps:** The Ready screen carries the one-line beta explanation; the topbar shows the Open Beta badge (linking to About) throughout; score submits through the normal pipeline; the server records it flagged as beta; the result screen shows the score plus the beta note.
  - **Outcome:** The player sees their result; their streak, stats, and history are untouched, now and forever.
  - **Covers R3, R4, R6, R7, R8, R19.**
- F2. Launch flip
  - **Trigger:** 2026-08-17's puzzle becomes the current puzzle.
  - **Steps:** Nothing is deployed and nobody acts. The badge and result note no longer render; the day's result records official.
  - **Outcome:** Monday is day one — the first result that can start a streak and appear in history.
  - **Covers R9, R10.**
- F3. Go-live sequence
  - **Trigger:** Execution begins (today).
  - **Steps:** Owner changes nameservers at Squarespace to the new Route 53 zone; owner provides AWS credentials and creates the Google OAuth client; stacks deploy; puzzle calendar publishes; web app builds and syncs; deployed-stage checks run; mowkoban.com resolves once propagation lands (CloudFront URL usable meanwhile).
  - **Outcome:** The site is fully live and publicly reachable, in Open Beta.
  - **Covers R11, R12, R13, R14.**

### Acceptance Examples

- AE1. **Covers R3, R4.** Given a visitor submits a completed puzzle for 2026-08-15, when their stats are fetched, then games played, streak, and history all read as if the game was never played — while the submission itself succeeded and the result screen showed their score.
- AE2. **Covers R3, R10.** Given a player played both beta days and then Monday 2026-08-17 and Tuesday the 18th, when their streak is derived on Tuesday, then it is 2 (Monday and Tuesday); the beta days neither extend nor break it, and history lists only the official days.
- AE3. **Covers R5.** Given an anonymous player recorded beta results and later signs in and claims them, then the claimed beta results remain excluded from streaks, stats, and history.
- AE4. **Covers R7, R9.** Given any view is open on 2026-08-16, then the Open Beta badge is visible; given the same view on 2026-08-17, then no badge or beta note appears anywhere.
- AE5. **Covers R7.** Given a player replays a completed beta-day board (replay already shows "Replay — not scored"), then both statuses are simultaneously discernible — the beta badge does not vanish because replay mode is active, and vice versa.
- AE6. **Covers R3.** Given any result is recorded for a pre-launch puzzle date — even months later via the archive — then it never counts toward streaks, stats, or history. Beta and lateness are independent flags: a beta-window submission records `late:false, beta:true`; when both apply, the beta note takes display precedence.
- AE7. **Covers R20.** Given a player who recorded a beta result revisits that date in the archive after launch, then the date shows their completed result (recap) tagged as beta — never an open "Play" state that would let them re-submit into a rejection.
- AE8. **Covers R3, R6, R8.** Given a beta result, then the result screen's streak slot and the share card's streak segment are absent entirely — never "streak 0" and never a streak number that will vanish at launch.
- AE9. **Covers R19.** Given the Ready screen on a beta date, then it shows the one-line beta explanation and the topbar badge links to `#/about`; given 2026-08-17 or later, then both are absent.

### Scope Boundaries

- No Monday data wipe or migration — beta rows stay in the results table, flagged and excluded forever.
- No manual beta on/off override; slipping the launch date requires a code change and redeploy (accepted in dialogue).
- Ads remain off (existing `adsEnabled = false` stands).
- No new art themes, sound work, or theme-switcher changes in this work.
- No beta feedback form, telemetry, or announcement/email machinery.

### Deferred to Follow-Up Work

- Weekly recalibration automation: the recalibrate job's Lambda stays a stub; nothing depends on it at launch.
- A `CfnOutput`-driven deploy script that fully automates the web sync/invalidate step (U7 adds the outputs; scripting around them can come later).

### Dependencies / Assumptions

- The owner has an AWS account and will provide working credentials to the executing session (mechanism — e.g. `aws configure` — settled at execution).
- The owner has Squarespace DNS access for mowkoban.com and will perform the nameserver change.
- The owner creates the Google OAuth client in Google Cloud Console during execution and supplies the client ID.
- The game's existing puzzle-date semantics are the timezone authority: puzzle identity is the client-local calendar date (apps/web/src/attempt/date.ts), and server lateness uses the anywhere-on-Earth window (services/api/src/score/window.ts). The beta boundary adds no new clock — it is a lexicographic ISO-date comparison.
- Nameserver propagation timing is outside our control; the CloudFront URL is the fallback beta address until mowkoban.com resolves.
- Generation at 11x11/12x12 is assumed tractable with the existing solver; U6 verifies before banking (stop condition if not).

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Beta is a derived predicate from one shared constant — no stored flag.** `packages/api-contract` exports `OPEN_BETA_END_DATE = '2026-08-17'` and `isBetaDate(date)` (lexicographic `date < OPEN_BETA_END_DATE`; ISO dates make string order chronological, the same trick used at `apps/web/src/attempt/AttemptFlow.tsx:134`). The server computes `beta` wherever it already reads `late` and returns it on the wire; nothing is written to DynamoDB, so rows recorded before this code deploys are classified identically and there is no backfill. Instantiates the "launch flips by puzzle date" Key Decision. (session-settled: user-approved — derived rule chosen over a stored attribute: five read paths would need the attribute *and* a backfill story, while the predicate is pure.)
- KTD2. **Exclusion surface is exactly: streak derivation and stats aggregates.** An `isOfficial(row)` helper (`!row.late && !isBetaDate(row.date)`) replaces the bare `!late` checks at both streak sites (`services/api/src/stats/streak.ts:79` anchor, `:84` gap) and the stats history filter (`services/api/src/stats/routes.ts:57`). **Not** applied to: the friends display filter (`services/api/src/friends/routes.ts:265` — friends still see each other's beta results, R20/R6), the `/results` archive list or `/result` recap (beta rows stay visible, tagged), or `bumpAggregate` (`services/api/src/score/routes.ts:202` — beta results intentionally feed the per-date counters; they cover pre-launch dates only and are useful recalibration data). (session-settled: user-approved — visible-but-not-counted chosen over hiding beta rows, which would strand a beta player's own games as archive dead ends.)
- KTD3. **Beta results carry no streak.** When a submission or result is beta, the API omits the `streak` field from `ScoreSubmitResponse`/`ResultResponse`. The client result screen's streak slot and the share card's flame segment already render only when `streak` is present (`apps/web/src/attempt/share.ts:31`), so absence is the whole fix — no "streak 0", no vanishing streak. (session-settled: user-approved.)
- KTD4. **Two beta-display channels, deliberately different sources.** Recorded-outcome messaging (result-screen note, archive tag, recap note) renders only from the server's `beta` wire field — never from a clock. The ambient topbar badge is client-derived (`dateForToday() < OPEN_BETA_END_DATE`) and is a **separate element in `app.tsx`**, not the existing `data-slot="mode"` span — Replay's imperative slot writes clear that span on cleanup (`apps/web/src/attempt/AttemptFlow.tsx:713-716`) and would wipe a shared badge (AE5). The badge is an anchor to `#/about` (R19).
- KTD5. **Weekday size ramp replaces score-percentile bucketing.** `services/pipeline/src/generate.ts` PROFILES become seven square profiles keyed by weekday (6x6 Monday … 12x12 Sunday, with density/tall-grass variation *within* each size for variety); the pool bucket for a level is its profile's weekday, replacing the percentile bucketing in `packages/game-core/src/difficulty/bucket.ts`. Difficulty scoring survives to order candidates within a pool. The previously generated bank is regenerated under the new profiles before first publish — nothing is deployed, nothing is lost. (session-settled: user-directed — grid size is the difficulty model; beta days follow the rule.)
- KTD6. **Replace the stub Lambdas with real bundled functions — API and daily publish; recalibrate stays a stub.** `infra/lib/api-stack.ts` currently wires a placeholder (`infra/lib/stub-fn.ts`) with no env, no grants; same for the jobs stack. The API Lambda bundles `services/api` (esbuild via CDK NodejsFunction or equivalent) with the env contract from `services/api/src/lib/config.ts:37-62` and DynamoDB grants; the publish Lambda bundles the pipeline's publish path with S3/DynamoDB grants on the existing 03:00 UTC schedule. (session-settled: user-directed — publish automation built now, chosen over a manual daily-publish stopgap.)
- KTD7. **The Route 53 hosted zone is created manually before `cdk deploy`; CDK looks it up.** `infra/lib/edge-stack.ts:117` uses `HostedZone.fromLookup` — it does not create the zone. Execution order is **two-phase — the domain flag never gates the first deploy**: create zone → read its four NS records → owner changes Squarespace nameservers → `cdk deploy --all` *without* the domain flag (the distribution comes up on `*.cloudfront.net` immediately; with `domainEnabled=true` CloudFormation would wait on ACM DNS validation, which cannot complete until delegation propagates — serializing the whole go-live behind the slowest step) → once the registry serves the Route 53 nameservers, redeploy the edge stack with `--context domainEnabled=true` (in-place update adds the certificate and alias; the CloudFront URL is unchanged). U7 adds `CfnOutput`s (nameservers, site bucket, distribution ID, CloudFront domain) so the runbook's sync/invalidate steps stop relying on console archaeology.
- KTD8. **`GET /solution` becomes a real production route.** The client already calls it (`apps/web/src/attempt/api.ts:43`) but it exists only in the dev mock — in production the archive's optimal-route reveal would 404. Gate is **global, then per-identity**: the date must be archived — no identity anywhere can still record an official result for it — AND this identity must hold a recorded result for it (beta rows satisfy that second precondition). A per-identity-only gate would let a same-day finisher pull the live optimal route while others are still playing. Mirrors the dev mock's contract (`apps/web/dev/mock-api.ts:112-116`, archived dates only).
- KTD9. **Service worker `CACHE_VERSION` bumps v2 → v3 with this deploy.** The badge and all beta messaging evaluate at runtime from the shared constant, so even a stale cached shell flips correctly on the date; the bump exists because this deploy changes shell code (per the rule in `apps/web/src/sw.ts:9-10`).
- KTD10. **The beta boundary is testable on both sides, by construction.** Client date access and e2e mocks take an injectable date (the e2e mock harness already computes `late` from `localToday()` at `apps/web/e2e/support/mocks.ts:71`), so unit and e2e specs pin fixed dates on each side of 2026-08-17 rather than inheriting the real clock — otherwise the suite's behavior silently flips on launch day. Every new exclusion/notice guard gets a one-time mutation check (delete the predicate → the guard must go red), per docs/solutions/best-practices/falsifiable-verification-guards.md.
- KTD11. **The CSRF origin check becomes an allowlist for the beta window.** The API rejects every non-GET request whose Origin is not exactly `SITE_ORIGIN` (`services/api/src/lib/http.ts:186`) — with a single value, players at the CloudFront fallback URL could load puzzles but not submit, sign in, or claim for the entire propagation window, and the likely live "fix" would weaken CSRF for the whole site. Instead: `SITE_ORIGIN` accepts a comma-separated list parsed into `siteOrigins: string[]` (`services/api/src/lib/config.ts`), membership-checked in http.ts; U10 sets mowkoban.com plus the CloudFront domain once the deploy reveals it (a Lambda env update, no code redeploy); a test asserts any third origin still 403s; the runbook records removing the CloudFront entry (from the allowlist and the OAuth client) after DNS stabilizes.

### High-Level Technical Design

The beta boundary is one constant with two consumption channels — recorded truth from the server, ambient display from the client clock:

```mermaid
flowchart TB
  C[packages/api-contract\nOPEN_BETA_END_DATE + isBetaDate]
  C --> S[services/api\nsubmit / result / results:\ncompute beta per row]
  C --> B[apps/web app.tsx\nbadge: dateForToday < end]
  S --> W[wire fields: beta, streak omitted when beta]
  W --> N[result-screen note\narchive tag / recap note\nshare card without flame]
  B --> A[topbar badge -> links #/about]
  S --> X[isOfficial = !late && !isBetaDate\nstreak.ts + stats history only]
  X --> E[friends display, /results, /result:\nNOT filtered - visible, tagged]
```

Go-live sequencing (U10) — the long pole starts first, and the domain flag never gates the first deploy:

```mermaid
flowchart TB
  Z[Create Route 53 zone\nread NS records] --> NS[Owner: Squarespace\nnameserver change]
  Z --> P[Scoped IAM credentials\nSSM params + OAuth client]
  P --> D1[cdk deploy --all, no domain flag\nCloudFront URL live immediately]
  D1 --> ORG[set origin allowlist env +\nadd CloudFront origin to OAuth client]
  D1 --> PIPE[pipeline generate /\nassign-calendar / publish]
  D1 --> WEB[web build + bundle-guard\nsync dist + invalidate]
  ORG --> CHK[D-checks vs CloudFront URL\nincl. sign-in + submission]
  PIPE --> CHK
  WEB --> CHK
  NS -.registry + propagation hours.-> D2[redeploy edge stack\ndomainEnabled=true\nACM validates, alias attaches]
  D2 --> CHK2[re-verify at mowkoban.com\nthen retire CloudFront origin]
```

---

## Implementation Units

### U1. Shared beta constant and wire-contract fields

- **Goal:** One source of truth for the launch boundary, visible to client, server, and tests.
- **Requirements:** R4, R10. Cites KTD1.
- **Dependencies:** None.
- **Files:** `packages/api-contract/src/beta.ts` (new: `OPEN_BETA_END_DATE`, `isBetaDate`), `packages/api-contract/src/index.ts` (export), `packages/api-contract/src/score.ts` (`beta?: boolean` on `ScoreSubmitResponse`, `ResultResponse`, `ResultListEntry`; doc comments noting `streak` is omitted when beta), `packages/api-contract/src/stats.ts` (extend the "official (late:false) only" doc comments to cover beta).
- **Approach:** Lexicographic ISO comparison; no Date parsing, no timezone. Contract fields optional so old cached clients tolerate absence.
- **Test scenarios:** In `services/api/test` (lands with U2): `isBetaDate('2026-08-15')` and `'2026-08-16'` true; `'2026-08-17'` and `'2026-08-18'` false; a malformed date does not throw.
- **Verification:** `pnpm typecheck` clean; consumers in U2/U4 compile against the new fields.

### U2. Server-side beta semantics

- **Goal:** Beta results record and read exactly per KTD2/KTD3 — excluded from counting, visible everywhere else, no streak.
- **Requirements:** R3, R4, R5, R6, R20. Covers AE1, AE2, AE3, AE6. Cites KTD1–KTD3.
- **Dependencies:** U1.
- **Files:** `services/api/src/stats/streak.ts`, `services/api/src/stats/routes.ts`, `services/api/src/score/routes.ts`, `services/api/src/friends/routes.ts` (beta-aware streak only — display filter untouched), `services/api/src/lib/config.ts` + `services/api/src/lib/http.ts` (origin allowlist, KTD11), tests in `services/api/test/` (`score.test.ts`, `stats.test.ts`, `friends.test.ts`, `claim.test.ts` or their actual names).
- **Approach:** Add `isOfficial(row)` beside the streak derivation; apply at streak anchor + gap and the stats history filter. Submit/result/results responses set `beta: isBetaDate(date)` and omit `streak` when beta. `bumpAggregate` untouched (intentional, KTD2). Claim path needs no code change — exclusion is date-derived — but gets tests. Per KTD11, generalize the CSRF check: `SITE_ORIGIN` parses as a comma-separated list into `siteOrigins: string[]`; the http.ts non-GET check tests membership.
- **Test scenarios:** Covers AE1: beta-date submit succeeds, response has `beta: true` and no `streak`; stats afterward show zero games. Covers AE2: mixed history (beta 15th/16th + official 17th/18th) derives streak 2; beta days neither anchor nor break. Covers AE3: claim transfers beta rows; claimed stats still zero. Covers AE6: archive-window submission for a beta date after launch records `late` per existing rules and `beta: true`. Friends: a friend's beta result is returned (not filtered) with no streak claim. Edge: result exactly on `2026-08-17` is official. Origin allowlist (KTD11): both configured origins pass the non-GET check; a third origin still 403s. Falsifiability (KTD10): with `isOfficial` reverted to `!late`, the AE1/AE2 tests fail — run once, then restore.
- **Verification:** `pnpm --filter @mowkoban/api test` green; mutation check performed and noted in the commit message.

### U3. Production /solution endpoint

- **Goal:** The archive's optimal-route reveal works against the real API, honoring the hidden-optimal rule.
- **Requirements:** R6. Cites KTD8.
- **Dependencies:** U1 (beta rows count as results for the gate).
- **Files:** `services/api/src/` new route module (mirror the route-registration pattern in `services/api/src/index.ts`), `services/api/test/` new test file.
- **Approach:** GET `/solution?date=` returns the stored optimal route only when the date is archived — no identity anywhere can still record an official result for it — and this identity holds a result for it; otherwise 404 (KTD8). Match the dev mock's response shape (`apps/web/dev/mock-api.ts:111-120`). The route is persisted: the bank day item carries `solution` (cells + directions) per `services/pipeline/src/layout.ts:46`, and publish strips it from public files only — the handler reads the day item from the bank table and returns its directions.
- **Test scenarios:** Pre-archival date → 404 (hidden-optimal rule). Live date → 404 even for an identity that already submitted, on both beta and post-launch dates (the per-identity-vs-global divergence case). Archived date with a beta result → 200 with route. Archived date, no result for identity → 404. Anonymous identity honored via `x-anon-id`.
- **Verification:** `pnpm --filter @mowkoban/api test` green; the client's existing call path renders `OptimalPath` against the real handler in an integration-style test or e2e mock parity check.

### U4. Client beta surfaces

- **Goal:** Every beta message renders from the right source (KTD4), and no streak appears for beta results.
- **Requirements:** R7, R8, R9, R19, R20. Covers AE4, AE5, AE6 (display precedence), AE7, AE8. Cites KTD3, KTD4.
- **Dependencies:** U1, U2 (wire fields), U5 (About route exists for the badge link).
- **Files:** `apps/web/src/app.tsx` (badge element), `apps/web/src/layout/shell.css` (badge style — reuse `.topbar__mode` pill treatment under a new class), `apps/web/src/attempt/AttemptFlow.tsx` (ResultSummary beta note; Ready-screen line; recap path), `apps/web/src/attempt/share.ts` (no change expected — verify flame renders only when `streak` present), `apps/web/src/archive/ArchiveView.tsx` (beta tag beside the late tag; banner reads from the result rather than asserting "late" unconditionally), `apps/web/src/account/` claim confirmation copy, tests: `apps/web/test/shell.test.tsx`, `apps/web/test/attempt.test.tsx`, `apps/web/test/archive.test.tsx` (or actual names), share test.
- **Approach:** Badge = reactive element in `app.tsx` beside the mode slot, `<a href="#/about">Open Beta</a>`, visible when `dateForToday() < OPEN_BETA_END_DATE`; make the date function injectable (parameter or test seam) so unit tests pin both sides. The badge is a real interactive control, not a passive pill: the new class extends the mode-pill visuals but adds the repo's 44px minimum hit area (mirror the `.topbar__themes button` pattern and its documented rationale) plus explicit hover and focus-visible styling. Result note/tag/recap read `result.beta` only. Ready screen gains one sentence ("Open Beta — results before Monday 17 Aug don't count toward streaks or history.").
- **Test scenarios:** Covers AE4: badge present with injected date 2026-08-16, absent with 2026-08-17. Covers AE5: badge remains while replay fills and clears the mode slot. Covers AE8: ResultSummary with `beta: true` shows note, no streak slot; share text has no flame. Covers AE7: archive row with a beta result renders recap state + beta tag. Display precedence: `late:true, beta:true` shows the beta note. Ready screen line present during beta dates only. Falsifiability: delete the badge's date comparison → shell test goes red (run once).
- **Verification:** `pnpm --filter @mowkoban/web test` green; manual `pnpm dev` spot-check with the dev mock (U8 makes the mock beta-aware).

### U5. About view

- **Goal:** The About page per R1/R2.
- **Requirements:** R1, R2.
- **Dependencies:** None.
- **Files:** `apps/web/src/router.ts` (add `about` to `VIEW_NAMES`), `apps/web/src/app.tsx` (`NAV_ITEMS` after `account`; `DEFAULT_VIEWS`), `apps/web/src/about/AboutView.tsx` (new; mirror `apps/web/src/legal/PrivacyView.tsx`, `data-testid="view-about"`), `apps/web/test/shell.test.tsx` (nav list gains About), `apps/web/test/about.test.tsx` (new; mirror `apps/web/test/privacy.test.tsx`).
- **Approach:** Exact credit text with the Pudding URL as `<a href>` (external link, `rel="noopener"`). Check narrow-viewport topbar wrap with the 5th nav item plus badge (the `.topbar` already flex-wraps).
- **Test scenarios:** Nav renders About after Account; `#/about` mounts the view; the view contains the exact credit sentence and a link with `href="https://pudding.cool/2026/06/mow/"`.
- **Verification:** `pnpm --filter @mowkoban/web test` green.

### U6. Weekday grid-size difficulty ramp

- **Goal:** Generation and calendar assignment serve one square size per weekday, 6x6 Monday through 12x12 Sunday, beta days included.
- **Requirements:** R16, R17, R18. Cites KTD5.
- **Dependencies:** None (parallel to U1–U5); blocks U10's pipeline run.
- **Files:** `services/pipeline/src/generate.ts` (PROFILES → seven square sizes with per-size density/tall-grass variants; profile → weekday mapping), `packages/game-core/src/difficulty/bucket.ts` (bucket by profile weekday instead of score percentile — keep `weekdayOfDate` unchanged), `packages/game-core/test/difficulty.test.ts`, `services/pipeline/test/` updates, possibly `services/pipeline/src/assign.ts` (unchanged if pools are still keyed by weekday).
- **Approach:** Keep difficulty scoring to order candidates within a weekday pool. Regenerate the bank from scratch under the new profiles (existing pool items were bucketed by percentile and mix sizes within a day). Verify solver runtime and rejection rate at 11x11/12x12 before banking (stop condition: if generation can't produce valid boards at those sizes in reasonable time, stop and surface — do not ship smaller boards silently). 12x12 mobile acceptance: on a 375px-wide reference viewport, tiles must render at least 30px square (the board grid auto-fills the content column, so 144 cells will otherwise shrink well under the repo's 44px touch baseline); if the minimum can't be met inside the column, let the board exceed the content column with horizontal scroll rather than shrinking tiles further. The engine is size-agnostic but the UI has never shown 144 cells.
- **Execution note:** Run a small generation batch at 11x11 and 12x12 first, before touching the bucketing — the sizes are the risk, not the mapping.
- **Test scenarios:** Every generated profile is square and in 6..12; a level's pool bucket equals its profile's weekday; `weekdayOfDate('2026-08-15')` → Saturday bucket serves an 11x11 board, `'2026-08-16'` → 12x12, `'2026-08-17'` → 6x6; assign-calendar fills each date from its weekday pool; generated 11x11/12x12 boards pass `validateLevel` with a known optimal.
- **Verification:** `pnpm --filter @mowkoban/game-core test` and pipeline tests green; a dry-run batch (`pnpm --filter @mowkoban/pipeline run generate -- --dry-run ...`) reports healthy bucket counts for all seven sizes. From the small 11x11/12x12 batch, record per-size acceptance rate and wall-clock cost and extrapolate the full-bank generation runtime as an explicit go/no-go number before U10 — the per-board stop condition alone would not trip on a slow-but-working generator, and the whole bank sits on the launch-day critical path.

### U7. Real Lambdas, grants, and stack outputs

- **Goal:** The deployed API actually runs `services/api`, the daily publish actually publishes, and the stacks expose the identifiers the deploy steps need.
- **Requirements:** R11. Cites KTD6, KTD7.
- **Dependencies:** U6 (publish Lambda bundles the final pipeline behavior); U2/U3 (API Lambda bundles the final API).
- **Files:** `infra/lib/api-stack.ts`, `infra/lib/jobs-stack.ts`, `infra/lib/stub-fn.ts` (retire for these two functions; recalibrate keeps it), `infra/lib/edge-stack.ts` + `infra/lib/data-stack.ts` (CfnOutputs: nameservers, site bucket, distribution ID, CloudFront domain, table names), `infra/test/synth.test.ts` (snapshot updates), `infra/package.json` (bundling deps if needed).
- **Approach:** Bundle with CDK's Node function construct (esbuild) against each service's entry point; wire the env contract from `services/api/src/lib/config.ts:37-62` (GOOGLE_CLIENT_ID, SITE_ORIGIN, ORIGIN_VERIFY_SECRET, OWNER_SUB, TABLE_*, FLAG_MS_PER_MOVE) sourced from SSM/context per the runbook; grant least-privilege DynamoDB/S3 access. Publish Lambda: pipeline publish (+verify) on the existing 03:00 UTC rule with S3 write to the puzzles path and bank-table read/write. The workspace-TS pitfall from docs/solutions/developer-experience/vite-config-cannot-import-source-only-workspace-ts.md applies to CDK config-time code — bundle at synth via esbuild rather than importing source-only workspace modules into stack definitions.
- **Test scenarios:** `pnpm --filter @mowkoban/infra test` — synth snapshot shows real function assets, env keys present, grants attached, outputs exported; date-gate test unchanged.
- **Verification:** `pnpm --filter @mowkoban/infra run synth` succeeds; synth snapshot reviewed, not blindly accepted.

### U8. Harness, service worker, and dev-mock beta parity

- **Goal:** The boundary is provable on both sides in every harness, and the PWA shell updates cleanly at go-live.
- **Requirements:** R9, R14 (test-side), R19. Cites KTD9, KTD10.
- **Dependencies:** U4, U5.
- **Files:** `apps/web/src/sw.ts` (CACHE_VERSION v3), `apps/web/dev/mock-api.ts` (submit sets `beta: isBetaDate(date)`, omits streak when beta; `/solution` parity), `apps/web/e2e/support/mocks.ts` (`beta` computed beside `late`; `MockOptions` date override), new `apps/web/e2e/beta.spec.ts` + About coverage in an existing shell spec — both in the **prod** Playwright config (nothing here is DEV-gated; per docs/solutions/developer-experience/playwright-e2e-prod-build-cannot-exercise-dev-only-features.md), `apps/web/e2e/offline-shell.spec.ts` (About route offline check if shell nav covers it).
- **Approach:** E2e pins the browser clock with Playwright's `page.clock.setFixedTime(...)` (badge side) plus the mock layer's date override (wire side) — the injectable-date parameter stays a unit-test seam only, so no test hook ships in production code. One spec per side of the boundary keeps the suite stable before and after 2026-08-17 (KTD10). Dev mock keeps `pnpm dev` demoable during and after the beta window.
- **Test scenarios:** E2e: badge + Ready-screen line + result note on a pinned beta date; all three absent on a pinned post-launch date; About reachable from nav and shows the credit link; share sheet text has no flame on a beta result. SW: version constant is `v3`.
- **Verification:** `pnpm e2e` green (prod + dev configs); bundle-guard still under budget.

### U9. Runbook and docs amendments

- **Goal:** The runbook matches reality before U10 executes from it.
- **Requirements:** R15, R14. Cites KTD7.
- **Dependencies:** U6, U7 (the ramp is final and stack outputs exist to reference).
- **Files:** `docs/runbook.md`, `AGENTS.md` (only if the sprite/theme invariant text is touched — likely not), `CONCEPTS.md` (no change expected; Open Beta / Beta result already defined).
- **Approach:** Reword the cutover rule (AI-generated art prohibition; PH approved — R15). Add the hosted-zone-creation + Squarespace-delegation pre-step and the two-phase domain deploy (KTD7). Document the origin-allowlist env (KTD11) including the post-DNS teardown of the CloudFront entry from the allowlist and the OAuth client. Replace console-archaeology sync steps with the new CfnOutputs. Add D-checks: `/solution` behaves per the hidden-optimal rule against the live stage; publish Lambda ran and topped up the horizon; weekday sizes verified on live puzzle files (spot-check Sat=11x11, Mon=6x6).
- **Test scenarios:** Test expectation: none — documentation unit; correctness is verified by U10 executing the amended runbook.
- **Verification:** Runbook steps cross-checked against actual stack outputs and commands during U10.

### U10. Go-live execution

- **Goal:** The site is live: infrastructure deployed, puzzles published, web synced, checks recorded, DNS delegated.
- **Requirements:** R11, R12, R13, R14. Covers F3. Cites KTD7.
- **Dependencies:** U1–U9 all landed; owner present.
- **Files:** No repo files beyond recording D-check results in `docs/runbook.md`.
- **Approach (ordered, long pole first; two-phase domain per KTD7):** (1) Owner provides AWS credentials from a dedicated IAM identity (not root) scoped to deployment needs — the access key is deactivated or deleted as the final U10 step and that is recorded with the D-checks. Create the Route 53 hosted zone for mowkoban.com; hand the owner the four NS records for the Squarespace nameserver change — start propagation immediately. (2) Owner creates the Google OAuth client with authorized origin `https://mowkoban.com` only — the client ID is the deploy input; the CloudFront origin cannot exist yet. Set SSM params and deploy-time env (origin-verify secret, OWNER_SUB, client ID, origin allowlist). (3) `cdk bootstrap` (us-east-1) and `cdk deploy --all` **without** the domain flag — the distribution comes up on `*.cloudfront.net` immediately. Then, from the new outputs: set the origin allowlist to mowkoban.com + the CloudFront domain (KTD11), and have the owner add the CloudFront origin to the OAuth client now that it exists (Google origin changes can lag minutes-to-hours — an expected wait, not a failure). (4) Pipeline: `generate`, `assign-calendar --years 3 --start 2026-08-15`, `publish`, `verify` — if U6's extrapolated full-bank runtime demands, fall back to a shorter initial horizon (e.g. `--years 0.25`) at go-live and extend the calendar in a follow-up run off the critical path. (5) Web: build + bundle-guard, sync `apps/web/dist/` to the site bucket (from the new outputs), invalidate `/*`. (6) Execute D1–D17 plus the new D-checks against the CloudFront URL, including a sign-in from the CloudFront URL and a real state-changing submission. (7) Once `dig NS mowkoban.com` shows the Route 53 nameservers at the registry, redeploy the edge stack with `--context domainEnabled=true` (ACM validates, alias attaches, CloudFront URL unchanged); re-verify at mowkoban.com; then retire the CloudFront entry from the origin allowlist and the OAuth client (or record it as an accepted standing origin). Record every check in the runbook.
- **Execution note:** This is an operational unit — verify each step's real output before the next; a failed D-check is a stop condition, not a footnote.
- **Test scenarios:** Test expectation: none — verification is the D-check table itself (R14).
- **Verification:** All D-checks recorded pass; a real beta puzzle (11x11 on Saturday) is playable end-to-end at the CloudFront URL, and at mowkoban.com once DNS lands; a test submission returns `beta: true` with no streak.

---

## Verification Contract

| Gate | Command | Applies to |
|---|---|---|
| Types | `pnpm typecheck` | all units |
| Lint | `pnpm lint` | all units |
| Unit tests | `pnpm test` (recursive vitest: web, api, game-core, pipeline, infra) | U1–U8 |
| API tests only | `pnpm --filter @mowkoban/api test` | U2, U3 |
| Infra synth + snapshot | `pnpm --filter @mowkoban/infra test` and `run synth` | U7 |
| Pipeline dry run | `pnpm --filter @mowkoban/pipeline run generate -- --dry-run --count 60 --years 0.1` | U6 |
| Web bundle budget | `pnpm --filter @mowkoban/web build && pnpm --filter @mowkoban/web run bundle-guard` (50 KB gzip) | U4, U5, U8 |
| E2e (both harnesses) | `pnpm --filter @mowkoban/web e2e` | U4, U5, U8 |
| Falsifiability | one-time mutation checks on the beta predicate and badge date comparison (KTD10) | U2, U4 |
| Deployed-stage checks | runbook D1–D17 + new /solution, publish-job, and weekday-size checks, recorded in docs/runbook.md | U10 |

---

## Definition of Done

- All ten units landed; every Verification Contract gate green locally (typecheck, lint, unit tests, e2e, bundle-guard, synth, pipeline dry run).
- The site is publicly reachable at the CloudFront URL with the Open Beta badge, and mowkoban.com resolves (or delegation is verifiably in progress with ACM validated as far as propagation allows — record the state).
- A real submission on a beta date returns `beta: true` with no streak; stats for that identity show zero games (AE1 verified live).
- Saturday's live puzzle is 11x11; Monday's assigned puzzle is 6x6 (weekday-size D-check).
- D1–D17 plus the new D-checks executed against the live stage and recorded in docs/runbook.md; any failure surfaced, not papered over.
- Runbook amendments (R15 wording, hosted-zone pre-step, outputs-driven steps) merged.
- No dead-end or experimental code from abandoned approaches remains in the diff; the recalibrate stub is the only intentional stub left.
