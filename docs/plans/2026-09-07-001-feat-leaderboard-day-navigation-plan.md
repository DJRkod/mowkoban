---
title: Leaderboard Day Navigation - Plan
type: feat
date: 2026-09-07
topic: leaderboard-day-navigation
artifact_contract: ce-unified-plan/v1
artifact_readiness: requirements-only
product_contract_source: ce-brainstorm
execution: code
---

# Leaderboard Day Navigation - Plan

## Goal Capsule

- **Objective:** Give the Leaderboard page a date, navigable one calendar day at a time between the start of the viewer's Archive range and the current puzzle, and make it the single place a past board is read.
- **Product authority:** This plan owns the Leaderboard page's date dimension and the Archive's route into it. It does not own the Archive list itself, the attempt/replay flow at `#/archive/<date>`, or anything about how results are recorded.
- **Open blockers:** None. Two items are deferred to planning; neither blocks starting.

---

## Product Contract

### Summary

The Leaderboard page gains a date. Previous Day and Next Day step one calendar day at a time between the start of the viewer's Archive range and the current puzzle, showing the gated roster on days the viewer skipped. The Archive's inline standings panel retires in favour of linking to the page, so a past board has exactly one home.

### Problem Frame

A past day's standings exist but are awkward to reach. They are disclosed from an Archive row, one row at a time, and only on rows the viewer played — so reading three consecutive days means collapsing back to the list twice. There is no way to move from one day's board to the next.

The surface that looks like it should hold this does not have a date at all. `apps/web/src/leaderboard/LeaderboardView.tsx:151` fetches the current puzzle and nothing else; the route param beside it is reserved for invite tokens. Past boards live entirely in `apps/web/src/archive/ArchiveStandings.tsx`, a second shell around the same row renderer, with its own loading, error, empty and "nobody ranked" states that the Leaderboard page does not have. Two shells around one board is the shape this codebase has already paid for once — `services/api/src/score/boardResult.ts` exists because a display rule written twice drifted.

The server side is already open. `GET /leaderboard` carries no current-puzzle window; the only gate is whether the requester holds a result for the date asked about, and a gated response withholds `late` along with the board fields, so it reveals nothing about who played. Nothing needs to change there for a client to reach further.

### Key Decisions

- **Step one calendar day, and show a gated board on days the viewer skipped.** (session-settled: user-directed — chosen over skipping forward to the next day the viewer played, and over stopping at the first gap: calendar stepping needs no played-dates lookup on the client, and the server already returns a safe, empty board for a date the viewer has not played.)
- **One surface for a past board.** The Archive links out to the Leaderboard page rather than expanding a panel. (session-settled: user-directed — chosen over keeping both surfaces: two shells around one row renderer is the configuration that drifts, and only one of them can carry navigation.)
- **The reachable range is the Archive's range.** (session-settled: user-directed — chosen over an unbounded walk back to the first official puzzle, and over stopping at the viewer's earliest played date: it makes "every reachable date has an Archive row" true by construction rather than by two lists happening to agree.)
- **Beta dates stay unreachable, and need no special case.** Every Open Beta date precedes the first official puzzle, which is the range floor, so the floor excludes them. This is required rather than incidental: a late result ranks on a beta date, so a beta date's standings cannot be frozen, and no surface may offer a board for one.
- **The gated notice points at the day it is about.** On a past date it links to that date's puzzle, not the current one. Playing it records a late result that will never rank — and unlocks the standings, which is the loop. (session-settled: user-approved.)
- **A past board sheds the current-puzzle page's furniture.** No unfriend control and no invite link. Removing a friend belongs to exactly one surface, and an invite link is about starting out, which a finished day is not. (session-settled: user-approved.)

```mermaid
flowchart TB
  A[Date in the route] --> B{Inside the Archive range?}
  B -->|no| C[Fall back to the current puzzle]
  B -->|yes| D{Viewer holds a result for this date?}
  D -->|yes| E[Frozen standings for the date]
  D -->|no| F[Gated roster, plus play-this-day notice]
  E --> G[Controls]
  F --> G
  G --> H[Previous absent at the range start]
  G --> I[Next absent on the current puzzle]
```

### Requirements

**Navigation**

- R1. The Leaderboard page renders the board for a date carried in its route, and the current puzzle when the route carries none.
- R2. Previous Day moves to the calendar day immediately before the displayed date; Next Day moves to the day immediately after.
- R3. Next Day is absent, not disabled, when the displayed date is the current puzzle.
- R4. Previous Day is absent when the displayed date is the start of the reachable range defined in R5.
- R5. The reachable range is the Archive's range: the earlier of the viewer's earliest played date and thirty days back, floored at the first official puzzle date. **[Thirty-day clause superseded 2026-11-21 by `docs/plans/2026-11-17-001-feat-month-paged-archive-plan.md`, which removed the Archive's thirty-day window: the Archive's range is now every date from the first official puzzle to the day before the current puzzle, plus this viewer's own played Open Beta dates. The requirement still stands as written — the reachable range is the Archive's range — but read that range from `apps/web/src/archive/dates.ts` (`archiveDates`), not from the clause above, which is left as recorded history.]**
- R6. A route date that is malformed, in the future, or outside the reachable range falls back to the current puzzle rather than erroring.

**The board on a past date**

- R7. On a date the viewer played, the page shows that date's frozen standings, with late results listed and marked rather than shown as absent.
- R8. On a date the viewer did not play, the page shows the roster with every board field withheld and no late markers.
- R9. The gated notice on a past date links to that date's puzzle in the Archive.
- R10. No unfriend control appears on any date other than the current puzzle.
- R11. No invite link appears on any date other than the current puzzle.
- R12. On a past date whose board holds nobody but the viewer, the page says so in the past tense rather than showing the current puzzle's onboarding copy.

**The Archive's role**

- R13. An Archive row's Leaderboard control navigates to the Leaderboard page for that date instead of expanding a panel in place.
- R14. The control appears on every non-beta Archive row, including dates the viewer did not play.
- R15. No Archive row offers a Leaderboard control for an Open Beta date.
- R16. The Archive's inline standings panel is removed, and its "nobody recorded an on-time result" note moves to the Leaderboard page.

**Contract and coverage**

- R17. The usage signal that counted inline-panel opens counts Leaderboard views of a past date instead.
- R18. The leaderboard contract's stated window is corrected: a client now reaches dates the viewer has not played, and the gate rather than the window is what withholds the board.
- R19. A test pins the Leaderboard page rendering a gated past board — names present, no result, late, or unplayed markers.

### Key Flows

- F1. Reading back through your own days
  - **Trigger:** The viewer opens the Leaderboard on the current puzzle and taps Previous Day.
  - **Steps:** Each tap moves back one calendar day. Days the viewer played show frozen standings; days they skipped show the gated roster. Previous Day disappears at the start of the Archive range.
  - **Covered by:** R2, R4, R5, R7, R8

- F2. Arriving from the Archive
  - **Trigger:** The viewer taps the Leaderboard control on an Archive row.
  - **Steps:** The Leaderboard page opens on that date. Previous and Next are available from there, so the viewer continues without returning to the list.
  - **Covered by:** R1, R13, R14

- F3. Unlocking a day you skipped
  - **Trigger:** The viewer reaches a gated past board and follows its notice.
  - **Steps:** The Archive's attempt flow opens for that date. Completing it records a late result, which never ranks. Returning to that date's Leaderboard now shows the frozen standings, with the viewer listed and marked late.
  - **Outcome:** The standings become readable; the ranking is unchanged.
  - **Covered by:** R7, R8, R9

### Acceptance Examples

- AE1. **Covers R3.** Given the displayed date is the current puzzle, when the page renders, then no Next Day control is present in the DOM.
- AE2. **Covers R4, R5.** Given a viewer whose earliest played date is within the last thirty days, when the displayed date is the first official puzzle date, then no Previous Day control is present. **[Superseded 2026-11-21 — see R5's note. The thirty-day qualifier no longer selects anything: the first official puzzle date is the start of the range for every viewer, whatever they have played and whenever they joined. The example's outcome is unchanged.]**
- AE3. **Covers R3, R4.** Given a viewer who has played only the current puzzle and joined today, when the page renders, then neither control is present and no navigation region appears.
- AE4. **Covers R6.** Given a route date of `2099-01-01`, when the page loads, then it shows the current puzzle's board.
- AE5. **Covers R8.** Given a past date the viewer did not play, when the board renders, then friend names are present and no result, late, or "Not played yet" marker is rendered for anyone.
- AE6. **Covers R7.** Given a past date the viewer played and a friend who recorded that date late, when the board renders, then that friend is listed and marked late, and is not shown as not having played.
- AE7. **Covers R9.** Given a gated past board, when the notice renders, then its link targets that date's puzzle and not the current puzzle.
- AE8. **Covers R14, R15.** Given an Archive list spanning the Open Beta boundary, when it renders, then every non-beta row carries a Leaderboard control regardless of whether the viewer played it, and no beta row carries one.

### Success Criteria

- The displayed date is legible in every board state without scrolling. A gated board is otherwise indistinguishable from any other gated board, so the date is the only thing telling a reader which day they are on.
- The set of dates reachable by Previous and Next is exactly the set of non-beta Archive rows, in both directions.
- Reading three consecutive past days takes two taps and no return to a list.

### Scope Boundaries

- Swipe gestures, keyboard shortcuts, and a date picker. Two controls first.
- Skipping forward or back to the next date the viewer played. Rejected in favour of calendar stepping; revisiting it would need a played-dates source the client does not have.
- Previous and Next on the Archive's own day view at `#/archive/<date>`, which is the attempt flow rather than a board.
- Any change to how results are recorded, ranked, or gated. The server side is unchanged.
- Making a beta date's standings reachable by any route.

### Dependencies and Assumptions

- No API change. `GET /leaderboard` accepts any valid date and applies no current-puzzle window; the gate is per-date and already correct for dates the viewer has not played.
- A gated response reveals nothing about participation. The route returns before the display rule is consulted, so `late` is reported false throughout and no result row is read.
- The server-side widening is already pinned by `services/api/test/leaderboard.test.ts:300`, which covers a past date requested by a viewer holding no result for it. The uncovered case is the client, which cannot render a past date today.
- The reachable range depends on the viewer's played dates, which today are only obtainable from the full results listing.

### Outstanding Questions

**Deferred to Planning**

- How the Leaderboard page learns the Archive range, and what the navigation region shows before that lands. The range depends on the viewer's earliest played date, so the controls cannot be drawn from the route alone.
- What replaces the inline-panel open counter, given a page view and a panel expansion are not the same event.

### Sources

- `mockups/leaderboard-day-nav/` — six interactive layout variants rendered against the app's own stylesheets, with captures of the current-puzzle, archive-floor, and gated states. `README.md` there records what is real, what is proposed, and three findings from building them.
- `apps/web/src/leaderboard/LeaderboardView.tsx` — the page as it stands, with the current-puzzle fetch and the invite-token route param.
- `apps/web/src/archive/ArchiveStandings.tsx` — the panel being retired, and the source of the "nobody ranked" note and the no-unfriend rule.
- `apps/web/src/archive/ArchiveView.tsx` — the disclosure predicate that gates the control on the viewer having played, and the day-mode route.
- `apps/web/src/archive/dates.ts` — the range arithmetic this plan adopts.
- `services/api/src/friends/routes.ts` — the leaderboard route, its per-date gate, and the comment recording that the current-puzzle window was already removed.
- `packages/api-contract/src/leaderboard.ts` — the window and gate wording that R18 corrects.
- `docs/solutions/best-practices/removing-a-restriction-revives-the-branches-it-hid.md` — the failure shape this change is an instance of: making unplayed dates reachable removes a term that has been suppressing branches elsewhere.
