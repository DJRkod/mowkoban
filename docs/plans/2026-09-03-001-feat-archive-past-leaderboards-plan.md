---
title: Past Leaderboards in the Archive - Plan
type: feat
date: 2026-09-03
topic: archive-past-leaderboards
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Past Leaderboards in the Archive - Plan

## Goal Capsule

- **Objective.** Let a player see how a past day's puzzle went among their friends, from the Archive row for that day, for any date they themselves played.
- **Product authority.** The Product Contract below is authoritative for what gets built. This plan owns how. Where research contradicted a product decision it appears as an explicit Key Technical Decision, never as a silent rewrite.
- **Product Contract preservation.** Unchanged. Every R/A/F/AE ID and its text carries forward verbatim. Research did widen the *implementation* beyond what the contract implied — R12 and R13 need a wire-format change (KTD3), and reusing the leaderboard row safely needs a component extraction (KTD4) — but no requirement was altered to accommodate either. Review added two entries and changed none: AE8, so R17 carries the enforcement its siblings already had, and R18, which keeps the control off Open Beta rows after review found the frozen-standings argument does not hold there. No existing ID or text changed.
- **Authority hierarchy.** Product Contract > Planning Contract > Implementation Units. Repo conventions in `AGENTS.md` and the cardinal invariants it names override any unit detail that conflicts with them.
- **Execution profile.** Mostly additive. One conjunct is deleted from a live gate (U3); one behaviour-preserving refactor moves an existing component (U4). The current-day Leaderboard's ranked output does not change; its invite explainer copy does (U8).
- **Open blockers.** None. Q1 is resolved by KTD6; Q2 through Q4 are resolved by KTD5 and U6.
- **Stop conditions.** Stop and ask if a unit would show a late player's score, widen the viewer gate beyond a per-date result check, or bring `apps/web/e2e/archive.spec.ts` into the short-viewport projects. The first two reverse settled product decisions by an implementation route; the third trades a working signal for a known-red suite.
- **Tail ownership.** Deploying stays manual. This plan delivers the ordering constraint (KTD8), not a deploy step.

---

## Product Contract

### Summary

Archive rows for dates the player has played gain a `LEADERBOARD` control that expands that day's final standings in place. The standings are frozen: they show the people who played that date while it was live, ranked as they finished, and no later archive run can join them.

### Problem Frame

The Archive is a solo record. A player can replay any past day and see their own result, but nothing there says how the day went for anyone else — the Leaderboard exists only for the puzzle that is currently live, and the moment a date rolls over its standings become unreachable.

That is not an oversight; it is written down twice, with two different reasons. `CONCEPTS.md:97` makes it a defining property of the concept: "Only the current puzzle. Archive dates have no Leaderboard — a ranking over a puzzle people played on different days is not a comparison." The contract in `packages/api-contract/src/leaderboard.ts:14` gives a separate reason: "WINDOW: the current puzzle only. Extending to archive dates would let a newly added friend browse a player's whole back catalogue."

The first reason no longer holds, because code that already ships answers it. `services/api/src/score/boardResult.ts:54` drops any late result from every board, and every Archive submission records late. So a past board assembled from today's rules contains only the people who played that date while it was live — which is exactly a comparison of people who played the same puzzle on the same day. The objection describes a board the system cannot actually produce.

The second reason does hold, and it bounds the change rather than blocking it.

What is *wanted* rests on less. One player said an archived leaderboard would be nice; no workaround, no observed behaviour and no use-moment was established. Showing the old prohibition's stated reason to be invalid is not the same as showing demand, and the doctrine rewrite below carries the strength of that input with it.

What is lost meanwhile is small but real: on the day itself a player sees a partial board, because friends who have not played yet read as "Not played yet". Nobody has ever seen a day's final standings.

### Key Decisions

- **Frozen standings, not a living board.** A past Leaderboard is the record of a contest as it was actually run. A player who plays that date later from the Archive never appears on it. This needs no new rule — the existing late-result exclusion produces it — and it is what makes the ranking a fair comparison rather than a mix of timed play and unlimited-time replay. (session-settled: user-directed — chosen over a living board that ranks every play together: a ranking across people who played on different days under different conditions is not a comparison.)

- **The per-date result gate stays.** The server keeps requiring that the viewer hold a result for the date, and only stops requiring that the date be the current puzzle. Board fields for a past date are served to a viewer who played it and withheld from one who did not. (session-settled: user-directed — chosen over opening every past date to any friend: the chosen control only ever asks for dates the viewer played, so the wider permission had no surface that could reach it and would have cost a broader rewrite of the product's privacy copy.)

- **The control lives on the Archive row, expanding in place.** Not on the Archive day screen, not in a bottom sheet, not as date navigation inside the Leaderboard view. The player stays in the list they are already scanning. (session-settled: user-directed — chosen over four other placements, all rendered and measured in `mockups/archive-leaderboard/`.)

- **The control appears only on rows with a result.** In the reference scenario 13 of 17 listed dates have never been played, and a control on those rows advertises standings the viewer is not entitled to see and the row cannot deliver. Scoping to played rows also settles, by construction, whether standings show before a player has played: there is no control to press. The cost is a ragged right edge where labelled and unlabelled rows alternate, visible in the renders and accepted — squaring it up by putting controls on unplayed rows would reverse this decision. (session-settled: user-directed — chosen over labelling every row: `mockups/archive-leaderboard/01c-label-played-only-320.png` against `mockups/archive-leaderboard/01a-label-inline-320.png`.)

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
- R18. An Archive row for an Open Beta date carries no Leaderboard control, whether or not the viewer played it.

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
  A[Archive row for a past date] --> B{Viewer holds a recorded, unexpired result?}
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
- AE8. **Covers R17.** Given a player reads the invite explainer or the account screen's statement of what friends see, when past standings are visible, then neither text says a connection grants only the current day's leaderboard.

### Scope Boundaries

**Deferred for later**

- A rank shown on the Archive row itself, without expanding. It is the thing most likely to make a player want to open a board, and it is close to free to render — but computing it for every listed date means reading every friend's result for every played date on each Archive load, against one board fetch for one date here. Worth revisiting once the panel-open counter added in U9 shows the panel is used.
- Any surface that shows standings for a date the viewer never played. The gate permits none today and the chosen control asks for none.
- The all-player average on a past board. The current-day board does not carry it either; adding it here would be a new decision, not a carry-over.

**Outside this change**

- The current-day Leaderboard view at `#/leaderboard`. Its ranking, its gating and its unfriend behaviour are unchanged. Exactly two edits land there: U4 extracts its row component without changing what renders, and U8 rewrites the invite explainer's wording as R17 requires.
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

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Frozen standings ride the existing late-result rule on official dates, and Open Beta dates are kept off the surface entirely.** `displayableResult` returns null for a late row, so a catch-up run contributes no board fields and cannot enter a ranking — on an official date. The same line reads `row.late && !isBetaDate(date)`, so a beta date displays late results by design, and `archiveDates` deliberately keeps beta dates a player actually played. Special-casing the shared display rule was rejected: the archive recap depends on exactly that behaviour, and a second place judging lateness is the drift `boardResult.ts` exists to prevent. Instead the control is scoped away from beta rows (R18). Open Beta results never counted toward anything, so a ranking of them was the least valuable board on offer.

  One residual is accepted rather than closed: the route would still assemble a beta board if asked for one directly, because the gate is per-date and not per-era. No product surface asks, and the plan does not add a second era check to the route to prevent a request nothing makes. (session-settled: user-directed — chosen over a living board that ranks every play together: a ranking across people who played on different days is not a comparison. Instantiates the Product Contract's frozen-standings decision.)

- KTD2. **The window check goes; the per-viewer gate stays.** `showResults` becomes `viewerPlayed` alone. (session-settled: user-directed — chosen over opening every past date to any friend: the chosen control only ever asks for dates the viewer played, so the wider permission had no surface that could reach it.)

- KTD3. **`LeaderboardEntry` gains a `late` boolean, and a late player still shows no score.** The wire type cannot currently express "played, but late" — `result: LeaderboardResult | null` documents null as meaning not-played *or* gated, and R12 forbids rendering the first when the second is true. A boolean beside `result` is the smallest addition that lets the client distinguish them. The score stays withheld: R12 asks for an honest label, not for late scores to become visible, and showing them would reverse KTD1 by another route.

  Clients model it as `boolean | undefined` even though the wire type is required. That is the same *shape* as `viewerPlayed` in this file, but it rests on a different reason and the difference has to be written down, because `viewerPlayed`'s own docblock explicitly disclaims the reason below. An API predating this change serves this route without `late`, and KTD8's deploy window makes that pairing reachable. Absence means unknown, and must not be read as "not late". On the current-day board the field is always false — nothing can be late for a date that is still current — which is why the current board's rendering does not change.

  **`late` is a gated field.** It is withheld with the board fields: a gated response reports `late: false` on every entry, without reading anyone's row. Emitting it any other way would tell a viewer who never played a date which of their friends did, across the one gate this whole change rests on. The contract's `GATE:` posture block enumerates exactly which fields survive the gate, so that block is amended alongside the `WINDOW:` one — leaving it listing only `displayName`, `you` and `friendId` would make it silently wrong about the field this change adds.

- KTD4. **`LeaderboardRow` is extracted to its own module and the unfriend control becomes opt-out.** The row is currently unexported inside a 434-line view and hard-codes the Remove control on every entry carrying a `friendId`. Reused as-is, a frozen historical board would offer to unfriend people, and a removal performed there would have to invalidate the current-day board as well. Extraction is behaviour-preserving for the existing view; the panel passes the control off.

- KTD5. **The panel owns its own load state and stays mounted while collapsed.** No `createResource` exists anywhere in this codebase and every async view is `createSignal` + `onMount`; the panel follows that shape but calls its loader from the toggle rather than on mount. Keeping the component mounted and toggling `hidden` — rather than unmounting through `Show` — is what makes a reopened panel free, which resolves Q3 in favour of retain-not-refetch without any caching machinery. Rows expand independently and there is no accordion coordination, so any number may be open at once — that answers Q4, and it falls out of each panel owning its own state rather than being a separate choice.

- KTD6. **An 8px inert gutter separates the row link from the control.** Every label treatment measured zero distance between them (`mockups/archive-leaderboard/label-options.json`), and a 1px divider is a visual boundary, not a separation of tap targets. The row link's tap area ends short of the control. At 320px the link still holds 173px against a date needing 82px, so the gutter is affordable at the narrowest real viewport. This resolves Q1.

- KTD7. **Short-viewport e2e projects are widened to name the new spec, and only it.** Those four projects are deliberately scoped to `arrow-pad*.spec.ts` so that issue #43 — a pre-existing archived-result failure at 375x667 and 667x375 — does not mask the signal they exist to produce. An expanding panel adds unbounded height to that same column, which is exactly the class they catch, so the new spec joins as a second **glob**, never as an exact filename. That distinction is load-bearing: the comment on `SHORT_VIEWPORT_SPECS` records that pinning an exact filename once meant a rename would drop all four projects to zero tests and still exit zero, which is why the existing entry is a glob. `apps/web/e2e/archive.spec.ts` stays out and #43 stays open.

- KTD8. **Deploy the API before the web bundle.** The side gaining a capability leads: the bundle's panel asks for archive dates the current API answers with all-null results. This ordering is required, not merely preferred, and the earlier `GET /friends/today` retirement recorded in the comment above this handler is the wrong precedent to reason from. An old API paired with a new bundle does not yield a harmlessly empty panel: it returns `viewerPlayed: true` for an out-of-window date the viewer played, with every result null, and the client renders that ungated — so every friend who *did* play that day reads as "Not played yet". That is exactly the false claim R12 exists to remove, reintroduced by deploy order; the existing test at `services/api/test/leaderboard.test.ts:283` pins that response shape. The reverse pairing is benign: a new API with an old bundle is asked for nothing. An API rollback after both ship reinstates the false claim until the bundle is rolled back too.

### High-Level Technical Design

How lateness reaches the rendered row. The new field threads through four existing seams; nothing else changes shape.

```mermaid
flowchart TB
  A[Stored result row for identity + date] --> B[displayableResult]
  B -->|on time| C[BoardResult: moves, optimal, timeMs]
  B -->|late, non-beta| D[no board fields]
  C --> E[GET /leaderboard assembles the entry]
  D --> E
  E --> F["LeaderboardEntry: result plus late"]
  F --> G[LeaderboardRow]
  G -->|result present| H[Ranked line with moves and time]
  G -->|late true| I[Played late, outside the ranking]
  G -->|neither| J[Not played yet]
```

The branch that does not exist today is I. Reaching it requires `boardResult` to report *why* it withheld the fields, which it currently discards.

### Assumptions

- The `/leaderboard` route already accepts any `date` and already computes `viewerPlayed` independently of the window, so no new request shape or gate is introduced — only a conjunct is removed.
- No new sprite is introduced. The caret is a text glyph, so the theme registry's sprite-URL union (an `AGENTS.md` invariant) is untouched.
- The panel renders names, moves, and times only. No board art, no annotations, nothing that could carry solution data.

### Sequencing

U1 through U3 are the server side and land first, in order. U4 and U5 are the client row; U4 depends only on U1, and U5 follows U4. U6 needs both sides. U7 and U9 follow U6. U8 is independent of all of them but must ship in the same release as U3.

---

## Implementation Units

### U1. Express "played late" on a leaderboard entry

- **Goal.** Give the wire a way to say a person played the date but recorded late, so the client can stop inferring "not played" from an absent result.
- **Requirements.** R12, R13 (enables), R16.
- **Dependencies.** None.
- **Files.** `packages/api-contract/src/leaderboard.ts`, `apps/web/src/bench/fakeBackend.ts`
- **Approach.** Add `late: boolean` to `LeaderboardEntry`, beside `result` rather than inside it — a late entry carries no `LeaderboardResult` at all, so nesting the flag would put it somewhere that does not exist in the case it describes. Document that clients model it as `boolean | undefined` and that absence means unknown, mirroring the reasoning already written for `viewerPlayed` in this file. Replace the `WINDOW:` posture block with the rule that ships (R16): the window is any date the viewer holds a result for, and the back-catalogue concern is met by that per-date gate rather than by the current-puzzle restriction. Amend the `GATE:` block too — it enumerates which fields survive the gate, and `late` does not. Making the field required breaks the typecheck in one place no other unit touches: the bench's fake backend builds leaderboard entries under `satisfies LeaderboardResponse`, so set `late: false` on them in this same change.
- **Patterns to follow.** The existing `viewerPlayed` docblock in the same file is the model for both the required-on-the-wire / optional-in-the-client split and for the tone of the posture prose.
- **Test scenarios.** Test expectation: none — this unit adds a type and rewrites prose. The behaviour it enables is proven in U2, U3 and U5.
- **Verification.** `pnpm typecheck` passes across every consumer, the bench included; the posture comments no longer claim the current puzzle is the only window, and the gate block accounts for `late`.

### U2. Report lateness from the board rule

- **Goal.** Let callers distinguish "no stored row" from "a stored row that is late", which `displayableResult` currently collapses into a single null.
- **Requirements.** R4, R12, R13.
- **Dependencies.** U1.
- **Files.** `services/api/src/score/boardResult.ts`, `services/api/test/board-result.test.ts`
- **Approach.** Widen the return so a caller learns which of the two withholding reasons applied, without changing what board fields a late row contributes — still none. Keep the rule itself in one place; this is the seam the leaderboard, result and archive surfaces already share, and a second copy of the late test in the route would be the exact drift this module exists to prevent.
- **Execution note.** The existing test pins the whole late/beta/TTL cross-product. Extend it before changing the signature, so the new shape is asserted against every combination the old one covered rather than only the case that motivated it.
- **Patterns to follow.** The pure/fetch split already in this file — `displayableResult` is exported separately from `fetchBoardResult` precisely so the rule can be exercised without a DynamoDB stub.
- **Test scenarios.**
  - An on-time non-beta row yields board fields and is not marked late.
  - A late non-beta row yields no board fields and is marked late.
  - A late row on a beta date yields board fields and is not marked late — beta results display everywhere, and lateness is not the reason they are excluded from counting.
  - A TTL-expired row yields no board fields and is not marked late; it is absent, which is a different claim.
  - An absent row yields no board fields and is not marked late.
- **Verification.** `pnpm test` passes with the cross-product coverage intact; no caller outside this module reimplements the late test.

### U3. Serve past dates from GET /leaderboard

- **Goal.** Return ranked standings for any date the viewer holds a result for, with late players marked.
- **Requirements.** R1, R2, R3, R4.
- **Dependencies.** U1, U2.
- **Files.** `services/api/src/friends/routes.ts`, `services/api/test/leaderboard.test.ts`, `services/api/test/hidden-optimal.test.ts`
- **Approach.** `showResults` drops the `dateInWindow` conjunct and becomes the viewer gate alone; `isCurrentPuzzle` is no longer consulted here. Populate each entry's `late` from U2's result when the gate passes. When it does not, emit `late: false` on every entry without reading anyone's row — the existing short-circuit returns before the board rule is consulted, and reaching past it to populate lateness would disclose who played to a viewer who did not. The sweep in `hidden-optimal.test.ts` currently guards that its date is the current puzzle, on the reasoning that the route hides everything out of window anyway; this change deletes that reasoning, so replace the guard rather than the date alone — assert the sweep's date is an archive date and that the viewer gate is what withholds the fan-out. Ranking and ordering are untouched — late players carry no board fields, so they sort with the unplayed group exactly as they do today, which is what makes frozen standings fall out rather than being enforced.
- **Execution note.** Start by inverting the existing test at `services/api/test/leaderboard.test.ts:283` — it currently asserts that a date which is no longer the current puzzle shows nothing, which is precisely the behaviour being removed. Watch it fail against the unchanged route before touching the handler.
- **Patterns to follow.** `services/api/test/fakes/harness.ts` and its `friends` / `board` / `order` helpers; drive time with `h.clock.now` rather than a second date constant.
- **Test scenarios.**
  - Covers R1 / AE1. A viewer who played a past date on time receives ranked board fields for the friends who also played it on time.
  - Covers R2. A viewer who holds no result for a past date receives every entry with no board fields, `viewerPlayed` false, and `late` false on every entry — including friends who do hold a late row for it.
  - Covers R4, R12 / AE3. A friend who recorded that date late appears with no board fields and `late` true.
  - Covers R13. A viewer who recorded the date late still passes the gate — `holdsLiveResult` does not consider lateness — and their own entry carries `late` true with no board fields.
  - Covers R3. Two different archive dates return different entries, so the `date` parameter is proven live rather than incidentally correct.
  - The raw response body for a gated past date contains no move count, asserted against the serialized body rather than the parsed object.
  - The hidden-optimal sweep exercises an archive date. Its `FANS_OUT_TO_FRIENDS` loop is the only assertion tying that sweep to a friend's row, and its harness date is the current puzzle — after this change it would pass while proving nothing about the dates the route newly serves.
- **Verification.** `pnpm test` passes; re-adding the `dateInWindow` conjunct turns the new past-date tests red.

### U4. Extract the leaderboard row and make unfriend opt-out

- **Goal.** Make the row reusable outside its view without carrying the unfriend control into every context.
- **Requirements.** R11 (enables). The unfriend opt-out serves no requirement directly; it serves the Scope Boundary "The social graph. No change to how friendships are made, confirmed, or removed" — reusing the row as-is would make the archive panel a new friendship-removal surface.
- **Dependencies.** U1.
- **Files.** `apps/web/src/leaderboard/LeaderboardRow.tsx` (new), `apps/web/src/leaderboard/LeaderboardView.tsx`, `apps/web/test/leaderboard.test.tsx`
- **Approach.** Move the component and its explanatory comments intact; add a prop that suppresses the Remove control, defaulting to the current behaviour so the existing view is unchanged. Keep every `data-testid` and `friends__*` class name — `CONCEPTS.md` records those as permanent internal identifiers, and the e2e layer selects on them.
- **Execution note.** Behaviour-preserving refactor. The existing leaderboard tests should pass untouched; if one needs editing, the extraction changed something it should not have.
- **Patterns to follow.** The row's existing prop shape — `gated` deliberately fails closed and is not the negation of the notice condition. Preserve that comment; it records a real bug.
- **Test scenarios.**
  - The current-day board still renders Remove for every friend row and never for the viewer's own.
  - With the control suppressed, no Remove button renders for any entry, and the rest of the row is unchanged.
  - The viewer's own row still carries its marker and its accent treatment.
- **Verification.** `pnpm test` passes with no edits to existing leaderboard assertions.

### U5. Render the late marker on a row

- **Goal.** Stop a late player reading as someone who never played, and stop the viewer's own late row rendering blank.
- **Requirements.** R12, R13.
- **Dependencies.** U1, U4.
- **Files.** `apps/web/src/leaderboard/LeaderboardRow.tsx`, `apps/web/src/leaderboard/leaderboard.css`, `apps/web/test/leaderboard.test.tsx`
- **Approach.** A row with `late` true renders a marker in place of the score, for the viewer and for friends alike, placed inside the row's existing not-gated guard so a gated row renders neither the marker nor the unplayed string. The existing suppression of "Not played yet" on the viewer's own row stays — it exists because that string is a false claim about the person reading it — but the blank it leaves is now filled by the late marker instead of nothing. Wording is governed by `CONCEPTS.md`; the term for a result recorded after the date stopped being current is *late*, matching the tag the Archive row above it already shows.
- **Patterns to follow.** `.archive__late` in `apps/web/src/archive/archive.css` — the same micro-caps treatment, so the marker in the panel and the tag on the row read as the same claim.
- **Test scenarios.**
  - Covers R12 / AE4. A friend entry with `late` true renders the late marker and does not render "Not played yet".
  - Covers R13 / AE5. The viewer's own entry with `late` true renders the late marker rather than an empty result slot.
  - An entry with `late` false and no result still renders "Not played yet" for a friend, and still renders nothing for the viewer — the existing assertions hold.
  - An entry with `late` absent is treated as unknown: no late marker, and no claim that the person did not play.
- **Verification.** `pnpm test` passes; the existing "Not played yet" assertion is untouched, with the new cases added beside it rather than replacing it.

### U6. The Archive row control and standings panel

- **Goal.** Put a labelled control on played Archive rows that expands that date's standings in place.
- **Requirements.** R5, R6, R7, R8, R9, R10, R11, R14, R18.
- **Dependencies.** U3, U5.
- **Files.** `apps/web/src/archive/ArchiveView.tsx`, `apps/web/src/archive/archive.css`, `apps/web/test/archive.test.tsx`
- **Approach.** The control renders only for a signed-in viewer on a played, official date. The Archive list itself works signed out via the anonymous identity, but the leaderboard route requires a session, so an anonymous player must see no control rather than one that opens to a 401; and an Open Beta row carries none either (R18), because the late-result rule does not exclude catch-up runs there. A played row's `<li>` then gains a flex wrapper holding the existing link plus a sibling button — the button cannot nest inside the row link, and a tap on it would otherwise navigate. Unplayed rows keep their current single-child structure. The panel is a component owning its own loading, error and ready state, calling the existing date-parameterized fetch from the toggle handler rather than on mount, and staying mounted while collapsed. Its empty state must not reuse the current-day board's onboarding copy, which invites the reader to share an invite link that is not on this screen. Its loading state is one or two compact skeleton lines sized to a standings row, not the archive list's full-width row skeletons; its error state carries short in-panel copy and a bare retry button, and must not use the shared actions wrapper, which the stylesheet gives viewport-bottom treatment below 480px. An open panel adds roughly 166px of vertical scroll at the reference viewport; that is accepted.
- **Execution note.** `apps/web/test/archive.test.tsx` throws on any unmocked fetch, so adding a panel that calls `/leaderboard` and `/me` turns the existing archive tests red before a single assertion is written. Add both mock branches first.
- **Patterns to follow.** `mockups/archive-leaderboard/prototype/01c-label-played-only.html` holds the chosen CSS and markup restructure, including the `aria-label` and `aria-expanded` handling; the archive list's own three-state Switch is the model for the panel's loading and error states. The global element-level button rule dresses every button as a padded pill, so the control must undo background, border, radius and padding explicitly — and its hover and active rules too. That last part is not tidiness: the global hover paints a button in the accent colour, which is the same signal the prototype uses for expanded, so an unreset hover makes a collapsed control indistinguishable from an open one. Reserve accent for the expanded state and express hover as a background tint, matching the row link. The control also needs its own inset focus treatment, because the global focus ring is drawn outside the element and the list clips it. Adopt the prototype's CSS with its hardcoded transition durations swapped for the motion-duration token the same stylesheet already uses, so the caret respects reduced-motion preferences.
- **Test scenarios.**
  - Covers R5, R6 / AE2. A row for a played date renders the control; a row for an unplayed date renders none and keeps its play affordance.
  - Covers R7, R8 / AE7. The control's accessible name carries its own date, and `aria-expanded` follows the panel.
  - Covers R10. Expanding leaves the row's date and result visible above the panel.
  - Covers R11. The viewer's own row inside the panel is marked.
  - Covers R14 / AE6. A date where no friend holds an on-time result renders a past-tense empty state, not the invite-a-friend copy.
  - Expanding fetches once; collapsing and reopening the same row fetches no more.
  - A failed fetch renders an error state inside the panel and leaves the rest of the list usable.
  - The control is a sibling of the row link inside the row wrapper, not a descendant of it. (Geometry is asserted in U7: this suite runs under jsdom, which performs no layout, so every measured rect here would read zero.)
  - A signed-out viewer with archive results sees no control on any row.
  - Covers R18. A played Open Beta row carries no control, while a played official row beside it does.
  - Expanding a second row leaves the first row's panel expanded with its own board.
- **Verification.** `pnpm test` passes; the panel opens, closes and reopens without a second request.

### U7. End-to-end coverage, including short viewports

- **Goal.** Prove the panel works in a real browser at the viewports where an expanding element is most likely to break the column.
- **Requirements.** R5, R6, R10, R14.
- **Dependencies.** U6.
- **Files.** `apps/web/e2e/archive-leaderboard.spec.ts` (new), `apps/web/e2e/support/mocks.ts`, `apps/web/playwright.shared.ts`
- **Approach.** The mock layer serves one leaderboard response for all dates and has no `/me` branch; both need to change — the response keyed by date so two rows differ, and sign-in mocked so the control renders. Add the new spec to the short-viewport matcher as a second glob rather than an exact filename, for the reason the existing entry is already a glob. Do not add `apps/web/e2e/archive.spec.ts`: those projects are scoped as they are so issue #43's pre-existing failure does not mask them, and that reasoning still holds.
- **Execution note.** Pin the browser clock and pass the matching wire-side date, and pin an instant well clear of the rollover — a spec that samples the wall clock tests whichever of two layouts it happens to catch. Prove the new short-viewport projects actually run the spec before trusting a green result: a project that matches no test still exits zero.
- **Patterns to follow.** `apps/web/e2e/archive.spec.ts` for clock pinning and the paired wire-side date; `apps/web/e2e/support/mocks.ts` for the endpoint switch and its deliberate unmocked-endpoint fallthrough.
- **Test scenarios.**
  - Covers R5, R6. On a played row the control is present and opens the standings; on an unplayed row there is no control.
  - Covers R10. With a row expanded, the play column does not overflow horizontally and the panel renders at its full height without being clipped by the list, asserted at each short viewport. Vertical page scroll is expected, not a failure — the measured list already overflows at these widths before any panel opens.
  - Covers R14. A date with no friend results shows the past-tense empty state.
  - Two different rows expand to different boards, proving the request carries the row's own date.
  - The control's measured hit area clears 44px at the narrowest viewport.
- **Verification.** `pnpm --filter @mowkoban/web e2e` passes, with the new spec confirmed to have executed on every short-viewport project rather than silently matching none.

### U8. Doctrine and player-facing copy

- **Goal.** Leave no written claim that the Archive has no Leaderboard.
- **Requirements.** R15, R17.
- **Dependencies.** None, but ships with U3.
- **Files.** `CONCEPTS.md`, `apps/web/src/leaderboard/LeaderboardView.tsx`, `apps/web/test/leaderboard.test.tsx`, `apps/web/src/account/AccountView.tsx`, `apps/web/test/account.test.tsx`
- **Approach.** Rewrite the Leaderboard entry's "one day at a time" property to state what now holds: a past date has standings, they are frozen to those who played it while it was live, and they are visible to a viewer who holds a result for that date. Keep the entry's structure and its other two properties. Then rewrite the two player-facing statements of what a connection grants, rather than merely checking them. The invite explainer promises a friend appears on each other's daily leaderboard and "nothing more", which understates the new scope. So does the account screen's "What friends see" note — the comment above it calls that the one place the app states what is shared and requires it to describe what the API serves today, and its asserted string is locked by a dedicated test. Both must name the date scope: a connection shows your results for any date you have both played, not only the current day.
- **Patterns to follow.** The entry's existing three-property shape; the settled-vocabulary rule that governs which words may appear in player-facing text.
- **Test scenarios.**
  - Covers R17 / AE8. The invite explainer names the widened date scope and no longer claims a connection grants only the daily leaderboard.
  - Covers R17 / AE8. The account screen's "What friends see" note names the same scope, with its existing assertion updated alongside the string rather than deleted.
  - Test expectation beyond those: none for `CONCEPTS.md` — it carries no assertions.
- **Verification.** `pnpm test` passes; no remaining text in `CONCEPTS.md` or the contract states that archive dates have no Leaderboard, and no player-facing text says a connection grants only the current day.

### U9. Count panel opens

- **Goal.** Produce the usage signal the deferred Archive-row rank is gated on, so that revisit has a trigger rather than a wish.
- **Requirements.** None directly. It exists because this feature rests on one player's remark and reverses two written decisions; without a counter there is no basis for later keeping, extending or retiring it.
- **Dependencies.** U6.
- **Files.** `packages/api-contract/src/counters.ts`, `apps/web/src/analytics.ts`, `apps/web/src/archive/ArchiveView.tsx`, `services/api/src/counters/routes.ts`, `services/api/test/counters.test.ts`
- **Approach.** Add a member to `BeaconKind` for a panel open and fire it from the panel's toggle handler through the existing fire-and-forget beacon path — the same one the share-tap and visit signals already use, which swallows every failure so analytics can never affect play. Surface the daily total as a new field on `OwnerStatsDay` beside `shareTaps` and `day2Returns`. Fire on open only, not on collapse.
- **Patterns to follow.** `postBeacon` in `apps/web/src/analytics.ts`; the existing per-day counter aggregation in `services/api/src/counters/routes.ts`. Note the contract's standing rule that the client never sends a derived kind — it reports the event, and the server decides what to make of it.
- **Test scenarios.**
  - Expanding a panel fires exactly one beacon of the new kind.
  - Collapsing fires none, and reopening a retained panel fires none — the count measures opens the viewer asked for, not renders.
  - A failed beacon request leaves the panel working and throws nothing.
  - The owner stats response carries the new per-day field, zero on a day with no opens.
- **Verification.** `pnpm test` passes; a day's opens appear in the owner stats payload.

---

## Verification Contract

Run these as written. A filtered or fan-out subset is a rehearsal, not the gate.

| Command | Covers | Applies to |
|---|---|---|
| `pnpm typecheck` | The contract change compiles against both consumers | U1-U8 |
| `pnpm lint` | Root `eslint .`, all packages including infra and configs | U1-U8 |
| `pnpm test` | Vitest across `services/api`, `apps/web`, `packages/*` | U2-U6, U8 |
| `pnpm --filter @mowkoban/web e2e` | All three Playwright configs | U7 |

Falsification, before the result is trusted:

- Re-add the `dateInWindow` conjunct to `showResults` and confirm U3's past-date tests go red.
- Force `late` false on an entry the server marked late and confirm U5's marker tests go red.
- Confirm each of the four existing short-viewport projects reports a non-zero test count for the new spec.

---

## Definition of Done

| Signal | Met when |
|---|---|
| Past standings reachable | A played Archive row expands to that date's ranked board; an unplayed row offers nothing |
| Gate intact | A date the viewer has not played returns no board fields, and no client surface asks for one |
| Frozen | An archive catch-up run never enters a ranking on any board the product surfaces, proven at the rule and at the route; Open Beta rows carry no control, so the one date class the rule does not cover is never shown |
| No false claims | No row states a late player did not play, and no row renders blank where a result exists |
| Written doctrine matches behaviour | No text in `CONCEPTS.md` or the contract says archive dates have no Leaderboard |
| Player-facing copy true | No player-facing text says a friend connection grants only the current day's leaderboard |
| Gates green | All four commands above pass, run as written |
| Deploy order recorded | KTD8's required API-before-bundle ordering is carried into the handoff for the manual deploy, which this plan does not perform |
