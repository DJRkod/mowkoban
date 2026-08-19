---
title: Fixed Release Time - Plan
type: feat
date: 2026-08-18
topic: fixed-release-time
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Fixed Release Time - Plan

## Goal Capsule

- **Objective:** Every puzzle becomes current at midnight US Central for all players at once, replacing per-player local-midnight rollover. A date's optimal route is revealed at the moment the next date is released.
- **Product authority:** This plan owns the release instant, the window that follows from it, the solution-reveal rule, and what `late` and streaks mean afterward. Puzzle assignment, board sizes, the Sunday ramp, and the Horizon publish cadence are not active scope.
- **Authority hierarchy:** Product Contract > Planning Contract > Implementation Units. If implementation contradicts a KTD, stop and surface rather than improvise.
- **Stop conditions:** Stop and surface if (a) the API, the client, and the CloudFront edge cannot be made to agree on the release instant for both 2026 DST transition dates, (b) the cutover date's old-rule availability has already begun in any timezone at deploy time, or (c) retiring the in-window-start extension would reclassify any already-recorded result.
- **Rollback:** Reverse of the deploy order — edge, then API, then web. The edge is the only component whose failure denies players a puzzle they should have, so it reverts first. Rolling back the edge alone restores the old wider gate and is safe against a new client, which simply waits longer than it needs to. No data migration is involved, so rollback is a redeploy, not a restore.
- **Open blockers:** None. All three of the Product Contract's Outstanding Questions are resolved below.

---

## Product Contract

Product Contract preservation: one change — **R10 no longer allows any submission grace** (see KTD3). It originally required a clock-skew grace keyed to completion time. Completion time is only server-derivable for signed-in players, so the first implementation keyed it to arrival instead; review then found that any grace at all overlaps the route reveal and opens an official path to a published answer. R10 is rewritten rather than reinterpreted, and the requirement it now states is stricter than the original, not looser. Everything else is unchanged. All three Outstanding Questions are resolved by KTD3 (grace), KTD8 (countdown placement), and KTD9 (cutover date), and are retained below with their resolutions noted.

### Summary

Mowkoban currently uses Wordle's convention: the puzzle is identified by calendar date and rolls over at each player's local midnight. That makes a single puzzle date live across a roughly 26-hour global window, which is why the optimal route cannot be published until 61 hours after the date's UTC midnight — someone, somewhere, may still be playing.

Replace it with a single global release instant: midnight US Central. The window collapses from 26 hours to zero, and the route for date D can be published the moment D+1 is released. Everyone plays the same board at the same time, and the archive can no longer contain a puzzle whose route is missing.

The price is that "your midnight" stops being the rollover. A player in Tokyo gets the new puzzle at 2pm; a player in Los Angeles gets tomorrow's puzzle at 10pm tonight. This is the NYT crossword convention rather than the Wordle one.

### Key Decisions

- **Release is midnight US Central wall clock, not a fixed UTC offset.** 05:00 UTC while Central observes daylight time, 06:00 UTC while it observes standard time. Chosen over pinning to UTC-6 year-round, which never shifts but would put the release at 1am Central all summer and so would not be "midnight Central" in the sense intended. (session-settled: user-directed.)
- **A date's route unlocks when the next date is released, not at "release + 24 hours."** On 363 days a year these are the same instant. On the two DST transition days they differ by an hour, and defining the unlock as the successor's release leaves no gap and no overlap. It is also the story a player can hold: yesterday's route appears when today's puzzle appears.
- **The in-window-start extension is retired.** The original contract's R26 kept a signed-in player official for 24 hours past window close if their attempt started in-window. It existed to protect stragglers inside the 26-hour local-date window. With the window at zero and the route public at rollover, there is no honest way to keep an official path open past the boundary — a straggler could be handed the answer. Hard cutoff instead.
- **No submission grace.** *(Revised 2026-08-18 after review.)* The original decision kept a completion-time skew grace, on the reasoning that a player who finished before the boundary already knows their own route. That is true of the finisher and irrelevant to the exploit: the route becomes public at the boundary, so any grace lets a *different* identity submit a leaked route officially. The boundary is now exact on both sides.
- **The puzzle keeps one date label, shown identically worldwide.** Date D releases at midnight Central on D. Players west of Central receive it during their evening of D-1. The label is not adjusted per viewer, and no second "your local date" is displayed.
- **The change applies from one cutover date forward.** Results already recorded under local-date rules are not re-evaluated and keep their `late` flags.

### Requirements

**The release rule**

- R1. Every puzzle date D becomes current at 00:00 US Central on D, at the same instant for every player.
- R2. The release instant is 05:00 UTC when US Central observes daylight time and 06:00 UTC when it observes standard time, following the US rule: daylight time from 02:00 local on the second Sunday of March to 02:00 local on the first Sunday of November.
- R3. A puzzle date's window runs from its release instant to the next date's release instant. Twice a year that window is 23 or 25 hours rather than 24.
- R4. Puzzle identity remains the calendar date D and is displayed the same to every player, including those for whom D arrives during their local D-1.
- R5. No puzzle file is fetchable before its release instant, in any timezone and by any route.

**Solution reveal**

- R6. A date's optimal route becomes available at the instant its successor is released.
- R7. The per-identity gate is unchanged: a player is shown a route only for a date they hold a recorded result for.
- R8. No state exists in which a date is browsable in the archive and its route is withheld from a player holding a result for it.

**Results and streaks**

- R9. A result is official when the attempt was completed before its date's window closed; completing afterward records as late.
- R10. There is no grace on either side of the boundary. A submission is official exactly while its date is the current puzzle. *(Revised 2026-08-18 after review: an earlier draft allowed a 120-second arrival grace, which overlapped the route reveal and let a leaked route be submitted officially. See KTD3.)*
- R11. A streak is consecutive puzzle dates carrying an official result. The definition is unchanged; only the instant of rollover moves.

**What players are told**

- R12. The current-puzzle surface shows the time remaining until the next puzzle.
- R13. The how-to-play instructions state the release time in the reader's own timezone, so a player outside Central learns when their puzzle lands rather than inferring it.
- R14. A player with an attempt in progress as the window closes is warned before it closes rather than silently recorded late.

**Cutover**

- R15. The rule takes effect from one chosen puzzle date forward. Earlier dates keep the results and `late` flags they already carry.
- R16. The cutover date is chosen so that its availability under the old rule has not begun in any timezone at the moment the change ships.

### Acceptance Examples

- AE1. **Covers R1, R11.** Given a player who finishes 2026-08-25 at 23:50 Central, when they play again at 00:10 Central, then both dates count and the streak continues. *(Replaces the original contract's AE3, which framed the same case in the player's local clock.)*
- AE2. **Covers R1, R6.** Given a player in Tokyo at 13:59 local on 2026-08-26, when they open the site, then 2026-08-25 is current; at 14:00 local, 2026-08-26 is current and 2026-08-25's route is available on its recap.
- AE3. **Covers R4.** Given a player in Los Angeles at 22:05 local on 2026-08-25, when they open the site, then they are served the puzzle labeled 2026-08-26.
- AE4. **Covers R2, R3, R6.** 2026-03-08 releases at 06:00 UTC and 2026-03-09 at 05:00 UTC; 2026-03-08's window is 23 hours and its route unlocks at 2026-03-09T05:00Z.
- AE5. **Covers R2, R3.** 2026-11-01 releases at 05:00 UTC and 2026-11-02 at 06:00 UTC; 2026-11-01's window is 25 hours.
- AE6. **Covers R5.** A request for `/puzzles/2026-08-26.json` one second before that date's release instant returns 404; one second after, it returns the file.
- AE7. **Covers R9, R14.** Given a player mid-attempt as the window closes, then they see the warning before the boundary, and a completion after it records late.
- AE8. **Covers R8.** For every date in a player's archive with a recorded result, the optimal route renders. No archive entry can be in a waiting state.

### Scope Boundaries

**In scope:** the release instant and its DST rule; the window that follows; the solution-reveal instant; the meaning of `late`; retiring the in-window-start extension; the countdown and timezone copy; the cutover.

**Not in scope:** puzzle assignment, board sizes, or the Sunday ramp; the Horizon publish job's cadence or the immutability freeze; re-evaluating existing results; per-player timezone preferences; the tutorial and replay, which carry no date; any change to what a puzzle file contains.

### Dependencies / Assumptions

- **The edge cannot look up a timezone.** `infra/lib/date-gate.js` runs on the cloudfront-js 2.0 runtime, which has no `Intl` timezone database. The US DST rule must therefore be computed arithmetically from `Date.UTC` and `getUTCDay`. Verified: the function already uses only `Date.UTC` and integer math, so this is within the runtime it already relies on.
- **Three runtimes must agree.** The release instant is consumed by the client, the API, and the edge function. `packages/game-core/src/window-vectors.json` is the existing anti-drift mechanism (KTD6) and must be regenerated for the new rule, covering both 2026 DST transition dates and both sides of each.
- **Assumption: "US Central" means America/Chicago under current US federal DST rules.** If those rules change, the release instants change. The arithmetic should live in one place so that is a single edit.
- **Assumption: the next DST transition is far enough out not to gate the cutover.** The first one after this change is 2026-11-01, roughly ten weeks away.
- **The cutover direction is the safe one.** Under the old rule date D became available as early as D-15h UTC; under the new rule it is D+05:00 or D+06:00 UTC. Every date therefore arrives *later*, never earlier, so the cutover cannot expose a puzzle ahead of schedule. The one-time cost is that players east of Central wait longer than usual on cutover day.

### Sources / Research

- `docs/plans/2026-08-14-001-feat-mowkoban-daily-game-plan.md:43` — the original decision this reverses, recorded as *"Daily rollover at midnight in the player's local timezone... (session-settled: user-directed — revised from a fixed owner-timezone flip during dialogue.)"* A fixed flip was the original proposal; this plan returns to it.
- `docs/plans/2026-08-14-001-feat-mowkoban-daily-game-plan.md:231` — the accepted price of local rollover: *"'today' spans a global window of roughly 26 hours."* That window is what this plan removes.
- `docs/plans/2026-08-14-001-feat-mowkoban-daily-game-plan.md:181` — AE3, superseded by AE1 above.
- `services/api/src/score/window.ts:59-82` — the current window math: start at D-15h, end at D+37h, plus a 24h extension before a date counts as archived. R1-R3 and R9-R10 replace this structure.
- `services/api/src/solution/routes.ts:5-13` — the two-gate reveal. The global gate is what R6 redefines; the per-identity gate is preserved unchanged by R7.
- `infra/lib/date-gate.js:28-30` — the edge gate opens at `D 00:00 UTC - 15h`. R5 moves it to the release instant.
- `apps/web/src/attempt/date.ts:3-9` — `dateForToday()`, the client's local-calendar derivation of the current puzzle, and the direct expression of the original R1.
- `apps/web/src/archive/dates.ts:39-54` and `apps/web/src/archive/ArchiveView.tsx:116` — the archive's "strictly before local today" boundary, which R8 ties to the release instant instead.
- Observed on 2026-08-18: the archive held 2026-08-17 with a recorded result and no route, because the client had archived it at local midnight while the server would not reveal it until 2026-08-19T13:00Z. This is the defect R8 makes structurally impossible.

### Outstanding Questions

- **Size of the clock-skew grace in R10.** Product intent is "enough for a slow network and a wrong clock, not enough to matter." *Resolved by KTD3: 120 seconds on submission arrival, applied identically to anonymous and signed-in identities.*
- **Where the countdown in R12 lives** — the Ready screen, the topbar, or both. *Resolved by KTD8: the Ready screen and the recap, not the topbar.*
- **The exact cutover date for R15/R16.** It must satisfy R16 against the actual deploy time. *Resolved by KTD9: 2026-08-21, gated on shipping the edge before 2026-08-20T09:00Z, otherwise the next date whose `D - 15h` deadline is still ahead.*

---

## Planning Contract

### Key Technical Decisions

- **KTD1. The release schedule lives in `packages/api-contract/src/release.ts`.** That package is already the dependency-free contract shared by the web app and the API, and it already owns the other cross-runtime date rule (`beta.ts`: `OPEN_BETA_END_DATE`, `isBetaDate`). `game-core` is the puzzle engine and should not own scheduling. The package currently has no test wiring, so this unit adds `vitest` and a `test` script mirroring `packages/game-core/package.json`; without it the root `pnpm -r --if-present run test` silently skips the most safety-critical arithmetic in the change.

- **KTD2. The DST rule is implemented twice on purpose, and pinned by shared vectors.** CloudFront Functions have no module system — `infra/lib/date-gate.js` is read as a raw string and evaluated (`infra/lib/edge-stack.ts:68-69`), and its test does the same via `new Function` (`infra/test/date-gate.test.ts:16-22`). It therefore cannot import the TypeScript implementation. The existing KTD6 mechanism already handles this: both implementations are independently written and both are checked against `packages/game-core/src/window-vectors.json`. Extend that mechanism rather than inventing a new one. Adding a case to the vector file is what makes a drift bug fail in two suites at once.

- **KTD3. Lateness is a strict boundary test, identity-independent, with no grace.** *(Revised 2026-08-18 after review.)* The first implementation used a 120-second arrival grace, reasoning that a player would have to finish within seconds of the boundary to exploit it. That reasoning assumed a server-side attempt-start check which the same change had deleted, and review found the consequence: the route goes public at the boundary while the grace kept an official path open for two more minutes, so a finisher could pull the route and a fresh identity could submit it officially. Two tests in the change asserted opposite halves of that contradiction and neither failed.

  Lateness is now `!isCurrentPuzzle(date, now)`. The reveal boundary, the archive boundary, and the last official submission are one comparison rather than three constants kept in order. The cost is that a submission delayed past the boundary by a slow network records late; the countdown and the five-minute closing warning exist so that is never a surprise. This still retires the signed-in-only privilege and removes `loadAttempt` from the lateness path, so anonymous players stop being treated worse than signed-in ones.

- **KTD4. `withinWindow` becomes `isCurrentPuzzle`, not a narrowed window.** Both existing consumers already want "is this the live puzzle": `isLate` (`services/api/src/score/routes.ts:159`) and `/friends/today` (`services/api/src/friends/routes.ts:237`, whose comment reads *"Only a date currently valid somewhere on Earth can show results at all"*). Under a single global release that question has an exact answer, so the predicate is renamed to what it now means rather than left with a name describing a 26-hour window that no longer exists.

- **KTD5. `dateForToday()` is renamed, not reinterpreted.** 27 call sites across 9 files derive the current puzzle from the browser's local calendar. A function named for the local date must not silently start returning something else — every call site needs to be looked at, because a few of them (the Open Beta ambient line at `apps/web/src/attempt/AttemptFlow.tsx:251`, the claim note at `apps/web/src/account/AccountView.tsx:29-30`) genuinely do want the viewer's local date and must keep it. The rename to `currentPuzzleDate()` forces that review; a silent redefinition would quietly change the beta badge's meaning.

- **KTD6. Deploy order is web, then API, then edge, and the gaps between them must be short.** *(Corrected 2026-08-18 after review; the original text described an unlock state this change deletes.)*

  **New client, old API.** The client waits for the release instant, which sits inside the old API's wider window, so submissions still record official. Routes reveal ~32 hours later than the new client expects, and because there is no unlock state the archived recap simply renders without a route and without explanation. It self-heals on reload once the API ships. Keep this gap short.

  **New client, old edge.** Safe: the old edge opened 20 hours earlier, so the file is already there.

  **Old client, new API.** A tab that never reloads keeps the old bundle (`sw.ts` does `skipWaiting`/`clients.claim`, so a reload is enough, but an open tab is not). East of Central such a client offers date D up to 14 hours before D releases; submitting then records permanently `late` with nothing shown to the player.

  **Old client, new edge** is the dangerous one and the reason the edge ships last: the client believes D is current at local midnight while the edge 404s its file for up to 19 more hours, landing on "couldn't load the puzzle" with only a manual retry.

  Practical consequence: sequence web → API → edge, leave enough soak between them for open sessions to turn over, and prefer a window when eastern-timezone traffic is lowest.

- **KTD7. The vector file keeps its current path.** `packages/game-core/src/window-vectors.json` is arguably misplaced now that it pins release scheduling rather than engine behavior, but two test files import it by relative path (`infra/test/date-gate.test.ts:5`, `services/api/test/score.test.ts:16`). Moving it is churn with no functional gain. Its *contents* are rewritten for the new rule; its location is not.

- **KTD8. The countdown lives on the Ready screen and the recap, not the topbar.** The topbar is global chrome and renders on the archive and tutorial too, where a ticking "next puzzle" clock is noise attached to a board that has no relationship to it. The Ready screen and the finished-day recap are where "when is the next one" is actually asked.

- **KTD9. Cutover is 2026-08-21, gated on deploying the edge before 2026-08-20T09:00Z.** *(Revised 2026-08-19: the first draft said 2026-08-25, which was padding rather than a constraint.)*

  The only hard requirement is R16: no player may have seen the cutover date under the old rule. The old edge gate opens at `D 00:00 UTC - 15h` (`infra/lib/date-gate.js`), so the deadline is exactly `D - 15h`. Any date whose deadline is still in the future qualifies.

  2026-08-20 also qualifies but leaves about six hours, which forces web, API, edge, and verification into a single sitting. That is the wrong shape here: KTD6's old-client/new-API pairing is mitigated by *soak between the steps*, not by doing them quickly. 2026-08-21 leaves roughly thirty hours, enough to stage the three deploys with gaps and still verify. If the deploy slips past 2026-08-20T09:00Z, the cutover moves to the next date whose `D - 15h` is still ahead.

### High-Level Technical Design

A puzzle date's life under the new rule, with the two DST-irregular days called out:

```mermaid
gantt
    title Puzzle date D - hours from D's release instant
    dateFormat X
    axisFormat %H
    section Normal day
    D is the current puzzle    :active, 0, 24
    D's route public           :crit, 24, 34
    section Spring forward 2026-03-08
    D is current (23h)         :active, 0, 23
    D's route public           :crit, 23, 34
    section Fall back 2026-11-01
    D is current (25h)         :active, 0, 25
    D's route public           :crit, 25, 34
```

The reveal boundary and the rollover boundary are the same instant by construction, which is what makes R8 hold with no waiting state to render.

How the runtimes get their answer, and what keeps them honest:

```mermaid
flowchart TB
    REL["packages/api-contract/src/release.ts<br/>releaseInstantMs - currentPuzzleDate<br/>isCurrentPuzzle - isRouteRevealed"]
    EDGE["infra/lib/date-gate.js<br/>independent reimplementation<br/>cloudfront-js, no imports"]
    VEC[("packages/game-core/src/<br/>window-vectors.json")]
    WEB["apps/web<br/>current puzzle, archive<br/>boundary, countdown"]
    API["services/api<br/>isLate - isArchived<br/>/friends/today"]
    CF["CloudFront viewer-request<br/>puzzles/*.json"]

    REL --> WEB
    REL --> API
    EDGE --> CF
    VEC -.pins.-> REL
    VEC -.pins.-> EDGE
```

`release.ts` and `date-gate.js` never reference each other. The dotted edges are the only thing preventing drift, which is why U2 lands the vectors before U3 and U4 consume them.

### Assumptions

- **"US Central" means America/Chicago under current US federal DST rules** — daylight time from 02:00 local on the second Sunday of March to 02:00 local on the first Sunday of November. Both 2026 transitions fall clear of the release instant (midnight is before 02:00 on both dates), so no release instant lands inside a skipped or repeated hour. If federal rules change, KTD1's single implementation plus KTD2's vector file are the two places to edit.
- **cloudfront-js 2.0 supports `Date.UTC`, `getUTCDay`, and integer arithmetic.** Verified in the existing function, which already uses `Date.UTC` and `Date.now` (`infra/lib/date-gate.js:28-30`). The DST arithmetic needs nothing beyond these.
- **No published puzzle file changes.** The Horizon immutability freeze is untouched: this change alters *when* the edge serves a file, never its contents.
- **Existing results are not re-evaluated.** The recorded rows keep their stored `late` values. `beta` is derived at read time from the date string (`services/api/src/score/routes.ts:176`) and is unaffected.

### Sequencing

U1 and U2 first — the schedule and its vectors are what every later unit consumes. U3 and U4 can proceed in parallel once U2 lands, since they are independent implementations pinned by the same fixture. U5 must precede U6 (the rename creates the call sites U6 edits). U7 is independent of U3 and U4 and can land any time after U5. U8 is last and is the only unit that touches deploy.

---

## Implementation Units

### U1. Release schedule in api-contract

- **Goal:** One authoritative implementation of the release instant, the current puzzle, and the reveal boundary, importable by both the web app and the API.
- **Requirements:** R1, R2, R3, R6, R11.
- **Dependencies:** None.
- **Files:**
  - `packages/api-contract/src/release.ts` (new)
  - `packages/api-contract/src/index.ts` (export the new module)
  - `packages/api-contract/package.json` (add the `vitest` devDependency and a `test` script, mirroring `packages/game-core/package.json`)
  - `packages/api-contract/test/release.test.ts` (new)
- **Approach:** Expose `releaseInstantMs(date)`, `currentPuzzleDate(nowMs)`, `nextReleaseMs(nowMs)`, `isCurrentPuzzle(date, nowMs)`, `isRouteRevealed(date, nowMs)`, and `SUBMISSION_GRACE_MS`. Define `isRouteRevealed(D)` as `nowMs >= releaseInstantMs(D + 1 day)` so the reveal and the rollover cannot drift apart by construction; do not express it as a duration. Derive the Central offset from a DST-boundary helper that computes the second Sunday of March and the first Sunday of November for a given year from `Date.UTC` and `getUTCDay`, with no hardcoded year table.
- **Patterns to follow:** `packages/api-contract/src/beta.ts` for the shape of a shared date rule; `packages/game-core/package.json` for test wiring.
- **Test scenarios:**
  - `releaseInstantMs('2026-08-25')` is `2026-08-25T05:00:00Z` (CDT).
  - `releaseInstantMs('2026-12-01')` is `2026-12-01T06:00:00Z` (CST).
  - **Covers R2, AE4.** `releaseInstantMs('2026-03-08')` is `06:00Z` and `releaseInstantMs('2026-03-09')` is `05:00Z`; the gap is 23 hours.
  - **Covers R2, AE5.** `releaseInstantMs('2026-11-01')` is `05:00Z` and `releaseInstantMs('2026-11-02')` is `06:00Z`; the gap is 25 hours.
  - The DST-boundary helper returns 2027-03-14 and 2027-11-07, proving the arithmetic is not fitted to 2026.
  - `currentPuzzleDate` one millisecond before a release instant returns the previous date; at the instant, the new one.
  - **Covers R6.** `isRouteRevealed(D, releaseInstantMs(D+1) - 1)` is false; at `releaseInstantMs(D+1)` it is true.
  - **Covers R3.** Across a full year of dates, `releaseInstantMs(D+1) > releaseInstantMs(D)` and every gap is 23, 24, or 25 hours — never zero, negative, or anything else.
- **Verification:** `pnpm --filter @mowkoban/api-contract test` passes and the package participates in the root `test` script.

### U2. Regenerate the shared window vectors

- **Goal:** Replace the KTD7-window fixture with one that pins the release rule, so the two independent implementations in U3 and U4 are checked against the same cases.
- **Requirements:** R1, R2, R3, R5, R6.
- **Dependencies:** U1.
- **Files:**
  - `packages/game-core/src/window-vectors.json` (contents rewritten; path unchanged per KTD7)
- **Approach:** Replace the `withinWindow` and `futureBlocked` fields with `isCurrent`, `edgeBlocked`, and `routeRevealed`. Generate the expected values from `release.ts`, but commit the resulting literals so the fixture stays independent of the code it pins.
- **Test scenarios:** The file is data, not code; its obligation is which cases it contains. It must include both sides of `2026-08-25T05:00:00Z` (cutover, CDT); both sides of `2026-03-09T05:00:00Z` and `2026-11-02T06:00:00Z` (both 2026 transitions); at least one 2027 transition to catch year-fitted arithmetic; a clearly past date, which the edge must pass through for the archive; a far-future date, which the edge must block; and the exact reveal instant for one date.
- **Verification:** Both `infra/test/date-gate.test.ts` and `services/api/test/score.test.ts` enumerate the file and pass after U3 and U4.

### U3. Edge gate opens at the release instant

- **Goal:** No puzzle file is fetchable before its release instant.
- **Requirements:** R5. **Covers AE6.**
- **Dependencies:** U2.
- **Files:**
  - `infra/lib/date-gate.js`
  - `infra/test/date-gate.test.ts`
- **Approach:** Replace the `dayStartUtcMs - 14h - 1h` gate-open computation (`infra/lib/date-gate.js:28-30`) with the release instant, reimplementing the Central DST rule in cloudfront-js-compatible JavaScript: `var` declarations, no imports, no `Intl`, no optional chaining. Past dates must keep passing through unconditionally; the archive depends on it. Update the test's vector field names to match U2. The DST math is a handful of integer operations and two `Date.UTC` calls, well inside CloudFront's 1ms CPU budget.
- **Patterns to follow:** the existing handler's shape — regex match, non-puzzle URIs returned untouched, 404 with `cache-control: no-store`.
- **Test scenarios:**
  - **Covers R5, AE6.** `/puzzles/2026-08-26.json` one second before that date's release instant returns 404; one second after, the request passes.
  - Every vector in `window-vectors.json` produces the expected `edgeBlocked`.
  - A URI that is not a dated puzzle file passes through untouched.
  - A malformed date in the URI (`/puzzles/2026-13-45.json`) neither throws nor passes through as if valid.
  - A date well in the past passes through regardless of the current instant.
- **Verification:** The infra suite passes and `infra/test/synth.test.ts` still synthesizes.

### U4. API release window, lateness, and archival

- **Goal:** The server's notion of the live puzzle, lateness, and archival all derive from the release schedule.
- **Requirements:** R3, R6, R7, R9, R10, R11.
- **Dependencies:** U1, U2.
- **Files:**
  - `services/api/src/score/window.ts`
  - `services/api/src/score/routes.ts`
  - `services/api/src/friends/routes.ts`
  - `services/api/src/solution/routes.ts`
  - `services/api/test/score.test.ts`
  - `services/api/test/solution.test.ts`
  - `services/api/test/beta.test.ts`
- **Approach:** Re-express `window.ts` over `release.ts`: `withinWindow` becomes `isCurrentPuzzle` (KTD4), `isArchived` becomes `isRouteRevealed`, and `dateWindow`, `IN_WINDOW_START_EXTENSION_MS`, `EARLIEST_TZ_OFFSET_MS`, `LATEST_TZ_OFFSET_MS`, and `GRACE_MS` are deleted. Keep `requireDate`, `isValidIsoDate`, and `isPuzzleDate` — they are orthogonal, and `isPuzzleDate` still guards the `meta` claim-marker row. Simplify `isLate` (`services/api/src/score/routes.ts:157-166`) to a synchronous arrival check against the boundary plus `SUBMISSION_GRACE_MS`; it no longer needs `loadAttempt`, the `signedIn` argument, or `async`. Update the two comment blocks that describe the old semantics (`services/api/src/solution/routes.ts:5-13`, `services/api/src/score/window.ts:1-13`); leaving them would be worse than the code change, since they are what the next reader trusts.
- **Surface before deleting:** `loadAttempt` (`services/api/src/score/routes.ts:129`) has exactly one consumer, the `isLate` call at `:163`. Removing it from the lateness path orphans the function and leaves the attempts table **write-only** — `/attempt/start` (`:246`) and `/attempt/moves` (`:262`) still write, `claim/routes.ts:203` re-keys, and `auth/deleteAccount.ts:61` purges, but nothing reads a persisted attempt back. Do not delete the write path as part of this unit. Confirm first whether those rows serve the referee or an anti-cheat record; if they serve nothing, retiring them is a separate change with its own migration and privacy review, not a drive-by in a scheduling unit.
- **Execution note:** Change `window.ts` and its tests first and watch `score.test.ts` and `solution.test.ts` fail for the right reasons before touching the route handlers. The boundary assertions in `services/api/test/solution.test.ts:190-201` pin the current rule to the millisecond; they should fail on the boundary value, not on a crash.
- **Patterns to follow:** `services/api/test/solution.test.ts` for injected-clock harness construction.
- **Test scenarios:**
  - Every vector in `window-vectors.json` produces the expected `isCurrent` and `routeRevealed`.
  - **Covers R9.** A submission arriving one second before the boundary records `late: false`; one arriving `SUBMISSION_GRACE_MS + 1s` after records `late: true`.
  - **Covers R10.** A submission arriving inside the grace records `late: false` for an anonymous identity and a signed-in identity alike.
  - **Covers R6, R7.** `/solution` for date D returns 404 one millisecond before `releaseInstantMs(D+1)` and 200 at that instant, for an identity holding a result.
  - **Covers R7.** The per-identity gate still 404s for an identity with no result and for a result belonging to another identity; the existing cases at `services/api/test/solution.test.ts:212-247` must survive unchanged.
  - `/solution` still 404s when the bank day item has no stored solution or a non-`day` kind.
  - `/friends/today` shows rows only while the requested date is the current puzzle, and stops the instant it is not.
  - A beta date behaves identically to an official date under the new window, and `beta` is still derived from the date string.
  - **Covers R11, AE1.** A player holding official results on consecutive puzzle dates has an unbroken streak across a release boundary, including across the 23-hour and the 25-hour day.
  - The `meta` claim-marker row is still skipped by history and streak walks.
- **Verification:** `pnpm --filter @mowkoban/api test` passes, with no reference to `IN_WINDOW_START_EXTENSION_MS` remaining in `services/api/src`.

### U5. Client derives the current puzzle from the release schedule

- **Goal:** The web app agrees with the server about which puzzle is live, and the surfaces that genuinely want the viewer's local date keep it.
- **Requirements:** R1, R4.
- **Dependencies:** U1.
- **Files:**
  - `apps/web/src/attempt/date.ts`
  - `apps/web/src/app.tsx`
  - `apps/web/src/attempt/TodayView.tsx`
  - `apps/web/src/attempt/AttemptFlow.tsx`
  - `apps/web/src/archive/ArchiveView.tsx`
  - `apps/web/src/account/AccountView.tsx`
  - `apps/web/src/friends/FriendsView.tsx`
  - `apps/web/test/attempt.test.tsx`
  - `apps/web/e2e/support/fixture.ts`
- **Approach:** Rename `dateForToday()` to `currentPuzzleDate()` backed by `release.ts` (KTD5), then visit all 27 call sites. Two are ambient local-date surfaces that must not change meaning: the Open Beta line at `apps/web/src/attempt/AttemptFlow.tsx:251` and the claim note at `apps/web/src/account/AccountView.tsx:29-30`, both documented as client-derived by the original contract's KTD4. Give those an explicitly named `localCalendarDate()` rather than leaving them on the renamed function. The rollover signal in `apps/web/src/app.tsx:63-64` must now also fire at the release instant so an open tab rolls over on its own.
- **Execution note:** The rename is the mechanism that surfaces the two exceptions. Do not shortcut it by redefining the existing function in place.
- **Test scenarios:**
  - **Covers R1, AE2.** With the clock pinned one second before a release instant, the app shows date D; at the instant, D+1.
  - **Covers R4, AE3.** With the browser timezone set to America/Los_Angeles and the clock at 22:05 local on 2026-08-25, the app serves the puzzle labeled 2026-08-26.
  - With the browser timezone set to Asia/Tokyo, the same instant yields the same puzzle date as the Los Angeles case; the label is timezone-independent.
  - An open tab held across a release instant rolls over without a reload.
  - The Open Beta ambient line still keys on the viewer's local calendar date, not the puzzle date.
  - The archive list's newest entry is the puzzle before the current one, and never the current one.
- **Verification:** `pnpm --filter @mowkoban/web test` passes and no call site imports the old name.

### U6. Archive and reveal share one boundary

- **Goal:** No state exists in which a date sits in the archive with a recorded result and its route withheld. This is the defect that started the change.
- **Requirements:** R6, R8.
- **Dependencies:** U4, U5.
- **Files:**
  - `apps/web/src/attempt/AttemptFlow.tsx`
  - `apps/web/src/archive/dates.ts`
  - `apps/web/test/attempt.test.tsx`
  - `apps/web/test/archive.test.tsx`
- **Approach:** Replace the client's `archived()` predicate (`apps/web/src/attempt/AttemptFlow.tsx:128`, currently `props.date < dateForToday()`) with `isRouteRevealed`, so the solution fetch is never issued for a date the server cannot answer for. Move `archiveDates`'s "yesterday" start (`apps/web/src/archive/dates.ts:49`) onto the same predicate. Because the two boundaries are now the same instant, the "route unlocks later" empty state that a naive fix would have needed does not exist and must not be added.
- **Test scenarios:**
  - **Covers R8, AE8.** For a fixture archive spanning the cutover to the current puzzle, every entry with a recorded result renders `.board__path`, and no entry renders a pending or unlock-pending state.
  - **Covers R6.** `fetchSolution` is not called at all for a date whose route is not yet revealed. Assert on the fetch mock, not the rendered output, so a guaranteed-404 request cannot regress silently.
  - The existing Replay case still renders no annotations for a date whose route is revealed; `apps/web/test/attempt.test.tsx:337-352` must survive.
  - A date the identity holds no result for shows no route even after its reveal instant.
- **Verification:** `pnpm --filter @mowkoban/web test` passes, with the archive fixture spanning a DST transition so the invariant is proven across an irregular day.

### U7. Countdown, timezone copy, and the closing warning

- **Goal:** Players can see when the next puzzle lands, in their own time, and are not silently marked late.
- **Requirements:** R12, R13, R14.
- **Dependencies:** U5.
- **Files:**
  - `apps/web/src/attempt/AttemptFlow.tsx`
  - `apps/web/src/attempt/TodayView.tsx`
  - `apps/web/src/about/` (the how-to-play surface)
  - `apps/web/test/attempt.test.tsx`
- **Approach:** Render time-to-next-release on the Ready screen and the recap (KTD8). State the release time in the reader's own zone in the instructions, formatted from the browser's resolved timezone rather than a hardcoded string. Warn a player with an attempt in progress as the boundary approaches.
- **Execution note:** All new copy is user-facing and subject to the tested-copy contract in `docs/solutions/best-practices/user-facing-copy-is-a-tested-contract.md`: no em-dashes in rendered strings, and any assertion added here should pin the commitment rather than the exact phrasing where the two differ.
- **Test scenarios:**
  - **Covers R12.** The Ready screen shows a countdown that decreases across a tick and reads from the next release instant, not a fixed 24-hour cycle.
  - The countdown does not render on the archive, the tutorial, or the topbar.
  - **Covers R13.** With the browser timezone set to Asia/Tokyo the instructions state a 14:00 local release; with America/Chicago, 00:00.
  - **Covers R14, AE7.** A player mid-attempt as the boundary approaches sees the warning before it; the warning is absent on a finished board; and a completion after the boundary records late.
  - The countdown crossing zero rolls the view to the new puzzle rather than showing a negative value.
- **Verification:** `pnpm --filter @mowkoban/web test` passes, and a build of `apps/web` contains no em-dash.

### U8. Cutover, rollout, and documentation

- **Goal:** The change reaches production in the safe order, and the documents describing the old rule stop describing it.
- **Requirements:** R15, R16.
- **Dependencies:** U3, U4, U6, U7.
- **Files:**
  - `docs/runbook.md`
  - `CONCEPTS.md`
  - `docs/plans/2026-08-14-001-feat-mowkoban-daily-game-plan.md` (supersession note only)
- **Approach:** Deploy web, then API, then edge (KTD6), verifying between each. Update `CONCEPTS.md`: the `Attempt`, `Optimal`, `Replay`, and `Recap` entries all reference local midnight or the hidden-optimal window, and `Optimal`'s reveal sentence — corrected on 2026-08-18 to describe the 61-hour rule — is replaced with the successor-release rule. Add a supersession note pointing here to the original plan's line 43 decision; do not edit its recorded decision text, which is history. Record in the runbook that the release instant moves twice a year, and which two dates to watch.
- **Execution note:** Verification here is a production check, not a test run. Confirm against the live site that a puzzle file 404s before its release instant and serves after it, and that a completed archived date renders its route.
- **Test scenarios:** `Test expectation: none -- documentation and deploy sequencing; the behavior it describes is covered by U3, U4, U6, and U7.`
- **Verification:** The cutover date's file is unfetchable before its release instant in production and fetchable after; the archive shows a route for every completed date; `CONCEPTS.md` contains no remaining reference to local-midnight rollover or the 61-hour gate.

---

## Verification Contract

- `pnpm test` passes at the root, now including `@mowkoban/api-contract` (U1 wires it in; without that, the release arithmetic is untested by the root script).
- `pnpm lint` — the real gate is `eslint .` at the root, covering 169 files. Do not accept `pnpm -r --if-present run lint` as a substitute; it addresses zero files and exits 0. See `docs/solutions/best-practices/local-rehearsal-of-a-ci-gate-is-not-the-gate.md`.
- `pnpm typecheck` passes.
- Every entry in `packages/game-core/src/window-vectors.json` is asserted by both `infra/test/date-gate.test.ts` and `services/api/test/score.test.ts`, and both suites enumerate the file rather than a subset of it.
- `services/api/src` contains no remaining reference to `IN_WINDOW_START_EXTENSION_MS`, `dateWindow`, or the timezone-offset constants.
- `apps/web/src` contains no remaining call to the old `dateForToday`.
- A built `apps/web` bundle contains no em-dash.
- Production check after U8: a puzzle file 404s before its release instant and serves after; a completed archived date renders its optimal route.

## Definition of Done

- Every puzzle becomes current at midnight US Central for all players simultaneously, and the client, the API, and the CloudFront edge agree on that instant for every date including both 2026 DST transitions.
- A date's optimal route is available at the instant its successor is released, and no state exists in which an archived date with a recorded result withholds its route.
- Lateness is decided by arrival against the release boundary plus a 120-second skew grace, identically for anonymous and signed-in identities, with the in-window-start extension removed.
- Players see a countdown to the next puzzle and the release time in their own timezone, and are warned before an in-progress attempt is cut off.
- The cutover date satisfies R16 at deploy time, and no already-recorded result changes its stored `late` value.
- `CONCEPTS.md` and `docs/runbook.md` describe the new rule; the original plan carries a supersession pointer rather than an edit.

