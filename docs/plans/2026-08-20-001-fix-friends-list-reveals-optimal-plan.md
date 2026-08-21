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
- **Rollback:** Redeploy, **API before web**. No data migration and no contract field removed; U1 *adds* the `viewerPlayed` boolean, and the client fails **closed** on its absence — board fields render only on an explicit `true`. So rolling the API back first leaves the new web build hiding friends' results: degraded, but it neither leaks nor asserts anything false. Rolling the *web* back first is the worse order — it pairs the old client, which has no gate, with the gating API, so every friend renders "Not played yet" including friends who have played, which is exactly the false claim F1 forbids. **This line said the opposite until the 2026-08-21 code review.** Its original reasoning assumed absence would hide results; the first implementation actually rendered them, which would have reinstated the leak on an API-first rollback. Both the code and the order are corrected.
- **Tracking:** [#28](https://github.com/DJRkod/mowkoban/issues/28). Blocks [#29](https://github.com/DJRkod/mowkoban/issues/29).
- **Open blockers:** None. (The Summary's citation of `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md` was briefly dead on this branch; PR #27 merged 2026-08-21 and the file is readable.)

**Product Contract preservation:** **changed** — R3, R5, F1, AE1, AE4, and the Rollback line were corrected by the 2026-08-20 document review, which found them internally contradictory or factually wrong rather than merely thin. No product *scope* moved: the gate, its trigger, and what it hides are what they were. The changes are (a) F1 no longer requires an unplayed marker that U2 forbids, (b) R3 now names `streak` as a surviving field instead of leaving it in no bucket, (c) R5 makes both halves of the cross-surface guard explicit, (d) AE1 uses collision-proof fixture values, (e) AE4 states the zero-friends notice is suppressed. Product-Q1 remains open and deferred.

---

## Product Contract

### Summary

`CONCEPTS.md` states the rule under **Optimal**: "The optimal count is hidden until a recorded result exists for that identity and date: no pre-result payload or UI may reveal it." `packages/api-contract/src/score.ts:16` states it again as a wire contract: "The optimal move count appears ONLY in post-result responses (hidden par)."

`GET /friends/today` breaks it. The route requires a session and checks that the requested date is the current puzzle (`services/api/src/friends/routes.ts:237`), then returns each friend's `{ moves, optimalMoves, timeMs }` (`routes.ts:271`). It never reads the *requesting* identity's own result. `FriendsView.tsx:120` renders that straight to screen as `11 moves (best 10)`.

The reproduction is three steps: sign in, have one friend who has already played today, do not play yourself. Open the Friends tab. Today's optimal is on screen, before the board has ever been shown.

This is live in production now.

**Why the test suite did not catch it.** The hidden-optimal rule *is* tested — `apps/web/test/attempt.test.tsx:627`, "pre-result UI never contains optimal-count or par language". That test asserts against `r.container.textContent`, the attempt flow's own rendered container. It cannot see the Friends view, and it was never wrong to scope it that way. The friends suite (`services/api/test/friends.test.ts`) asserts the payload shape thoroughly, including `optimalMoves` as an expected field (`:229`, `:454`) — it treats the leak as the specification.

One surface enforces the rule, a second surface reads the same field with no guard, and no test evaluates the relationship between them. That is the failure shape recorded in `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md`, arriving on a different pair of surfaces than the one it was written about. Its companion learning, `docs/solutions/best-practices/falsifiable-verification-guards.md`, is what shaped KTD8 — its warning about hand-enumerated corpora is the reason both guard halves derive their corpus from a registry.

### Requirements

- **R1.** For a date the requesting identity holds no recorded result for, `GET /friends/today` returns no board-derived information about that date for any friend: no `optimalMoves`, no `moves`, no `timeMs`.
- **R2.** The gate is the per-identity gate `GET /solution` already applies — a recorded result for the requesting identity and that date, session cookie winning over `x-anon-id`, beta rows satisfying it. It is a second gate, applied in addition to the existing current-puzzle window check, never instead of it.
- **R3.** Friend identity and history are not board-derived information about the requested date, and remain visible: a gated response still carries each friend's `displayName`, `friendId`, and `streak`, so the list, the remove action, the streak indicator, and the empty-state onboarding all work before the viewer has played. This list is exhaustive — a field not named here does not survive the gate.
- **R4.** The client renders a purposeful pre-result state — the viewer is told the day's results appear once they have played, and is given the way to go play — rather than an empty list or a spinner. The notice is shown only when the server explicitly reports the viewer has not played; an absent or failed response never produces it.
- **R5.** A regression test evaluates the rule across surfaces, in **two enumerated halves**: (a) no API response body and (b) no rendered view contains a date's optimal count for an identity holding no result for that date. Each half derives its corpus mechanically rather than from a hand-written list, so a surface added later is covered by default instead of being silently exempt. It must fail against the current code.

### Flows

**F1 — viewer has not played, friends have.** Viewer opens the friends tab for the current puzzle. Every friend renders by name and streak, with the remove control, and with **no** not-played-yet marker — that marker asserts the friend has not played, which is a false claim about a friend who has. Above the list sits one notice explaining results unlock after the viewer's own attempt, with a link to the current puzzle. No move counts, no times, no optimal.

**F2 — viewer has played.** Unchanged from today: every friend with an official result for the date renders with moves, optimal, and time; friends who have not played render with the existing unplayed marker.

**F3 — viewer has played, date is not the current puzzle.** Unchanged from today: the existing window check already returns every friend as unplayed with zero board information. Because `viewerPlayed` is computed independently of the window check (KTD6), it reports true here, so the client shows today's unplayed markers rather than the gated notice.

**F5 — the request fails.** No response, so no `viewerPlayed`. The client shows a short error line and neither friends' results nor the gated notice. A network failure must never render as "you have not played."

### Acceptance Examples

- **AE1.** Viewer signed in, no result row for `D`; friend has an official result for `D` of **139 moves against optimal 137**. `GET /friends/today?date=D` → 200, friends list contains the friend by name and streak, `result` is null. The serialized body does not contain `137`, `139`, or the friend's `timeMs`. The fixture values are deliberately distinctive three-digit numbers: the assertion is a raw-body substring check, and a small optimal like `10` collides with digits inside the `date` string and the `streak` integer, which would make the guard fail for the wrong reason or pass by luck.
- **AE2.** Same setup, viewer then records a result for `D`. The same request now returns `{ moves: 139, optimalMoves: 137, timeMs: … }` for that friend.
- **AE3.** Viewer holds a **beta** result for `D` (a beta row satisfies the per-identity gate exactly as it does for `GET /solution`). Friends' results for `D` render.
- **AE4.** Viewer has never played anything and has zero friends. The invite link, the explainer, and the empty state render exactly as they do today, and the gated notice is **not** rendered — with no friends there are no results to unlock, so the notice would be false copy competing with onboarding for the primary slot.
- **AE5.** Cross-surface guard, both halves: with no result for `D` recorded for the viewing identity, neither any API response body nor any rendered view contains `D`'s optimal count. Run against the pre-fix code, this fails on the friends surface.
- **AE8.** Corpus completeness: adding a new API route, or a new view able to render an optimal, fails the guard suite until it is either swept by the invariant or added to an explicit, commented exemption list. A surface cannot be omitted by forgetting it.

### Key Technical Decisions

- **KTD1. Gate the whole result object, not just the `optimalMoves` field.** Stripping only `optimalMoves` and leaving `moves` would still leak: a friend's 11-move finish bounds par at 11 or less, and two or three friends bound it tightly. The move count is board-derived information about a puzzle the viewer has not attempted, so it goes behind the same gate. This is the same reasoning that makes `GET /solution` return a bare 404 rather than a partial body.
- **KTD2. Extract one shared predicate; do not copy `/solution`'s gate.** `/solution`'s gate is inline code at `services/api/src/solution/routes.ts:56-64`, not a callable helper, so "mirror its shape" would produce a second implementation of "does this identity hold a live result for this date" with nothing asserting the two agree. That is precisely the drift this plan exists to fix, committed inside the fix. Extract `holdsLiveResult(ddb, resultsTable, identityId, date, nowMs)` and call it from both routes, so there is one implementation rather than two copies to keep in sync.
- **KTD3. The regression test must be written so it cannot pass by construction on one surface.** A test asserting "the friends payload has no optimalMoves when ungated" is the same shape as the test that missed this. The R5 guard asserts the property across every surface that can render a date's optimal, so adding a third surface later inherits the guard instead of silently escaping it.
- **KTD4. Ship independently of the leaderboard.** The leak is live; the leaderboard is a feature. This plan is deployable on its own and 2026-08-20-002 depends on it, not the other way round.
- **KTD5. Keep friend names visible in the gated response.** The alternative — return an empty list until the viewer plays — would break the zero-friends onboarding state, which deliberately renders the invite link as primary content (`FriendsView.tsx:19`). Names are not board information and gating them buys nothing.

### Scope Boundaries

- Not renaming the tab, not reordering the list, not removing streaks — that is 2026-08-20-002.
- Not touching the current-puzzle window rule, the friend graph, invite tokens, or the confirm/remove endpoints.
- Not auditing every endpoint in the API for other leaks. R5's two guard halves are the durable mechanism; a full audit is a separate piece of work if wanted.
- **Carried into 2026-08-20-002:** its new `GET /leaderboard` response carries `optimalMoves`, so it must be classified in U3's sweep — swept or explicitly exempted — or that plan's own suite will fail. That is the guard working as designed, and it is the reason the corpus is registry-derived rather than hand-listed.

### Outstanding Questions

- **Product-Q1.** Should the pre-result state show *how many* friends have already played (a count with no scores)? It is a genuine nudge to play and leaks nothing board-derived. Left out of R4 deliberately as speculative; easy to add if wanted. **Still open** — deferred, not blocking.

### Flagged Ambiguities

- The friends suite currently encodes the leak as expected behavior in at least two assertions (`services/api/test/friends.test.ts:229`, `:454`). Those tests are not wrong about the payload shape — they are correct tests of an incorrect specification, and they will need updating rather than deleting.
- **Retaining `streak` leaves play status observable in the gated state.** `deriveStreak` counts the requested date, so a friend's streak visibly increments the moment they play, and a gated viewer can infer who has finished today. This is not a par oracle — nothing about the board or the optimal is exposed — which is why R3 retains the field rather than gating it. But "zero board information" is not the same as "zero information", and the document review split 3-1 on this. 2026-08-20-002 removes friend streaks entirely, which resolves it; if that plan is dropped, this decision should be revisited on its own.
- **R2 describes identity resolution this route cannot exercise.** It specifies "session cookie winning over `x-anon-id`", but `/friends/today` calls `requireSession` and never reaches an anonymous branch. The clause is accurate about the shared `holdsLiveResult` predicate (KTD2), where `/solution`'s anonymous callers do exercise it, and inert here.

---

## Planning Contract

### Approach

The route already has the requesting identity in hand — `requireSession` returns it at `services/api/src/friends/routes.ts:232`, so unlike `/solution` there is no `resolveIdentity` step to add. One results-table `GetCommand` for `{ identityId: session.userId, date }`, passed through `liveItem`, produces the gate. It runs once per request, not once per friend, and it can run concurrently with the existing partition query since neither depends on the other.

The gate composes with the existing window check rather than replacing it. `routes.ts:237` already computes `dateInWindow`; the new condition ANDs into the same place, so the per-friend **result** read is skipped when either gate is closed.

**What the gate does not skip.** The per-friend fan-out at `routes.ts:244-275` also issues a users-table `GetCommand` (R3 needs the display name) and a `deriveStreak` call at `:261` that Queries the results table for every friend. `deriveStreak` sits outside the `dateInWindow` ternary, so ANDing the new condition into that ternary does not remove it. Since R3 retains `streak`, it cannot be removed here either — the two requirements are in tension and R3 wins. The gated path therefore does *slightly* less work than today, not dramatically less. See KTD7.

The client needs to distinguish "your friend hasn't played" from "you haven't played" to satisfy R4, and it cannot infer that from `result: null` alone. The response carries a boolean saying whether the viewer's own result unlocked the list.

### Key Technical Decisions

- **KTD6. `viewerPlayed` means "the viewer holds a live result for the requested date" — nothing else.** It is computed from the viewer's own row alone, independently of the window check, so it is well-defined on every branch. Deriving it from the combined gate instead would make it false for a viewer who *has* played but requested an out-of-window date, and the client would tell them to go play a puzzle they already finished (F3). The flag is one field and cannot drift from the gate that set it.
- **KTD7. The gate skips the per-friend result read; it does not eliminate the fan-out.** An earlier draft of this plan claimed a pre-result request "never touches the results table for anyone but the viewer." That is false: `deriveStreak` (`routes.ts:261`) Queries the results table once per friend and sits outside the `dateInWindow` ternary the new condition composes into. Skipping it would drop `streak`, which R3 retains. The achievable property is narrower and is what this plan claims: the **board fields** are never read for a gated request. The stronger property becomes available once 2026-08-20-002 removes friend streaks, and is explicitly that plan's to claim, not this one's.
- **KTD8. Both halves of the guard derive their corpus mechanically; neither is a hand-written list.** A hand-enumerated table is the failure mode `docs/solutions/best-practices/falsifiable-verification-guards.md` names directly — a guard "enforced only over the files someone remembered to list." An earlier draft of this plan enumerated four endpoints by hand and was already incomplete at authoring time: `GET /stats` and `POST /score/submit` both carry optimal-derived values and were absent, and 2026-08-20-002's leaderboard response would have been silently exempt. The API half reads the router's registered routes and requires each to be swept or explicitly exempted; the view half does the same over the view registry. Asserting the list is non-empty guards against the table being emptied, not against it being incomplete — that distinction is the whole finding.
- **KTD9. `liveItem` is applied to the viewer's own row even though signed-in rows never carry a TTL.** Claimed rows never have `expiresAt` (`services/api/src/score/ttl.ts` semantics), so the check is a no-op today. It is kept anyway so the gate stays correct if this route ever accepts an anonymous identity, and because it lives in the shared predicate KTD2 extracts, where `/solution`'s anonymous callers do need it.
- **KTD10. The client holds `viewerPlayed` as `boolean | undefined` and renders the notice only on an explicit `false`.** `FriendsHome`'s `onMount` swallows a failed fetch (`catch { setFriends(prev => prev ?? []) }`), so on any error there is no server value at all. Defaulting to `false` would tell a player who just finished that they have not played; defaulting to `true` would risk rendering board fields the server never gated. Tri-state is the only option that fails closed on data and honest on copy (F5).

### High-Level Technical Design

Gate order in `GET /friends/today`. The two grey gates are new; everything below them is unchanged.

```mermaid
flowchart TD
    A[GET /friends/today] --> B{session?}
    B -->|no| E401[401]
    B -->|yes| C{valid date?}
    C -->|no| E400[400]
    C -->|yes| VP["read viewer's own row<br/>-> viewerPlayed (NEW)"]
    VP --> D[query friend partition]
    D --> F["per-friend, always:<br/>user row + deriveStreak"]
    F --> W{"date is current puzzle?<br/>(existing)"}
    W -->|no| G["name + streak<br/>result: null<br/>viewerPlayed: as read"]
    W -->|yes| V{"viewerPlayed? (NEW)"}
    V -->|no| G2["name + streak<br/>result: null<br/>viewerPlayed: false"]
    V -->|yes| P["per-friend: result row"]
    P --> L{"official, or beta date?"}
    L -->|no| G3["result: null"]
    L -->|yes| R["result: moves, optimalMoves, timeMs"]

    style VP fill:#d9d9d9,stroke:#333,color:#000
    style V fill:#d9d9d9,stroke:#333,color:#000
    style G2 fill:#d9d9d9,stroke:#333,color:#000
```

Two things the diagram is drawn to make unmissable. `viewerPlayed` is read *before* the branch and carries a real value on **both** closed-gate paths, so the client is never guessing what it means (KTD6). And node `F` — the per-friend user row and `deriveStreak` — sits above the branch because it runs regardless: the gate removes the result read only, not the fan-out (KTD7).

---

## Implementation Units

### U1. Gate the daily list on the viewer's own result

- **Goal:** `GET /friends/today` stops returning board-derived fields to an identity with no recorded result for the requested date.
- **Requirements:** R1, R2, R3; AE1, AE2, AE3, AE4; KTD1, KTD2, KTD5, KTD6, KTD7, KTD9.
- **Dependencies:** none.
- **Files:**
  - `services/api/src/score/holdsLiveResult.ts` — new. The one shared predicate (KTD2).
  - `services/api/src/solution/routes.ts` — replace the inline gate at `:56-64` with a call to it. Behavior-identical; this is what makes KTD2's single-implementation claim true rather than aspirational.
  - `packages/api-contract/src/friends.ts` — add `viewerPlayed` to `FriendsTodayResponse`; update the posture comment at `:17-18` to state the per-identity gate and that `streak` survives it.
  - `services/api/src/friends/routes.ts` — the gate, plus the module-header posture note.
  - `services/api/test/friends.test.ts` — reconcile the two assertions that encode the leak (`:229`, `:454`) and add gate coverage.
  - `services/api/test/solution.test.ts` — must still pass unchanged; it is the regression guard on the extraction.
- **Approach:** Extract `holdsLiveResult` first and re-point `/solution` at it, confirming its suite stays green — that proves the predicate is behavior-identical before a second caller depends on it. Then, in `/friends/today`, call it once after `requireSession` to compute `viewerPlayed`, independently of `dateInWindow` (KTD6). AND `viewerPlayed` into the existing `dateInWindow` condition so the per-friend **result** read is skipped when either gate is closed. Friend name, id, and `streak` are unaffected and continue to be read on every path.
- **Execution note:** Proof-first. Add the AE1 assertion to the friends suite and watch it fail against current code before touching `routes.ts` — this is the assertion the suite has never had, and seeing it red is the only confirmation that it tests the real thing.
- **Patterns to follow:** `services/api/src/solution/routes.ts:56-64` is the gate being mirrored — same results-table `GetCommand`, same `liveItem` call, same beta-rows-satisfy behavior. Keep the shape recognizably identical so the two read as one pattern (KTD2). The existing `dateInWindow` conditional at `routes.ts:251-260` is where the new condition composes in.
- **Test scenarios:**
  - Covers AE1. Viewer has no result for `D`; friend has an official 139-move result against optimal 137. Response is 200, the friend appears with `displayName`, `friendId`, and `streak`, `result` is null, `viewerPlayed` is false, and the serialized body contains neither the friend's move count, optimal, nor time.
  - Covers AE2. Same fixture plus a viewer result row for `D`. The friend's `result` is the full `{ moves, optimalMoves, timeMs }` object and `viewerPlayed` is true.
  - Covers R3. `streak` is present and numerically correct on every gated entry — it is not zeroed, nulled, or omitted when `viewerPlayed` is false.
  - Covers KTD6 / F3. The date is out of window but the viewer holds a result for it: `viewerPlayed` is **true** while every `result` is null. This is the scenario that fails if `viewerPlayed` is derived from the combined gate instead of the viewer's own row.
  - Covers KTD2. `/solution`'s existing suite passes unchanged after the gate is extracted into `holdsLiveResult` — the extraction is behavior-preserving.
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
  - `apps/web/src/friends/FriendsView.tsx` — branch `FriendsHome` on `viewerPlayed`; the row renders the name and the remove control only in the gated state.
  - `apps/web/src/friends/friends.css` — styling for the gated notice if the existing `friends__explainer` class does not suffice.
  - `apps/web/test/friends.test.tsx` — gated and ungated rendering.
- **Approach:** `FriendsHome` currently keeps only `today.friends` and discards the rest of the response, so add a sibling signal for `viewerPlayed` and set it from the same `fetchFriendsToday` call in `onMount`. Hold it as `boolean | undefined` and render the notice only on an explicit `false` (KTD10). When false, `FriendRow` renders the name, the `friends__streak` span, and the remove control — but no result span and no unplayed marker (the marker means "this friend hasn't played", which would be a false claim about a friend who has). A single notice sits above the list, **suppressed entirely when the friends list is empty** (AE4). The invite block is unaffected in every state.

**Committed copy**, so the test asserts a fixed string rather than one the implementer invented: notice reads `Today's results unlock once you've played.` with the link labelled `Play the current puzzle`. Give the notice `data-testid="gated-notice"`, matching the existing `invite-explainer` convention, and `role="status"` so the change is announced when it replaces the loading state. On the failure path, render a short distinct line rather than the notice.
- **Patterns to follow:** The existing `friends__explainer` paragraph and the `Show`/`fallback` pattern already used for the result span (`FriendsView.tsx:114-123`). For the link to the puzzle, `viewHref('today')` from `../router` — used the same way at `AttemptFlow.tsx:531` for the tutorial link. Copy tone: short, second person, no exclamation, matching the existing explainer strings.
- **Test scenarios:**
  - Covers F1 / AE5 (view half). `viewerPlayed` false with one friend who has played: the rendered container contains the friend's name, contains no digits from the friend's moves/optimal/time, and matches neither `/optimal/i` nor `/\bpar\b/i`.
  - Covers F2. `viewerPlayed` true: moves, optimal, and time render as they do today.
  - The gated state renders the explanation and a link resolving to the Today view.
  - The gated state does **not** render the "Not played yet" marker for a friend who has in fact played.
  - Covers AE4. Zero friends and `viewerPlayed` false: the invite link and explainer render, and `gated-notice` is **absent** from the document.
  - The remove control is present and functional in the gated state (R3 — the list stays usable).
  - Covers R3. The `friends__streak` span renders in the gated state with the friend's streak value.
  - Covers F5 / KTD10. `fetchFriendsToday` rejects: `gated-notice` is absent, no friend result renders, and a distinct error line is shown. The container does not contain the notice copy.
  - Covers F3. `viewerPlayed` true with every `result` null (out-of-window): the existing "Not played yet" markers render and `gated-notice` is absent.
  - The gated notice carries `role="status"` so its arrival after the async load is announced.
- **Verification:** `apps/web/test/friends.test.tsx` passes; the gated-state assertion fails if the result span is rendered unconditionally.

### U3. API-half invariant, written against the unfixed code

**Execute this unit FIRST — before U1.** Its dependency list is empty on purpose.

- **Goal:** An API-side guard whose corpus comes from the router, observed failing on the friends surface before any fix exists.
- **Requirements:** R5 (half a); AE5, AE8; KTD3, KTD8.
- **Dependencies:** none. This is the point — see the Execution note.
- **Files:**
  - `services/api/test/fakes/harness.ts` — new. Extract `makeHarness`, `seedResult`, `call`, and the pinned clock out of `services/api/test/friends.test.ts` and export them.
  - `services/api/test/friends.test.ts` — import the extracted helpers instead of defining them.
  - `services/api/src/lib/http.ts` — expose the registered route keys from the router (the private `routes` Map already holds them).
  - `services/api/test/hidden-optimal.test.ts` — new. The API-half invariant.
- **Approach:** Fix an identity holding no result for date `D`, seed a second identity that does. Read the router's registered routes and require every GET to be either swept by the invariant or present in an explicit, commented exemption list — so a route added later fails the suite rather than escaping it (KTD8). Sweep at minimum `GET /result`, `GET /results`, `GET /friends/today`, `GET /solution`, `GET /stats`, and `POST /score/submit`; the last two carry optimal-derived values and were missing from this plan's first draft. Assert on the serialized body, not a parsed field, so a rename or a nested addition cannot slip past.
- **Execution note:** Written before U1 exists, this test **must** fail on the friends surface on its first run. That is the unit's deliverable, not a side effect — and sequencing it first is what makes the red observation structural instead of a manual revert somebody has to remember. Land the unit with the failing run's output pasted into the PR description, then U1 turns it green.
- **Patterns to follow:** `services/api/test/solution.test.ts`'s `expectHiddenNotFound` (`:168-173`) already asserts on `res.raw` rather than the parsed body — this generalizes that technique. Note **why** it works there: `JSON.stringify(SOLUTION)` is a long distinctive array. A two-digit optimal is not, which is why the fixture uses distinctive three-digit values (AE1).
- **Test scenarios:**
  - Covers AE5. For every swept endpoint, with the viewing identity holding no result for `D`: the serialized body does not contain `D`'s optimal count.
  - Positive control: the same sweep with the viewing identity holding a result for `D` — the endpoints that are *supposed* to reveal it do. Without this the suite passes whenever the fixture has no optimal to leak.
  - Covers AE8. A route registered on the router that is neither swept nor exempted fails the suite.
  - A friend holds a result for `D` and the viewer does not — the exact configuration that produced the production bug.
  - `D` is asserted to be the current puzzle under the harness clock. `GET /friends/today` returns `result: null` for everyone whenever `isCurrentPuzzle` is false, so a `D` outside the window makes the friends assertion pass green with the fix entirely absent.
  - The fixture optimal does not appear as a substring anywhere in a clean response body — guarding the guard against the digit collision that would otherwise force a retreat to parsed-field checks.
- **Verification:** On first run, red on the friends surface, with that output recorded in the PR. Green after U1.

### U4. View-half invariant

- **Goal:** The other half of R5 — no rendered view shows an optimal to an identity with no result for that date.
- **Requirements:** R5 (half b); AE5, AE8; KTD3, KTD8.
- **Dependencies:** U2.
- **Files:**
  - `apps/web/test/hidden-optimal.test.tsx` — new.
- **Approach:** Mount every view able to render an optimal against a no-result identity and assert the serialized DOM contains no optimal count. Derive the view list from the router's view registry (`apps/web/src/router.ts` `VIEW_NAMES`) with an explicit exemption list, on the same must-be-classified rule as U3. Assert on serialized DOM rather than `textContent`, so a value rendered into an attribute or a title is caught too.
- **Execution note:** This is the half the original plan delegated to a container-scoped assertion inside the friends suite — structurally identical to `apps/web/test/attempt.test.tsx:627`, the test this plan's own Summary diagnoses as unable to see a sibling view. Building it the same way would reproduce the defect being fixed. Confirm it goes red by temporarily reverting U2's gate.
- **Patterns to follow:** The mounting/fixture conventions in `apps/web/test/friends.test.tsx` and `apps/web/test/attempt.test.tsx`.
- **Test scenarios:**
  - Covers AE5. For every enumerated view, with no result for `D`: the serialized DOM contains no optimal count and matches neither `/optimal/i` nor `/\bbest\b/i` — the friends surface renders the optimal under the label "best", so an `/optimal/i` check alone would miss the original bug entirely.
  - Positive control: with a result for `D` recorded, the views that should show the optimal do.
  - Covers AE8. A view name in the registry that is neither mounted nor exempted fails the suite.
- **Verification:** Green with U2 in place; red when U2's gate is reverted.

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

**Red-first evidence to capture.** U3 is sequenced before U1 precisely so its failing run is unavoidable rather than remembered — paste that output into the PR description. U4's red requires temporarily reverting U2's gate, which *is* a manual step; record its output too. These are the only proof the guards are not vacuous, and re-deriving them after the fix has landed is impossible.

**Execution order.** U3 → U1 → U2 → U4. U3 leads because a guard that has never been observed failing is the exact shape this plan exists to warn about.

---

## Definition of Done

- `GET /friends/today` returns no `moves`, `optimalMoves`, or `timeMs` for any friend when the requesting identity holds no live result for the requested date.
- The gate is the `/solution` per-identity gate in shape and behavior, including beta-row acceptance, and is the **same function** (`holdsLiveResult`), not a matching copy. It gates the per-friend **result read**; per KTD7 it does not and cannot eliminate the fan-out, because the user-row reads and `deriveStreak` must still run for R3.
- Friend names, ids, the remove action, and the invite/onboarding path all work unchanged in the gated state.
- The friends view distinguishes "you have not played" from "your friend has not played" and links to the puzzle.
- `streak` is present and correct on every gated entry — retained, not zeroed or dropped.
- Both guard halves derive their corpus from a registry, and an unclassified route or view fails the suite.
- `services/api/test/hidden-optimal.test.ts` was observed failing on the friends surface **before U1 existed**, with that output recorded in the PR; `apps/web/test/hidden-optimal.test.tsx` was observed failing with U2's gate reverted.
- One `holdsLiveResult` predicate serves both `/solution` and `/friends/today`, and `/solution`'s suite passes unchanged.
- The client renders the gated notice only on an explicit `viewerPlayed === false`, never on a failed or absent response.
- The gated notice is absent when the friends list is empty.
- The two friends-suite assertions that encoded the leak are reconciled, not deleted.
- Every gate in the Verification Contract passes.
- Product-Q1 remains explicitly open; nothing in the shipped code forecloses it.
