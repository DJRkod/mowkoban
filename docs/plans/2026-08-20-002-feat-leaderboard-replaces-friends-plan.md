---
title: Leaderboard Replaces the Friends Tab - Plan
type: feat
date: 2026-08-20
topic: leaderboard-replaces-friends
artifact_contract: ce-unified-plan/v1
artifact_readiness: requirements-only
product_contract_source: ce-brainstorm
execution: code
---

# Leaderboard Replaces the Friends Tab - Plan

## Goal Capsule

- **Objective:** Turn the Friends tab into a Leaderboard: the same people, ranked best to worst for the current puzzle, with the viewer's own row among them. Friends' streaks stop being visible anywhere.
- **Product authority:** This plan owns the tab's name and route, the ordering rule, the viewer's own row, and the removal of friend streaks from the contract, the view, and the invite copy. It does not own the per-identity gate — that is [2026-08-20-001](2026-08-20-001-fix-friends-list-reveals-optimal-plan.md), which must ship first. It does not own the all-player average — that is [2026-08-20-003](2026-08-20-003-feat-all-player-move-average-plan.md).
- **Authority hierarchy:** Product Contract > Planning Contract > Implementation Units.
- **Stop conditions:** Stop and surface if invite links already shared under the old `#/friends/...` path cannot be kept working, or if removing `streak` from the friends payload turns out to have a consumer outside the friends surface.
- **Rollback:** API + web redeploy. The friend graph, the invite tokens, and the `friends` table are untouched, so a rollback restores the old view over unchanged data.
- **Tracking:** [#29](https://github.com/DJRkod/mowkoban/issues/29) (the reshape) and [#30](https://github.com/DJRkod/mowkoban/issues/30) (removing friends' streaks). Both close together — see KTD7.
- **Open blockers:** Depends on 2026-08-20-001 ([#28](https://github.com/DJRkod/mowkoban/issues/28)) for the pre-result gate.

---

## Product Contract

### Summary

The Friends tab today is an unordered list of friends with each one's result and streak for the current puzzle, plus the player's invite link (`apps/web/src/friends/FriendsView.tsx`). The social graph works well and is not changing: invite links, the explicit two-sided confirm, and unfriending all stay exactly as they are.

What changes is the framing. The list becomes a ranking — best score first, worst last, with the viewer in it rather than outside looking in — and the tab is named for what it now is. Streaks come off the row: a leaderboard ranks one day's play, and a streak is a different claim that competes with the ranking for attention.

The leaderboard is **scoped to friends** and to the **current puzzle only**. Both were settled during brainstorming: a global board would need a date-indexed read path that `results` does not have (`infra/lib/data-stack.ts:47-56`) and would publish display names to strangers, and extending to archive dates would let a newly added friend browse a player's entire back catalogue.

### Requirements

- **R1.** The tab is labelled **Leaderboard** and routes at `#/leaderboard`.
- **R2.** Invite links already shared under `#/friends/invite/<token>` continue to work. An unrecognized hash currently falls through to the Today view (`apps/web/src/router.ts:33`), so a bare rename would silently swallow every invite link in circulation.
- **R3.** The leaderboard lists the viewer's friends **and the viewer**, ranked best to worst for the current puzzle.
- **R4.** Rank is by **move count ascending**. `CONCEPTS.md` defines a player's score as their move count relative to optimal; every player on this board shares one optimal, so moves and over-optimal produce the same order.
- **R5.** Ties break by elapsed time ascending. A tie on both is ordered deterministically so that two clients showing the same data never disagree about the order.
- **R6.** Players with no result for the date sort last, after every ranked player, in a stable order.
- **R7.** The viewer's own row is visually distinguishable from the others.
- **R8.** No friend's streak is visible on any surface: the field leaves the friends payload, the flame indicator leaves the row, and the invite copy stops promising it. The copy currently promises streaks in two places (`FriendsView.tsx:76-77` and `:274`).
- **R9.** The viewer's **own** streak is unaffected. It continues to appear on the result screen, the share card, and the Stats view.
- **R10.** The pre-result state from 2026-08-20-001 holds here: a viewer who has not played the current puzzle sees the roster by name with no scores and no ranking, plus the prompt to go play.

### Flows

**F1 — viewer has played.** Open Leaderboard. Rows are ordered best to worst; the viewer's row sits at its true position and is marked as theirs. Friends who have not played appear below the ranked rows. The invite block sits below the list as it does today.

**F2 — viewer has not played.** Roster by name, no scores, no order claim, prompt to play. (Inherited from 2026-08-20-001; restated here because it determines what the leaderboard shows in its most common first-visit state.)

**F3 — viewer has no friends.** Unchanged: the invite link and explainer render as the primary content. A one-row leaderboard is not shown as a ranking.

**F4 — an old invite link is opened.** `#/friends/invite/<token>` resolves to the invite landing exactly as before.

### Acceptance Examples

- **AE1.** Viewer at 12 moves; friends at 10, 14, and one unplayed. Order: friend(10), viewer(12), friend(14), then the unplayed friend. The viewer's row is marked.
- **AE2.** Viewer and a friend both at 11 moves; viewer's time 40s, friend's 55s. Viewer ranks above the friend.
- **AE3.** Two friends at 11 moves with identical times produce the same order on two separate loads of the same data.
- **AE4.** No response on the leaderboard surface contains a `streak` field for anyone other than the viewer; no row renders a flame indicator.
- **AE5.** The Stats view and the result screen still show the viewer's own streak after this change.
- **AE6.** `#/friends/invite/<32-hex>` renders the invite landing with the inviter's display name and the Add friend button.
- **AE7.** Viewer has one friend, who has played; viewer has not. No move count, time, or optimal appears, and no row claims a rank.

### Key Technical Decisions

- **KTD1. Keep `#/friends` as a permanent alias, not a temporary redirect.** Invite links live in other people's message history indefinitely. Since an unknown hash falls through to Today rather than erroring, a broken invite link would present as "clicked the link, landed on the puzzle, nothing happened" — silent and unreportable. The alias is a few lines and removes an entire class of support question.
- **KTD2. The server returns the list already ordered.** Ordering is part of what a leaderboard *is*, and deriving it in each client invites two clients to disagree — particularly on the tie rule, which is arbitrary and therefore easy to implement differently twice.
- **KTD3. The viewer's own row comes from the server, in the same list as everyone else.** The alternative — client stitches its own result in from the existing result call — means the client re-derives rank against a payload it did not order, and reintroduces the disagreement KTD2 avoids. It also means the own-row is missing whenever that separate call fails.
- **KTD4. Drop `streak` from the payload rather than keeping it and hiding it client-side.** A field that no UI renders is a field nobody notices leaking. Removing it also drops a `deriveStreak` call per friend per page load (`services/api/src/friends/routes.ts:261`), each of which walks the results table.
- **KTD5. Do not show a rank number.** Ordering conveys the ranking; a numeral invites "1st of 3" screenshots that read as an achievement when the pool is a handful of friends. Position is the product, not the number.
- **KTD6. A single-player leaderboard renders as the zero-friends state, not a leaderboard.** Ranking yourself against nobody reads as a bug.
- **KTD7. Removing friends' streaks ships inside this plan rather than on its own.** It is tracked separately as #30 because it is an independent product decision that stands even if the reshape is dropped — but it touches the same contract type, the same route, the same view, and the same invite copy as the reshape. Shipping it separately means editing those four things twice and reviewing them twice, for no gain. Both issues close on the same change.

### Scope Boundaries

- The friend graph is unchanged: invite tokens, the two-sided confirm, unfriending, the `friends` table, and the account-deletion sweep that depends on its row shapes (`services/api/src/auth/deleteAccount.ts`) all stay as they are.
- No global leaderboard, no archive leaderboard, no date picker.
- No change to what counts as an official result, to the current-puzzle window rule, or to any streak derivation.
- The viewer's own streak is explicitly out of scope for removal (R9).

### Outstanding Questions

- **Q1.** Should the tab name in the top nav remain "Leaderboard" when the viewer has no friends, where the surface is entirely invite-link onboarding? Naming it for a state the player cannot yet reach is a small oddity. Not blocking.
- **Q2.** When the viewer has played and every friend has not, the "leaderboard" is one ranked row and several unplayed rows. Worth a distinct framing, or is that over-designing an uncommon state?

### Flagged Ambiguities

- "Best to worst" is unambiguous for moves, and R4 resolves it against `CONCEPTS.md` rather than by preference. If the intent was ever to rank on **time** instead, R4 and R5 swap and AE1/AE2 change — flagged because the game shows both numbers prominently and the choice is not self-evident from the UI.
