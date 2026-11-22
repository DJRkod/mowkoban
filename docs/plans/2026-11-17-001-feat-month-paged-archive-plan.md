---
title: The Archive, a Month at a Time - Plan
type: feat
date: 2026-11-17
topic: month-paged-archive
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# The Archive, a Month at a Time - Plan

## Goal Capsule

- **Objective.** Let every player reach every past board. The archive stops cutting off at thirty days, reaches back to the first official puzzle, and shows one calendar month at a time.
- **Product authority.** This plan owns how far back the archive reaches and how a player moves through it. How much history the app loads is unchanged and is not active scope. The Leaderboard's day navigation does not exist yet; this plan does not build it.
- **Authority hierarchy.** The Product Contract below governs behaviour. `AGENTS.md` governs conventions and gates. Where this plan and the repo disagree about a convention, the repo wins and the plan is wrong.
- **Open blockers.** None.
- **Execution profile.** Five units in one package, `apps/web`, dependency-ordered. U1 and U2 are the units others wait on. There is no U3 — the month state it existed to carry now lives in the route, and the ID is left as a gap rather than renumbering. U1 removes a restriction, so it carries the enumeration obligation from `docs/solutions/best-practices/removing-a-restriction-revives-the-branches-it-hid.md` and its test must be red before the change.
- **Stop conditions.** Stop and ask if removing the window turns a test red that this plan does not predict, if the route-reveal invariant (`every listed date has a revealed route`) stops holding, or if stepping the month in the route turns out to remount `ArchiveList` (see KTD1 — the plan assumes it does not, and a test pins it).
- **Tail ownership.** The four gates in the Verification Contract are the bar, run verbatim. `ce-work` owns branch, commits, and PR.

**Product Contract preservation.** Two changes, both user-confirmed during review:

1. The Leaderboard bullet in Scope Boundaries originally asserted that removing the window widens a live Previous/Next Day walk. That navigation is not built (`apps/web/src/leaderboard/LeaderboardView.tsx` fetches only `currentPuzzleDate()`; the day-navigation plan is still `requirements-only`). It now states the real consequence: that plan's R5 text goes stale.
2. Months are now addressable. The earlier decision was that a month has no address and a reload returns to the newest; review established that this choice was buying an implementation unit rather than saving one, and the user reversed it. R5's end-of-range wording also moved from "unavailable" to "absent, not disabled" to match the repo's settled convention.

---

## Product Contract

### Summary

The archive's thirty-day default window goes away, so the listed range runs from the first official puzzle to the day before the current puzzle for everyone. The list is shown a month at a time, with controls stepping to the next-older and next-newer month. Rows are untouched: a played official day still expands its Leaderboard standings in place.

### Problem Frame

The window protects nothing and truncates one group. The archive's range start is already the *earlier* of thirty days back and the player's own earliest played date, so a player who has been here since launch scrolls their whole history today. The window only decides what a newcomer can reach.

That has a dated consequence. A player who arrives after late November cannot reach 31 October at all, so they cannot earn the Halloween theme by playing it late — a path the unlock rule deliberately allows, since it never reads the `late` flag — and must wait for the 2027 board.

The cost of removing the window is the scroll. At 92 boards the full list is already 8.5 screens; it reaches roughly 41 screens in a year and 107 in three.

### Key Decisions

**One month per page.** (session-settled: user-directed — chosen over a month index, a calendar grid, and a sticky-header list, after clicking through all four as working renders in `mockups/archive-paging/`.) The sticky-header list labels the scroll without shortening it and is the one shape whose cost grows without bound. The month index keeps its top level to one screen forever but costs a level of navigation. One month per page is the most conventional of the four and the least to get wrong.

**Reach every old board, not only Halloween.** (session-settled: user-directed — chosen over a narrow fix aimed at the theme unlock: the window truncates newcomers generally, and the Halloween case is the symptom rather than the problem.)

**Page the view, not the fetch.** (session-settled: user-directed — chosen over loading only the month in view, with a trigger recorded for revisiting.) Route recovery consumes the archive's whole-history call directly, so narrowing that call would silently shrink what the recovery window can repair.

**Ship it as one release.** (session-settled: user-directed — chosen over shipping the unbounding alone first and letting the pager follow.) U1 on its own would satisfy the whole reach goal, and the interim long list would be no worse than what day-one players already see. One release was preferred over two rounds of gates for a single operator.

**A calendar cannot host the day level.** The Leaderboard control is a sibling of the row link, and its panel expands in place. A day cell offers neither slot, so a calendar would have to navigate away to show standings that a row shows without leaving the page. This is why the grid lost rather than why the list won.

### Requirements

**Reach**

- R1. The archive lists every date from the first official puzzle through the day before the current puzzle, for every player, whatever they have played and whenever they joined.
- R2. A player's own played Open Beta dates stay listed, as they are today.
- R3. The current puzzle never appears in the archive.

**Navigation**

- R4. The archive shows one calendar month at a time.
- R5. A control steps to the next-older month and another to the next-newer. At each end of the range its control is **absent, not disabled**, matching the convention set for day navigation.
- R6. The archive opens on the newest month — the one holding the day before the current puzzle.
- R7. Opening a day and returning lands back on that day's month.
- R8. The oldest reachable month is the month of the oldest date that player can reach, which for a player with Open Beta results may precede August 2026. The next-older control may therefore skip a calendar month entirely when a player has a gap in their history.
- R9. Each month page names its month and says how many of its listed dates the player has played.

**Rows**

- R10. A row keeps today's appearance and behaviour, including the Leaderboard disclosure on played official dates, which continues to expand standings in place without navigation.
- R11. The app loads the player's history in one request when the archive opens, as it does today.

**Reaching a month** *(added during planning; IDs continue from the Product Contract rather than renumbering it)*

- R12. A month is addressable. Its page survives a reload and can be linked.
- R13. Stepping to a month announces it without taking focus from the control being used, so stepping repeatedly stays cheap.
- R14. When the control a player just used is removed because they reached the end of the range, focus moves to the month heading rather than being lost.

### Key Flows

1. **Opening the archive.** The player's history loads in one request. The newest month renders, naming itself and its played count.
2. **Stepping back.** The player steps to the next-older month. The page replaces its rows and the month is announced; no further request is made. At the oldest month the next-older control is not present, and focus moves to the month heading.
3. **Opening a day and returning.** The player opens a date, plays or reviews it, and returns to the month that date belongs to rather than to the newest month.
4. **Reading standings.** On a played official date, the player expands the Leaderboard control and the standings open inside the row, on the month page.

### Acceptance Examples

- AE1. A player who first signed in today opens the archive, steps back month by month, and reaches 2026-08-17. Today the same player sees only the last thirty days.
- AE2. On the oldest month, the next-older control is absent from the DOM.
- AE3. On the newest month, the next-newer control is absent from the DOM.
- AE4. A player with Open Beta results steps back past August 2026 and finds their own beta dates on the months they fall in. Pre-launch dates they never played are absent.
- AE5. A signed-in player expands the Leaderboard control on a played official date from a month page. The standings appear in the row, and the month page is still showing.
- AE6. A player opens 2026-10-31 from the October 2026 page in December, plays it, and the Halloween theme becomes available immediately.
- AE7. A month page shows every listed date in that month, including dates the player has not played, each offering its Play affordance.
- AE8. A player reloads while on a stepped-back month and stays on that month.
- AE9. A player steps onto the oldest month using the next-older control. That control is now gone, and focus is on the month heading rather than on `<body>`.

**Traceability note.** AE6 is held by behaviour this plan does not change: the seasonal unlock is granted locally when a run is recorded, not read from any list (see Dependencies). No unit implements it; the global Definition of Done guards it. R11 is likewise unchanged behaviour, but U4 carries a test for it because month paging is the thing that could plausibly break it.

### Scope Boundaries

- **Per-month loading is deferred.** Revisit when the history request becomes slow enough to notice on a cold mobile connection, or when the archive's first paint visibly waits on it. Neither is true at 92 rows.
- **No calendar grid.** Ruled out at the day level by the standings constraint above, and separately, its day cells miss the 44px tap target on every phone viewport in the suite narrower than 412px.
- **No month index.** Considered and chosen against.
- **No UI affordance for sharing a month.** Months are addressable (R10) because the route is where the state lives, not because sharing is a feature. Nothing in the interface offers to copy or send a month link.
- **Leaderboard day navigation is not built and is not built here.** `LeaderboardView` fetches only the current puzzle date. Removing the window changes no live Leaderboard behaviour. It does make one sentence stale: that plan's R5 defines its reachable range as "the earlier of the viewer's earliest played date and thirty days back". U6 annotates it; rewriting that plan is separate work.

### Dependencies / Assumptions

- Puzzle files exist for every date back to the floor. The edge date-gate bounds only the future edge and no S3 lifecycle rule covers the puzzles bucket, but **this cannot be confirmed from the repo** — puzzle objects are not committed. If a backfill gap exists, newly-reachable unplayed rows would 404 when opened. Worth one spot-check against the bucket before release.
- The client receives the whole result list with no cursor. The server pages DynamoDB internally at 100 rows a page and concatenates before responding, so R12 describes the client's view rather than a single query.
- The seasonal theme unlock does **not** read the archive's fetch. `app.tsx` calls `confirmEarnedFromServer` at boot with its own `fetchResults`, deliberately independent of the Archive. AE6 holds for a different reason: `AttemptFlow` calls `noteFinishedDates` locally the moment a run is recorded, so a late finish grants the season immediately without any list read.

---

## Planning Contract

### Key Technical Decisions

**KTD1. The current month lives in the route, not in a signal.** `ArchiveView` holds a `<Show>` keyed on the route param: `ArchiveList` at `#/archive`, `ArchiveDay` at `#/archive/<date>`. The branches are exclusive, so opening a day unmounts `ArchiveList` and the Back link remounts it fresh — resetting every signal it owns.

```mermaid
flowchart TD
    V["<b>ArchiveView</b><br/>mounted on both routes"]
    S{"route param passes<br/>ISO_DATE and is past?"}
    L["<b>ArchiveList</b> · #/archive · #/archive/2026-10<br/>owns loading, results, signedIn<br/>onMount → load() → /results"]
    D["<b>ArchiveDay</b> · #/archive/2026-10-15"]
    V --> S
    S -- no --> L
    S -- yes --> D
    D -. "Back link remounts ArchiveList,<br/>resetting every signal it owns" .-> L
```

A month key fails `ISO_DATE`, so `selected()` stays undefined and the list branch keeps rendering — the month is readable from the route *without* switching branches, and survives the dotted remount by construction. That is the whole reason this beats a lifted signal: a held month would have to be re-derived after the Back link, and during the refetch `results()` is empty, so a pre-floor beta month would not yet be in the derived list and any validity clamp would bounce the player — exactly the AE4 case.

An unparseable or out-of-range month param falls back to the newest month, mirroring how `selected()` already discards a malformed date. The day view's Back link carries the month its date belongs to.

**This plan assumes stepping the month does not remount `ArchiveList`**, because `selected()` stays undefined across month changes and the `<Show>` fallback is not re-created. That follows from the code but is not proven; U4 pins it with a test asserting `/results` is fetched once across several steps.

**KTD2. Month keys come from the puzzle-date string, never a `Date`.** A month key is `iso.slice(0, 7)`, safe because `ISO_DATE` already guarantees the shape. Parsing `YYYY-MM-DD` into a `Date` and reading `getMonth()` returns the previous month for any viewer west of UTC, which would put boundary dates on the wrong page. Where a human-readable label is needed, follow `apps/web/src/legal/PrivacyView.tsx:51-53` and pass `timeZone: 'UTC'` explicitly.

**KTD3. Month grouping is pure, and lives beside `archiveDates`.** No month helper exists anywhere in `apps/web` or `packages/`. The new helpers belong in `apps/web/src/archive/dates.ts`, which already owns the date-range arithmetic and is already unit-tested directly. Keeping them out of the component is what lets the month partition be tested without rendering.

**KTD4. End-of-range controls are absent, not disabled.** R5 originally said "unavailable". The repo settled this for day navigation (`docs/plans/2026-09-07-001-feat-leaderboard-day-navigation-plan.md:64`, "absent, not disabled"), and `docs/solutions/design-patterns/a-mockup-that-cannot-be-wrong-cannot-catch-anything.md` records a mockup variant being rejected for greying a control the requirement said must be gone. The month-pager mockups in `mockups/archive-paging/` use `disabled` and are wrong on this point; U6 corrects them.

Absence has a cost a disabled control does not: removing the element the player just activated drops focus to `<body>`. KTD5 is the containment.

**KTD5. Stepping announces without stealing focus; the end of the range is the exception.** The month label is a polite live region, so every step is announced to assistive technology while focus stays on the control — stepping back several months must not cost a Tab each time. When the activated control is removed because the range ended, focus moves to the month heading (given `tabindex="-1"`). The pager scrolls into view when it is off-screen, so a player who stepped from the bottom of a long month is not left looking at rows with no heading.

**KTD6. The pager renders outside the `<ul>`, and only in the ready branch.** `.archive__list` sets `overflow: hidden`, and the archive e2e specs assert the standings panel is not clipped, so a pager inside the list would break those geometry assertions. `ArchiveList` renders through a `Switch` with loading, error, and ready arms; the pager belongs to `ready` alone. Rendering it beside the skeleton would either shift the layout when results land or show a played count of zero that is not yet true.

**KTD7. The range is derived from the produced list, not from the floor constant.** A played Open Beta date can precede `OPEN_BETA_END_DATE`, so the oldest month is the month of the last element of `archiveDates(...)`, not the month of the floor. Reading the constant would drop a beta player's earliest month. A player with a gap in their history can also make the months non-contiguous, which R8 admits.

### Assumptions

- Walking the date range day by day stays cheap. Roughly 100 iterations today, about 1,100 after three years.
- `archive.test.tsx` fakes only `Date` (`vi.useFakeTimers({ toFake: ['Date'] })`), so no new timer handling is needed for the pager.
- The unit suite pins `TZ: 'America/Los_Angeles'`, so U2's west-of-UTC label scenario is meaningful as written.

### Implementation Constraints

- `pnpm typecheck` · `pnpm lint` · `pnpm test` · `pnpm --filter @mowkoban/web e2e`, run verbatim. A filtered subset is not the gate (`docs/solutions/best-practices/local-rehearsal-of-a-ci-gate-is-not-the-gate.md`).
- Only `archive-leaderboard*.spec.ts` and `arrow-pad*.spec.ts` run on the four short-viewport projects; `apps/web/e2e/archive.spec.ts` is deliberately excluded (`SHORT_VIEWPORT_SPECS` in `apps/web/playwright.shared.ts`, kept out because of the pre-existing issue #43). Pager geometry therefore goes in a new `apps/web/e2e/archive-pager.spec.ts` whose own glob joins that list — adding `archive.spec.ts` would turn the gate red for an unrelated reason. Assertions must include the 44px floor and `expectNoSidewaysScroll` from `apps/web/e2e/support/layout.ts`.
- `ArchiveList` passes the whole result list to `recoverOwnRoutes`. Month filtering happens after `setResults`, never by narrowing `fetchResults`.
- Route recovery fires once per load. Stepping a month must not re-trigger it.

### Sequencing

U1 and U2 are independent of each other and both precede U4. **U4 and U5 land together as one PR**, because U4 alone leaves six tests red and cannot meet the gates until U5's repair lands; they stay separate units so the pager and the test maintenance are separate commits, but green is only claimable at the end of the pair. U6 is cleanup and runs last.

---

## Implementation Units

### U1. Unbound the archive range

**Goal.** Remove the thirty-day window so `archiveDates` reaches the floor for every identity.

**Requirements.** R1, R2, R3.

**Dependencies.** None.

**Files.**
- `apps/web/src/archive/dates.ts`
- `apps/web/test/archive.test.tsx`

**Approach.** Delete `DEFAULT_WINDOW_DAYS` and the `today - DEFAULT_WINDOW_DAYS * DAY_MS` seed. The range start becomes the floor, or the earliest played date when that is earlier — `Math.min` over the floor and the played dates. Keep the `playedSet.has(iso)` exception in the emit loop untouched; it is what keeps played beta dates listed. Rewrite the header comment, which currently documents the window as a feature. This unit owns that comment; U6 does not touch it.

This unit removes a restriction, so before deleting it, enumerate what it was making unreachable (`docs/solutions/best-practices/removing-a-restriction-revives-the-branches-it-hid.md`). The newly-reachable class is *unplayed official dates older than thirty days for an identity that has not played them*. Those rows take the same path as an unplayed recent date — `results().get(date)` is undefined, so `disclosable()` is false and the row renders its Play affordance. Confirm that by reading, not by assuming, and record anything that turns out to differ. The beta carve-out stays contained by the floor and by `!isBetaDate(date)`, both unchanged here.

**Execution note.** Write the newly-reachable-date assertion first and watch it fail before deleting the window. A green suite after a widening change is evidence about the old scope, not the new one — and the existing floor assertions pass either way, so they prove nothing about this change.

**Patterns to follow.** `archiveDates`'s existing shape: build the start, floor it, emit descending with the played exception.

**Test scenarios.**
- Covers R1. A fresh identity with no played dates, asserting a date more than thirty days old and never played is present in `archiveDates(...)`. This must fail before the change. **Pin this case's own clock at least 31 days above the floor** — `archive.test.tsx`'s `TODAY` sits only 28 days above `2026-08-17`, so under it every date older than thirty days is below the floor and absent either way, and the assertion would be red before *and* after, proving nothing.
- Covers R1. The oldest element equals the first official puzzle date for a fresh identity.
- Covers R2. An identity whose earliest played date precedes the floor still gets that date, and still does not get unplayed pre-floor dates.
- Covers R3. The current puzzle date is absent, and the first element is the day before it.
- The list is strictly descending with no duplicate dates.

**Verification.** `archiveDates` returns the full range for an identity with no history, and the new assertion fails when the window seed is restored.

### U2. Month helpers in `dates.ts`

**Goal.** Provide pure functions to key, label, group, and step months.

**Requirements.** R4, R8, R9.

**Dependencies.** None.

**Files.**
- `apps/web/src/archive/dates.ts`
- `apps/web/test/archive.test.tsx`

**Approach.** Add a month key (`iso.slice(0, 7)`), a month label built with `timeZone: 'UTC'`, and a grouping from the descending date list to months in the same order. Index zero is the newest month; stepping is an index move over that array, so no separate neighbour helper is exported. The oldest month comes from the last element of the list, per KTD7 — do not derive it from the floor constant, and do not assume the months are contiguous.

**Patterns to follow.** `apps/web/src/legal/PrivacyView.tsx:51-53` for the UTC-pinned label idiom. `apps/web/src/archive/dates.ts`'s existing private `toUtcMs`/`toIso` helpers for the file's style.

**Test scenarios.**
- Covers R4. Grouping a known descending list yields months newest-first, each holding exactly its own dates.
- Covers R8/AE4. The oldest month of a list whose last element is a pre-floor played beta date is that date's month, not the floor's.
- Covers R8. A list with a gap (a played beta month, then nothing, then the official range) groups into non-contiguous months without inventing the empty one.
- Covers R9. The played count for a month counts only dates in that month that have a result.
- A partition invariant across boundaries: sweeping dates across several month starts and ends — including the 23-hour and 25-hour DST transition days — every date lands in exactly one month, and the months reassemble into the original list. This is one assertion about the partition, not a test per month (`docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md`).
- The month label for `2026-09` is September 2026 under the suite's pinned west-of-UTC timezone.

**Verification.** The partition test fails if the month key is computed from a parsed `Date` instead of the string.

### U4. The month pager and month view

**Goal.** Render one month at a time, read from the route, with controls that step and disappear at the ends.

**Requirements.** R4, R5, R6, R7, R9, R10, R12, R13, R14.

**Dependencies.** U1, U2. Lands with U5.

**Files.**
- `apps/web/src/archive/ArchiveView.tsx`
- `apps/web/src/archive/archive.css`
- `apps/web/test/archive.test.tsx`
- `apps/web/e2e/archive-pager.spec.ts` (new — its own glob joins `SHORT_VIEWPORT_SPECS`)
- `apps/web/playwright.shared.ts`

**Approach.** Read the current month from the route param, defaulting to the newest month when it is absent, unparseable, or outside the range. Filter the rendered rows to that month; the full `dates()` list stays the source. Stepping navigates the hash rather than setting a signal, which is what makes the month survive the Back-link remount (KTD1). The day view's Back link carries the month its date belongs to, so R7 holds by construction.

Render the pager as a sibling above the `<ul class="archive__list">`, never inside it, and only in the `ready` arm of the existing `Switch` (KTD6). Name the month and show its played count.

Each step control is a native `<button type="button">` with an `aria-label` naming its direction and target month — "Older month: September 2026" — with the glyph itself `aria-hidden`. Wrap the pager in a labelled `<nav>`. Omit a control entirely when there is no month on that side: no disabled attribute, no greyed element, nothing in the DOM (KTD4). Apply KTD5's focus and announcement rules.

Rows themselves are untouched, including the `ArchiveStandings` wrapper and `disclosable()`. Stepping a month unmounts rows, so an open standings panel closes and its fetched board is discarded; that is accepted, and a test pins it so it is a decision rather than a surprise.

**Patterns to follow.** `mockups/archive-paging/index.html` variant B for layout and class shape, with its `disabled` treatment replaced by absence and its bare glyphs given accessible names. `apps/web/src/archive/archive.css` for token use and the `archive__*` BEM prefix. `apps/web/src/layout/shell.css:256-295` for the 44px hit-area pattern.

**Test scenarios.**
- Covers R4. The rendered `[data-date]` rows are exactly the current month's dates — assert the set, not that some row exists.
- Covers R4/AE1. Stepping to the next-older month replaces the rows with that month's dates, including a date more than thirty days old. Pin this case's clock at least 31 days above the floor, for the same reason as U1's.
- Covers R5/AE2. On the oldest month, the next-older control is absent from the DOM — assert a count of zero, not a disabled state.
- Covers R5/AE3. On the newest month, the next-newer control is absent from the DOM.
- Covers R5. Each step control has an accessible name naming its direction and target month.
- Covers R6. With no month in the route, the archive renders the month holding the day before the current puzzle.
- Covers R7. Opening a date from a stepped-back month and following the Back link returns to that date's month. Drive this through hash navigation and the Back link, not a fresh `render()`.
- Covers R12/AE8. Entering `#/archive/<month>` cold renders that month; an unparseable or out-of-range month falls back to the newest without throwing.
- Covers R9. The month page shows its name and a played count matching the number of played dates in that month.
- Covers R10/AE5. The Leaderboard control on a played official row in a stepped-back month expands standings in place, and the page is still showing that month.
- Covers R13. Stepping announces the new month without moving focus off the control that was used.
- Covers R14/AE9. After stepping onto the oldest month, `document.activeElement` is the month heading and not `<body>`.
- Covers AE7. An unplayed date in the viewed month renders its Play affordance.
- Covers R11. `/results` is fetched once across several month steps — this is the test that pins KTD1's no-remount assumption.
- Covers KTD6. No step control or played count exists while the loading skeleton or the error panel is showing.
- An open standings panel closes when the month steps away.
- e2e in `archive-pager.spec.ts`, on the short-viewport projects: the step controls meet `MIN_TARGET_PX` and the page does not scroll sideways.

**Verification.** Stepping changes the rendered date set; making a step a no-op turns a named test red. A single `/results` request covers several steps.

### U5. Repair the month-displaced fixtures

**Goal.** Restore the six tests whose rows now sit a page back, without coupling them to the pager.

**Requirements.** R1, R2, R10.

**Dependencies.** U4. Lands with it.

**Files.**
- `apps/web/test/archive.test.tsx`
- `apps/web/e2e/archive-leaderboard.spec.ts`

**Approach.** Shift each test's pinned clock or fixture dates so its rows sit inside one month, leaving each test failing for its own reason. Do not add a paging step to a test about the floor, about beta dates, or about the leaderboard control.

Affected: in `archive.test.tsx`, the floor test, the played-beta test, the leaderboard-control test that uses an August played date, and the beta-tag test whose played date is `2026-08-11` — that last one dereferences the row it looks up, so under a September default page it throws a TypeError rather than failing an assertion; in `archive-leaderboard.spec.ts`, the pinned date sits in September while two of its four fixture dates are in August. Before changing any assertion, list what it was protecting and confirm that check still has a home afterwards (`docs/solutions/best-practices/deleting-a-code-path-orphans-shared-helper-coverage.md`).

**Patterns to follow.** The existing fixture constants at the top of each spec; change the constants rather than scattering literals.

**Test scenarios.**
- Covers R1. The floor assertions still hold after the shift: the oldest listed date is the first official puzzle, and no pre-floor unplayed date appears.
- Covers R2. The played-beta and beta-tag assertions still hold.
- Covers R10. The leaderboard-control assertions still hold, including that a played beta date offers no control.
- No repaired test asserts anything about month stepping.

**Verification.** Each repaired test fails if the behaviour it was originally written for regresses, and passes without touching the pager.

### U6. Bench check and stale text

**Goal.** Leave nothing describing the old behaviour, and prove the bench still paints.

**Requirements.** None directly; protects R4 and the repo's documentation accuracy.

**Dependencies.** U4.

**Files.**
- `apps/web/src/bench/fakeBackend.ts`
- `apps/web/test/bench-fake-backend.test.ts`
- `apps/web/src/archive/ArchiveView.tsx`
- `mockups/archive-paging/index.html`
- `mockups/archive-paging/README.md`
- `docs/plans/2026-09-07-001-feat-leaderboard-day-navigation-plan.md`

**Approach.** `seedArchive` seeds played days by counting back from the bench clock, so when that clock sits early in a month the seeded days land on the previous month's page and the archive scenario paints with rows missing. Adjust the seed so the scenario lands on one page.

The existing bench test cannot see this: it asserts seeded dates against the pure `archiveDates`, which has no month filter, and its injected clock sits mid-month so the straddle is unreachable. Add an assertion that every seeded date shares the month key of the day before the bench clock, exercised at a clock early in a month.

Update the `ArchiveView.tsx` header comment, which documents the window as current behaviour. Correct the mockups to show absence rather than a disabled control, and note the correction in their README so the committed evidence does not contradict KTD4. Annotate the day-navigation plan's R5 to record that its "thirty days back" clause is stale; do not rewrite that plan here.

**Test scenarios.**
- Every date `seedArchive` seeds shares the month key of the day before the bench clock, asserted at an injected clock early in a month. This fails against the current seed offsets.

**Verification.** The bench archive scenario paints its seeded rows on first open. No comment, mockup, or plan still describes a thirty-day window as current.

---

## Verification Contract

Run verbatim, all four green, no filtered subsets:

- `pnpm typecheck`
- `pnpm lint`
- `pnpm test`
- `pnpm --filter @mowkoban/web e2e`

Read the output for evidence of work, not just the exit code — a suite that silently ran zero tests exits green.

**Falsifiability sweep.** Each unit's Verification line already names the mutation that must break it. These are the cross-cutting ones not promised by any single unit; run each in the working tree and confirm it turns at least one named test red (`docs/solutions/best-practices/falsifiable-verification-guards.md`):

| Mutation | Must turn red |
|---|---|
| Restore the thirty-day window seed in `archiveDates` | U1's newly-reachable-date test |
| Compute the month key with `new Date(iso).getMonth()` instead of `iso.slice(0, 7)` | U2's partition invariant |
| Render the end-of-range control as `disabled` instead of omitting it | U4's absence tests |
| Ignore the route's month and always render the newest | U4's cold-entry and Back-link tests |
| Leave focus on the removed control at the end of the range | U4's focus test |

A mutation that turns nothing red means the guard is missing, not that the code is right.

---

## Definition of Done

**Global**

- All four gates green, run verbatim.
- Every mutation in the falsifiability sweep turns its named test red.
- No comment, mockup, README, or plan describes the thirty-day window as current behaviour.
- The whole-history fetch is unchanged: `recoverOwnRoutes` still receives every entry.
- Abandoned-attempt code is removed. A long run accumulates dead ends; the diff ships none.

**Per unit**

- U1. `archiveDates` reaches the floor for a fresh identity, and the new test was observed red before the window was deleted.
- U2. The month partition holds across month boundaries and both DST transition days, and a gapped history groups without inventing an empty month.
- U4. One month renders at a time and is read from the route; stepping replaces the date set, announces it, keeps focus, and costs no extra `/results` request; end-of-range controls are absent from the DOM and hand focus to the month heading.
- U5. Six repaired tests pass, each still failing for its own reason.
- U6. The bench archive scenario paints, its new month-key assertion fails against the old seed offsets, and the mockups show absence rather than a disabled control.

---

## Sources / Research

- `mockups/archive-paging/` — the four layouts as working renders, with measurements and the standings and tap-target findings. Its pager currently contradicts KTD4; U6 fixes it.
- `apps/web/src/archive/dates.ts` — `archiveDates()`, the window's single use site, the floor and its played-beta exception.
- `apps/web/src/archive/ArchiveView.tsx` — the exclusive `<Show>` over `ArchiveList` and `ArchiveDay`, `selected()`'s `ISO_DATE` guard that makes KTD1 work, and `disclosable()`.
- `apps/web/playwright.shared.ts` — `SHORT_VIEWPORT_SPECS`, and why `archive.spec.ts` is not in it.
- `apps/web/src/leaderboard/LeaderboardView.tsx` — fetches only the current puzzle date; day navigation is not built.
- `docs/solutions/best-practices/removing-a-restriction-revives-the-branches-it-hid.md` — written about this module. Read before U1.
- `docs/solutions/best-practices/a-trigger-on-one-route-branch-is-missing-from-the-others.md` — the `ArchiveList`/`ArchiveDay` branch trap that KTD1 routes around.
- `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md` — the shape of U2's partition test.
- `docs/solutions/best-practices/assert-the-effect-not-the-signal.md` and `.../falsifiable-verification-guards.md` — why U4 asserts the rendered date set and why the sweep exists.
- `docs/plans/2026-09-07-001-feat-leaderboard-day-navigation-plan.md:64` — "absent, not disabled", the precedent behind KTD4.
