---
title: Mowkoban - Plan
type: feat
date: 2026-08-14
deepened: 2026-08-14
topic: mowkoban-daily-game
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Mowkoban - Plan

## Goal Capsule

- **Objective:** Ship Mowkoban v1 at mowkoban.com — a daily lawn-mowing puzzle with one scored attempt per day, scored in moves against a known-optimal solution, with Google accounts, streaks, stats, a playable archive, a friends score list, and a puzzle bank deep enough for years.
- **Product authority:** This document, confirmed with the owner on 2026-08-14. The prototype `Algorithm/Mowkoban.nb` is the authority on game rules and generation behavior. Within this document, the Product Contract governs WHAT; the Planning Contract and Implementation Units govern HOW.
- **Product Contract preservation:** changed R1 and R13 — puzzle identity moved from sequential day numbers to calendar dates (user-directed at planning). Everything else unchanged.
- **Launch bar:** The full scope below is the minimum acceptable version. There is no staged MVP.
- **Stop conditions:** Surface, don't guess, on anything that would change product behavior or scope; stop as blocked if implementation evidence invalidates a session-settled decision.
- **Open blockers:** Owner-supplied art and sound assets (development proceeds on placeholder assets that are never shipped).

---

## Product Contract

### Summary

Mowkoban is a free web game: every day, all players get the same procedurally generated mowing puzzle, play it in one timed, no-undo attempt, and are scored on moves taken versus the provably optimal count. Difficulty rises subtly from Monday to Sunday. Google sign-in adds streaks, personal stats, a playable archive, and a friends list; a spoiler-free text share card carries the result anywhere. Puzzles come from a pre-generated, validated bank whose difficulty ordering recalibrates from real player results.

### Problem Frame

A complete level-generation algorithm already exists as a validated Wolfram Language prototype (`Algorithm/Mowkoban.nb`). Its defining property — every level is constructed backwards from its own solution, so the optimal move count is known without ever running a solver — is exactly the ingredient a Wordle-style daily scoring game needs and that most puzzle games lack. What does not exist yet is everything around it: the playable game, the daily cadence, identity, social comparison, and hosting. The domain mowkoban.com is owned and waiting.

### Key Decisions

- **The full program is the launch bar.** No staged MVP; the minimum acceptable version is the entire scope of this document, online and working. (session-settled: user-directed — chosen over staged/MVP rollout: it is a small game and the algorithmic core is already built.)
- **One scored attempt per day, no undo, no take-backs.** After the scored attempt, the same board is freely replayable without affecting the score. (session-settled: user-directed — chosen over limited-attempts and best-of-unlimited models: first-run purity supplies the daily stakes.)
- **The timer is pressure, not score.** The clock is visible during the attempt and shown with the result, but ranking is purely moves versus optimal. (session-settled: user-directed — chosen over tiebreaker and combined-formula roles: moves are truth, time is flavor.)
- **The clock starts at board reveal, behind a Ready screen.** The board stays hidden until the player commits; recorded time includes thinking. (session-settled: user-directed — chosen over clock-on-first-move with free study: the shared time should tell the whole story of the run.)
- **Uniformly short days; the ramp is how hard par is.** Every day is a 1–3 minute play; Monday→Sunday difficulty comes from tall grass, fences, and layout, never from board size or session length. (session-settled: user-directed — chosen over a longer weekend-event Sunday: keeps phones first-class and the habit loop light.)
- **Daily rollover at midnight in the player's local timezone.** Same puzzle for a given calendar date everywhere, Wordle convention. (session-settled: user-directed — revised from a fixed owner-timezone flip during dialogue.) **[Superseded 2026-08-18 by `docs/plans/2026-08-18-001-feat-fixed-release-time-plan.md`, which returns to the fixed-timezone flip this decision moved away from: puzzles release at midnight US Central. The decision text above is left as recorded history, not corrected.]**
- **Share card is text, score + streak only.** The puzzle date, moves vs. optimal, time, streak, and a link to the game; no board silhouette or run-story graphics, so it can never spoil. (session-settled: user-directed — chosen over emoji-lawn and journey-strip formats.)
- **Friends v1 is a today's-scores list, with the surface left open.** Mutual opt-in connections; each friend's result for today plus streak. Weekly-league and richer views are explicit later candidates. (session-settled: user-directed — chosen over shipping a weekly league now.)
- **Mobile and desktop are equal citizens from day one.** Both designed deliberately and held to the same bar at launch. (session-settled: user-directed — chosen over mobile-first with secondary desktop, accepting the larger design surface.)
- **Play free, log in to keep.** Anyone plays today's puzzle with zero friction; Google sign-in is the door to streaks, stats, archive, and friends. (session-settled: user-approved — chosen over login-required play: front-door bounce costs more than attribution purity.)
- **Claim on sign-in, Wordle-style trust.** An anonymous result claims into the account on same-device sign-in; one attempt is enforced per browser when logged out, per account when logged in; cross-device double-play is accepted. (session-settled: user-approved — chosen over login-first official scores and provisional-marking schemes.)
- **Puzzle supply is a validated bank plus an empirical difficulty feedback loop.** Pre-generate, validate, dedup, difficulty-bucket, and calendar puzzles years ahead; recalibrate the ordering of future unplayed days from real player results. (session-settled: user-directed — chosen over bank-only and deterministic date-seed generation: the truest ramp is worth machinery that idles at first.)
- **Server-verified scoring.** The client submits the move sequence; the server replays it against the level and derives the score itself, so leaderboards are real rather than self-reported. (session-settled: user-approved — confirmed at synthesis; the prototype's validator is this exact logic.)
- **Google is the only sign-in at launch.** (session-settled: user-approved — "possibly just Google" pinned to Google-only for v1.)
- **Friendships form through invite links.** A personal link, opened while signed in, creates the mutual connection; there are no public handles, no search, no request inbox. (session-settled: user-approved — chosen over username search: the channel that carries the score card carries the friendship.)
- **An interrupted attempt resumes, with wall-clock time counting.** A closed or crashed browser never destroys the day's one shot; the restored run includes the closed interval in its time. (session-settled: user-approved — chosen over pause-on-close and forfeit: no exploit surface since the timer never ranks.)
- **The feedback loop touches the future only.** Once a puzzle's day has been played, its date and difficulty label are history and never retroactively change. (session-settled: user-approved — confirmed at synthesis.)
- **Puzzles are identified by calendar date.** URLs, share cards, and the archive all use the date; there is no sequential day number and no epoch. (session-settled: user-directed — chosen over sequential numbering at planning.)
- **Par is hidden during play.** The player sees moves and time only; the optimal count appears with the result. (session-settled: user-directed — chosen over a visible golf-style target from the Ready screen.)

---

### Actors

- A1. Visitor — plays today's puzzle anonymously; results are recorded server-side against a browser identifier and displayed locally.
- A2. Player — a Google-signed-in account; owns durable streaks, stats, archive results, and friend connections.
- A3. Owner — supplies all art and sound, operates the site, monitors bank depth and the difficulty calendar.

---

### Requirements

**Game rules and the daily puzzle**

- R1. Every player receives the same puzzle for a given calendar date; the puzzle changes at midnight in the player's local timezone, and each puzzle is identified everywhere by its calendar date.
- R2. The game plays by the prototype's rules: a grid of tall grass / grass / mowed / rock tiles with fences on edges; stepping on a tile lowers it one step (tall grass → grass → mowed); rocks block tiles and fences block edges; the player starts on the top-left tile, which starts mowed; mowed tiles remain walkable, and stepping on one is a legal wasted move. A puzzle is complete when no grass or tall grass remains.
- R3. A player can never become stuck: every published puzzle is finishable from any reachable state, as guaranteed by the generator's construction.
- R4. Every published puzzle has a known optimal move count; the player's result is expressed relative to it (for example "+2").
- R5. Boards stay phone-comfortable in size all week; a typical day is a 1–3 minute play.
- R27. The server serves puzzles and accepts on-time scored submissions only for puzzle dates within that date's valid global window (roughly UTC−12 to UTC+14, plus a small grace margin); future calendar entries are never reachable by any client, and submissions outside the window record as archive/late per R17. Streaks and the friends' today view consume only window-valid results.

**The scored attempt**

- R6. Each player gets exactly one scored attempt per puzzle: no undo, no restart, every move counted.
- R7. The daily board is hidden behind a Ready screen; the timer starts at reveal, runs visibly through the attempt, appears with the result, and never affects ranking.
- R8. After the scored attempt, the player may replay the same board freely; free play is visibly unscored.
- R9. The client submits the full move sequence; the server replays it against the stored level to validate legality and derive the official score.
- R10. The one-attempt rule is enforced per browser for visitors and per account for players. Anonymous scored attempts are server-replayed and server-recorded against an anonymous browser identifier at submission time; on same-device sign-in, those server-held records re-associate with the account, filling only days where the account has no official result — on collision the account's existing result stands and the anonymous one is discarded. Streaks recompute from the union of official days after a claim. Client-stored history is display cache only, never the source of claimed results or streaks. Cross-device double-play is out of enforcement scope.
- R26. An attempt interrupted by a closed or crashed browser resumes on return, with wall-clock time from the interruption included in the recorded time. Attempt start and each move persist incrementally — server-side for signed-in players, durable browser storage for visitors — and an attempt whose state is only partially recoverable resumes from the last persisted move. A visitor whose storage is wiped falls outside enforcement scope, mirroring R10.
- R28. A glanceable how-to-play explainer (grass states, fences, rocks, wasted moves, and the one-attempt stakes) is reachable from the Ready screen and shown automatically before a browser's first-ever attempt; viewing it never starts the clock.
- R29. The level payload delivered to clients contains only size, grid, start, and fences; the solution route and optimal move count stay server-side, used for validation and the result display. The prototype's full level JSON remains the bank's internal storage format.
- R30. The client retries a completed attempt's submission until it is server-confirmed, showing a visible retry/error state; a completed run is never silently discarded.

**Identity**

- R11. Today's puzzle is playable with no account and no interstitials.
- R12. Sign-in is Google-only at launch; an account carries streaks, stats, archive results, and friends across devices.
- R31. The product stores only the minimum Google profile fields (a stable identifier plus a player-editable display name), defines exactly what friends can see, and provides self-service account deletion that removes identity, friend connections, and personal play history.

**Sharing and friends**

- R13. A one-tap copyable text share card carries: the puzzle date, moves vs. optimal, time, streak, and a link to mowkoban.com — and nothing that reveals the board.
- R14. Friends are mutual opt-in connections between accounts, created by opening a friend's personal invite link and confirming; the Friends view lists each friend's result for today (moves vs. optimal, time, streak). A player's own invite link is surfaced on the Friends view with a copy action; a signed-out visitor opening a link is prompted to sign in and then confirms the connection. Either party can remove a friend at any time, and a player can regenerate their invite link, invalidating the old one.

**Retention**

- R15. A streak counts consecutive days with an official scored attempt; it appears on the result screen, the share card, and stats. Visitors get a browser-local streak that claims into the account with their results.
- R16. A personal stats page shows games played, average result vs. optimal, best result, and a distribution of results over time.
- R17. All past days remain playable from an archive; archive results are marked late, never alter streaks or the friends' daily view, and archive boards sit behind the same Ready screen.

**Puzzle supply and difficulty**

- R18. Puzzles are pre-generated into a bank; every banked puzzle is machine-validated (solution replays legally and lands exactly on the optimal count) and deduplicated by level signature before it can be scheduled.
- R19. Banked puzzles are difficulty-scored and bucketed into Monday–Sunday pools; a published calendar assigns one puzzle per date, covering years of future dates at launch.
- R20. Difficulty rises Monday through Sunday as difficulty of achieving the optimal score, per R5 never as raw board size or expected session length.
- R21. Real player results (deviation from optimal) recalibrate the proxy-to-difficulty mapping, which then re-scores and re-sorts unplayed future calendar days; recalibration runs for a puzzle only once it has a minimum sample of results (threshold set at planning), and already-played days are immutable.

**Platform and presentation**

- R22. Mowkoban is a web game at mowkoban.com; mobile (touch) and desktop (keyboard) are designed as equals and held to the same quality bar at launch.
- R23. Both layouts are designed to accommodate an ad surface (placement and dimensions documented), but nothing renders in that space until ads are enabled; no ads are served at launch.

**Production constraints**

- R24. All code in the project is LLM-generated.
- R25. No LLM-generated art or sound ships; all visual and audio assets are supplied by the owner.

The bank pipeline behind R18–R21:

```mermaid
flowchart TB
  G[Generate levels in bulk] --> V[Validate: replay solution, confirm optimality]
  V --> D[Dedup by level signature]
  D --> S[Score difficulty by proxies]
  S --> B[Bucket into Mon-Sun pools]
  B --> C[Calendar: one puzzle per future date]
  C --> P[Publish today's puzzle]
  P --> R[Player results: deviation from optimal]
  R --> Q[Recalibrate ordering of future unplayed days]
  Q --> C
```

---

### Key Flows

- F1. The daily attempt
  - **Trigger:** A1/A2 opens mowkoban.com with today's puzzle unplayed.
  - **Steps:** Landing shows the puzzle date and streak → Ready screen → board reveals and timer starts → player moves (taps/swipes or keys), each move mowing per R2 → last grass tile mowed ends the attempt → result screen: moves vs. optimal, time, streak → share card one tap away → free play unlocked.
  - **Outcome:** One official result recorded (server-replayed per R9); free play available.
  - **Covers:** R1, R2, R4, R6–R9, R11, R13.
- F2. Sign-in and claim
  - **Trigger:** A1 with a browser-local result signs in with Google on the same device.
  - **Steps:** Google sign-in → unclaimed local results and streak claim into the account → streak, stats, and friends views reflect them.
  - **Outcome:** The visitor's history becomes the account's; the account is now the attempt-enforcement scope.
  - **Covers:** R10, R12, R15.
- F3. Friends check
  - **Trigger:** A2 opens the Friends view after playing.
  - **Steps:** List shows each mutual friend's today result and streak; friends who haven't played yet show as unplayed without revealing anything about the board.
  - **Outcome:** Daily comparison ritual with zero spoiler risk.
  - **Covers:** R13, R14.
- F4. Rollover and archive
  - **Trigger:** Local midnight passes, or A2 opens the archive.
  - **Steps:** At local midnight the new day's puzzle becomes current and the previous day joins the archive → an archive day opens behind its own Ready screen → its result records as late.
  - **Outcome:** Today stays scarce; history stays playable.
  - **Covers:** R1, R17.
- F5. Supplying the years of puzzles
  - **Trigger:** Owner (A3) runs the bank pipeline before launch and as the bank drains.
  - **Steps:** Generate → validate → dedup → difficulty-score → bucket → extend the calendar (diagram above).
  - **Outcome:** A calendar of validated puzzles covering years, with measurable remaining depth.
  - **Covers:** R18–R21.
- F6. Returning after today's attempt
  - **Trigger:** A1/A2 opens mowkoban.com having already completed today's official attempt.
  - **Steps:** Landing shows today's result (moves vs. optimal, time, streak) with the share card one tap away → entry points into free play, the archive, and Friends.
  - **Outcome:** The most common repeat visit lands on a recap, not a dead Ready screen.
  - **Covers:** R8, R13, R15, R17.

---

### Acceptance Examples

- AE1. **Covers R10, R15.** Given a visitor who played today anonymously (+3, 2:10), when they sign in with Google on the same device, then +3 becomes the account's official result for today and their streak includes today.
- AE2. **Covers R10.** Given a player who played today anonymously on their phone, when they sign in on their laptop without having claimed, then the laptop account shows no result for today and may play — the double-play is possible and accepted.
- AE3. **Covers R1, R15.** Given a player who finished yesterday's puzzle at 23:50 local time, when they play again at 00:10, then both days count and the streak continues.
- AE4. **Covers R2.** Given a scored attempt in progress, when the player steps onto an already-mowed tile, then the move is legal, mows nothing, and increments the move count.
- AE5. **Covers R9.** Given a submitted move sequence that crosses a fence or enters a rock, when the server replays it, then the submission is rejected and no official score is recorded.
- AE6. **Covers R17, R15.** Given a player who missed Tuesday, when they play Tuesday's puzzle from the archive on Thursday, then the result is marked late, their streak (broken Wednesday at the latest) is unchanged by it, and the friends' daily view ignores it.
- AE7. **Covers R8.** Given a player who finished their scored attempt at +4, when they replay the board in free play and achieve +0, then the official result remains +4 everywhere.
- AE8. **Covers R26.** Given a scored attempt interrupted at move 12 with 1:05 on the clock, when the player reopens the site ten minutes later, then the board restores at move 12 and the clock reads 11:05 and running.
- AE9. **Covers R21.** Given the feedback loop concludes an upcoming Thursday puzzle is harder than its bucket suggests, when recalibration runs, then that puzzle may move to a later-week future date — but no date that has already been played changes.

---

### Success Criteria

- mowkoban.com is live with every requirement above working — the confirmed definition of the minimum acceptable version.
- The puzzle calendar covers years of future dates at launch, every entry validated and deduplicated, with remaining depth readable at a glance.
- A first-time visitor reaches the Ready screen with no account, no instructions required beyond a glance, and finishes a weekday puzzle in 1–3 minutes.
- The share card pasted into a chat is understandable and spoiler-free, and the link it accompanies lands on today's puzzle.
- The owner can read demand signals from day one: day-2 return counts and share-card link-taps are instrumented and visible.

---

### Scope Boundaries

**Deferred for later**

- Practice mode (unlimited generated levels outside the daily) — the generator makes it cheap, but it dilutes the daily's specialness at launch.
- Weekly friends league over the Mon→Sun arc — explicitly flagged for revisiting; the Friends surface must not preclude it (R14).
- Rich profiles, head-to-head history, result distributions per friend.
- Google Ads integration (and its consent work) — the layouts are designed to accommodate the surface, which renders nothing until enabled (R23).
- Additional sign-in providers beyond Google.
- Empirical difficulty modeling beyond re-sorting future days (for example per-player skill models).

**Outside this product's identity**

- Real-time or turn-based multiplayer; racing others live.
- User-generated levels or a level editor.
- Paywalls, purchases, or pay-to-play of any kind.
- Hints, undo, or assist mechanics in the scored attempt — the one-shot rule is the product.
- Native mobile apps; Mowkoban is the web.
- LLM-generated art or sound (R25) — a production constraint and an identity statement.

---

### Dependencies / Assumptions

- **A privacy policy is a launch dependency**, covering the minimal-collection and deletion commitments in R31 (minimum profile fields, account deletion).
- **Growth is unbounded by design** — nothing in the product presumes a fixed audience, and the ad surface can fund hosting when traffic warrants switching it on. An untested belief until real traffic exists.
- **Owner-supplied art and sound are a launch dependency.** Visual and audio direction (tiles, mower, fences, share-card look, any sound) must exist before the game can look like itself; development can proceed against placeholder assets that are replaced, never shipped.
- **The prototype is a reference implementation, not a runtime.** `Algorithm/Mowkoban.nb` (Wolfram Language) defines the generator, validator, and JSON level format; the production system reimplements or ports this logic. The prototype behaviors this plan relies on — solution-first construction, the optimality lower bound, the validator, the export format, the movement and mowing rules, loop-splicing, and connectivity — were independently verified against the source on 2026-08-14.
- **Connectivity caveat:** the generator's always-connected guarantee holds for its defaults; the optional `PreMowedFraction` knob can create unreachable pre-mowed islands (levels remain finishable). If that knob is ever used for the daily, reachability must be explicitly checked.
- **Difficulty proxies are unproven against human perception.** Until the feedback loop (R21) has data, the Mon→Sun ramp is an educated guess; early-week players may occasionally meet a mislabeled day. Accepted for launch.
- **Local-midnight rollover relies on the client's timezone;** the same calendar date maps to the same puzzle worldwide, so "today" spans a global window of roughly 26 hours. Accepted, Wordle-style.
- **Score integrity is trust-plus-verification:** server replay (R9) blocks impossible scores; determined cross-device double-players are tolerated (R10).

---

### Sources / Research

- `Algorithm/Mowkoban.nb` — the complete prototype: generator (`MowGenerateLevel`), validator (`MowValidateLevel`), JSON export (`MowLevelJSON`), difficulty knobs, seeds, and SHA256 level signatures. Independently re-verified this session: all claims confirmed; one caveat (the `PreMowedFraction` connectivity exception recorded under Dependencies / Assumptions).
- Auth research (2026): legacy Google Sign-In is deprecated; GIS button flow with `openid profile` scopes and server-side `verifyIdToken` is the current recommendation; FedCM/One Tap is absent on iOS Safari, so the plan avoids depending on it; first-party revocable DB sessions preferred over JWT for deletion support (developers.google.com/identity/gsi/web, developers.google.com/identity/branding-guidelines). Grounds KTD5.
- Client performance research (2026): DOM beats Canvas below ~3k elements with free accessibility and DPI handling; SolidJS/Svelte 5 lead js-framework-benchmark-class tests over React 19; static shell + island + service worker is the fastest daily-game delivery shape; Pointer Events + `touch-action` for input, Vibration API unreliable outside Android (github.com/Shirajuki/js-game-rendering-benchmark, pkgpulse.com, caniuse.com/vibration). Grounds KTD2, KTD12, KTD14.
- AWS architecture research (2026): Node Lambda has no SnapStart; immutable date-keyed CloudFront objects sidestep the midnight cache stampede; DynamoDB on-demand gives flatter p99 under synchronized bursts than Aurora Serverless v2, whose scale-to-zero adds a resume spike; CloudFront Functions over Lambda@Edge for any edge logic (docs.aws.amazon.com Aurora auto-pause and edge-functions guides). Grounds KTD3, KTD4, KTD6, KTD7.

## Planning Contract

### Key Technical Decisions

- KTD1. **One TypeScript monorepo with a shared `game-core` package, split by subpath exports.** `game-core/engine` (pure, dependency-free, synchronous: types, step, replay, canonical serialization) is what the client imports; `game-core/generate` (PRNG, generator, difficulty inputs) and `game-core/signature` (SHA-256 over the canonical string, Node-only) are consumed by the pipeline and server only. One implementation of the rules protects the known-optimal guarantee; the subpath split keeps crypto and the generator out of the game island bundle. CI asserts the built client bundle contains no generator or signature code.
- KTD2. **Client: SolidJS island on a static shell; DOM + CSS Grid rendering.** At ≤120 tiles, DOM beats Canvas/WebGL on latency, high-DPI crispness, and accessibility; SolidJS tops current interaction-latency and bundle-size benchmarks. Animations use compositor-only transform/opacity. (session-settled: user-approved — chosen over Svelte 5, React 19, and canvas rendering after the research pass.)
- KTD3. **AWS serverless: S3 + CloudFront, Node.js Lambda (arm64) behind API Gateway HTTP API, DynamoDB, EventBridge-scheduled jobs, all defined in AWS CDK (TypeScript).** One CloudFront distribution fronts the static shell, the puzzle files, and the `/api/*` origin on mowkoban.com. Near-zero idle cost, no cold DB resumes, best p99 under synchronized bursts. (session-settled: user-directed — AWS hosting; performance and UX as the sole criteria, development difficulty excluded.)
- KTD4. **DynamoDB, table-per-entity, on-demand capacity.** Tables: users, sessions, results (user × date), friends (edges + invite tokens), attempts (in-progress state), bank (puzzle × date calendar), counters (first-party analytics). All access is key-shaped; on-demand mode absorbs the midnight fan-out with no pools to manage. Two named access-pattern supports: submissions also maintain a per-date aggregate item (result count, deviation histogram, anonymous vs. signed-in counts) so recalibration and the anomaly guard read aggregates, never scans; session items carry the userId with a sparse GSI for deletion's revoke-all step. (session-settled: user-approved — chosen over Aurora Serverless v2 Postgres: no resume-latency spike at low traffic, flatter p99 under burst.)
- KTD5. **Auth: Google Identity Services button flow, `openid profile` scopes only, server-side ID-token verification, first-party sessions.** No One Tap/FedCM dependency (absent on iOS Safari); no email collected. The server verifies the credential with `google-auth-library`, upserts the user on the stable `sub`, and issues an opaque session ID stored in DynamoDB, set as an HTTP-only Secure SameSite=Lax cookie — trivially revocable, which R31's deletion requires. Hand-rolled (~150 lines) rather than Auth.js: single provider, minimal data, full control. Session posture: `__Host-` cookie prefix, a fresh session ID minted at every sign-in, an explicit logout endpoint, sliding expiry capped at an absolute 90 days. CSRF posture: every state-changing endpoint is POST-only and validates the `Origin` header against the site origin — SameSite=Lax alone is not the CSRF story.
- KTD6. **Daily delivery is an immutable date-keyed file at the edge.** The pipeline publishes `puzzles/YYYY-MM-DD.json` (size, grid, start, fences — no solution, no optimal count, per R29 and the hidden-par decision) to S3 with `Cache-Control: immutable`; CloudFront serves it worldwide. New date = new URL, so there is nothing to invalidate and the midnight thundering herd collapses to one origin fetch per edge location. A rolling 7-day horizon of files stays published, refilled daily — comfortably above the 48-hour minimum ahead of the earliest timezone's midnight; launch publishes only this initial horizon, never the full calendar, so recalibration keeps most of the future to work with — and a CloudFront Function on the `puzzles/*` behavior parses the requested date and returns 404 for any date beyond the R27 global window's future edge — past dates always pass, since the archive (R17, U14) reads them — so pre-published future files are unreachable despite living at predictable URLs. The function's window math shares test vectors with KTD7's server-side check so the two runtimes cannot drift.
- KTD7. **The server derives the valid date window itself.** A scored submission carries the client's claimed puzzle date; the server accepts it as on-time only if that date is valid somewhere on Earth right now (UTC−12 to UTC+14, plus a 1-hour grace margin) — R27's enforcement. Future dates are never served or accepted. One R26-honoring exception: a submission whose server-persisted attempt start fell inside the date's window records as official for up to 24 hours after the window closes; visitor attempts without a server-persisted start, and everything later, record as archive/late.
- KTD8. **Deterministic PRNG and portable signatures in `game-core`.** A seeded 32-bit PRNG (xoshiro128** seeded via splitmix32 — no BigInt anywhere in the engine) makes generation reproducible; the level signature is SHA-256 over the canonical serialized level (sorted fences). Wolfram seeds and signatures are not portable — `Algorithm/Mowkoban.nb` is the reference implementation, and the production bank is generated end-to-end by the TypeScript implementation. Property tests, not seed matching, prove the port.
- KTD9. **Difficulty proxies v1 and the gated feedback loop.** Proxy score = weighted blend of tall-grass count, fence count, route self-crossings, and decision-point density, bucketed by percentile into Monday–Sunday pools. The recalibration job consumes aggregate deviation-from-optimal only (never raw per-player move sequences), refits the proxy weights, and re-sorts only future dates not yet published to S3 (the publish horizon, not "played" status, is the immutability fence — a published file can never diverge from its bank record) — and only for puzzles with at least 200 recorded results, using robust aggregation (trimmed mean) with an anomaly guard that excludes days with abnormal anonymous-to-signed-in ratios, so neither low traffic nor a bot cohort can steer the calendar (R21).
- KTD10. **Attempt state persists incrementally; anonymous identity is a server-issued one-time credential.** Signed-in attempts record start and move batches server-side; visitor attempts persist to durable local storage; resume is from the last persisted move (R26). The anonymous identifier is a ≥128-bit random opaque token minted on first scored submission, treated as a bearer credential: never placed in URLs, sent only over the API, and invalidated when a claim consumes it. Precedence: when a session is present, every write records against the account; the anonymous ID is read exclusively by the claim endpoint. Unclaimed anonymous results and attempt rows carry a DynamoDB TTL of 90 days; claiming clears the TTL. TTL deletion is best-effort (typically up to 48 hours late), so every read path that can touch anonymous rows treats items past their TTL timestamp as absent (data-minimization posture consistent with R31).
- KTD11. **Analytics are first-party counters only.** Day-2 return and share-link taps increment counters via the API into DynamoDB; no Google Analytics, no third-party trackers. Owner reads them from a small stats endpoint. (session-settled: user-approved — confirmed at the plan synthesis.)
- KTD12. **PWA service worker caches the shell and today's board; scored play is online-only.** Instant repeat loads and offline free-play, while the one scored attempt requires connectivity so server-side verification and one-shot enforcement hold. (session-settled: user-approved — confirmed at the plan synthesis.)
- KTD13. **Bank depth: a 3-year calendar (~1,100 validated puzzles) at launch; a CloudWatch alarm emails the owner when fewer than 180 future days remain.**
- KTD14. **Input: unified Pointer Events with `touch-action` control, plus arrow/WASD keys.** Eliminates tap delay, one code path for touch and mouse; haptics via the Vibration API are an Android-only progressive enhancement.
- KTD15. **CloudFront behavior split is explicit, not default.** The `/api/*` behavior uses `CachingDisabled` with an origin-request policy that forwards cookies and required headers, and the API sets `Cache-Control: no-store` on every response; hashed static assets cache long; `puzzles/*` is immutable behind the KTD6 date gate. Cookie-authenticated responses must never be cacheable at the edge — misconfiguration here serves one player's data to another and is invisible to synth and local tests, so U18 verifies it end to end.
- KTD16. **A shared API contract package and an idempotent submission protocol.** Request/response types and one error envelope (`code`, `message`, `retryable`) live in `packages/api-contract`, imported by both client and server, under an `/api/v1/` path prefix. The client mints an attempt ID when the board reveals; the submit endpoint is idempotent on it — a resubmission of the same attempt after a lost response returns the stored result as success, a submission with a different attempt ID for an already-recorded date is a true duplicate and rejected. Terminal rejections (illegal route, malformed) are non-retryable in the envelope, so R30's retry loop has an honest exit.

### High-Level Technical Design

System topology — one distribution, three origins, one shared core:

```mermaid
flowchart TB
  subgraph Client [Browser]
    SW[Service worker cache] --> Shell[Static shell + SolidJS game island]
    Shell --> GC1[game-core: rules engine]
  end
  CF[CloudFront: mowkoban.com] --> DG[CloudFront Function: date gate on puzzles/*]
  DG --> S3[S3: shell assets + puzzles/YYYY-MM-DD.json]
  CF --> APIGW[API Gateway HTTP API]
  Shell <--> CF
  APIGW --> L[Lambda API: score, auth, claim, friends, stats, counters]
  L --> GC2[game-core: replay validator]
  L --> DDB[(DynamoDB: users, sessions, results, friends, attempts, bank, counters)]
  EB[EventBridge schedules] --> P[Pipeline jobs: generate-validate-bucket, publish, recalibrate, depth alarm]
  P --> GC3[game-core: generator + validator]
  P --> DDB
  P --> S3
```

The scored attempt's lifecycle (client state machine; server records the underlined truth):

```mermaid
stateDiagram-v2
  [*] --> Unplayed: open site, today unplayed
  Unplayed --> Ready: view Ready screen (board hidden, how-to-play reachable)
  Ready --> Active: start — board reveals, clock starts, attempt start persisted
  Active --> Active: move (persisted incrementally)
  Active --> Interrupted: browser closes / crashes
  Interrupted --> Active: reopen — restore last persisted move, wall clock elapsed
  Active --> Submitting: last grass mowed
  Submitting --> Submitting: retryable failure — retry until confirmed (R30)
  Submitting --> Recorded: server replays moves, validates date window, derives score
  Submitting --> Recorded: same-attempt resubmission — stored result returned (KTD16)
  Submitting --> Rejected: terminal rejection (illegal route, malformed) — shown honestly, no official result
  Recorded --> FreePlay: replay freely, unscored
  Recorded --> [*]: result + share card
```

### Sequencing

Four phases, strictly ordered by dependency: **A. Foundations** (U1–U6) builds the shared core, the pipeline, and the infrastructure skeleton — everything else consumes these. **B. Game client and scoring** (U7–U10) delivers the playable daily loop end to end. **C. Identity and social** (U11–U15) layers accounts, claiming, streaks/stats, archive, and friends onto the working game. **D. Learning loop and launch** (U16–U18) adds recalibration, instrumentation, and production hardening. Within a phase, units may proceed in parallel where their listed dependencies allow.

### Risks & Dependencies

Each entry: risk → mitigation → where it is verified.

- **Future-date puzzle disclosure.** Pre-published files at predictable URLs contradict R27 without a gate → the KTD6 CloudFront Function 404s outside the valid window → U6 window-math unit test + U18 e2e ("tomorrow returns nothing today").
- **Client/server puzzle divergence.** Recalibration re-sorting an already-published date would make every legal submission fail for a day → the publish horizon is the immutability fence (KTD9); published bank records are frozen → U16 bit-identical-after-recalibration test.
- **Edge caching of authenticated responses.** A cached `/api` response served to the wrong player is the worst available misconfiguration → KTD15's explicit behavior split and `no-store` → U18 two-session cache-isolation e2e.
- **Lost-response submissions.** The one scored attempt on a flaky mobile network → KTD16's attempt-ID idempotent submit; retry loops have a terminal Rejected exit → U10 resubmission tests.
- **No cross-table transactions in DynamoDB.** Claim, deletion, and calendar assignment each span tables → each is specified as ordered, per-item-conditional, and resumable; calendar assignment is the plan's single TransactWriteItems use → staged-failure tests in U12, U11, U5.
- **CSRF on a SameSite=Lax cookie API.** Lax still sends cookies on top-level GETs → POST-only mutations + Origin validation (KTD5); invite confirm is an authenticated POST, never a GET side effect → U11 and U15 tests.
- **Anonymous-ID hijack or enumeration.** The anon ID is the sole proof behind claiming → ≥128-bit one-time credential, uniform not-found responses (KTD10) → U12 tests.
- **Free-identity abuse: recalibration poisoning, counter pollution, cost DoS.** Anyone can mint identities and submit legal machine-made runs → robust aggregation + anomaly guard (KTD9), per-IP mint/submission rate limits (U10/U18), AWS billing anomaly alarm (U6) → U16 outlier-cohort test, U18 mint-burst e2e.
- **Invite-token leakage.** Tokens ride in URLs by design → ≥128-bit tokens, rate-limited uniform lookup, `Referrer-Policy: same-origin`, pre-confirm page reveals display name only → U15 tests.
- **Stored XSS via display names.** The one user-controlled string rendered into other players' pages → length-capped, output-encoded, backstopped by CSP → U15 inertness test, U18 header assertions.
- **Port-fidelity of the generator.** The known-optimal guarantee could silently break in translation → the 500-level property gate is the proof, run in CI on every change to `game-core` → Verification Contract.
- **Google Identity Services drift.** Sign-in depends on Google's SDK lifecycle → button flow only (no FedCM/One Tap dependency), `openid profile` only; a deprecation is absorbed at one integration point (U11).
- **No secrets by design.** The GIS ID-token flow needs no client secret; the owner-stats allowlist and the CloudFront-origin header live in SSM, not code. Any future credential goes to SSM/Secrets Manager, never the repo — a standing rule the LLM-generated-code constraint (R24) makes worth stating.
- **Log hygiene.** Personal data must not outlive deletion in CloudWatch → structured logging with a field allowlist — never the Google credential JWT, session IDs, anonymous IDs, invite tokens, or display names; identifiers appear in logs only as short hashes when correlation is needed; every log group retains 30 days (U6) → synth snapshot asserts retention, U18 greps a dev-stage sign-in's logs for absent token/sub/name values.
- **Direct-origin bypass.** The default `execute-api` URL skips edge controls → the API requires a secret CloudFront-origin header, and per-IP throttles live at the API stage → U18 e2e: the raw endpoint is rejected.
- **Solver-assisted perfect scores.** Server replay proves legality, not humanity — accepted for v1 (friends-only visibility bounds the incentive); submissions with implausibly low time-per-move are flagged for owner review, never auto-rejected → mechanized in U10 (flag attribute) and U17 (owner visibility).

---

## Implementation Units

| U-ID | Unit | Key files | Depends on |
|---|---|---|---|
| U1 | Monorepo scaffold and CI | repo root, `.github/workflows/` | — |
| U2 | game-core rules engine | `packages/game-core/src/engine/` | U1 |
| U3 | game-core generator + validator | `packages/game-core/src/generate/` | U2 |
| U4 | Difficulty scoring and bucketing | `packages/game-core/src/difficulty/` | U3 |
| U5 | Bank pipeline CLI | `services/pipeline/` | U3, U4 |
| U6 | AWS infrastructure (CDK) | `infra/` | U1 |
| U7 | Static shell, PWA, layouts | `apps/web/` | U1 |
| U8 | Board rendering and input | `apps/web/src/board/` | U2, U7 |
| U9 | Daily attempt flow | `apps/web/src/attempt/` | U8, U10 |
| U10 | Scoring API and verification | `services/api/src/score/` | U2, U5, U6 |
| U11 | Google sign-in, sessions, account | `services/api/src/auth/`, `apps/web/src/account/` | U6, U7 |
| U12 | Claim-on-sign-in | `services/api/src/claim/` | U10, U11 |
| U13 | Streaks and stats | `services/api/src/stats/`, `apps/web/src/stats/` | U10, U11 |
| U14 | Archive | `apps/web/src/archive/`, `services/api/src/score/` | U9, U10 |
| U15 | Friends | `services/api/src/friends/`, `apps/web/src/friends/` | U10, U11, U13 |
| U16 | Recalibration job | `services/pipeline/src/recalibrate/` | U5, U10 |
| U17 | First-party analytics | `services/api/src/counters/`, `apps/web` | U9, U11 |
| U18 | Hardening and launch | cross-cutting | all |

### U1. Monorepo scaffold and CI

- **Goal:** A working TypeScript monorepo with test, lint, and CI plumbing every later unit lands into.
- **Requirements:** R24 (all code LLM-generated — the repo is where that happens).
- **Dependencies:** none.
- **Files:** `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `packages/game-core/`, `packages/api-contract/` (scaffolded with the KTD16 error-envelope type; U10 owns the endpoint types within it), `apps/web/`, `services/api/`, `services/pipeline/`, `infra/`, `.github/workflows/ci.yml`.
- **Approach:** Initialize git and a pnpm workspace with the five-package layout above; TypeScript strict everywhere; Vitest for tests; ESLint + Prettier; a CI workflow running typecheck, lint, and tests on push.
- **Test scenarios:** Test expectation: none — scaffolding; CI running green on a trivial test is the verification.
- **Verification:** Fresh clone installs, builds, and passes CI.

### U2. game-core rules engine

- **Goal:** The complete Mowkoban rules as a pure, framework-free library — the single implementation everything else trusts.
- **Requirements:** R2, R3, R4; AE4.
- **Dependencies:** U1.
- **Files:** `packages/game-core/src/engine/` (board model, move legality, mowing transitions, replay), `packages/game-core/src/level.ts` (types, canonical JSON serialization), `packages/game-core/src/signature.ts` (SHA-256 over the canonical string; Node-only subpath export per KTD1), `packages/game-core/test/engine.test.ts`.
- **Approach:** Immutable level type (size, grid, start, fences); a `step` function enforcing bounds, rocks, and fence edges; mowing state machine (tall grass → grass → mowed; mowed walkable and wasted); a `replay(level, moves)` returning legality, move count, wasted count, and completion — this exact function later runs server-side as the validator. Canonical serialization sorts fences so signatures are stable.
- **Patterns to follow:** Port semantics from `Algorithm/Mowkoban.nb` (rules cells and `MowValidateLevel`).
- **Test scenarios:** happy path — a known small level replays its solution to completion with the expected count; edge — stepping onto a mowed tile is legal and counts as wasted (Covers AE4); error — moves through a rock, across a fence, off-board, and non-orthogonal steps are each rejected; edge — completion detected exactly when the last grass tile is mowed, not before.
- **Verification:** All engine tests pass; the signature of a fixed level is byte-stable across runs.

### U3. game-core generator + validator

- **Goal:** The prototype's level generator ported to TypeScript with its known-optimal guarantee intact and machine-proven.
- **Requirements:** R3, R4, R18.
- **Dependencies:** U2.
- **Files:** `packages/game-core/src/generate/` (seeded PRNG, snake path, mix/chop, loop/spur splicing, fences, assembly), `packages/game-core/src/validate.ts`, `packages/game-core/test/generate.property.test.ts`.
- **Approach:** Faithful port of `mowBasePath`, `mowAttachLoops`, `mowFreePath`, `mowFences`, and `MowGenerateLevel` from the notebook, driven by a seeded xoshiro-family PRNG. The validator wraps U2's replay and checks the route lands exactly on grass + 2×tall-grass. Honor the `PreMowedFraction` connectivity caveat: the daily pipeline never uses that knob without an explicit reachability check.
- **Execution note:** Property tests are the proof of the port — Wolfram seeds and signatures need not and will not match. Add the property run before tuning anything.
- **Test scenarios:** property — 500 generated levels across sizes 5×5–10×12, densities 0.4–1.0, tall-grass 0–16: every one validates, replays to exactly its lower bound, and has a fully connected playable region; edge — same seed and arguments produce identical levels and signatures; edge — signature dedup catches an intentionally duplicated board; error — generator refuses boards smaller than 3×3.
- **Verification:** Property suite green in CI; generation of a 10×12 level completes well under a second.

### U4. Difficulty scoring and bucketing

- **Goal:** Every banked puzzle gets a difficulty score and a weekday bucket implementing the Mon→Sun ramp.
- **Requirements:** R19, R20; KTD9.
- **Dependencies:** U3.
- **Files:** `packages/game-core/src/difficulty/`, `packages/game-core/test/difficulty.test.ts`.
- **Approach:** Compute proxy metrics (tall-grass count, fence count, route self-crossings, decision-point density) from the level and its solution; blend with v1 weights; bucket a generated population by percentile into seven pools. Weights live in data, not code, so U16's recalibration can refit them.
- **Test scenarios:** happy — metrics computed correctly on hand-built fixture levels; happy — a 1,000-level population buckets into seven non-empty pools with monotonically increasing mean proxy score Monday→Sunday; edge — degenerate population (all identical) still assigns buckets without crashing.
- **Verification:** Distribution sanity test green; bucket assignment deterministic for a fixed population and seed.

### U5. Bank pipeline CLI

- **Goal:** The command that turns the generator into years of validated, scheduled, published puzzles.
- **Requirements:** R18, R19; KTD6, KTD13.
- **Dependencies:** U3, U4.
- **Files:** `services/pipeline/src/` (generate, dedup, assign-calendar, publish, depth-report commands), `services/pipeline/test/pipeline.integration.test.ts`.
- **Approach:** Batch-generate → validate every level → dedup by signature → difficulty-score and bucket (U4) → assign one puzzle per future date matching the date's weekday bucket, 3 years deep → write full records (including solution and optimal) to the DynamoDB bank table → publish stripped client JSON (size, grid, start, fences only) to S3 under `puzzles/YYYY-MM-DD.json`, stamping `publishedAt` on the bank item (the KTD9 immutability fence). Each calendar assignment is a two-item conditional TransactWriteItems — date item must not exist, puzzle's scheduled flag must not exist — so a puzzle can never land on two dates and reruns are idempotent by construction (the plan's single DynamoDB transaction). The `publish` command maintains the rolling 7-day horizon and is packaged as a Lambda entry point for U6's daily schedule. A depth report prints remaining future days.
- **Test scenarios:** integration (dynamodb-local + mocked S3) — a small end-to-end run produces a valid calendar with no duplicate signatures and stripped client files containing no `solution` or `optimal` key; error — a corrupted level failing validation is rejected and reported, never scheduled; edge — re-running assignment is idempotent for already-assigned dates (played or future dates are never overwritten, per R21's immutability); error — a simulated crash mid-assignment followed by a rerun yields a calendar where no puzzle appears on two dates (full-calendar uniqueness check in the dry-run gate).
- **Verification:** Dry-run against local stores produces a coherent 30-day calendar; stripped payload schema asserted in tests.

### U6. AWS infrastructure (CDK)

- **Goal:** The whole runtime environment as code: one deploy brings up mowkoban.com end to end.
- **Requirements:** R22, R27 (infrastructure side), KTD3; success criterion on reading demand signals.
- **Dependencies:** U1.
- **Files:** `infra/bin/`, `infra/lib/` (stacks: edge, api, data, jobs, dns), `infra/test/synth.test.ts`.
- **Approach:** CDK app with: S3 buckets (site, puzzles); CloudFront distribution with S3 origins and an API Gateway HTTP API origin at `/api/*`, with per-behavior policies per KTD15 (`CachingDisabled` + cookie-forwarding for `/api/*`; immutable for `puzzles/*`) and the KTD6 date-gate CloudFront Function on the puzzles behavior; Lambda functions (arm64, Node) for the API; DynamoDB tables per KTD4 (on-demand, TTL enabled where KTD10 requires); EventBridge schedules for the daily publish-then-verify job (invoking U5's publish Lambda, with a publish-failure alarm), weekly recalibration, and the bank-depth alarm; ACM certificate and Route 53 records for mowkoban.com; per-IP throttling at the API stage (gateway throttling, so the default `execute-api` endpoint cannot bypass it) with a secret CloudFront-origin header (SSM-stored) that the API requires; both S3 buckets with all four Block Public Access settings on, no public policies, readable only via CloudFront Origin Access Control scoped to the distribution; 30-day retention on every Lambda log group; CloudWatch alarms for future-day depth < 180 (KTD13) and billing anomalies.
- **Test scenarios:** `cdk synth` snapshot test — stacks synthesize without error and contain the seven tables, the distribution with its per-behavior policies, the date-gate function association, TTL settings, and the schedules; unit — the date-gate function's window math passes the shared KTD7 test vectors (both runtimes consume one vector file); snapshot — Origin Access Control associations, Block Public Access, and log-group retention are present; beyond that, infrastructure correctness is proven by U18's deployed smoke run.
- **Verification:** `cdk synth` clean; a dev-stage deploy serves a placeholder page over HTTPS.

### U7. Static shell, PWA, and layouts

- **Goal:** The instantly-loading app shell both platforms share, with the layout skeleton every screen hangs off.
- **Requirements:** R5, R22, R23, R28 (surface for it); design-review FYI on colorblind-safe tiles.
- **Dependencies:** U1.
- **Files:** `apps/web/index.html`, `apps/web/src/app.tsx`, `apps/web/src/layout/`, `apps/web/src/sw.ts`, `apps/web/vite.config.ts`, `apps/web/test/`.
- **Approach:** Vite + SolidJS single-page static build; prerendered shell HTML; service worker precaching shell assets and today's puzzle JSON (network-first for the date file, cache-first for assets); responsive layouts treating portrait phone and desktop as equals; the ad surface documented as a collapsed region below the board/result area in both layouts that renders nothing until enabled (R23); placeholder tile art that differentiates states by texture as well as hue (colorblind-safe), structured so the owner's real art drops in as file swaps.
- **Test scenarios:** happy — shell loads and hydrates the island with no network beyond first visit (service-worker test via Playwright in U18); edge — offline reload serves the cached shell and cached puzzle; Test expectation for layouts: visual/manual against both viewports (no automated pixel assertions).
- **Verification:** Lighthouse performance ≥ 95 on mobile emulation for the shell; repeat-visit load is served from the service worker.

### U8. Board rendering and input

- **Goal:** The board itself — crisp, instant, and playable with thumbs or arrows.
- **Requirements:** R2, R5, R22; KTD2, KTD14.
- **Dependencies:** U2, U7.
- **Files:** `apps/web/src/board/` (grid, tiles, fences, mower), `apps/web/test/board.test.tsx`.
- **Approach:** CSS Grid board sized to the viewport; tiles as DOM elements with state-class transitions (transform/opacity only); fences drawn on shared edges; unified Pointer Events for tap-adjacent-tile and swipe-direction moves with `touch-action: none` on the board; `keydown` arrows/WASD; `role="grid"` semantics with a polite live region announcing state changes; `prefers-reduced-motion` respected; every move routed through game-core's `step` so the client can never disagree with the server about legality.
- **Test scenarios:** happy — a tap on a legal neighbor and an arrow key both dispatch the same move; edge — a tap on a rock or across a fence is rejected with feedback and no move; edge — rapid input during an animation never desyncs the model (moves queue or coalesce deterministically); integration — a scripted move sequence leaves the DOM board matching game-core's state.
- **Verification:** Board component tests green; manual feel-check on a real phone is expected before launch (recorded in U18).

### U9. Daily attempt flow

- **Goal:** The complete daily loop: landing, Ready, the one timed attempt, resume, result, share, free play.
- **Requirements:** R1, R6, R7, R8, R13, R26, R28; F1, F6; AE7, AE8 (interruption example).
- **Dependencies:** U8, U10 — UI work may start against the `api-contract` types (KTD16) before U10 lands; integration completes when both exist.
- **Files:** `apps/web/src/attempt/` (state machine, timer, persistence, ready screen, how-to-play, result, share card), `apps/web/test/attempt.test.tsx`.
- **Approach:** Implement the state machine from the High-Level Technical Design: landing branches on played/unplayed (F1/F6); Ready screen hides the board, hosts how-to-play (auto-shown before a browser's first-ever attempt, never starting the clock — R28); clock starts at reveal; every move persists incrementally (local storage for visitors, batched API for signed-in players); interruption resumes from last persisted move with wall-clock time counting (R26); completion triggers U10's submission; result screen shows moves vs. optimal (first reveal of par), time, streak, and the one-tap share card (date, score, time, streak, link — R13); free play replays the same board visibly unscored (R8). Nothing anywhere in the pre-result UI displays the optimal count. Resume logic checks the results table first, so a completed day never resurrects as an active attempt; a terminal rejection from the server (non-retryable in the KTD16 envelope) surfaces a not-recorded message and opens the board for unscored free play — the player has already seen it, so no spoiler risk remains — while the day keeps no official result. An in-progress attempt whose date is no longer today resumes from that date's archive entry (landing always shows today's flow); its submission records official if the server-persisted start was in-window per KTD7's 24-hour bound, late otherwise, and the day counts as unplayed for streaks until a result exists. Signed-in attempt rows carry the same 90-day TTL as anonymous ones, cleared on submission.
- **Test scenarios:** happy — full unplayed→result flow with a scripted solution; edge — reload mid-attempt restores board position, move count, and a clock including the gap (Covers AE8); edge — the already-played landing shows the recap with free-play/archive/friends entries (F6); edge — first-ever visit auto-shows how-to-play and the clock stays at zero until reveal; error — completion with the network down enters the retry state and never discards the run (R30 client side); error — a terminal (non-retryable) rejection exits the retry loop, shows the not-recorded state, and opens free play; happy — share card text matches the fixed format with the puzzle date.
- **Verification:** Attempt-flow tests green; a manual mobile run of the whole loop matches F1 step by step.

### U10. Scoring API and server verification

- **Goal:** The server as referee: replay, date-window, one-attempt enforcement, and durable results.
- **Requirements:** R9, R10, R27, R29, R30; AE2, AE5.
- **Dependencies:** U2, U5, U6.
- **Files:** `services/api/src/score/` (submit, attempt-start, attempt-progress, result endpoints), `services/api/test/score.integration.test.ts`.
- **Approach:** Submission carries identity (session or server-issued anonymous ID — minted here on first contact, rate-limited per IP), the claimed puzzle date, the attempt ID (KTD16), move sequence, and client-reported time. The Lambda loads the full level from the bank table, replays via game-core, rejects illegal routes (AE5) as non-retryable, validates the date window per KTD7, and writes the result keyed identity×date with a condition expression enforcing one official result. On conditional failure it reads the stored result: same attempt ID → return it as success (idempotent resubmission); different attempt ID → true duplicate, rejected. When a session is present, writes always record against the account, never a stale anonymous ID (KTD10 precedence). Anonymous result and attempt items carry the 90-day TTL attribute. The handler computes time-per-move and sets a `flagged` attribute when it falls below a configurable SSM threshold — never auto-rejecting. Attempt-start and move-batch endpoints persist signed-in attempt state, and each submission updates the per-date aggregate item (KTD4). Late (out-of-window or archive) submissions record with the late flag (R17).
- **Test scenarios:** happy — a valid solution records and returns moves, optimal, and wasted; error — a route crossing a fence is rejected and nothing is recorded (Covers AE5); edge — resubmitting the identical attempt after a lost response returns the originally recorded score as success; error — a different move sequence for an already-recorded date is rejected without overwriting; edge — a claimed date outside the global window records as late, never official; edge — a submission whose server-persisted attempt start was in-window records official within KTD7's 24-hour bound, and late after it; edge — an anonymous submission mints an identifier, records against it, and the items carry the TTL attribute; edge — a signed-in submission accompanied by a stale anonymous ID records against the account only; error — a burst of anonymous-ID minting from one source is rate-limited; edge — implausibly low time-per-move sets the flagged attribute and normal time does not; integration — attempt-start then batched moves then submit reconstructs the same run.
- **Verification:** Integration suite green against dynamodb-local; the same level replayed by client and server yields identical counts.

### U11. Google sign-in, sessions, and account

- **Goal:** Accounts that hold everything, collect almost nothing, and can delete themselves.
- **Requirements:** R11, R12, R31; KTD5.
- **Dependencies:** U6, U7.
- **Files:** `services/api/src/auth/` (verify, session issue/revoke, delete-account), `apps/web/src/account/` (sign-in button, account screen), `services/api/test/auth.integration.test.ts`.
- **Approach:** GIS-rendered Sign in with Google button (auto-complies with branding rules), `openid profile` scopes only; server verifies the credential JWT, upserts the user on `sub` storing only the stable ID and an editable display name seeded from the profile; opaque session ID in the sessions table, HTTP-only Secure SameSite=Lax cookie, sliding expiry. Account screen: edit display name, see what friends see, delete account. The delete action requires an explicit confirm interaction (a second-step dialog) before the endpoint is called. Deletion is a fixed-order, idempotent fan-out — revoke sessions first, then results and attempts, then both directions of every friend edge plus invite tokens, then the user row last as the completion marker — re-invocable after any partial failure until the user row is gone (R31). Sign-out deletes the session row; a fresh session ID is minted at every sign-in (KTD5). Play remains fully available signed-out (R11).
- **Test scenarios:** happy — a verified credential creates a user with only `sub` + display name stored; happy — session cookie authenticates subsequent API calls; error — an expired/invalid Google credential, and one with a mismatched audience or issuer, are each rejected cleanly; error — a state-changing request with a foreign or missing `Origin` is rejected despite a valid session cookie; happy — logout invalidates the session server-side; happy — deletion leaves no rows for the user across all tables and invalidates the live session; error — a simulated failure after each deletion stage followed by a rerun still reaches zero rows; error — the deletion endpoint is never invoked without the confirm step; edge — display-name edit round-trips.
- **Verification:** Auth integration tests green (Google verification mocked at the library boundary); manual sign-in against a real Google client ID in the dev stage.

### U12. Claim-on-sign-in

- **Goal:** A visitor's verified history follows them into their account, without trusting the client.
- **Requirements:** R10, R15 (claim side); AE1, AE2.
- **Dependencies:** U10, U11.
- **Files:** `services/api/src/claim/`, `services/api/test/claim.integration.test.ts`.
- **Approach:** On sign-in with an anonymous identifier present, first mark the anonymous identifier claimed-by-account (so racing anonymous submissions are redirected or rejected), then re-associate its server-held results per date with a conditional write pair — create under the account only if that date is absent, delete from the anonymous identity only after confirmation — making the claim resumable and idempotent from any prefix. On collision the account's result stands and the anonymous one is discarded. Claiming clears the TTL attribute and consumes the anonymous credential (one-time, per KTD10). No streak value is written anywhere — streak is derived on read from the post-claim results table. Client-held history is display cache only and never uploaded.
- **Test scenarios:** happy — anonymous result claims into a fresh account and the streak includes today (Covers AE1); edge — collision on a date keeps the account's result (Covers the AE2-derived collision rule); edge — claim is idempotent on repeat sign-ins; error — a simulated crash after k of N dates followed by a rerun converges with no lost or duplicated dates; edge — two concurrent claims of the same anonymous ID produce exactly one owner; edge — a submission racing the claim is not stranded on the consumed identity; error — claiming an already-claimed, fabricated, or unknown anonymous ID changes nothing, with responses indistinguishable from a valid-but-empty one (no enumeration oracle); edge — a claimed result carries no TTL attribute and survives past 90 days; error — claiming an expired-but-undeleted anonymous ID behaves as if the records were already gone.
- **Verification:** Claim integration suite green; a two-browser manual walkthrough of AE1/AE2 in the dev stage.

### U13. Streaks and stats

- **Goal:** The retention layer: streaks computed one way everywhere, and a personal stats page.
- **Requirements:** R15, R16; AE3, AE6 (streak side).
- **Dependencies:** U10, U11.
- **Files:** `services/api/src/stats/`, `apps/web/src/stats/`, `services/api/test/stats.test.ts`.
- **Approach:** Streak = consecutive puzzle dates with an official on-time result, derived on read from the results table — the server never learns a timezone, and no streak value is persisted anywhere as truth. Stats endpoint aggregates games played, average vs. optimal, best, and a results distribution; stats page renders them; with fewer than one completed game the page shows a play-your-first-puzzle prompt instead of aggregates. Late/archive results are excluded from streaks by the flag U10 sets.
- **Test scenarios:** happy — a 23:50/00:10 back-to-back pair continues the streak (Covers AE3); edge — a missed day breaks it; edge — a late archive result leaves the streak untouched (Covers AE6); edge — after a mid-claim crash plus rerun, the derived streak equals the streak computed from a clean fixture of the same final result set; edge — a zero-games account renders the first-puzzle prompt, not empty aggregates; happy — distribution buckets match a fixture history.
- **Verification:** Stats tests green; streak on the result screen, share card, and stats page agree for the same fixture.

### U14. Archive

- **Goal:** Every past day playable forever, clearly unofficial.
- **Requirements:** R17; F4.
- **Dependencies:** U9, U10.
- **Files:** `apps/web/src/archive/`, `apps/web/test/archive.test.tsx`, plus the late path already in `services/api/src/score/`.
- **Approach:** Archive view lists past dates (played/unplayed, result where played); an archived day runs the same attempt flow behind its own Ready screen; submissions carry the archived date and record late via U10. Archive boards fetch by their immutable date URL, so the edge cache serves history for free.
- **Test scenarios:** happy — playing a past date records a late result visible in the archive; edge — the current date never appears in the archive until its window passes; edge — an already-played archive day shows its recap, not a Ready screen.
- **Verification:** Archive flow test green; manual check that a late result appears nowhere social.

### U15. Friends

- **Goal:** The invite-link social graph and the daily comparison ritual.
- **Requirements:** R14, R31 (visibility); F3.
- **Dependencies:** U10, U11, U13 — the today list reads U10's results and U13's streak derivation.
- **Files:** `services/api/src/friends/` (invite tokens, confirm, unfriend, today list), `apps/web/src/friends/`, `services/api/test/friends.integration.test.ts`.
- **Approach:** Personal invite link (≥128-bit random opaque token) surfaced on the Friends view with a copy action; opening one signed-out prompts Google sign-in first; the connection is created only by an explicit authenticated confirm POST — never as a side effect of loading the link (CSRF posture, KTD5); either side can unfriend; regenerating the link invalidates the old token. Token lookup is rate-limited and returns a uniform not-found for unknown, expired, and regenerated tokens alike; the pre-confirmation page reveals the inviter's display name and nothing else. Display names render length-capped and output-encoded everywhere (the one user-controlled string shown on other players' pages). The zero-friends state renders the player's invite link and a short explainer as the primary content, never an empty list. Today view lists each friend's display name, today's result (moves vs. optimal, time) and streak — window-valid results only (R27), unplayed friends shown as unplayed with zero board information.
- **Test scenarios:** happy — invite → sign-in → confirm creates a mutual edge visible to both; error — merely loading an invite URL while signed in creates no edge without the confirm POST; edge — an old token after regeneration and an unknown token return the identical response shape; edge — unfriend removes visibility both ways; edge — a friend's late/archive result never appears in the today list; error — a display name containing HTML/script renders inert in the friends view and account screen; edge — the today list renders cleanly when an edge references a user mid-deletion; edge — the zero-friends state shows the invite link and explainer; error — opening your own invite link is a no-op with a friendly message.
- **Verification:** Friends integration suite green; two-account manual run of F3 in the dev stage.

### U16. Recalibration job

- **Goal:** The difficulty ramp that learns — gated so it cannot make things worse at low traffic.
- **Requirements:** R21; KTD9.
- **Dependencies:** U5, U10.
- **Files:** `services/pipeline/src/recalibrate/`, `services/pipeline/test/recalibrate.test.ts`.
- **Approach:** Weekly EventBridge job: aggregate per-puzzle deviation from optimal (aggregates only — raw sequences are never read by this job); skip any puzzle under 200 results; apply robust aggregation (trimmed mean) and the anomaly guard that excludes days with abnormal anonymous-to-signed-in ratios (KTD9); refit proxy weights against observed difficulty; re-score and re-sort only future dates with no `publishedAt` marker, within each weekday bucket; write a small audit record of each run. Published and played dates are immutable — the publish horizon is the fence.
- **Test scenarios:** happy — a synthetic population with known skew shifts future ordering in the expected direction; edge — under-sample puzzles leave the calendar bit-identical; edge — a future date whose file is published is bit-identical after recalibration even with sufficient sample; edge — a synthetic population with an injected outlier cohort does not shift ordering; edge — a re-sorted future date swaps only with same-bucket unpublished dates; edge — the job is idempotent when run twice on the same inputs.
- **Verification:** Recalibration tests green; dry-run mode prints proposed moves without writing.

### U17. First-party analytics

- **Goal:** The two demand signals the success criteria name, counted without surveilling anyone.
- **Requirements:** Success criterion (demand signals); KTD11.
- **Dependencies:** U9, U11.
- **Files:** `services/api/src/counters/`, share-card tap parameter in `apps/web`, `services/api/test/counters.test.ts`.
- **Approach:** Share links carry a source marker; landing with it increments a daily share-tap counter. Day-2 return increments when an identity's first-ever play was the previous day. Counters are date-keyed aggregates in DynamoDB with no per-user browsing trail. The owner endpoint reuses normal session auth gated on an allowlisted Google `sub` stored in SSM Parameter Store — no bespoke admin secret exists in the codebase — and additionally returns the count of solver-flagged results (U10's `flagged` attribute) for owner review.
- **Test scenarios:** happy — share-tap increments once per landing; happy — the day-2 case increments exactly on the second consecutive day; edge — counters store no user identifiers; error — an authenticated non-owner session gets a 403 from the counters endpoint.
- **Verification:** Counter tests green; the owner endpoint returns both series.

### U18. Hardening and launch

- **Goal:** mowkoban.com live, fast, abuse-resistant, and honest about its data.
- **Requirements:** R5, R22, R23, R25, R27 (throttling side), R31 (privacy policy); the full Success Criteria.
- **Dependencies:** all prior units.
- **Files:** `apps/web/e2e/` (Playwright), `infra/` (throttles, headers, alarms), `apps/web/src/legal/` (privacy policy page), `docs/runbook.md`.
- **Approach:** Playwright end-to-end suite with mobile-viewport and desktop projects covering the daily loop, claim, friends, and archive against a deployed stage; per-identity and per-IP API throttles beyond the gateway defaults (including anonymous-ID minting); a named header policy via CloudFront response-headers policy — CSP with `default-src 'self'`, `script-src 'self' https://accounts.google.com/gsi/client`, `frame-src https://accounts.google.com/gsi/`, `connect-src 'self' https://accounts.google.com/gsi/`, no inline script, `frame-ancestors 'none'`, HSTS with preload, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin` (invite tokens ride in URLs); privacy policy page (launch dependency) stating the minimal-collection and deletion commitments and that anonymous data is retained 90 days and deleted shortly thereafter, verified against the deployed TTL settings and the expired-row read filter; verify the publish pipeline has the next 7 days live at the edge; performance budget checks (Lighthouse ≥ 95 mobile, shell < 50KB gzipped JS, and the KTD1 bundle-analysis assertion that no generator or signature code ships to the client); real-art swap procedure documented and exercised with one sample asset; the production stage fully deployed and verified, with public DNS cutover to mowkoban.com happening only after the owner's real art and sound are in place, as the owner's explicit go decision; the bank-depth and error-rate alarms confirmed firing to the owner's email.
- **Execution note:** Prefer deployed-stage smoke proof over further unit coverage — this unit exists to prove the assembled system, not components.
- **Test scenarios:** e2e happy — a first-time mobile visitor completes today's puzzle and copies a correct share card; e2e — sign-in claims the result and Friends shows it to a confirmed friend; e2e — the day-after-tomorrow's puzzle URL always returns 404, and tomorrow's returns 404 exactly until the KTD7 window boundary opens it, asserted with the shared window test-vector math (R27 at the edge); e2e — offline reload still shows the shell and cached board; e2e — two signed-in sessions never receive each other's `/api` responses and API responses carry `no-store` (KTD15); e2e — the response-header policy asserts every named header; error — a burst of invalid submissions or anonymous-ID minting is throttled without affecting a legitimate player.
- **Verification:** Full e2e suite green against production infrastructure before DNS cutover; every Success Criterion in the Product Contract individually checked and recorded in the runbook.

---

## Verification Contract

| Gate | Command | Applies to | Proves |
|---|---|---|---|
| Types | `pnpm typecheck` | all units | strict TypeScript across the workspace |
| Lint | `pnpm lint` | all units | style and correctness rules |
| Unit + property | `pnpm test` | U2–U5, U8–U9, U13, U16–U17 | rules engine correctness; 500-level generator property run (validates, hits lower bound, connected, dedups) |
| API integration | `pnpm --filter api test` (dynamodb-local) | U10–U15 | scoring, date window, one-attempt, claim, auth, friends against real table semantics |
| Pipeline dry-run | `pnpm --filter pipeline run generate -- --dry-run` | U5, U16 | coherent calendar, stripped payloads, idempotent assignment |
| Infra synth | `pnpm --filter infra run synth` | U6 | stacks synthesize; snapshot contains tables, distribution, schedules |
| End-to-end | `pnpm e2e` (Playwright, mobile + desktop projects) | U18 gate for the whole | the assembled daily loop, claim, friends, archive, offline shell |

Every gate runs in CI; the e2e gate runs against a deployed stage. A unit is not done while any gate it appears in is red.

---

## Definition of Done

- All 18 units complete with their per-unit verification satisfied and every Verification Contract gate green.
- All Product Contract requirements (R1–R31) trace to at least one shipped unit, and each of the nine Acceptance Examples passes as a test or a recorded manual check.
- The production environment serves the game over HTTPS behind CloudFront, cutover-ready for mowkoban.com; the production bank holds a validated, deduplicated 3-year calendar; the rolling 7-day horizon of puzzle files is verifiably live at the edge; the depth and publish-failure alarms are armed.
- Sign-in, claim, deletion, friends, archive, streaks, stats, share card, and free play all work in a production walkthrough on one phone and one desktop browser.
- The privacy policy is live; stored personal data matches it (Google `sub` + display name only); account deletion verifiably removes all of it.
- No par, solution, or optimal count is present in any client-fetchable payload before a result exists.
- First-party counters report day-2 returns and share-taps to the owner endpoint.
- Placeholder art remains swappable; the documented swap procedure has been exercised once. Public DNS cutover happens only after the owner's real art and sound are in place — the owner's explicit go decision, and placeholder assets are never publicly served.
- Abandoned experiments and dead-end code from the build are removed; the diff contains only the shipped system.

---

## Deferred / Open Questions

### From 2026-08-14 review

- **The weekly ramp assumes sequential play; weekend first-timers meet the hardest board first** — Success Criteria / R20 (P2, adversarial, confidence 75)

  The Mon→Sun difficulty ramp is designed for a player riding the week, but a first-time visitor is most likely to arrive via a weekend share — and their first-ever puzzle is then the week's hardest, with no requirement addressing first-contact difficulty. The onboarding success criterion quietly restricts itself to a weekday puzzle, leaving Saturday and Sunday first impressions — plausibly the highest-traffic acquisition moments — outside every criterion and requirement. This does not touch the settled uniformly-short-days decision, which governs session length, not first-visit difficulty.
