---
title: Friends List Reveals Optimal Before You Play - Plan
type: fix
date: 2026-08-20
topic: friends-list-reveals-optimal
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Friends List Reveals Optimal Before You Play - Plan

## Goal Capsule

- **Objective:** Close a live hidden-optimal leak. `GET /friends/today` hands a signed-in visitor the day's optimal move count before they have played, whenever any friend has already played. Restore the rule the scoring contract states: the optimal count appears only in responses to an identity that already holds a result for that date.
- **Product authority:** This plan owns the per-identity gate on the friends daily list and the client's pre-result state for that surface. It does not own the leaderboard reshape or the removal of streaks — those are [2026-08-20-002](2026-08-20-002-feat-leaderboard-replaces-friends-plan.md), which builds on the gate this plan establishes.
- **Authority hierarchy:** Product Contract > Planning Contract > Implementation Units. If implementation contradicts a KTD, stop and surface rather than improvise.
- **Stop conditions:** Stop and surface if closing the gate would make the invite/onboarding flow unreachable for a player who has not yet played, or if the same leak is found on a third surface not named here.
- **Rollback:** Straight API + web redeploy. No data migration, no contract field removed — the payload only ever carries less.
- **Tracking:** [#28](https://github.com/DJRkod/mowkoban/issues/28). Blocks [#29](https://github.com/DJRkod/mowkoban/issues/29).
- **Open blockers:** None.

**Product Contract preservation:** unchanged. Planning added the Planning Contract, Implementation Units, Verification Contract, and Definition of Done below; no requirement, flow, acceptance example, or product KTD was altered. Product-Q1 remains open and deferred.

---

## Product Contract

### Summary

`CONCEPTS.md` states the rule under **Optimal**: "The optimal count is hidden until a recorded result exists for that identity and date: no pre-result payload or UI may reveal it." `packages/api-contract/src/score.ts:16` states it again as a wire contract: "The optimal move count appears ONLY in post-result responses (hidden par)."

`GET /friends/today` breaks it. The route requires a session and checks that the requested date is the current puzzle (`services/api/src/friends/routes.ts:237`), then returns each friend's `{ moves, optimalMoves, timeMs }` (`routes.ts:271`). It never reads the *requesting* identity's own result. `FriendsView.tsx:120` renders that straight to screen as `11 moves (best 10)`.

The reproduction is three steps: sign in, have one friend who has already played today, do not play yourself. Open the Friends tab. Today's optimal is on screen, before the board has ever been shown.

This is live in production now.

**Why the test suite did not catch it.** The hidden-par rule *is* tested — `apps/web/test/attempt.test.tsx:627`, "pre-result UI never contains optimal-count or par language". That test asserts against `r.container.textContent`, the attempt flow's own rendered container. It cannot see the Friends view, and it was never wrong to scope it that way. The friends suite (`services/api/test/friends.test.ts`) asserts the payload shape thoroughly, including `optimalMoves` as an expected field (`:229`, `:454`) — it treats the leak as the specification.

One surface enforces the rule, a second surface reads the same field with no guard, and no test evaluates the relationship between them. That is the failure shape recorded in `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md`, arriving on a different pair of surfaces than the one it was written about.

### Requirements

- **R1.** For a date the requesting identity holds no recorded result for, `GET /friends/today` returns no board-derived information about that date for any friend: no `optimalMoves`, no `moves`, no `timeMs`.
- **R2.** The gate is the per-identity gate `GET /solution` already applies — a recorded result for the requesting identity and that date, session cookie winning over `x-anon-id`, beta rows satisfying it. It is a second gate, applied in addition to the existing current-puzzle window check, never instead of it.
- **R3.** Friend identity is not board-derived and remains visible: a gated response still carries each friend's `displayName` and `friendId`, so the list, the remove action, and the empty-state onboarding all work before the viewer has played.
- **R4.** The client renders a purposeful pre-result state — the viewer is told the day's results appear once they have played, and is given the way to go play — rather than an empty list or a spinner.
- **R5.** A regression test evaluates the rule across surfaces: for an identity holding no result for a date, no response body and no rendered view anywhere in the app contains that date's optimal count. It must fail against the current code.

### Flows

**F1 — viewer has not played, friends have.** Viewer opens the leaderboard/friends tab for the current puzzle. Every friend renders by name with the not-played-yet marker they already use for genuinely unplayed friends, plus a line explaining results unlock after their own attempt, plus a link to today's puzzle. No move counts, no times, no optimal.

**F2 — viewer has played.** Unchanged from today: every friend with an official result for the date renders with moves, optimal, and time; friends who have not played render with the existing unplayed marker.

**F3 — viewer has played, date is not the current puzzle.** Unchanged from today: the existing window check already returns every friend as unplayed with zero board information.

### Acceptance Examples

- **AE1.** Viewer signed in, no result row for `D`; friend has an official result for `D` of 11 moves against optimal 10. `GET /friends/today?date=D` → 200, friends list contains the friend by name, `result` is null. The serialized body does not contain `10`, `11`, or the friend's `timeMs`.
- **AE2.** Same setup, viewer then records a result for `D`. The same request now returns `{ moves: 11, optimalMoves: 10, timeMs: … }` for that friend.
- **AE3.** Viewer holds a **beta** result for `D` (a beta row satisfies the per-identity gate exactly as it does for `GET /solution`). Friends' results for `D` render.
- **AE4.** Viewer has never played anything and has zero friends. The invite link, the explainer, and the empty state render exactly as they do today — the gate changes nothing about onboarding.
- **AE5.** Cross-surface guard: with no result for `D` recorded for the viewing identity, no rendered view in the app and no API response body contains `D`'s optimal count. Run against the pre-fix code, this fails on the friends surface.

### Key Technical Decisions

- **KTD1. Gate the whole result object, not just the `optimalMoves` field.** Stripping only `optimalMoves` and leaving `moves` would still leak: a friend's 11-move finish bounds par at 11 or less, and two or three friends bound it tightly. The move count is board-derived information about a puzzle the viewer has not attempted, so it goes behind the same gate. This is the same reasoning that makes `GET /solution` return a bare 404 rather than a partial body.
- **KTD2. Reuse the `GET /solution` per-identity gate rather than writing a second one.** That gate already resolves identity the same way, already accepts beta rows, and is already tested. A second implementation of "does this identity hold a result for this date" is a second thing that can drift from the first — the exact failure this plan exists to fix.
- **KTD3. The regression test must be written so it cannot pass by construction on one surface.** A test asserting "the friends payload has no optimalMoves when ungated" is the same shape as the test that missed this. The R5 test asserts the property across every surface that can render a date's optimal, so adding a third surface later inherits the guard instead of silently escaping it.
- **KTD4. Ship independently of the leaderboard.** The leak is live; the leaderboard is a feature. This plan is deployable on its own and 2026-08-20-002 depends on it, not the other way round.
- **KTD5. Keep friend names visible in the gated response.** The alternative — return an empty list until the viewer plays — would break the zero-friends onboarding state, which deliberately renders the invite link as primary content (`FriendsView.tsx:19`). Names are not board information and gating them buys nothing.

### Scope Boundaries

- Not renaming the tab, not reordering the list, not removing streaks — that is 2026-08-20-002.
- Not touching the current-puzzle window rule, the friend graph, invite tokens, or the confirm/remove endpoints.
- Not auditing every endpoint in the API for other leaks. R5's cross-surface test is the durable guard; a full audit is a separate piece of work if wanted.

### Outstanding Questions

- **Product-Q1.** Should the pre-result state show *how many* friends have already played (a count with no scores)? It is a genuine nudge to play and leaks nothing board-derived. Left out of R4 deliberately as speculative; easy to add if wanted. **Still open** — deferred, not blocking.

### Flagged Ambiguities

- The friends suite currently encodes the leak as expected behavior in at least two assertions (`services/api/test/friends.test.ts:229`, `:454`). Those tests are not wrong about the payload shape — they are correct tests of an incorrect specification, and they will need updating rather than deleting.

---

## Planning Contract

### Approach

The route already has the requesting identity in hand — `requireSession` returns it at `services/api/src/friends/routes.ts:232`, so unlike `/solution` there is no `resolveIdentity` step to add. One results-table `GetCommand` for `{ identityId: session.userId, date }`, passed through `liveItem`, produces the gate. It runs once per request, not once per friend, and it can run concurrently with the existing partition query since neither depends on the other.

The gate composes with the existing window check rather than replacing it. `routes.ts:237` already computes `dateInWindow`; the new condition ANDs into the same place, so the per-friend result read is skipped entirely when either gate is closed. That means the gated path does *less* work than today, not more.

The client needs to distinguish "your friend hasn't played" from "you haven't played" to satisfy R4, and it cannot infer that from `result: null` alone. The response carries a boolean saying whether the viewer's own result unlocked the list.

### Key Technical Decisions

- **KTD6. The response carries an explicit `viewerPlayed` boolean rather than letting the client infer the gate.** With `result: null` on every friend, "nobody has played yet" and "you have not played yet" are indistinguishable on the wire, and R4 requires different copy for each. The alternative — the client fetches its own `GET /result` to decide — adds a request, adds a failure mode where the two calls disagree, and duplicates a decision the server already made. The flag is one field and cannot drift from the gate that set it.
- **KTD7. The gate short-circuits before the per-friend fan-out, not after.** Reading every friend's result row and then discarding the board fields would leak through timing and would waste reads. Gating first means a pre-result request never touches the results table for anyone but the viewer.
- **KTD8. The cross-surface invariant test enumerates endpoints, not fields.** The test names every API response that can carry a date's optimal count and asserts the property for an identity with no result for that date. A new endpoint is added to the list rather than being silently exempt — which is the mechanism KTD3 asks for, made concrete.
- **KTD9. `liveItem` is applied to the viewer's own row even though signed-in rows never carry a TTL.** Claimed rows never have `expiresAt` (`services/api/src/score/ttl.ts` semantics), so the check is a no-op today. It is kept anyway so the gate stays correct if this route ever accepts an anonymous identity, and so it reads identically to the `/solution` gate it is deliberately mirroring.

### High-Level Technical Design

Gate order in `GET /friends/today`. The two grey gates are new; everything below them is unchanged.

```mermaid
flowchart TD
    A[GET /friends/today] --> B{session?}
    B -->|no| E401[401]
    B -->|yes| C{valid date?}
    C -->|no| E400[400]
    C -->|yes| D[query friend partition]
    D --> W{"date is current puzzle?<br/>(existing)"}
    W -->|no| G["friends by name<br/>result: null"]
    W -->|yes| V{"viewer holds a result<br/>for this date? (NEW)"}
    V -->|no| G2["friends by name<br/>result: null<br/>viewerPlayed: false"]
    V -->|yes| P[per-friend: user row + result row]
    P --> L{"official, or beta date?"}
    L -->|no| G3["result: null"]
    L -->|yes| R["result: moves, optimalMoves, timeMs"]

    style V fill:#d9d9d9,stroke:#333,color:#000
    style G2 fill:#d9d9d9,stroke:#333,color:#000
```

The shape that matters: `V` sits *before* the per-friend fan-out (KTD7), and both closed gates converge on the same zero-board-information response the route already produces for out-of-window dates.

---

## Implementation Units

### U1. Gate the daily list on the viewer's own result

- **Goal:** `GET /friends/today` stops returning board-derived fields to an identity with no recorded result for the requested date.
- **Requirements:** R1, R2, R3; AE1, AE2, AE3, AE4; KTD1, KTD2, KTD5, KTD6, KTD7, KTD9.
- **Dependencies:** none.
- **Files:**
  - `packages/api-contract/src/friends.ts` — add `viewerPlayed` to `FriendsTodayResponse`; update the posture comment at `:17-18` to state the per-identity gate.
  - `services/api/src/friends/routes.ts` — the gate, plus the module-header posture note.
  - `services/api/test/friends.test.ts` — reconcile the two assertions that encode the leak (`:229`, `:454`) and add gate coverage.
- **Approach:** After `requireSession`, read the viewer's own result row for the date and pass it through `liveItem`. AND that into the existing `dateInWindow` condition so the per-friend result read is skipped when either gate is closed. Friend name and id are unaffected. Set `viewerPlayed` from the gate result.
- **Execution note:** Proof-first. Add the AE1 assertion to the friends suite and watch it fail against current code before touching `routes.ts` — this is the assertion the suite has never had, and seeing it red is the only confirmation that it tests the real thing.
- **Patterns to follow:** `services/api/src/solution/routes.ts:56-64` is the gate being mirrored — same results-table `GetCommand`, same `liveItem` call, same beta-rows-satisfy behavior. Keep the shape recognizably identical so the two read as one pattern (KTD2). The existing `dateInWindow` conditional at `routes.ts:251-260` is where the new condition composes in.
- **Test scenarios:**
  - Covers AE1. Viewer has no result for `D`; friend has an official 11-move result against optimal 10. Response is 200, the friend appears with `displayName` and `friendId`, `result` is null, `viewerPlayed` is false, and the serialized body contains neither the friend's move count, optimal, nor time.
  - Covers AE2. Same fixture plus a viewer result row for `D`. The friend's `result` is the full `{ moves, optimalMoves, timeMs }` object and `viewerPlayed` is true.
  - Covers AE3. Viewer's own row for `D` is a beta row. The gate opens — friends' results render.
  - Covers AE4. Viewer has no result and no friends. Response is 200 with an empty friends list; nothing about the invite path changes.
  - The viewer's own row exists but is TTL-expired (`expiresAt` in the past). The gate stays closed (`liveItem` rejects it).
  - Viewer has a result for a *different* date than the one requested. The gate stays closed for the requested date.
  - Both gates closed: date is not the current puzzle AND the viewer has no result. Response is the existing zero-board-information shape; no error, no double-gating artifact.
  - Gate open, friend's row is late (`late: true`) on a non-beta date. Friend still reads as unplayed — the existing official-only rule is unchanged by this unit.
- **Verification:** `services/api/test/friends.test.ts` passes, including the two reconciled assertions. No response path in the suite emits a friend's board fields while `viewerPlayed` is false.

### U2. Render the pre-result state in the friends view

- **Goal:** A viewer who has not played sees a purposeful explanation and a route to the puzzle, not an empty or misleading list.
- **Requirements:** R4; F1, F2, F3; AE4.
- **Dependencies:** U1 (consumes `viewerPlayed`).
- **Files:**
  - `apps/web/src/friends/FriendsView.tsx` — branch `FriendsHome` on `viewerPlayed`; the row renders name-only in the gated state.
  - `apps/web/src/friends/friends.css` — styling for the gated notice if the existing `friends__explainer` class does not suffice.
  - `apps/web/test/friends.test.tsx` — gated and ungated rendering.
- **Approach:** `FriendsHome` already holds the fetched response; thread `viewerPlayed` alongside `friends`. When false, `FriendRow` renders the name and the remove control but no result span and no unplayed marker (the marker means "this friend hasn't played", which would be a false claim here). A single notice above the list carries the explanation and the link to the puzzle. The invite block is unaffected in both states.
- **Patterns to follow:** The existing `friends__explainer` paragraph and the `Show`/`fallback` pattern already used for the result span (`FriendsView.tsx:114-123`). For the link to the puzzle, `viewHref('today')` from `../router` — used the same way at `AttemptFlow.tsx:531` for the tutorial link. Copy tone: short, second person, no exclamation, matching the existing explainer strings.
- **Test scenarios:**
  - Covers F1 / AE5 (view half). `viewerPlayed` false with one friend who has played: the rendered container contains the friend's name, contains no digits from the friend's moves/optimal/time, and matches neither `/optimal/i` nor `/\bpar\b/i`.
  - Covers F2. `viewerPlayed` true: moves, optimal, and time render as they do today.
  - The gated state renders the explanation and a link resolving to the Today view.
  - The gated state does **not** render the "Not played yet" marker for a friend who has in fact played.
  - Covers AE4. Zero friends and `viewerPlayed` false: the invite link and explainer render as the primary content, and the gated notice does not crowd them out.
  - The remove control is present and functional in the gated state (R3 — the list stays usable).
- **Verification:** `apps/web/test/friends.test.tsx` passes; the gated-state assertion fails if the result span is rendered unconditionally.

### U3. Extend the invariant to every surface that can show an optimal

- **Goal:** Turn R5 into a durable, enumerated guard that a future surface inherits rather than escapes.
- **Requirements:** R5; AE5; KTD3, KTD8.
- **Dependencies:** U1, U2.
- **Files:**
  - `services/api/test/hidden-optimal.test.ts` — new. The enumerated cross-surface invariant.
- **Approach:** One test that fixes an identity holding no result for date `D`, seeds another identity that does hold one, and asserts across every API response that can carry a date's optimal count that none of them exposes `D`'s. Enumerate the endpoints explicitly in a table in the test so the list is visible and additive: `GET /result`, `GET /results`, `GET /friends/today`, `GET /solution`. Assert on the serialized body, not on a parsed field, so a rename or a nested addition cannot slip past.
- **Execution note:** Write this against the pre-U1 code first if the sequencing allows, or temporarily revert U1's condition to confirm it goes red on the friends surface. A cross-surface invariant that has never failed is exactly the shape this plan exists to warn about — confirm it can fail before trusting it.
- **Patterns to follow:** The harness helpers in `services/api/test/friends.test.ts` (`makeHarness`, `seedResult`, `call`) and the shape of `services/api/test/solution.test.ts`'s `expectHiddenNotFound` (`:168-173`), which already asserts on the raw body rather than the parsed one — the same technique this test generalizes.
- **Test scenarios:**
  - Covers AE5. For each enumerated endpoint, with the viewing identity holding no result for `D`: the serialized response body does not contain `D`'s optimal count.
  - The same sweep with the viewing identity holding a result for `D`: the endpoints that are *supposed* to reveal it do. This is what stops the test passing vacuously because the fixture never had an optimal to leak.
  - A friend holds a result for `D` and the viewer does not — the specific configuration that produced the production bug.
  - The endpoint list is asserted non-empty, so a refactor that empties the table fails loudly instead of passing trivially.
- **Verification:** The suite passes with U1 and U2 in place, and demonstrably fails on the friends surface when U1's condition is reverted.

---

## Verification Contract

| Gate | Command | Expectation |
|---|---|---|
| API unit tests | `pnpm --filter @mowkoban/api test` | All pass, including the new `hidden-optimal` suite |
| Web unit tests | `pnpm --filter @mowkoban/web test` | All pass, including the gated-render assertions |
| Typecheck | `pnpm typecheck` | Clean across the workspace — the contract change touches both consumers |
| Lint | `pnpm lint` | Clean |
| Full suite | `pnpm test` | Clean |

**Manual check before deploy.** Sign in on a test account holding no result for the current puzzle, with a friend who has played. Open the friends tab and confirm no move count, time, or optimal appears anywhere in the page, including the DOM — reading the rendered text is not enough on its own, since the bug was a rendered value that a container-scoped assertion could not see.

**Red-first evidence to capture.** U1's AE1 assertion and U3's friends-surface assertion must each be observed failing before their fix lands. Record both; they are the only proof the guards are not vacuous, and re-deriving them after the fact is impossible.

---

## Definition of Done

- `GET /friends/today` returns no `moves`, `optimalMoves`, or `timeMs` for any friend when the requesting identity holds no live result for the requested date.
- The gate is the `/solution` per-identity gate in shape and behavior, including beta-row acceptance, and runs before the per-friend fan-out.
- Friend names, ids, the remove action, and the invite/onboarding path all work unchanged in the gated state.
- The friends view distinguishes "you have not played" from "your friend has not played" and links to the puzzle.
- `services/api/test/hidden-optimal.test.ts` enumerates every optimal-carrying endpoint and has been observed failing on the friends surface before the fix.
- The two friends-suite assertions that encoded the leak are reconciled, not deleted.
- Every gate in the Verification Contract passes.
- Product-Q1 remains explicitly open; nothing in the shipped code forecloses it.
