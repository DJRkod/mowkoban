---
title: Account-Linked Own Route - Plan
type: feat
date: 2026-09-08
topic: account-linked-own-route
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Account-Linked Own Route - Plan

## Goal Capsule

- **Objective:** Make a player's own route follow their account rather than the browser that played, so any signed-in device can draw it on a revealed archived board — and recover the routes recorded since local storage began, from the devices that still hold them.
- **Product authority:** This plan owns where the own route lives, how it reaches the server, and when it may be served back. It does not own how routes are drawn, the overlay toggles' visual treatment, the optimal-route reveal rule, or how results are scored and recorded.
- **Execution profile:** One PR. Server capture lands before the read path, which lands before the client work; the recovery window carries a fixed expiry set at merge.
- **Stop conditions:** Stop and ask if implementation requires changing what `holdsLiveResult` means, altering the recorded result on any upload path, or serving route data on a surface not classified in `services/api/test/hidden-optimal.test.ts`.
- **Open blockers:** None. Two questions are deferred to implementation; neither blocks starting.

---

## Product Contract

### Summary

The player's own route becomes account data: written to the server when the result records, and served back to any signed-in device. For a bounded window after launch, routes sitting in the local storage of the devices that played them are offered to the server and validated by replay, so the dates recorded since local route storage began are recoverable rather than stranded on one device. Each device stops offering as soon as it has nothing left the server lacks, and the window is the outer bound after which the machinery is removed.

### Problem Frame

A recap draws two lines over the same board, and only one of them follows the player. The score and the optimal route come from the server against the signed-in identity; the player's own route is read from this browser's local storage (`apps/web/src/attempt/storage.ts:77-79`) and written only by the device that recorded the result (`apps/web/src/attempt/AttemptFlow.tsx:555`).

The result is a recap that renders three-quarters correctly and gives no account of the missing quarter. A player who finishes on their phone and opens their laptop sees the board, the score, and a working optimal-route toggle, and no own-route toggle at all — the toggle is gated on the memo at `AttemptFlow.tsx:284-291` and simply does not render (`:953`). Nothing says why. An admin hit exactly this and reported it as a bug in a neighbouring feature, which is the correct reading of what the screen shows him.

This was a priced decision, not an oversight. `docs/plans/2026-08-25-001-feat-readable-archived-result-board-plan.md:40` chose device storage because it "costs no API change, and adds no player route data to the server", and `:128` listed carrying the route across devices as deferred work. That cost has now been paid by a real player, which is the signal that the deferral has run its course.

What makes it worth revisiting rather than merely explaining is that the data is not lost. Local routes are never pruned — the only `removeItem` calls in the client target the attempt key, the anonymous id, and the overlay preferences (`apps/web/src/attempt/storage.ts:142,183`, `apps/web/src/board/overlays.ts:95`). Every route a device recorded is still on that device.

That store is shallow, and the plan is sized against its real depth rather than an imagined one. Local route storage shipped in `ab40527` on 2026-08-26 and has no predecessor key, so no result recorded before that date has a route anywhere. The recoverable set is the dates between then and the merge — on the order of a fortnight — which is also exactly the band the reported complaint falls in.

### Key Decisions

- **The own route becomes account data, with the device copy as a fallback.** (session-settled: user-directed — chosen over a copy-only fix that explains the absence: the value is studying the line against the optimal one, not being told why it is missing.) Explanatory copy would have been far cheaper and would have covered anonymous players too, but it answers a different complaint than the one players have.

- **Capture forward at submit time, and recover the existing routes by upload from the devices that hold them.** (session-settled: user-directed — chosen over forward-only capture: an archive that starts empty fails every current player, including the one who reported the gap.) **Conflict noted at planning:** the recoverable set is far smaller than the decision assumed — local route storage began 2026-08-26, so recovery reaches roughly a fortnight back, and forward capture alone would match it within about two weeks. The decision stands on a narrower basis: forward capture starts at the ship date, so it can never reach the dates that produced the original report, and those dates lie inside the recoverable band.

- **Recovery stops per device as soon as there is nothing left to recover, and the window is the outer bound.** (session-settled: user-directed — chosen over a short fixed window that severs legitimate recoveries, and over per-device stored completion state: the presence signal already answers "is there anything to offer" from data the view fetched anyway, so the step-down is computed fresh each time and nothing accumulates on the device.) The window runs 90 days to match the life of a claimable anonymous result, and exists to give the code a removal date rather than to stop recovery early.

- **The route is stored with the result rather than as a separate record.** A route kept alongside the result inherits two behaviours already built: an anonymous identity's results transfer to the account on claim (`services/api/src/claim/routes.ts:197-199`), and account deletion already sweeps them (`services/api/src/auth/deleteAccount.ts:59-61`). A separate record needs its own transfer and its own sweep, and getting either wrong leaves route data behind after a player deletes their account.

- **When both a server route and a device route exist for a date, the server's wins.** (session-settled: user-directed — chosen over preferring the local copy: the server copy is identity-scoped, while the local key is keyed by date alone.) This retires the shared-browser wrong-line defect for forward-captured routes, where the server copy is written from the run the server itself refereed. It does not retire it for recovered routes — see the shared-browser entry in Risks & Dependencies.

- **The upload never prompts.** (session-settled: user-directed — chosen over announcing it or making it opt-in: a recovery that depends on the player understanding the mechanism will not happen.) The origin design chose that no player route data reaches the server; this plan reverses that property permanently for forward play and, inside the window, for data already recorded under it.

- **Anonymous play stays device-local while it is anonymous.** (session-settled: user-directed — the scope is any logged-in device, and an anonymous identity is itself device-local, so there is no account for a route to follow.) The escape hatch is signing in: a claim carries local routes across, but only while the recovery window is open. The window is set to 90 days so it covers the full claimable life of every anonymous result that exists at launch; anonymous play beginning near or after the window's close stays device-local permanently.

- **The absence hint is shown to signed-in players only.** (session-settled: user-directed — chosen over silent absence for everyone and over one hint for everyone: cross-device recovery cannot apply to an anonymous player, so pointing them at another device would misdirect them.)

- **An uploaded route is accepted only when it is a legal, complete solution matching the recorded result's move and wasted counts.** The submit path already treats replay as the referee (`services/api/src/score/routes.ts:492`), and replay returns both counts on the legal path (`packages/game-core/src/engine/replay.ts:45-49`). This is a strong consistency check, not proof of authorship: two solutions of the same shape are indistinguishable to it. The result row is never modified by an upload, so no upload can change a score.

### Requirements

**Capture and storage**

- R1. When a result records for a signed-in identity, the move sequence that produced it is stored server-side against that identity and date.
- R2. A stored route is only ever written alongside the result the same submission produced.
- R3. A stored route lives and dies with its result: it transfers when an anonymous identity is claimed, and is removed when the account is deleted.
- R4. Storing the route does not increase what streak derivation transfers or deserializes per result row.
- R18. A result recorded to an anonymous identity stores no route server-side.

**Recovering existing routes**

- R5. While the recovery window is open, a signed-in player reaching the Archive or the Leaderboard has their device offer the server every local route it holds for a date the server has no route for.
- R6. The server accepts an offered route only when replaying it against that date's level is legal, completes the board, and yields exactly the move count and wasted count already recorded for that identity and date.
- R7. A rejected offer leaves the recorded result and any stored route unchanged.
- R8. No upload modifies a recorded result's score, time, lateness, or plausibility flag.
- R9. The upload runs without prompting the player and without visibly interrupting anything.
- R17. Once the recovery window has closed, no recovery happens: the client performs no recovery scan and issues no upload request, and the endpoint attaches nothing. Reading a local route to draw it on a board is not recovery and continues unchanged.
- R19. The client can tell which dates already carry a server-side route without requesting any route.
- R20. An upload request is bounded in the number of dates and the length of each offered route. The client offers no more than the bound, and a request exceeding it is rejected before any stored data is read.
- R22. A device that holds no local route for a date the server lacks makes no upload request at all.

**Reading a route back**

- R10. On a revealed archived board, a signed-in player's own route is drawn from the server's copy when one exists, and from the device's copy otherwise.
- R11. A route is served only to an identity that holds a recorded result for that date, and only once that date's route is revealed.
- R12. A `GET /solution` response that withholds a route is indistinguishable from one for a date that has no route at all.
- R13. A route whose length disagrees with the recorded move count is treated as absent.

**Absence**

- R14. When no own route is available, the own-route toggle is absent rather than present and disabled.
- R15. A signed-in player with no available route sees one line where the toggle would be, in one of three states set by the board's date and the window. For a date before local route storage began, it says the route was never recorded and gives no instruction. For a later date while the window is open, it says routes come from the device that played and directs the player to open the Archive there while signed in. For a later date once the window has closed, it says only that routes come from the device that played.
- R16. An anonymous player with no available route sees nothing in place of the toggle.
- R21. Neither the toggle nor the absence hint renders until the own-route answer is settled. The answer is settled when the server-sourced half has resolved or failed; a viewer whose answer comes from the device alone is settled immediately.

```mermaid
flowchart TB
  A[Revealed archived board] --> B{Signed in?}
  B -->|no| C{Device holds a route?}
  C -->|yes| D[Draw the device route]
  C -->|no| E[No toggle, no hint]
  B -->|yes| A2{Server answer resolved or failed?}
  A2 -->|not yet| A3[Render neither toggle nor hint]
  A2 -->|yes| F{Server holds a route for this date?}
  F -->|yes| G[Draw the server route]
  F -->|no| H{Device holds a route?}
  H -->|yes| I[Draw the device route]
  H -->|no| J[No toggle, show the hint<br>in its date-appropriate state]
```

### Key Flows

- F1. Finishing a run
  - **Trigger:** A signed-in player completes a lawn and the server records the result.
  - **Steps:** The move sequence is stored with the result. The device keeps its local copy as well.
  - **Outcome:** The route is available on every signed-in device from that moment, with no second round trip.
  - **Covered by:** R1, R2, R18

- F2. Recovering an archive
  - **Trigger:** A signed-in player opens the Archive or the Leaderboard while the recovery window is open, on a device holding routes recorded before this shipped.
  - **Steps:** The device compares its local routes against the dates the server reports as already carrying one. If the difference is empty it sends nothing. Otherwise it offers the difference, truncated to the request bound, and the server replays each offer against that date's level and accepts the ones matching the recorded move and wasted counts.
  - **Outcome:** The player's other devices can draw those routes from then on. Nothing is shown to the player at any point.
  - **Covered by:** R5, R6, R7, R8, R9, R19, R20, R22

- F3. Reading a route on a device that did not play
  - **Trigger:** A signed-in player opens a revealed archived board on a device holding no local route for that date.
  - **Steps:** The board requests the route; the server serves it because the player holds a result for the date and the date is revealed.
  - **Outcome:** Both toggles render and the player can compare their line against the optimal one, as they could on the device that played.
  - **Covered by:** R10, R11, R21

- F4. A route that cannot be recovered
  - **Trigger:** A signed-in player opens a revealed archived board for a date they played on a device that no longer exists, for a date before local route storage began, or after the recovery window has closed.
  - **Steps:** Neither the server nor this device holds a route. The optimal-route toggle renders as it does today; the own-route toggle does not.
  - **Outcome:** The player is told where routes come from, and is directed to the device that played only when a route could actually be there. The app cannot know which device played the date.
  - **Covered by:** R14, R15

### Acceptance Examples

- AE1. **Covers R10, R11.** Given a signed-in player who played 2026-09-10 on their phone, when they open that date's revealed board on their laptop, the own-route toggle renders and draws the route.
- AE2. **Covers R11, R12.** Given a signed-in player holding no recorded result for a date, when that date's board is opened, no route is served and the response is identical to one for a date holding no route.
- AE3. **Covers R11.** Given a signed-in player who holds a result for a date whose route is not yet revealed, no route is served.
- AE4. **Covers R6, R7, R8.** Given an offered route that is legal and complete but whose replayed wasted count differs from the recorded result, the offer is rejected, no route is stored, and the recorded result is unchanged.
- AE5. **Covers R10.** Given a date for which the server holds one route and this device holds a different one, the server's route is drawn.
- AE6. **Covers R15, R16.** Given a revealed board with no route available, a signed-in player sees the hint line and an anonymous player sees nothing in its place.
- AE7. **Covers R5, R19, R22.** Given a device whose local routes are all reported by the server as already stored, opening the Archive issues no upload request.
- AE8. **Covers R14.** Given no available route, the own-route toggle is absent from the controls while the optimal-route toggle still renders.
- AE9. **Covers R3.** Given an anonymous player with local routes who signs in and claims their history while the window is open, their results transfer to the account and the same upload then carries those routes to the server.
- AE10. **Covers R13.** Given a route whose length disagrees with the recorded move count, no route is drawn.
- AE11. **Covers R17.** Given a date after the recovery window closes, opening the Archive as a signed-in player performs no recovery scan and issues no upload request, and an upload sent anyway attaches nothing.
- AE12. **Covers R15.** Given the recovery window has closed and no route is available for a date after the storage floor, the hint says routes come from the device that played and gives no instruction to open the Archive there.
- AE13. **Covers R18.** Given a result recorded to an anonymous identity, no route is stored on its row.
- AE14. **Covers R21.** Given a signed-in viewer on a revealed board whose solution request has not yet resolved or failed, neither the own-route toggle nor the hint renders.
- AE15. **Covers R20.** Given an upload payload exceeding the entry cap, it is rejected before any result row is read.
- AE16. **Covers R15.** Given a revealed board for a date before local route storage began, and no route available, the hint says the route was never recorded and gives no instruction to visit another device — whether or not the window is open.
- AE17. **Covers R10, R17.** Given the recovery window has closed and this device holds a local route for the date, the own-route toggle renders and draws it.
- AE18. **Covers R21.** Given a signed-in viewer whose solution request fails, the answer settles and the device's local route is drawn.

### Scope Boundaries

- Routes on devices that have been wiped, lost, reset, or had their storage cleared. No mechanism can reach them, and no player-visible surface will claim otherwise.
- Routes on a device whose owner never opens the Archive or the Leaderboard before the window closes.
- Results recorded before 2026-08-26. Local route storage did not exist, so nothing holds those routes anywhere.
- Routes belonging to an anonymous identity claimed after the window has closed. R18 stores none and R17 has retired the upload that would carry them, so they stay device-local permanently.
- Confirmation on the device performing a recovery. The completion signal is the route appearing on the device that lacked one; a failed upload correctly leaves the same hint in place, because R9 forbids any visible consequence.
- Correcting a recovered route that a shared browser mis-attributed. Recovery cannot tell two same-shaped solutions apart, and pruning is out of scope, so a mis-attributed route persists.
- Identifying which device played a date. Nothing in the client or the API records a user agent, device id, or fingerprint, so the absence hint can never name a device, and capturing it now would not apply to any past result.
- Recovering routes from the attempts table. It is write-only, its rows always expire, it is skipped entirely for anonymous players, and it is fed by fire-and-forget batches, so it holds neither a complete nor a durable record.
- Cross-device routes for a player who stays anonymous. Signing in is the mechanism.
- The current puzzle's recap. Annotations continue to follow the reveal gate as a single rule, unchanged.
- Pruning stored routes, on the device or on the server.

#### Deferred to Follow-Up Work

- Projecting the other three whole-row readers of the results table (`GET /results`, the claim scan, the account-delete scan). R4 names streak derivation, which is the read on the recap's critical path; the rest are a cost cleanup with no correctness content.
- Removing the upload endpoint and the recovery client code once the window has closed.
- Keying newly written local routes by recording identity, which would stop the shared-browser mis-attribution growing for routes recorded during the window itself.

### Dependencies / Assumptions

- Assumes players still hold, and still sign in on, the devices that recorded their existing routes. No telemetry exists to estimate what share of the recoverable set is reachable.
- Assumes the local route entries on those devices are intact. The app never prunes them, but a browser can evict its own storage, and `saveOwnRoute` swallows a quota failure silently — so a route may never have been written at all.
- The recovery window's end date cannot be fixed by this plan — it is deploy date plus 90 days, and must be set to a concrete ISO date when the PR merges.
- The hidden-optimal rule governs the read path: an own route is a complete solution to that board, so it may not reach an identity holding no result for the date.
- Route length is bounded by `MAX_DIRECTIONS = 10_000` (`services/api/src/score/routes.ts:62`), not by board size. Revisiting an already-mowed tile is legal and counted as `wasted`, so a route can far exceed a board's cell count.
- Adding an attribute to the results row is safe for existing readers. Verified: every reader allow-lists its output fields — `toSubmitResponse` (`services/api/src/score/routes.ts:189-205`), the `/results` list (`:661-668`), and `displayableResult` (`services/api/src/score/boardResult.ts`), which is the only surface that serves another identity's result row.
- The absence hint cannot appear on the current puzzle. Route controls render only under `finishedRevealed()` (`apps/web/src/attempt/AttemptFlow.tsx:175,205`), and a date's route reveals only once its successor releases — at which point the date is no longer current. `TodayView` always mounts the flow with `currentPuzzleDate()` (`apps/web/src/attempt/TodayView.tsx:26,85`), so the hint is an archive-only surface.

### Outstanding Questions

**Deferred to Planning**

- How the route is encoded at rest, and the item-size headroom that leaves against the 10,000-move ceiling.
- The exact wording of all three states of the absence hint. It is a tested contract once written (`docs/solutions/best-practices/user-facing-copy-is-a-tested-contract.md`), so it must be settled before U7 closes.

---

## Planning Contract

**Product Contract preservation:** changed — R5 was narrowed to the Archive and Leaderboard surfaces and R17 added on user direction to time-box the recovery, later revised to a 90-day window with a per-device step-down (R22); R6 and AE4 tightened to require a matching wasted count; R15 became three-state; R12 scoped to `/solution`; R4 reworded from reads to transfers; R21 scoped to the server-sourced answer; and R18-R22 with AE11-AE18 added to close review findings. Every other requirement, flow, and acceptance example is unchanged.

### Key Technical Decisions

- KTD1. **The route is an attribute on the existing results row.** Inherits the Product Contract decision of the same name. (session-settled: user-directed — chosen over a separate record: it inherits the claim transfer and the account-delete sweep.) Research confirms both halves: `transferRow` (`services/api/src/claim/routes.ts:126-135`) re-puts the whole row minus the key, so the attribute moves on claim with no code change, and `deleteAccount.ts:60-66` deletes by key, so it sweeps with the row. No new table and no `services/api/src/lib/config.ts` change.

- KTD2. **The route read is a field on `GET /solution`; the route-presence signal is a field on `GET /results`.** The route itself needs `/solution`'s two gates exactly, and folding in inherits `services/api/test/solution.test.ts`'s hidden-path assertions. Presence is not route data and cannot use that route: it must cover every date at once, and the Archive already calls `fetchResults()`. The presence flag does not weaken R12 — it derives solely from the requesting identity's own result row, so it discloses nothing about another identity, about the board, or about a date's reveal state that the caller does not already hold. That is why R12 is scoped to the `/solution` response rather than claimed end to end.

- KTD3. **The upload is one POST carrying a bounded array of dated routes, looped server-side, one conditional write per date.** This mirrors `/claim` (`services/api/src/claim/routes.ts:196-208`) in shape, with one difference that matters: `/claim`'s loop iterates server-held rows, while this one iterates client input, so it must be bounded where `/claim` need not be.

- KTD4. **Each per-date write is a conditional update that requires the result row to exist and to carry no route.** `markClaimed` (`claim/routes.ts:104-118`) already establishes the idiom, and the test fake implements both `SET a = if_not_exists(a, :v)` and `ConditionExpression: 'attribute_exists(...)'`. This makes the upload idempotent per date and makes a concurrent double-upload harmless.

- KTD5. **Recovery fires from the Archive and Leaderboard views, not at app boot.** (session-settled: user-directed — chosen over adding a `/me` round trip to every cold start, and over firing blind: boot has no sign-in signal, and firing blind would transmit anonymous players' local routes to the server, contradicting the anonymous-stays-device-local decision.) Both views already resolve sign-in state through `fetchSignedIn` (`apps/web/src/leaderboard/api.ts:53`), so no new cold-start request is introduced anywhere.

- KTD6. **The recovery window is one shared ISO date constant with a predicate beside it**, mirroring `OPEN_BETA_END_DATE` and `isBetaDate` (`packages/api-contract/src/beta.ts:7,13`). (session-settled: user-directed — chosen over per-device stored completion state, which would need invalidating on claim and can go stale, while the presence signal answers the same question from data already fetched.) Both the client and the upload handler read it, so the expiry is a property of the system rather than of whichever bundle a device has cached.

- KTD10. **The local-storage floor is a second shared date constant beside the window's**, `LOCAL_ROUTE_STORAGE_START = '2026-08-26'` with its own predicate. It is knowable, fixed, and consulted by the hint so a player is never sent to a device that cannot hold what they are looking for. Same shape as KTD6 and `beta.ts`, different question.

- KTD7. **Extend the DynamoDB test fake to record `ProjectionExpression` and `ExpressionAttributeNames`, and assert R4 on the query input.** The fake ignores both today, so a projection assertion written against returned items passes whether or not the projection exists — the guard-that-cannot-fail defect `docs/solutions/best-practices/falsifiable-verification-guards.md` names. `services/api/test/stats.test.ts:212-240` asserts on query input via `ddb.onQuery` and is the template.

- KTD8. **Capture and recovery land in one PR.** (session-settled: user-directed — chosen over splitting them: the recovery window puts a clock on the second half.)

- KTD9. **The upload endpoint requires a session.** `resolveIdentity` accepts the client-supplied `x-anon-id` header, which would let a forged header attach routes to an anonymous identity and contradict R18. `/claim` already uses `requireSession` for the same reason, and it is the gate this endpoint takes.

### High-Level Technical Design

The read path adds a field to an existing gated response and a boolean to an existing ungated list. The write path adds one endpoint whose entire job is to attach already-validated data to rows that exist. Neither introduces a new trust boundary — the referee is `replay`, unchanged, in both directions.

The recovery upload's lifecycle is the part with real branching:

```mermaid
flowchart TB
  A[Archive or Leaderboard view mounts] --> B{Recovery window open?}
  B -->|no| Z[Return. No scan, no request]
  B -->|yes| C{Signed in?}
  C -->|no| Z
  C -->|yes| D[Scan local storage for route keys]
  D --> E{Any date the results list<br>reports as having no route?}
  E -->|no| Z
  E -->|yes| F[Truncate to the request bound<br>and POST the dated routes]
  F --> G{Session present, payload within bound,<br>window still open?}
  G -->|no| Y[Reject. Nothing read, nothing written]
  G -->|yes| H[Server loops per date]
  H --> I{Result row exists for this identity and date?}
  I -->|no| K[Skip this date]
  I -->|yes| J{Replay legal and complete,<br>moves and wasted both match?}
  J -->|no| K
  J -->|yes| L[Conditional write: attach route<br>only if the row has none]
  L --> M[Return a bare count]
  K --> M
```

The server's per-date skip and reject paths are deliberately identical in their effect on the response — a bare count — so the endpoint cannot be used to learn which dates an identity holds. The empty-difference branch at E is the per-device step-down R22 requires: it is computed fresh from the results list the view already fetched, so nothing is stored and nothing needs invalidating.

### Assumptions

- The four mock backends must be kept in step for any new endpoint or response field — `apps/web/dev/mock-api.ts`, `apps/web/e2e/support/mocks.ts`, `apps/web/src/bench/fakeBackend.ts`, and the per-suite `vi.stubGlobal('fetch', ...)` stubs. `fakeBackend.ts:1-17` says so in-file.
- `services/api/test/score.test.ts` and `solution.test.ts` predate the shared harness and carry private copies of `makeHarness`/`seedResult`. New tests use `services/api/test/fakes/harness.ts`; changes to the two older suites must update their local copies.
- `date` is a DynamoDB reserved word. Any projection naming it must alias it through `ExpressionAttributeNames`, as `services/pipeline/src/assign.ts:90` already does.
- `ProjectionExpression` narrows what a Query returns, not what it reads or bills — DynamoDB evaluates the full item either way. The projection bounds payload, deserialization and latency, which is what R4 claims.

### Risks & Dependencies

- **The window constant is coupled to the deploy date, and nothing enforces that.** A value left at a guess, or a deploy slipping past the date chosen when the PR was written, silently shortens the recovery window — and the failure is invisible, because a closed window looks exactly like a working one that found nothing. Set it at merge, and move it if the deploy slips.
- **A recovery upload from a shared browser can attach another person's route, on one of two paths that differ.** After a claim, the transferred row and the offered route share an origin — one browser holds one anonymous id, `saveOwnRoute` fires only on the `recorded` branch, and a second player's run on the same date is refused as `already-played` — so the move-and-wasted match is trivially satisfied and the attachment is correct. The genuine hazard is two *distinct* identities sharing a browser, where a signed-in player's own server row meets another person's date-keyed local route; there the match narrows the collision without closing it, the server-wins rule then makes the wrong line beat their own device copy everywhere, and pruning is out of scope.
- **The tally shows recovered volume and its decay, and nothing more.** It counts only requests a client chose to send, and R22 means a device with nothing left to offer sends nothing at all, so a small accepted count cannot distinguish saturation from absence from devices that never arrived. Adding an `offered` count separates accept-rate from arrival-rate; the share of devices that never arrive stays unmeasurable, so extending or closing the window remains a judgement call rather than an evidence-backed one.
- **The upload competes with the view that triggered it.** It fires as the Archive or Leaderboard mounts, which is also when those views are fetching what they render. Keep it off the render path entirely: nothing about the view's content may wait on it, and nothing in it may throw into the view.
- **The recoverable set is roughly a fortnight deep and its reachable share is unknown.** Local route storage began 2026-08-26, and reaching a route additionally requires the player to still hold that device, still sign in on it, and open the Archive or Leaderboard there before the window closes.

---

## Implementation Units

### U1. Make the streak query's cost provable, then project it

- **Goal:** R4 becomes true and, more importantly, becomes falsifiable before any route attribute exists to inflate the row.
- **Requirements:** R4.
- **Dependencies:** none.
- **Files:** `services/api/test/fakes/ddb.ts`, `services/api/src/stats/streak.ts`, `services/api/test/stats.test.ts`.
- **Approach:** Extend the fake's query handling to record `ProjectionExpression` and `ExpressionAttributeNames` on the captured input so `onQuery` listeners can assert them. Then project `deriveStreak`'s `QueryCommand` to the three fields `StreakRow` declares (`services/api/src/stats/streak.ts:39-43`). `date` is a DynamoDB reserved word, so the projection must alias it — `'#date, late, expiresAt'` with `ExpressionAttributeNames: { '#date': 'date' }` — mirroring `services/pipeline/src/assign.ts:90`. A bare `date` throws a ValidationException in production on every path that derives a streak, and the fake will not catch it. Note in a comment that DynamoDB still reads and bills the full item: the projection bounds payload, deserialization and latency, not read capacity.
- **Execution note:** Write the assertion first and watch it fail. A projection test written after the projection is the exact shape that passes vacuously here.
- **Patterns to follow:** `services/api/test/stats.test.ts:212-240` for the `ddb.onQuery` capture idiom; `services/pipeline/src/assign.ts:90` for the reserved-word alias.
- **Test scenarios:**
  - The streak query is issued with a projection covering exactly `date`, `late`, and `expiresAt`, and with an alias map binding `#date` — both asserted on the captured query input, not on returned item shape.
  - Mutation check: remove the `ProjectionExpression` from `deriveStreak` and confirm the new assertion goes red.
  - Streak values are unchanged across the existing streak cases, including the expired-anonymous-row case that reads `expiresAt`.
- **Verification:** `pnpm --filter @mowkoban/api test` passes, and the mutation check above has been run and reverted.

### U2. Persist the route with the result

- **Goal:** A recorded result for a signed-in identity carries the move sequence that produced it; an anonymous one does not.
- **Requirements:** R1, R2, R18. Serves R3 by inheritance.
- **Dependencies:** U1.
- **Files:** `services/api/src/score/routes.ts`, `services/api/test/score.test.ts`, `services/api/test/claim.test.ts`, `services/api/test/auth.test.ts`, `services/api/test/leaderboard.test.ts`.
- **Approach:** Add the route attribute to `ResultItem` (`services/api/src/score/routes.ts:65-78`) and populate it in the same statement that builds the row, from the `directions` that `replay` has already proved legal and complete at `:492`. Gate it on the existing `anonymous` flag the row builder already branches on at `:517-518`, so anonymous submissions store no route — otherwise `resolveIdentity` would let `GET /solution` serve anonymous route data straight back, outside the recovery window and against R18. Do not add the route to `toSubmitResponse`; the submit response has no use for it.
- **Patterns to follow:** `services/api/test/score.test.ts:239-293` — submit, assert the response, then assert the persisted row via `h.ddb.items('results')[0]`.
- **Test scenarios:**
  - A recorded submission from a signed-in identity persists a route equal to the submitted directions.
  - Covers AE13. A recorded submission from an anonymous identity persists a row with no route attribute.
  - An illegal submission and an incomplete submission persist no row and therefore no route.
  - An idempotent resubmission of the same attempt does not alter the stored route.
  - A 409 `already-played` submission from a different attempt leaves the stored route as the first run wrote it.
  - Covers AE9. A claim transfers the route with the row: seed an anonymous result carrying a route — a synthetic fixture proving the transfer mechanism the post-claim upload depends on — claim it, and assert the account row still carries the identical route.
  - Account deletion removes the row and its route.
  - The submit response body is unchanged — assert the exact key set, so a future widening fails here.
  - A leaderboard entry's exact key set is unchanged for a seeded row carrying a route. `displayableResult` (`services/api/src/score/boardResult.ts`) is the only surface serving another identity's result row, and its docstrings record this leak class happening once already.
- **Verification:** `pnpm --filter @mowkoban/api test` passes; the claim and delete suites prove R3 without new production code.

### U3. Serve the route, and tell the client which dates carry one

- **Goal:** A signed-in identity that holds a result for a revealed date receives its own route, and any signed-in client can learn which dates have one without asking for route data.
- **Requirements:** R10 (server half), R11, R12, R19.
- **Dependencies:** U2.
- **Files:** `services/api/src/solution/routes.ts`, `services/api/src/score/routes.ts`, `packages/api-contract/src/` (contract types plus the `index.ts` export), `services/api/test/solution.test.ts`, `services/api/test/score.test.ts`, `services/api/test/hidden-optimal.test.ts`.
- **Approach:** Two changes on separate surfaces. On `GET /solution`, after the existing two gates pass in the existing order, read the requesting identity's result row for the date and include its route when present; absence omits the field and never changes status, body shape, or timing. On `GET /results`, add a `hasRoute` boolean per entry — presence only, never the route — so the client can filter its scan. The list is already identity-scoped and allow-listed, and a boolean carries no board data. `/solution` will read the result row a second time after `holdsLiveResult` has already fetched and discarded it; that is a known cost of keeping the shared predicate's single-boolean shape, which KTD2 depends on, and is accepted rather than designed around.
- **Patterns to follow:** `services/api/src/solution/routes.ts:43-46` — the single shared `notFound()` helper that makes every hidden path byte-identical.
- **Test scenarios:**
  - Covers AE1. Signed-in identity holding a result for a revealed date receives its own route.
  - Covers AE3. Same identity, unrevealed date: 404, and the body does not contain the route.
  - Covers AE2. Identity holding no result for a revealed date: 404, byte-identical to the unrevealed case and to a date with no solution at all.
  - A revealed date where the identity holds a result but no route stored: 200 with the optimal route and no own-route field — not an error, and not an empty array.
  - A composed-boundary case: reveal state and identity match evaluated against one fixture across the four combinations, rather than two independently green per-gate tests.
  - Mutation check: invert the per-identity gate and confirm the indistinguishability assertions go red.
  - `GET /results` reports `hasRoute` true for a date with a stored route and false otherwise, and carries no route content in any entry — assert the exact key set.
  - `hidden-optimal.test.ts` still classifies every registered route, with `/solution` and `/results` rationales updated for their new fields.
- **Verification:** `pnpm --filter @mowkoban/api test` passes, including the unmodified `hidden-optimal` corpus checks at `:239-248` and `:277-288`.

### U4. The shared date constants and the upload endpoint

- **Goal:** A signed-in client can offer dated routes inside the window, and the server attaches only those it can validate.
- **Requirements:** R6, R7, R8, R20, and the server half of R17. Provides the constants R5, R15 and R22 depend on.
- **Dependencies:** U2.
- **Files:** `packages/api-contract/src/` (the window constant, the storage-floor constant, their predicates, the upload request/response types and the entry cap, all exported from `index.ts`), `services/api/src/score/routes.ts`, `services/api/src/app.ts`, `services/api/test/`, `services/api/test/hidden-optimal.test.ts`.
- **Approach:** The endpoint lives in `services/api/src/score/routes.ts`, not a sibling module: `requireDirections` (`:108`), `MAX_DIRECTIONS` (`:62`), `loadDay` (`:124`) and `loadResult` (`:147`) are all module-private, so a sibling would need four new exports or four duplicates — and a duplicated direction validator is the drift R20 exists to prevent. One POST taking an array of `{ date, directions }`, gated by `requireSession` — not `resolveIdentity`, which would accept a forged `x-anon-id` and attach routes to an anonymous identity against R18. Before any stored data is read: reject when the window has closed, and validate the payload — cap the array with a named constant declared beside `MAX_DIRECTIONS`, and run each entry through `requireDate` and `requireDirections`. Size the cap above the largest possible offer, which is the span from `LOCAL_ROUTE_STORAGE_START` to the window's close (about 104 days against a merge now); 150 clears it with headroom. Then loop per date: load the identity's result row, replay the offered directions against that date's bank level, and accept only on legal, complete, and both the move count and the wasted count equal to the row's. Write with a conditional update requiring the row to exist and to hold no route. Return a bare count, and log `offered`, `accepted`, `skipped`, `rejected` and `over_cap` tallies with `identityHash: hashId(identityId)` — matching the `score-recorded` and `claimed` log shapes — and no dates or route content. Register the route in `app.ts` and add it to the `AppDeps` intersection.
- **Execution note:** Registering the route will fail `hidden-optimal.test.ts` until it is classified. That failure is the design working; classify it rather than working around it.
- **Patterns to follow:** `services/api/src/claim/routes.ts:196-208` for the per-date loop and bare-count response; `:104-118` for the conditional-write idiom; `services/api/src/lib/log.ts` `hashId` for the identity dimension.
- **Test scenarios:**
  - Covers AE4. An offered route that is legal and complete but whose replayed wasted count differs from the recorded result is rejected; assert the row's full attribute set is unchanged, not merely that a status was returned.
  - An offered route whose move count differs is rejected the same way.
  - An illegal offered route and an incomplete offered route are both rejected the same way.
  - Covers AE15. A payload exceeding the entry cap is rejected with the shared 400 envelope, no result row is read, and the rejection appears in the logged tally.
  - An entry whose directions exceed `MAX_DIRECTIONS` is rejected by the existing helper.
  - Covers AE11. An upload sent after the window has closed attaches nothing.
  - A session-less caller and an `x-anon-id`-only caller are both rejected before any body processing.
  - An offer for a date the identity holds no result for is skipped, and the response is indistinguishable from an accepted-zero.
  - An offer for a date that already holds a route leaves the existing route in place.
  - Re-sending an identical payload is a no-op with the same response — per-date idempotency.
  - A mixed payload of valid and invalid dates attaches exactly the valid ones.
  - Mutation check: drop the wasted-count comparison from the acceptance condition and confirm the rejection tests go red.
- **Verification:** `pnpm --filter @mowkoban/api test` passes and the new route is classified in `hidden-optimal.test.ts` with a written reason.

### U5. Enumerate local routes and offer them, inside the window

- **Goal:** The recovery runs invisibly on the surfaces that know the player is signed in, offers only what the server lacks, stops per device once there is nothing left, and stops entirely when the window closes.
- **Requirements:** R5, R9, R19 (client half), R20 (client half), R22, and the client half of R17.
- **Dependencies:** U3, U4.
- **Files:** `apps/web/src/attempt/storage.ts`, `apps/web/src/attempt/api.ts`, `apps/web/src/archive/ArchiveView.tsx`, `apps/web/src/leaderboard/LeaderboardView.tsx`, `apps/web/test/archive.test.tsx`, `apps/web/test/attempt.test.tsx`, `apps/web/test/leaderboard.test.tsx`.
- **Approach:** Add an exported scanner over local storage keys carrying the route prefix — `ownRouteKey` is module-private today (`apps/web/src/attempt/storage.ts:77`) and nothing can enumerate routes. Filter the scan against the `hasRoute` flags from the results list the Archive already fetches (`fetchResults()`), and give the Leaderboard the same call. When the difference is empty, make no request at all — that is R22, and it needs no stored state because the answer is recomputed from data the view fetched anyway. Truncate any offer to the shared entry cap so the server's bound can never be tripped. Add the upload to `apps/web/src/attempt/api.ts` with that module's swallow-everything failure policy. The **whole** recovery path runs inside its own catch-and-discard wrapper, including the `fetchResults()` presence read: that helper throws by design (`apps/web/src/archive/api.ts` — "a failure here THROWS so the view can render an honest error state"), and `LeaderboardView`'s mount handler does not cover it. Gate the whole path on the window predicate before any storage read. Keep it off the render path — nothing the view displays may wait on it.
- **Execution note:** The window check must sit above the storage scan, not inside the request. R17 governs the recovery path only; reading a local route to draw it on a board continues unchanged and forever.
- **Patterns to follow:** `apps/web/src/analytics.ts:39` (`reportBoot`) for a single exported side-effecting function that never throws; `apps/web/src/attempt/api.ts` for the swallow-to-null policy.
- **Test scenarios:**
  - Covers AE11. With the window closed, mounting the Archive performs no scan and issues no request — assert against a local-storage spy, not only against the fetch stub.
  - With the window open and the player signed out, no scan and no request.
  - With the window open and signed in, only the dates the results list marks as lacking a route are offered.
  - Covers AE7, R22. When every local route is already marked present, no request is issued.
  - An offer larger than the entry cap is truncated client-side rather than sent and rejected.
  - An upload failure is silent: the Archive renders identically and no error surfaces.
  - The Leaderboard renders identically when `/results` fails.
  - The view's rendered content does not wait on the upload.
  - Mounting the Leaderboard triggers the same path.
  - Mutation check: remove the window guard and confirm the closed-window assertions go red.
- **Verification:** `pnpm --filter @mowkoban/web test` passes.

### U6. Prefer the server's route on the board

- **Goal:** The recap draws the server's copy when there is one, falls back to the device's, and shows nothing about routes until the answer is known.
- **Requirements:** R10 (client half), R13, R21.
- **Dependencies:** U3.
- **Files:** `apps/web/src/attempt/api.ts`, `apps/web/src/attempt/AttemptFlow.tsx`, `apps/web/test/attempt.test.tsx`.
- **Approach:** Widen the solution fetch's inline body type to carry the optional own route, and change the memo at `AttemptFlow.tsx:284-291` to consult the server value first and the device value second. Keep the length check applied to whichever source supplies the route. Because the server half is async, introduce a tri-state settled flag and render neither the toggle nor the hint until it resolves **or fails** — `fetchSolution` collapses network error, non-2xx and genuine absence into one `null` (`apps/web/src/attempt/api.ts:50-54`) and `AttemptFlow.tsx:213-217` un-latches on `null` to retry, so a naive "until it resolves" never settles and would hide a perfectly good local route behind a failing round trip. Scope the gate to the server-sourced answer: a viewer whose answer comes from the device alone settles immediately and never waits on the network. The `signedIn` prop feeds the same flag — an undefined value holds rendering, so the anonymous no-hint state cannot paint first and flip.
- **Execution note:** The memo previously had one input and now has three — server route, device route, and sign-in state. Audit its branches for conditions that were guaranteed true when the only source was this device, the failure shape `docs/solutions/best-practices/removing-a-restriction-revives-the-branches-it-hid.md` describes.
- **Patterns to follow:** the existing own-route coverage at `apps/web/test/attempt.test.tsx:1211-1330`, including the `recapWithRoute` fixture at `:1231`; `AttemptFlow.tsx:205` for the sampled-once gate.
- **Test scenarios:**
  - Covers AE5. Server route and a differing device route both present: the server's is drawn.
  - Server route present, no device route: drawn.
  - No server route, device route present: the device's is drawn, preserving today's behaviour.
  - Covers AE14. For a signed-in viewer, before the solution request resolves or fails, neither the toggle nor the hint renders.
  - Covers AE18. A failing solution request settles the answer and the device's local route is drawn.
  - An anonymous viewer's device route renders without waiting on the solution request.
  - An undefined `signedIn` holds both the toggle and the hint.
  - Covers AE17. With the recovery window closed and a local route present, the toggle renders and draws it.
  - Covers AE10. A server-supplied route whose length disagrees with the recorded move count is treated as absent.
  - The same length check still rejects a mismatched device-supplied route.
  - A solution response with no own-route field renders exactly as today.
- **Verification:** `pnpm --filter @mowkoban/web test` passes with the pre-existing own-route cases unmodified except where the server source is deliberately introduced.

### U7. The absence hint

- **Goal:** A signed-in player with no available route is told where routes come from, and is directed to another device only when a route could actually be there; an anonymous one is told nothing.
- **Requirements:** R14, R15, R16.
- **Dependencies:** U6.
- **Files:** `apps/web/src/attempt/AttemptFlow.tsx`, `apps/web/src/archive/ArchiveView.tsx`, `apps/web/src/attempt/attempt.css`, `apps/web/test/attempt.test.tsx`, `apps/web/test/archive.test.tsx`, `apps/web/src/legal/PrivacyView.tsx`, `apps/web/test/privacy.test.tsx`, `CONCEPTS.md`.
- **Approach:** `AttemptFlowProps` carries only `date`, `today`, and `onBusyChange` (`AttemptFlow.tsx:122-135`), so the component has no sign-in signal — add a `signedIn` prop. The archive day branch resolves it with its own `fetchSignedIn()` call: `signedIn` is declared inside `ArchiveList` (`ArchiveView.tsx:42`, set at `:58`) while the `<AttemptFlow>` mount at `:188` sits in the sibling branch of the same `<Show>`, so the two are mutually exclusive and share no state. `TodayView` needs no such call and is not touched — route controls render only under `finishedRevealed()`, and the current puzzle's route is never revealed, so the hint is an archive-only surface. Render the hint in the slot the toggle would occupy, conditioned on sign-in state, on there being no route from either source, and on the answer having settled per R21. Its text is three-state: below `LOCAL_ROUTE_STORAGE_START` it says the route was never recorded and gives no instruction, because no device can hold one; above the floor with the window open it directs the player to the Archive on the device that played; above the floor with the window closed it drops that instruction. The toggle stays absent rather than disabled, unchanged from `AttemptFlow.tsx:940-942`. Rewrite the `Own route` entry in `CONCEPTS.md:30-33`, which defines the term as "Device-local and forward-only". Update `apps/web/src/legal/PrivacyView.tsx`, which today tells signed-in players their stored data is a Google account id and display name and "That is all" — a sentence R1 makes false.
- **Patterns to follow:** `docs/solutions/best-practices/user-facing-copy-is-a-tested-contract.md` — all three hint states are pinned by assertion once chosen.
- **Test scenarios:**
  - Covers AE6. Signed-in, no route from either source, window open, date above the floor: the hint renders with the Archive instruction and the own-route toggle does not render.
  - Covers AE12. Same state with the window closed: the hint renders without the instruction.
  - Covers AE16. Same state for a date below the storage floor, window open: the hint renders with no device instruction.
  - Covers AE6. Anonymous, no route: neither the hint nor the toggle renders.
  - Covers AE8. In every case the optimal-route toggle still renders, so the controls region never disappears.
  - With a route available, the hint does not render.
  - The hint does not appear on an unrevealed board, where no route controls exist at all.
  - The privacy page states that a signed-in player's move sequences are stored on the server with their results, and that during the recovery window routes already held on their devices are uploaded without prompting — asserted as new pinned sentences in `privacy.test.tsx` alongside the existing commitments.
- **Verification:** `pnpm --filter @mowkoban/web test` passes, `CONCEPTS.md` no longer describes the own route as device-local, and the privacy page's new sentences are pinned.

### U8. Keep the mock backends and the end-to-end proof in step

- **Goal:** Every fake backend serves the new shapes, and the end-to-end suite proves the cross-device behaviour rather than contradicting it.
- **Requirements:** Serves R5, R10, R15, R19 at the integration level.
- **Dependencies:** U3, U4, U5, U6, U7.
- **Files:** `apps/web/dev/mock-api.ts`, `apps/web/e2e/support/mocks.ts`, `apps/web/src/bench/fakeBackend.ts`, `apps/web/e2e/archive.spec.ts`.
- **Approach:** Add the own-route field to each mock's `/solution` response, `hasRoute` to each mock's `/results` entries, and the upload endpoint to each mock's switch. Then rework `apps/web/e2e/archive.spec.ts:107-162`: it currently deletes the local route key and asserts the "Your route" checkbox disappears, which this change makes true only for a signed-out viewer. Make that case explicitly signed-out and add a signed-in case where the server supplies the route.
- **Execution note:** Preserve the spec's stated convention — the own route is driven through a real play-then-revisit rather than by seeding local storage, because seeding proves the renderer and skips when the route is written.
- **Patterns to follow:** `apps/web/src/bench/fakeBackend.ts:1-17`, which states why all mock copies must move together.
- **Test scenarios:**
  - Signed-out, local route deleted: the own-route toggle is absent — today's assertion, now explicitly scoped.
  - Signed-in, local route deleted, server holds the route: the toggle renders and draws it.
  - Signed-in, no route anywhere: the hint renders.
  - An unmocked-endpoint response does not appear in any run, which would mean a mock was missed.
- **Verification:** `pnpm --filter @mowkoban/web e2e` passes across all three Playwright configs, and the bench renders the archived board unchanged.

---

## Verification Contract

Per `AGENTS.md:33`, all four gates are the bar for the change, run as written — a filtered subset is not the gate.

| Gate | Command | Proves |
|---|---|---|
| Types | `pnpm typecheck` | The widened contract types and response shapes cohere across packages |
| Lint | `pnpm lint` | Repo conventions hold in new and changed files |
| Unit and integration | `pnpm test` | Every unit's test scenarios, including the API suites and the web suites |
| End to end | `pnpm --filter @mowkoban/web e2e` | U8 across all three Playwright configs |

Four guards must additionally be proven falsifiable by mutation before the work is called done — the projection assertion in U1, the indistinguishability assertions in U3, the wasted-count acceptance condition in U4, and the closed-window guard in U5. Each is broken deliberately, observed red, and restored.

## Definition of Done

**Global**

- All four verification gates pass.
- Every new or changed route is classified in `services/api/test/hidden-optimal.test.ts` with a written reason, and the corpus guards at `:239-248` and `:277-288` still hold.
- The four mutation checks named in the Verification Contract have been run and reverted.
- `ROUTE_RECOVERY_END_DATE` is set to a concrete ISO date 90 days after the intended deploy, not a placeholder.
- The `Own route` entry in `CONCEPTS.md` describes account-linked routes and the recovery window.
- `apps/web/src/legal/PrivacyView.tsx` states that a signed-in player's move sequences are stored on the server with their results, and that during the recovery window routes already held on their devices are uploaded without prompting. Its "That is all" claim about stored data is corrected.
- All four mock backends serve the new endpoint and both new response fields.
- No abandoned-attempt code remains in the diff — dead branches, unused helpers, or exploratory scaffolding from approaches that did not land are removed.

**Per unit**

- Each unit's test scenarios exist as named tests and pass.
- No unit widens an existing response body beyond what its requirements call for; the submit response's and the leaderboard entry's key sets are asserted unchanged.
- The recorded result is never modified by any code path added in U4.

---

## Sources / Research

**The code this plan changes**

- `apps/web/src/attempt/storage.ts:77-79,142,183` — the local route key, and every `removeItem` in the client; none targets a route key.
- `apps/web/src/attempt/AttemptFlow.tsx:122-135,175,205,213-217,284-291,555,940-942,953` — the props (which carry no sign-in signal), the reveal gate and its sampled-once latch, the solution effect's un-latch on null, the memo gating the own route, the route write, and why the toggle is absent rather than disabled.
- `apps/web/src/attempt/api.ts:50-54` — `fetchSolution` collapsing failure and absence into one `null`.
- `apps/web/src/attempt/TodayView.tsx:26,85` — the current-puzzle mount, which is why the hint is archive-only.
- `apps/web/src/archive/ArchiveView.tsx:42,58,188` — where sign-in state is declared and set, and the sibling branch that mounts the flow.
- `apps/web/src/archive/api.ts` — `fetchResults` throws by design.
- `services/api/src/score/routes.ts:62,65-78,86,108-109,124,137-138,147,189-205,382,492,517-518,661-668` — the direction cap and its validator, the result row, the referee, the private helpers, the anonymous branch, the allow-listed response builders, and why the attempts table cannot serve as a recovery source.
- `services/api/src/score/boardResult.ts` — the only surface serving another identity's result row.
- `services/api/src/solution/routes.ts:43-46,54,61` — the shared 404 helper and the two gates in order.
- `services/api/src/claim/routes.ts:104-118,126-135,157,196-208` — the conditional-write idiom, the whole-row transfer, the `requireSession` gate, and the per-date resumable loop.
- `services/api/src/auth/sessions.ts:123` — `requireSession`, the gate the upload endpoint takes.
- `services/api/src/auth/deleteAccount.ts:59-66` — the sweep that removes the route with its row.
- `services/api/src/lib/log.ts` — `hashId`, the identity dimension every other write path logs.
- `services/api/src/score/ttl.ts:6` — `ANON_TTL_SECONDS`, the 90 days the recovery window is matched to.
- `services/api/src/stats/streak.ts:14-16,39-43,73-82` — the cost model, the three fields read per row, and the unprojected query.
- `services/pipeline/src/assign.ts:90` — the reserved-word alias this repo already uses for `date`.
- `packages/api-contract/src/beta.ts:7,13` — the date-constant-plus-predicate pattern both new constants mirror.
- `packages/game-core/src/engine/replay.ts:45-49` — replay returns both the submitted sequence's length and its wasted count on the legal path.

**The tests this plan must satisfy or extend**

- `services/api/test/hidden-optimal.test.ts:239-248,277-288` — every registered route must be classified; the fan-out list cannot be emptied.
- `services/api/test/solution.test.ts` — the three-describe template for a gated read, including the helper asserting hidden bodies carry no solution.
- `services/api/test/stats.test.ts:212-240` — the only existing cost assertion in the repo, and the template for R4.
- `services/api/test/fakes/harness.ts`, `services/api/test/fakes/ddb.ts` — the shared harness and the in-memory fake, which ignores `ProjectionExpression`.
- `apps/web/test/attempt.test.tsx:1211-1330` — the existing own-route coverage.
- `apps/web/test/privacy.test.tsx` — the privacy page's pinned wording.
- `apps/web/e2e/archive.spec.ts:107-162` — the end-to-end own-route proof whose signed-out assumption this change makes explicit.

**Prior learnings that shaped decisions**

- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the reason U1 extends the test fake rather than asserting against it, the reason four mutation checks are in the Definition of Done, and the reason the privacy assertion pins new sentences rather than re-checking old ones.
- `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md` — the reason U3 tests reveal state and identity against one fixture rather than as two green per-gate tests.
- `docs/solutions/best-practices/removing-a-restriction-revives-the-branches-it-hid.md` — the reason U6 audits the memo's branches rather than only adding a source.
- `docs/solutions/best-practices/deleting-a-code-path-orphans-shared-helper-coverage.md` — the reason a third `holdsLiveResult` caller must carry its own gate coverage.
- `docs/solutions/design-patterns/rerunnable-production-data-resize-pipeline-command.md` — the reason the upload is per-date independent and rerunnable.
- `docs/solutions/best-practices/user-facing-copy-is-a-tested-contract.md` — the reason all three hint states must be settled before U7 closes.

**Origin**

- `docs/plans/2026-08-25-001-feat-readable-archived-result-board-plan.md:40,119,128,302` — the original device-local decision, the statement that pre-ship routes are gone, the deferral this plan takes up, and the absent-not-disabled rationale.
- `ab40527` (2026-08-26) — the commit that introduced local route storage, and therefore the floor of the recoverable set.
