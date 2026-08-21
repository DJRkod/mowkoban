---
title: Leaderboard Replaces the Friends Tab - Plan
type: feat
date: 2026-08-20
topic: leaderboard-replaces-friends
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Leaderboard Replaces the Friends Tab - Plan

## Goal Capsule

- **Objective:** Turn the Friends tab into a Leaderboard: the same people, ranked best to worst for the current puzzle, with the viewer's own row among them. Friends' streaks stop being visible anywhere.
- **Product authority:** This plan owns the tab's name and route, the ordering rule, the viewer's own row, and the removal of friend streaks from the contract, the view, and the invite copy. It does not own the per-identity gate — that is [2026-08-20-001](2026-08-20-001-fix-friends-list-reveals-optimal-plan.md), which must ship first. It does not own the all-player average — that is [2026-08-20-003](2026-08-20-003-feat-all-player-move-average-plan.md).
- **Authority hierarchy:** Product Contract > Planning Contract > Implementation Units. If implementation contradicts a KTD, stop and surface rather than improvise.
- **Stop conditions:** Stop and surface if invite links already shared under the old `#/friends/...` path cannot be kept working, or if removing `streak` from the friends payload turns out to have a consumer outside the friends surface.
- **Rollback:** Redeploy, **web before API** — the new bundle calls `GET /leaderboard`, so rolling the API back first strands it on a route that no longer exists. Because `GET /friends/today` stays live until U4, the previous bundle works the moment it is back. The friend graph, the invite tokens, and the `friends` table are untouched. **After U4 has shipped this stops being bundle-only:** the retired route must be restored alongside the rollback, which is why U4 is sequenced last and may be deferred to a later release.
- **Tracking:** [#29](https://github.com/DJRkod/mowkoban/issues/29) (the reshape) closes when U1–U3 deploy. [#30](https://github.com/DJRkod/mowkoban/issues/30) (removing friends' streaks) closes only when **U4** ships — until then `GET /friends/today` is still live and still returns friends' streaks. If U4 slips past this release, file a follow-up rather than closing #30 early; see KTD7.
- **Open blockers:** Depends on 2026-08-20-001 ([#28](https://github.com/DJRkod/mowkoban/issues/28)) for the pre-result gate and the `viewerPlayed` contract.

**Product Contract preservation:** **changed** — R8 and the Rollback line were corrected by the 2026-08-20 document review. R8 undercounted where the product promises streak visibility (two places named, three exist — the third is the account screen's privacy note), and the Rollback line omitted an ordering constraint that is load-bearing. No product *scope* moved. Both product Outstanding Questions remain open and are resolved in the Planning Contract as implementation defaults, not as product changes.

**Relationship to 2026-08-20-001.** That plan ships first and deliberately **retains** `streak` in the gated response (its R3, with a test asserting the span renders). This plan supersedes that clause: R8 removes friend streaks entirely. The supersession is intentional and is called out in U3 so the inherited assertion is removed deliberately rather than tripped over. 001's Flagged Ambiguity about play status remaining observable through `streak` is resolved by **U4**, not by U1–U3.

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
- **R8.** No friend's streak is visible on any surface: the field leaves the payload, the flame indicator leaves the row, and every piece of copy promising it is corrected. The product promises streak visibility in **three** places, not two — the invite explainer (`FriendsView.tsx:76-77`), the invite landing (`:274`), and the account screen's privacy note (`apps/web/src/account/AccountView.tsx:163-165`: *"What friends see: only your display name, your daily results (moves and time), and your streak. Nothing else. No email is ever stored."*). The third is the one place the app makes an explicit commitment about what is shared, so leaving it stale ships a false privacy claim. The payload half of this requirement is satisfied only when U4 retires `GET /friends/today`.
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
- **KTD7. Removing friends' streaks ships inside this plan rather than on its own — but the two issues do not close together.** It is tracked separately as #30 because it is an independent product decision that stands even if the reshape is dropped, and it touches the same contract type, route, view, and copy as the reshape, so shipping it separately means editing and reviewing those twice. The visible half (row, copy) lands with U3; the payload half lands with U4, which KTD9 permits to slip a release. So #29 closes on U1–U3 and #30 closes on U4. An earlier draft claimed both closed on the same change, which is only true when U4 ships in the same release.

### Scope Boundaries

- The friend graph is unchanged: invite tokens, the two-sided confirm, unfriending, the `friends` table, and the account-deletion sweep that depends on its row shapes (`services/api/src/auth/deleteAccount.ts`) all stay as they are.
- No global leaderboard, no archive leaderboard, no date picker.
- No change to what counts as an official result, to the current-puzzle window rule, or to any streak derivation.
- The viewer's own streak is explicitly out of scope for removal (R9).

### Outstanding Questions

- **Product-Q1.** Should the tab name in the top nav remain "Leaderboard" when the viewer has no friends, where the surface is entirely invite-link onboarding? Naming it for a state the player cannot yet reach is a small oddity. Not blocking. **Resolved for implementation as: yes, the label is static** (see KTD12) — reopen as a product question if the onboarding state proves confusing.
- **Product-Q2.** When the viewer has played and every friend has not, the "leaderboard" is one ranked row and several unplayed rows. Worth a distinct framing, or is that over-designing an uncommon state? **Resolved for implementation as: no special framing** (see KTD12).

### Flagged Ambiguities

- "Best to worst" is unambiguous for moves, and R4 resolves it against `CONCEPTS.md` rather than by preference. If the intent was ever to rank on **time** instead, R4 and R5 swap and AE1/AE2 change — flagged because the game shows both numbers prominently and the choice is not self-evident from the UI.
- **`docs/runbook.md` deployed-stage check D8** ("Friends flow e2e: sign-in claims the result and Friends shows it to a confirmed friend") names a surface that stops existing after U3. No unit updates it. Left out of scope deliberately — the runbook is operational documentation, not a code artifact — but it will read as stale until someone rewrites it against the leaderboard.
- **The `friends__*` CSS class names are kept, not renamed.** The file moves to `leaderboard.css` and the component renames, both of which follow from R1; the class-name pass does not, and 2026-08-20-001 lands new `friends__explainer` styling into that same file immediately beforehand. Churning freshly shipped code for a name no user sees is the one part of the move that is discretionary — flagged rather than done.
- **Two view names map to one component permanently.** Keeping `friends` in `VIEW_NAMES` is what makes KTD1's forever-alias work, but any future exhaustive iteration over `VIEW_NAMES` will mount the leaderboard twice. 001's view-half guard sweeps both, which is correct but worth knowing before someone writes another registry walk.

---

## Planning Contract

### Approach

The daily list moves to its own endpoint, `GET /leaderboard?date=`, rather than reshaping `GET /friends/today` in place. The friend-graph endpoints (`invite`, `invite-info`, `confirm`, `remove`) keep their paths and their semantics; only the daily comparison read moves. The old endpoint stays live and unchanged through this release and is retired in U4, which is why nothing breaks during the API-then-web deploy gap.

The new route does what the old one did, plus three things: it reads the viewer's own user row and result row so the viewer can be an entry, it sorts, and it no longer calls `deriveStreak`. Dropping the streak derivation removes N results-table walks per request, so the added viewer reads are more than paid for.

**The gate applies to the result read only.** 2026-08-20-001's KTD7 establishes that its gate removes the per-friend result read and *not* the fan-out, because the user-row reads are what supply display names. R10's pre-result roster is names — so gating the fan-out itself would return an empty `entries` array and render a blank screen, with AE7 passing vacuously against nothing.

Ordering is a total order so AE3 can hold: moves ascending, then `timeMs` ascending, then a stable final tiebreak on the internal `userId` (KTD10). Unplayed entries are partitioned to the end and ordered by the same final tiebreak. The sort runs over internal `{ userId, entry }` pairs and the key is never serialized, so the viewer's own row — which carries no `friendId` — still has a well-defined position.

On the client, `leaderboard` becomes the canonical view name and `friends` becomes an alias mapping to the same component, so both hashes resolve and the invite landing keeps working under either path.

### Key Technical Decisions

- **KTD8. New endpoint rather than a reshaped `GET /friends/today`.** The API and the web bundle deploy separately, so a reshaped response would leave the old client reading a `friends` array that no longer exists — an empty leaderboard and a `🔥 undefined` for the duration of the gap. A new path means the old client keeps calling the old endpoint and sees exactly what it sees today until it is replaced. This applies the deploy-pairing discipline recorded in `docs/runbook.md` §8, **with the order deliberately reversed**: §8 prescribes "web, then API, then edge" because there the client must not outrun the edge date-gate, whereas this change adds an endpoint the new client depends on, so the API must lead. The shared principle is pair the deploys and leave no long gap; the direction follows from which side gains a capability. Do not read §8 as prescribing the order here — an earlier draft claimed this "mirrors" §8, which invited exactly that mistake.
- **KTD9. The old endpoint is retired in a separate unit (U4), which may ship in a later release.** Keeping U4 separable is what makes KTD8's safety real: if the web deploy is delayed or rolled back, the old route is still there. U4 is the only step in this plan that cannot be rolled back by redeploying the previous bundle.
- **KTD10. The final tiebreak sorts on the internal `userId`, never the display name, and that key is never serialized.** A name-based tiebreak is a user-controlled input to ranking: renaming yourself to a leading character would move you up among tied players. The sort therefore runs server-side over internal `{ userId, entry }` pairs before the wire entries are emitted — `session.userId` for the viewer, the edge's `friendId` for each friend. These are the same id space (`POST /friends/confirm` returns `friendId: inviter.userId`), so the comparison is well-defined across both. An earlier draft called this key `opaqueId` and implied it was a wire field, which left the viewer's own row — deliberately without a `friendId`, per KTD11 — with no sort key at all.
- **KTD11. The viewer's entry carries no `friendId`.** `friendId` exists for the remove action, and there is no removing yourself from your own leaderboard. Making it optional on the entry type means the "can this row be removed?" question is answered by the type rather than by an `isYou` comparison the caller might forget. This is why the sort key is internal (KTD10) rather than read off the entry.
- **KTD14. Emptiness means "only the viewer", not "zero entries".** Once the viewer is always an entry, a healthy signed-in response has at least one row — so `entries.length === 0` is unreachable on success and can only mean the fetch failed. Every predicate that used to key on an empty friends list is restated as `entries.length === 1 && entries[0].you`: the zero-friends invite state (KTD6) and 2026-08-20-001's rule that the gated notice is suppressed when there is nobody to unlock results for. Leaving those keyed on length-zero would render onboarding copy on a network error and would strand 001's AE4.
- **KTD15. The tri-state `viewerPlayed` and the distinct error line from 2026-08-20-001 carry over unchanged.** That plan's KTD10 holds `viewerPlayed` as `boolean | undefined` and renders the gated notice only on an explicit `false`, precisely so a failed request never reads as "you have not played." This plan rewrites that fetch and must not drop the behavior on the way.
- **KTD12. Product-Q1 and Product-Q2 resolve to "no special-casing".** A nav label that changes with account state is a second thing to reason about for a state most players leave within a session, and a one-ranked-row board is already legible as a board. Both are recorded as implementation defaults so the plan is executable; neither forecloses a later product change.
- **KTD13. `viewerPlayed` from 2026-08-20-001 carries over to the new endpoint unchanged.** The gate and its wire flag are that plan's contract; this plan consumes them rather than reimplementing them. If U1 here lands before that plan's U1, the gate is still that plan's to own — do not fork a second implementation.

### High-Level Technical Design

Response shape and the ordering rule. Shown as a directional sketch of the contract, not as the type definition to copy.

```
LeaderboardResponse
  date            "2026-08-20"
  viewerPlayed    boolean          <- from plan 001's gate
  entries         Entry[]          <- ALREADY ORDERED by the server

Entry
  displayName     string
  you             boolean
  friendId?       string           <- absent on the viewer's own row (KTD11)
  result          { moves, optimalMoves, timeMs } | null
```

Ordering, applied server-side over internal pairs — `userId` is the sort key and is **not** part of the wire shape above:

```
pairs = [{ userId, entry }, ...]         <- session.userId for the viewer,
                                            friendId for each friend (KTD10)

partition pairs -> ranked (result != null) , unplayed (result == null)

ranked   sort by  moves asc
                  then timeMs asc
                  then userId asc        <- stable, not user-controlled (KTD10)
unplayed sort by  userId asc

entries = (ranked ++ unplayed).map(p => p.entry)   <- unplayed last (R6)
```

When `viewerPlayed` is false, every `result` is null by the plan-001 gate, so the whole list collapses into the unplayed partition and no order claim is made.

### Route resolution after the rename

```mermaid
flowchart LR
    A["#/leaderboard"] --> V[LeaderboardView]
    B["#/friends"] --> V
    C["#/friends/invite/tok"] --> V
    D["#/leaderboard/invite/tok"] --> V
    E["#/unknown"] --> T[TodayView]
    V --> Q{"token param present?"}
    Q -->|yes| I[InviteLanding]
    Q -->|no| L[ranked list]

    style B fill:#d9d9d9,stroke:#333,color:#000
    style C fill:#d9d9d9,stroke:#333,color:#000
```

Every `#/...` hash resolves to the **same view**; the invite landing is what that view renders when a token param is present, not a separate route target. That is why alias support is a name-mapping change and not a parsing change — adding an `invite` entry to `VIEW_NAMES` or a second parsing branch would defeat the design.

The two grey paths are the compatibility surface: they must keep resolving after the rename (R2, KTD1). The unknown-hash fallback to Today is existing behavior and is exactly why a missed alias would fail silently.

`viewHref` canonicalizes the alias **inside the helper**: `viewHref('friends')` and `viewHref('leaderboard')` both return `#/leaderboard`. Doing it at each call site instead would leave any surviving `viewHref('friends')` caller minting old-path links the plan intends to stop generating.

---

## Implementation Units

### U1. Leaderboard contract and endpoint

- **Goal:** `GET /leaderboard?date=` returns the ordered entries including the viewer, with no streaks.
- **Requirements:** R3, R4, R5, R6, R8, R10; AE1, AE2, AE3, AE4, AE7; KTD2, KTD3, KTD4, KTD8, KTD10, KTD11, KTD13.
- **Dependencies:** 2026-08-20-001 U1 (the per-identity gate and `viewerPlayed`).
- **Files:**
  - `packages/api-contract/src/leaderboard.ts` — new: `LeaderboardEntry`, `LeaderboardResult`, `LeaderboardResponse`.
  - `packages/api-contract/src/index.ts` — export the new module.
  - `services/api/src/friends/routes.ts` — register `GET /leaderboard` alongside the existing routes.
  - `services/api/test/leaderboard.test.ts` — new.
  - `services/api/test/hidden-optimal.test.ts` — **classify the new route in 2026-08-20-001 U3's sweep.** That guard reads the router's registered routes and fails any route neither swept nor exempted, so registering `GET /leaderboard` turns the API suite red until this is done. It is swept, not exempted: its `result` carries `optimalMoves`.
- **Approach:** Reuse the existing partition query and per-friend user/result reads. Add the viewer's own user row and result row to the same fan-out so the viewer is an ordinary entry with `you: true` and no `friendId`. Apply the plan-001 gate **to the per-friend result read only** — the user-row reads run on every path, because R10's pre-result roster is names and gating the fan-out itself would return an empty `entries` array (2026-08-20-001 KTD7). Sort per the Planning Contract's ordering rule, over internal `{ userId, entry }` pairs. Do not call `deriveStreak` anywhere in this route.
- **Execution note:** Write the ordering tests first — the tie rules and the unplayed partition are the substance of this unit, and they are the part most likely to be implemented plausibly but wrongly.
- **Patterns to follow:** `services/api/src/friends/routes.ts:231-282` is the route being superseded — keep the partition query, the `INVITE_PREFIX` filtering, the mid-deletion-account handling (`:265`), and the official/beta result rule (`:269-272`) exactly as they are. The gate to apply is the one added by 2026-08-20-001 U1. Contract module style: `packages/api-contract/src/friends.ts`, header comment stating the endpoints and the posture.
- **Test scenarios:**
  - Covers AE1. Viewer at 12; friends at 10, 14, and one unplayed. Entries come back in exactly that order, with `you` true on the 12 and `friendId` absent from it.
  - Covers AE2. Viewer and friend both at 11, times 40s and 55s. Viewer precedes the friend.
  - Covers AE3. Two friends tied on moves and time. Two successive calls against the same fixture return the same order.
  - Ordering is not affected by display name: two entries tied on moves and time whose names sort opposite to their ids come back in id order.
  - Covers R6. Three unplayed entries and one ranked: the ranked entry is first and all three unplayed follow.
  - Covers AE4. No entry in any response carries a `streak` field, and the serialized body does not contain the string `streak`.
  - Covers AE7 / R10. `viewerPlayed` false: every `result` is null, including the viewer's own entry, and no board fields appear. **`entries` is non-empty and every entry carries a `displayName`** — this is what fails if the gate is applied to the fan-out instead of the result read, and without it AE7 passes vacuously against an empty array.
  - Ordering is well-defined for the viewer's own row: viewer and a friend tied on moves and time come back in a stable, repeatable order even though the viewer's entry carries no `friendId`.
  - Covers AE8 (2026-08-20-001). The hidden-optimal guard suite is green with `GET /leaderboard` registered, and the positive control confirms a viewer who *has* played does receive `optimalMoves`.
  - A missing **viewer** user row is an error response, not a silently dropped entry — the mid-deletion drop at `:265` applies to friend entries only. Dropping the viewer would violate R3 and, with exactly one friend, would render that friend's row as a one-row ranking via KTD6's collapse rule.
  - Viewer has no friends but has played: entries contains exactly the viewer's own row.
  - A friend edge references a mid-deletion account (no user row). That entry is absent, and ordering of the rest is unaffected.
  - A friend's row is late on a non-beta date: that friend reads as unplayed and sorts into the unplayed partition.
  - Date is not the current puzzle: every entry is unplayed, matching the existing window rule.
- **Verification:** `services/api/test/leaderboard.test.ts` passes. `GET /friends/today` still passes its own existing suite untouched — U1 adds a route, it does not modify the old one.

### U2. Route and nav rename with the `#/friends` alias

- **Goal:** The tab is Leaderboard at `#/leaderboard`, and every existing `#/friends...` URL still resolves.
- **Requirements:** R1, R2; F4; AE6; KTD1.
- **Dependencies:** none (independent of U1 — pure client routing).
- **Files:**
  - `apps/web/src/router.ts` — add `leaderboard` to `VIEW_NAMES`; keep `friends` resolvable; canonicalize `viewHref('friends')` to `#/leaderboard`.
  - `apps/web/src/app.tsx` — `NAV_ITEMS` label and target (`:32-38`); `DEFAULT_VIEWS` mapping for both names (`:40-49`).
  - `apps/web/src/attempt/AttemptFlow.tsx` — **the recap screen renders a second link to this surface** (`:594`, `<a href="#/friends">Friends</a>`), outside `NAV_ITEMS`. Relabel it and point it at `viewHref('leaderboard')`; the file already imports `viewHref`. Left alone it keeps working — the alias resolves — so nothing errors and no nav-scoped test sees it; the product just names one destination two ways.
  - `apps/web/test/hidden-optimal.test.tsx` — **classify both `leaderboard` and the retained `friends` alias** in 2026-08-20-001 U4's view sweep, which fails any registry view neither mounted nor exempted.
  - `apps/web/test/router.test.ts` — new. The repo has no dedicated router coverage today (only `tutorial.test.tsx` touches `viewHref` incidentally), so the alias guard needs a home of its own rather than being tucked into a view suite.
  - `apps/web/test/shell.test.tsx` — the nav label and target.
- **Approach:** `leaderboard` becomes the canonical view name and appears in the nav; `friends` stays a valid view name mapped to the same component so both hashes resolve, including with an `invite/<token>` param. `viewHref` canonicalizes the alias internally, so both inputs return `#/leaderboard`.

  **Newly minted invite links stay on `#/friends/invite/<token>`.** An earlier draft switched the builder to the canonical path; that puts a second URL form into permanent circulation and doubles the compatibility surface KTD1 commits to supporting forever, while R2 asks only that existing links keep working. One live form is cheaper to keep working than two.
- **Patterns to follow:** `apps/web/src/router.ts:29-36` — the parse keeps the first segment as the view and the remainder as an opaque param, so alias support is a name-mapping concern and not a parsing change. The nav's deliberate omission of `tutorial` (`app.tsx:29-31`) is the precedent for a view name that exists without a nav entry — `friends` becomes exactly that.
- **Test scenarios:**
  - `#/leaderboard` resolves to the leaderboard view.
  - Covers AE6 / R2. `#/friends/invite/<32-hex>` resolves to the same view with the token param intact.
  - `#/leaderboard/invite/<32-hex>` resolves identically.
  - `#/friends` (bare) resolves to the leaderboard view, not to Today.
  - An unknown hash still falls through to Today — the alias did not widen the fallback.
  - `viewHref('friends')` and `viewHref('leaderboard')` both return `#/leaderboard`.
  - The nav renders exactly one entry for this surface, labelled Leaderboard.
  - **No rendered surface anywhere — shell or result screen — offers a control labelled "Friends".** A nav-scoped assertion cannot see the recap link, which is how it survives.
  - Covers AE8 (2026-08-20-001). The view-half guard suite is green with both `leaderboard` and `friends` registered.
- **Verification:** Router tests pass; no hash that resolved before this change fails to resolve after it.

### U3. Leaderboard view

- **Goal:** The view renders the ranked list with the viewer marked, no streaks, and the pre-result state.
- **Requirements:** R3, R7, R8, R10; F1, F2, F3; AE1, AE4, AE7; KTD5, KTD6, KTD12.
- **Dependencies:** U1, U2, and 2026-08-20-001 U2 (the pre-result state this builds on).
- **Files:**
  - `apps/web/src/friends/FriendsView.tsx` → rename to `apps/web/src/leaderboard/LeaderboardView.tsx`; `friends.css` moves alongside as `leaderboard.css`.
  - `apps/web/src/friends/api.ts` → moves with it; `fetchFriendsToday` becomes `fetchLeaderboard` against the new endpoint.
  - `apps/web/src/account/AccountView.tsx` — the privacy note at `:163-165` must stop claiming friends see your streak (R8). This is the one screen where the app states what is shared; leaving it stale ships a false promise.
  - `apps/web/e2e/support/mocks.ts` — swap the `GET /friends/today` handler for `GET /leaderboard`, and the imported `FriendTodayEntry` for `LeaderboardEntry`. `apps/web/tsconfig.json` compiles `e2e`, so this is a typecheck dependency, not just test hygiene.
  - `apps/web/dev/mock-api.ts` — same swap. Without it `pnpm dev` serves a permanently broken leaderboard, since the mock 404s any unmocked endpoint.
  - `apps/web/test/friends.test.tsx` → `apps/web/test/leaderboard.test.tsx`.
  - `apps/web/test/account.test.tsx` — the corrected privacy note.
- **Approach:** Render `entries` in the order received — no client-side sorting, per KTD2. The viewer's row is marked visually and its remove control is omitted (its `friendId` is absent, so this falls out of the type). The flame indicator and the streak span are deleted. All three streak promises are corrected (R8). Rename the section heading to Leaderboard, the testid to `view-leaderboard`, and switch the two in-view `#/friends` links (`:280` "Not now", `:287` "See your friends") to `viewHref('leaderboard')` — these survive silently because the alias resolves them, so no test goes red.

  **Emptiness is `entries.length === 1 && entries[0].you`** (KTD14), used for both the invite state and 2026-08-20-001's gated-notice suppression. **The tri-state `viewerPlayed` and the distinct error line from 001 KTD10/F5 carry over unchanged** (KTD15).

  **Superseding 2026-08-20-001:** that plan's U2 lands an assertion that the `friends__streak` span renders in the gated state. When renaming the test file, **delete that assertion along with the span** — streak leaves the contract per R8 — while keeping 001's other gated-state coverage intact under the new fixture shape: names render, no result span, no unplayed marker, `gated-notice` presence and suppression, `role="status"`, and the failure path.
- **Patterns to follow:** The existing `FriendRow` structure and `friends__*` class naming — rename the classes with the file but keep the structure, per `docs/solutions/design-patterns/theme-pass-through-reuse-class-names-for-new-surfaces.md`. The `Show`/`fallback` result-vs-unplayed pattern at `FriendsView.tsx:114-123` carries over unchanged in shape.
- **Test scenarios:**
  - Covers AE1 / R7. Entries render in the received order and the viewer's row carries the marker; no other row does.
  - The view does not reorder: entries supplied deliberately out of rank order render in the supplied order (proves KTD2 client-side).
  - Covers AE4 / R8. No flame indicator renders and the container text does not match `/streak/i` in any state.
  - Covers R8. None of the three streak promises survives: the invite explainer, the invite landing, and the account screen's privacy note. The account assertion lives in `account.test.tsx` because a leaderboard-container `/streak/i` check cannot see it.
  - Covers KTD6 / KTD14. Entries containing only the viewer renders the invite state, not a one-row board — and the gated notice is suppressed in that state, since there is nobody whose results could unlock.
  - Covers KTD15 / F5. `fetchLeaderboard` rejects: a distinct error line renders, the invite/empty state does **not** appear in its place, and the gated notice is absent. Under the new contract a successful response always carries at least the viewer, so an empty list means failure — rendering onboarding copy there would tell a player with friends that they have none.
  - The renamed view exposes `data-testid="view-leaderboard"` and its heading reads Leaderboard.
  - No link inside the view points at a raw `#/friends` path.
  - Covers AE7 / F2. `viewerPlayed` false: names render, no scores, no rank claim, prompt to play present.
  - The viewer's own row has no remove control; a friend's row does.
  - Removing a friend drops their row and leaves the remaining order intact.
- **Verification:** `apps/web/test/leaderboard.test.tsx` passes; no rendered state contains streak language or a rank numeral.

### U4. Retire `GET /friends/today`

- **Goal:** Remove the superseded endpoint and the last friend-streak derivation.
- **Requirements:** R8, R9; AE4, AE5; KTD4, KTD9.
- **Dependencies:** U1, U2, U3 — and the web bundle carrying them deployed, **plus a soak of at least one full puzzle cycle**. "Confirmed serving" is not sufficient: `docs/runbook.md` §8 records that "a tab that never reloads keeps the old bundle indefinitely, and this app invites exactly that." An old tab calling the deleted route gets a 404, which `FriendsHome`'s `onMount` swallows (`catch { setFriends(prev => prev ?? []) }`) and renders as "No friends yet" — a silent false empty state, not an error. Since U4 is irreversible, that state persists for those tabs.
- **Files:**
  - `services/api/src/friends/routes.ts` — delete the `/friends/today` handler.
  - `services/api/test/hidden-optimal.test.ts` — drop `GET /friends/today` from the swept set as the route goes.
  - `apps/web/e2e/support/mocks.ts` — remove the now-dead `FriendTodayEntry` import if U3 left one.
  - `packages/api-contract/src/friends.ts` — delete `FriendTodayEntry`, `FriendTodayResult`, `FriendsTodayResponse`; update the header comment's endpoint list.
  - `services/api/test/friends.test.ts` — delete the today-list coverage; the graph coverage stays.
- **Approach:** Straight deletion once the new client is live. Confirm `deriveStreak` has no remaining caller in the friends module and that its remaining callers (the score routes and the stats routes) are untouched — R9 depends on those continuing to work.
- **Execution note:** Do not fold this into the same deploy as U1-U3. Its whole purpose is to be the step that happens *after* the new client is confirmed serving, which is what makes KTD8's compatibility window real.
- **Patterns to follow:** `services/api/src/auth/deleteAccount.ts` documents the friends-table row shapes it sweeps; confirm this deletion does not touch anything it depends on.
- **Test scenarios:**
  - `GET /friends/today` returns 404 (no route) after removal.
  - The friend-graph suite — invite, invite-info, confirm, remove — passes unchanged.
  - Covers AE5 / R9. The viewer's own streak still appears in the score-submit response, the result response, the stats response, **and the share card** — the share card is named in R9 and the Definition of Done but had no covering gate.
  - `deriveStreak` retains its score and stats callers and their tests pass.
  - The account-deletion sweep still removes every friends-table row shape it did before.
- **Verification:** Full API suite passes; `pnpm typecheck` is clean; no reference to `FriendsTodayResponse`, `FriendTodayEntry`, or `FriendTodayResult` remains anywhere in the workspace — including `e2e/` and `dev/`, which `apps/web/tsconfig.json` compiles.

---

## Verification Contract

| Gate | Command | Expectation |
|---|---|---|
| API unit tests | `pnpm --filter @mowkoban/api test` | All pass |
| Web unit tests | `pnpm --filter @mowkoban/web test` | All pass |
| Typecheck | `pnpm typecheck` | Clean — the contract module is consumed by both sides |
| Lint | `pnpm lint` | Clean |
| E2E | `pnpm e2e` | Passes, including any spec that navigates by hash |
| Full suite | `pnpm test` | Clean |

**Deploy sequencing (load-bearing, per KTD8/KTD9).** Deploy the API carrying U1 first — it only adds a route, so the live client is unaffected. Then deploy the web bundle carrying U2 and U3. Confirm the new client is serving before running U4 in a later deploy. Reversing this order strands the live client on an endpoint that no longer exists.

**Manual check before U4.** Open a shared invite link built under the old `#/friends/invite/<token>` form against the deployed new client and confirm it reaches the invite landing. This is the one regression that fails silently — an unrecognized hash lands on Today with no error — so it will not surface from test output alone.

---

## Definition of Done

Split in two, because U4 may ship a release later (KTD9) and a single undifferentiated list cannot be checked off at the release that ships U1–U3.

**Done at this release (U1–U3) — closes #29**

- The tab is labelled Leaderboard, routes at `#/leaderboard`, and every previously valid `#/friends...` hash still resolves to the same place it did before.
- No rendered surface anywhere — nav, recap screen, or in-view link — labels this destination "Friends".
- `GET /leaderboard` returns entries already ordered by moves, then time, then the internal `userId`, with unplayed entries last and the viewer present as an ordinary entry marked `you`. The sort key is never serialized.
- The viewer's entry carries no `friendId` and renders no remove control.
- No **rendered** state and no copy — invite explainer, invite landing, or the account screen's privacy note — mentions another player's streak.
- The viewer's own streak still renders on the result screen, the share card, and the Stats view.
- A leaderboard containing only the viewer renders the invite state rather than a one-row ranking, and a failed fetch renders neither that state nor the gated notice.
- No rank numerals appear anywhere in the UI.
- Both hidden-optimal guard suites from 2026-08-20-001 are green with the new route and view classified.
- `pnpm dev` and `pnpm e2e` exercise the leaderboard against a mock that serves `GET /leaderboard`.
- Every gate in the Verification Contract passes.

**Done at U4 — closes #30**

- `GET /friends/today` is removed, after the soak in U4's Dependencies.
- No **response** carries another player's streak, and `deriveStreak` has no caller in the friends module.
- No reference to `FriendsTodayResponse`, `FriendTodayEntry`, or `FriendTodayResult` remains in the workspace.
- 2026-08-20-001's flagged ambiguity — play status observable through `streak` — is resolved. Until this ships it remains open, which is why #30 cannot close early.
