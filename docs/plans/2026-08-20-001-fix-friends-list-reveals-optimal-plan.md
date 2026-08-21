---
title: Friends List Reveals Optimal Before You Play - Plan
type: fix
date: 2026-08-20
topic: friends-list-reveals-optimal
artifact_contract: ce-unified-plan/v1
artifact_readiness: requirements-only
product_contract_source: ce-brainstorm
execution: code
---

# Friends List Reveals Optimal Before You Play - Plan

## Goal Capsule

- **Objective:** Close a live hidden-optimal leak. `GET /friends/today` hands a signed-in visitor the day's optimal move count before they have played, whenever any friend has already played. Restore the rule the scoring contract states: the optimal count appears only in responses to an identity that already holds a result for that date.
- **Product authority:** This plan owns the per-identity gate on the friends daily list and the client's pre-result state for that surface. It does not own the leaderboard reshape or the removal of streaks — those are [2026-08-20-002](2026-08-20-002-feat-leaderboard-replaces-friends-plan.md), which builds on the gate this plan establishes.
- **Authority hierarchy:** Product Contract > Planning Contract > Implementation Units.
- **Stop conditions:** Stop and surface if closing the gate would make the invite/onboarding flow unreachable for a player who has not yet played, or if the same leak is found on a third surface not named here.
- **Rollback:** Straight API + web redeploy. No data migration, no contract field removed — the payload only ever carries less.
- **Tracking:** [#28](https://github.com/DJRkod/mowkoban/issues/28). Blocks [#29](https://github.com/DJRkod/mowkoban/issues/29).
- **Open blockers:** None.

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

- **Q1.** Should the pre-result state show *how many* friends have already played (a count with no scores)? It is a genuine nudge to play and leaks nothing board-derived. Left out of R4 deliberately as speculative; easy to add if wanted.

### Flagged Ambiguities

- The friends suite currently encodes the leak as expected behavior in at least two assertions (`services/api/test/friends.test.ts:229`, `:454`). Those tests are not wrong about the payload shape — they are correct tests of an incorrect specification, and they will need updating rather than deleting.
