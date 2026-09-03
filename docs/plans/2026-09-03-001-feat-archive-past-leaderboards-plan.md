---
title: Past Leaderboards in the Archive - Plan
type: feat
date: 2026-09-03
topic: archive-past-leaderboards
artifact_contract: ce-unified-plan/v1
artifact_readiness: requirements-only
product_contract_source: ce-brainstorm
execution: code
---

# Past Leaderboards in the Archive - Plan

## Goal Capsule

- **Objective.** Let a player see how a past day's puzzle went among their friends, from the Archive row for that day, for any date they themselves played.
- **Product authority.** The Product Contract below is authoritative for what gets built. Planning owns how. Two written product decisions are being reversed here deliberately, and R15 and R16 carry that reversal — a plan that leaves them unchanged ships a product whose own vocabulary contradicts it.
- **Open blockers.** None. The control sits flush against the row's own link, so a mis-tap navigates away and costs the reader their place in the list; R9 holds that bar and Q1 leaves the mechanism to planning.

---

## Product Contract

### Summary

Archive rows for dates the player has played gain a `LEADERBOARD` control that expands that day's final standings in place. The standings are frozen: they show the people who played that date while it was live, ranked as they finished, and no later archive run can join them.

### Problem Frame

The Archive is a solo record. A player can replay any past day and see their own result, but nothing there says how the day went for anyone else — the Leaderboard exists only for the puzzle that is currently live, and the moment a date rolls over its standings become unreachable.

That is not an oversight; it is written down twice, with two different reasons. `CONCEPTS.md:97` makes it a defining property of the concept: "Only the current puzzle. Archive dates have no Leaderboard — a ranking over a puzzle people played on different days is not a comparison." The contract in `packages/api-contract/src/leaderboard.ts:14` gives a separate reason: "WINDOW: the current puzzle only. Extending to archive dates would let a newly added friend browse a player's whole back catalogue."

The first reason no longer holds, because code that already ships answers it. `services/api/src/score/boardResult.ts:54` drops any late result from every board, and every Archive submission records late. So a past board assembled from today's rules contains only the people who played that date while it was live — which is exactly a comparison of people who played the same puzzle on the same day. The objection describes a board the system cannot actually produce.

The second reason does hold, and it bounds the change rather than blocking it.

What is lost meanwhile is small but real: on the day itself a player sees a partial board, because friends who have not played yet read as "Not played yet". Nobody has ever seen a day's final standings.

### Key Decisions

- **Frozen standings, not a living board.** A past Leaderboard is the record of a contest as it was actually run. A player who plays that date later from the Archive never appears on it. This needs no new rule — the existing late-result exclusion produces it — and it is what makes the ranking a fair comparison rather than a mix of timed play and unlimited-time replay. (session-settled: user-directed — chosen over a living board that ranks every play together: a ranking across people who played on different days under different conditions is not a comparison.)

- **The per-date result gate stays.** The server keeps requiring that the viewer hold a result for the date, and only stops requiring that the date be the current puzzle. Board fields for a past date are served to a viewer who played it and withheld from one who did not. (session-settled: user-directed — chosen over opening every past date to any friend: the chosen control only ever asks for dates the viewer played, so the wider permission had no surface that could reach it and would have cost a broader rewrite of the product's privacy copy.)

- **The control lives on the Archive row, expanding in place.** Not on the Archive day screen, not in a bottom sheet, not as date navigation inside the Leaderboard view. The player stays in the list they are already scanning. (session-settled: user-directed — chosen over four other placements, all rendered and measured in `mockups/archive-leaderboard/`.)

- **The control appears only on rows with a result.** In the reference scenario 13 of 17 listed dates have never been played, and a control on those rows advertises standings the viewer is not entitled to see and the row cannot deliver. Scoping to played rows also settles, by construction, whether standings show before a player has played: there is no control to press. (session-settled: user-directed — chosen over labelling every row: `mockups/archive-leaderboard/01c-label-played-only-320.png` against `mockups/archive-leaderboard/01a-label-inline-320.png`.)

- **The control says "Leaderboard".** `CONCEPTS.md:182` settles that term for all product copy, so "Board" or "Ranks" would contradict the glossary to save horizontal room that measurement shows is not needed. It renders in the row's existing micro-caps idiom — the same treatment `.archive__late` and `.archive__beta` already use in `apps/web/src/archive/archive.css:42` — so it reads as subordinate to the row rather than competing with the `Play` affordance.

- **No friendship-date floor.** Restricting a past board to friends whose connection predates the date was considered and rejected. It would be nearly free to build, since `FriendRow.createdAt` already exists at `services/api/src/friends/routes.ts:77`. It is rejected on product grounds: adding a friend and having them see nothing is a worse surprise than the browse it prevents, for data that is golf scores.

### Actors

- A1. **Viewer** — a signed-in player browsing their own Archive.
- A2. **Friend** — a confirmed connection of the viewer, whose result for a past date may appear on the viewer's board for that date.

### Requirements

**Visibility and gating**

- R1. A past date's Leaderboard is available to a viewer who holds a recorded, unexpired result for that date.
- R2. A viewer who holds no result for a date can reach no standings for it.
- R3. A past Leaderboard contains the viewer and their confirmed friends only, ranked by the same rule the current-day board uses, ordered by the server.
- R4. A result recorded late for a date contributes no board fields to that date's standings, for the viewer and for every friend alike.

**The Archive row control**

- R5. An Archive row whose date the viewer has played carries a control labelled `Leaderboard` that discloses that date's standings.
- R6. An Archive row whose date the viewer has not played carries no such control and is otherwise unchanged.
- R7. The control's accessible name identifies the date it belongs to, so the list does not present many identically named controls.
- R8. The control reports whether its standings are currently expanded.
- R9. Reaching for the control does not navigate the viewer away from the Archive list. The control is adjacent to the row's own link, so the two need enough separation that an imprecise tap does not cost the reader their place. See Q1.

**The standings panel**

- R10. The panel expands within the Archive list, leaving the row's date and result visible.
- R11. The viewer's own row is marked as theirs, as it is on the current-day board.
- R12. A friend who recorded a result late for the date is listed and identified as having played late, never as not having played.
- R13. A viewer whose own result for the date was recorded late is listed and identified the same way, rather than appearing with no result and no explanation.
- R14. When no friend has an on-time result for the date, the panel says so in terms that fit a past day, and does not present the viewer's own onboarding copy.

**Doctrine and copy**

- R15. `CONCEPTS.md`'s Leaderboard entry states that a past date has standings and on what terms, replacing the current claim that archive dates have no Leaderboard.
- R16. The leaderboard contract's window posture describes the rule that ships, replacing the current statement that the window is the current puzzle only.
- R17. Player-facing copy describing what a friend connection grants remains true once past dates are visible.

### What a viewer sees for a past date

```mermaid
flowchart TB
  A[Archive row for a past date] --> B{Viewer holds a live result for that date?}
  B -->|no| C[No control on the row]
  B -->|yes| D[Leaderboard control discloses the panel]
  D --> E{Each person's stored row for that date}
  E -->|recorded on time| F[Ranked, with moves and time]
  E -->|recorded late| G[Listed, identified as played late, not ranked]
  E -->|no result| H[Listed as not played]
```

The rendered layout is not diagrammed here. Five treatments of the control were built against the running app and measured, and the committed renders in `mockups/archive-leaderboard/` are a better reference than any redrawing of them; `mockups/archive-leaderboard/01c-label-played-only-412.png` and `mockups/archive-leaderboard/01c-label-played-only-320.png` are the chosen one.

### Key Flows

- F1. Opening a past day's standings
  - **Trigger:** A1 opens the Archive and sees a row for a date they played.
  - **Actors:** A1, A2
  - **Steps:** The row carries a `Leaderboard` control. A1 activates it. That date's standings expand beneath the row, ranked, with A1's own row marked. A1 activates it again and the panel collapses.
  - **Covered by:** R1, R3, R5, R8, R10, R11

- F2. A day the viewer skipped
  - **Trigger:** A1 scrolls to a date they never played.
  - **Actors:** A1
  - **Steps:** The row shows its date and its play affordance, with no Leaderboard control. Nothing on the row suggests standings exist.
  - **Covered by:** R2, R6

- F3. A day the viewer caught up on
  - **Trigger:** A1 played a past date from the Archive, after the date had passed.
  - **Actors:** A1, A2
  - **Steps:** The row carries the control, because A1 holds a result. The panel opens and shows the friends who played that date while it was live, ranked. A1 appears on the list identified as having played late, outside the ranking.
  - **Covered by:** R1, R4, R13

### Acceptance Examples

- AE1. **Covers R1, R3.** Given A1 played 2026-09-02 on time and two friends did too, when A1 opens that row's Leaderboard, then all three appear ranked best first with A1's row marked.
- AE2. **Covers R2, R6.** Given A1 never played 2026-08-27, when A1 looks at that row, then it carries no Leaderboard control, and no standings for that date are reachable from the Archive.
- AE3. **Covers R4.** Given A2 recorded a result for 2026-09-02 after that date stopped being the current puzzle, when A1 opens that date's standings, then A2 contributes no moves or time to the ranking.
- AE4. **Covers R12.** Given the same late result, when A1 reads A2's row, then it identifies A2 as having played late and does not state that A2 has not played.
- AE5. **Covers R13.** Given A1 played 2026-08-30 late from the Archive and a friend played it on time, when A1 opens that date's standings, then the friend is ranked and A1's own row identifies A1 as having played late rather than appearing blank.
- AE6. **Covers R14.** Given A1 played 2026-08-29 on time but no friend holds an on-time result for it, when A1 opens that date's standings, then the panel says nobody they play with recorded a result that day, and does not present the invite-a-friend onboarding copy.
- AE7. **Covers R7, R8.** Given the Archive lists several played dates, when the controls are inspected by assistive technology, then each names its own date, and each reports whether its panel is currently expanded.

### Scope Boundaries

**Deferred for later**

- A rank shown on the Archive row itself, without expanding. It is the thing most likely to make a player want to open a board, and it is close to free to render — but computing it for every listed date means reading every friend's result for every played date on each Archive load, against one board fetch for one date here. Worth revisiting once there is evidence the panel gets used.
- Any surface that shows standings for a date the viewer never played. The gate permits none today and the chosen control asks for none.
- The all-player average on a past board. The current-day board does not carry it either; adding it here would be a new decision, not a carry-over.

**Outside this change**

- The current-day Leaderboard view at `#/leaderboard`. Its behaviour, its invite block, and its unfriend controls are untouched.
- The social graph. No change to how friendships are made, confirmed, or removed.
- Streaks, stats, and history. A past board reads recorded results and changes nothing about what counts.

### Dependencies / Assumptions

- Every date the Archive lists has already had its optimal route revealed, so a past board can never be shown for a date still in play. `apps/web/src/archive/dates.ts` establishes this by construction rather than by a matching constant.
- Playing a date from the Archive satisfies the per-date gate: `services/api/src/score/holdsLiveResult.ts:34` tests only that a stored row exists and has not expired, and does not consider lateness. The back-catalogue browse the contract warns about is therefore narrowed rather than closed — reaching a friend's old standings requires solving each of those puzzles first. Accepted.
- Anonymous identities have no friends and no session, so the control is a signed-in affordance. The Archive itself remains fully usable signed out.
- The reference scenario throughout — 17 listed dates, 4 played, three friends — comes from `mockups/archive-leaderboard/`, where it was measured, not assumed.

### Outstanding Questions

**Deferred to planning**

- Q1. How is R9 satisfied? Every label treatment measured leaves the control flush against `.archive__link` — `mockups/archive-leaderboard/label-options.json` records the distance as zero in all five. The candidates are a gap between the two, insetting the control, or ending the row link short of it. Because the control exists only on played rows, and a played row's link opens that date's recap rather than a playable board, the cost of a mis-tap is a lost scroll position rather than an unwanted attempt. That is a papercut worth removing, not a product fork.
- Q2. What the panel shows while a board is loading, and what it shows when the request fails. The Archive list already has an honest three-state pattern to follow.
- Q3. Whether an opened board is retained when the panel is collapsed and reopened, or refetched.
- Q4. Whether more than one row may be expanded at a time.

### Sources / Research

- `services/api/src/friends/routes.ts:278` — the gate this change alters: `showResults = dateInWindow && viewerPlayed`.
- `services/api/src/score/boardResult.ts:54` — the late-result exclusion that makes frozen standings fall out for free.
- `services/api/src/score/holdsLiveResult.ts:34` — the per-date gate, which counts a late row as a result.
- `packages/api-contract/src/leaderboard.ts` — the response contract and the window posture R16 changes.
- `apps/web/src/archive/ArchiveView.tsx`, `apps/web/src/archive/archive.css` — the list, its row markup, and the micro-caps idiom the label reuses.
- `apps/web/src/leaderboard/LeaderboardView.tsx` — the row rendering the panel reuses, including the gated and unplayed states.
- `CONCEPTS.md` — the Leaderboard entry R15 changes, and the settled vocabulary rule at line 182.
- `mockups/archive-leaderboard/` — six placements and five label treatments, rendered against the running app with every figure read off the DOM. `README.md` there carries the measurement tables; `prototype/` holds the interactive versions.
