# Concepts

Shared domain vocabulary for this project — entities, named processes, and status concepts with project-specific meaning. Seeded with core domain vocabulary, then accretes as ce-compound and ce-compound-refresh process learnings; direct edits are fine. Glossary only, not a spec or catch-all.

## Daily Attempt

### Release
The single instant a puzzle date becomes current: midnight US Central, the same moment for every player on Earth. 05:00 UTC while Central observes daylight time and 06:00 UTC while it observes standard time, so twice a year a puzzle day is 23 or 25 hours long rather than 24. A date stays current until the next date's release; that same instant is when its Optimal route is revealed and when it enters the Archive.

Deliberately *not* the player's local midnight. Outside Central the puzzle arrives at a local time the reader cannot guess, which is why the how-to-play instructions state it in the reader's own timezone and the Ready screen counts down to it. West of Central a date arrives during the previous local evening; the puzzle is still labeled by its own date everywhere.
*Avoid:* rollover (as a user-facing term), drop

### Attempt
The one scored run a player gets per puzzle date: timed, no undo, no restart. The clock starts when the player presses Start (board reveal), never earlier; every move persists locally so a closed browser resumes mid-run. Completing the lawn submits the run to the server referee, which replays the moves before recording a result.

### Closing window
The tail of a puzzle date's live window, during which a player with an Attempt still in progress is warned on screen that the date is about to stop being current. It is the only warning a player mid-run gets that the deadline is approaching.

The window exists because the boundary is unforgiving by design: finishing after the Release records the run as late, and there is no grace on either side (see Official result). It appears only for an Attempt on the date that is currently live — an archive run is already recording late and has nothing to race. Because it mounts partway through a run, it is the one element that can join a playing surface after that surface's layout has settled.

### Ready Screen
The pre-attempt gate for an unplayed date. The board is deliberately hidden here — no previewing the lawn before the clock — and reading the how-to-play instructions never starts the timer. Idle work that must not be charged to the clock (such as warming board art) belongs in this phase.

### Optimal
The known-minimal move count for a level — never estimated. A player's score is their move count relative to it.

Known by one of two routes, and the difference matters. A generated level is built from its own route, so its optimum is the floor `grass + 2 × tallGrass` and is guaranteed by construction. A hand-drawn board need not admit a route that reaches that floor, so its optimum may sit above it and is carried from an external solver that proved it; validation checks the carried number equals the length of the route shipped with the board, which is what catches a number that was never actually proven.

So the floor and the optimum are the same thing on a generated board and two different things on a drawn one. Anything treating `grass + 2 × tallGrass` as the answer rather than as a lower bound is correct only for generated levels.
*Avoid:* par

The optimal count is hidden until a recorded result exists for that identity and date: no pre-result payload or UI may reveal it. The rule is scoped to dated puzzles — an undated board such as the Tutorial's carries no result to spoil and may show its optimal freely. The optimal route itself (not just the count) may be revealed on a completed board once the date's successor has been Released and the viewing identity holds a result for it. Those are the same instant the date leaves the current-puzzle slot and enters the Archive, so an archived date with a recorded result always has its route: there is no waiting state, by construction rather than by two constants agreeing.

### Own route
The move sequence of the run that produced a player's recorded result for a date, kept so a Recap can draw it beside the Optimal route. It is recorded at the moment the server records the result and not at the moment the lawn is completed — a completed run whose submission is refused never becomes that date's result, and its route would then sit beside a score it did not produce.

It follows the account, not the browser. A signed-in player's route is stored server-side against their identity and date, and lives and dies with the result it belongs to: it transfers when an anonymous identity is claimed and goes when the account is deleted. The device that played also keeps its own copy, which is the only copy an anonymous player has and the fallback when the server holds none. Where both exist the server's wins, so signing in on a new device draws the route the player actually walked rather than nothing.

Routes played before the change are carried across by the recovery window: for a bounded run of days after launch, a signed-in player opening the Archive or the Leaderboard has that browser offer the server the routes it holds for dates the account already finished, unprompted and unannounced, and the server keeps only the ones that replay to the result it recorded. It is temporary by design — the window has a fixed end date, after which nothing scans the device and nothing is offered — so the absence hint's instruction to go and open the Archive on the other device disappears with it.

Which source answered is decided once per view and then fixed, like the lawn under it — a route must not change under a player already reading it. A route whose length disagrees with the recorded move count is treated as absent whichever source supplied it, since a line of one length beside a score of another is a contradiction, not a hint.

Absence is still reachable, and it is stated rather than hinted at with a dead control: the toggle is absent, never disabled, and a signed-in player gets one line saying where routes come from — naming the device that played only when a route could actually still be there, and saying nothing at all to an anonymous player. Routes recorded before storage began on any device are the one absence no instruction can help with, and the line says so.

Both annotations are independently switchable, and that choice is a viewing preference held per browser rather than per date.
*Avoid:* player path, my line, device-local

### Archive
The record of past puzzle dates a player can return to. A date enters the Archive at the moment its successor is Released and it stops being the current puzzle — the same instant its Optimal route is revealed — so an archived date with a recorded result always has its route.

Two things reach a player through it and they are not the same: a date they played, which carries their result and their Own route, and a date they skipped, which is gated. Playing an archived date is always a Late result and never counts.

### Replay
Unscored practice on a date's board after the scored outcome is settled. Undo and restart are allowed, nothing persists, nothing submits, and the board carries no annotations of any kind — route hints stay out even when the archived optimal route is available elsewhere.

### Tutorial
An optional, unscored practice run on a fixed board — the smallest the generator will produce — offered from the how-to-play instructions, so a newcomer can learn the rules without spending their one scored Attempt on whatever size the calendar happens to serve that day. Distinct from Replay: a Replay practises a specific puzzle date's board once that date's outcome is settled, while the Tutorial's board belongs to no date and never changes.

Undo and restart are allowed, nothing persists and nothing submits, and opening it never starts the Attempt clock. Because it is not a dated puzzle, its Optimal is shown from the outset rather than hidden.

### Recap
The finished-day view for a date that already has a recorded result, with the score as an overlay over the board. Revisiting a recap never resurrects an attempt — a recorded result permanently settles that date for that identity. It also carries the All-player average for that date once one is available.

Which board sits under the score is decided once, when the view first paints, from whether the date's Optimal route was revealed at that moment. A view opened before the reveal shows the completed lawn, mowed. A view opened after it shows the lawn as the puzzle originally set it — grass, tall grass, rocks and fences — because a uniformly mowed board is featureless, and a route drawn across it passes over nothing the player can see.

Deciding at first paint rather than tracking the reveal instant live is what keeps a recap stable: a view already on screen when its date reveals keeps the board it opened with, along with its annotations and their controls, until the next puzzle replaces it. So the tiles never change under a player who is already looking at them.

### All-player average
The mean over-optimal across everyone who finished a given puzzle **on time** — the answer to "how did everyone do on this one", the viewer's own result included when it was on time and excluded when it was late. Shown on the result and Recap screens beside the player's own score.

It is the site-wide counterpart to the Leaderboard, and the contrast is the point: a Leaderboard is friend-scoped and names people, while this is every player and names nobody. It is a mean of over-optimal deviations, not of raw move counts, so it is comparable across puzzles of different sizes.

The on-screen label names the statistic ("Average above optimal") rather than the population. That is a deliberate shortening and not a change of meaning — late finishers still contribute nothing — so this entry, not the label, is where the on-time restriction is stated.

Three rules govern when it exists at all. **On time only** — a late or archive submission is recorded and visible but contributes nothing, so the figure is final once a date stops being current. Note this is *on-time*, which is a weaker condition than an Official result: officialness also requires a post-launch date. **A minimum number of finishers** — below a fixed floor the figure is withheld entirely rather than shown as zero. That closes the two shapes where the published mean simply *is* somebody's score: with one finisher the mean is that person's score, and with two, anyone who played subtracts their own and recovers the other's. **A start boundary** — dates at or before a deploy-configured date never carry it, because a date spanning the deploy would otherwise publish a partial day as if it were the whole day. The floor and the boundary are set differently: the floor is fixed in the code, the boundary is chosen at each deploy.

The floor bounds accidental exposure, not deliberate exposure, and it closes the two shapes above and nothing more. It does not make individual scores unrecoverable — the figure moves as a date accrues finishers, and differencing it across successive reads recovers one finisher's score. It does not establish that the finishers were distinct people. And withholding is itself a disclosure: whether the figure appears at all tells any player holding a result for that date whether the floor was met. Treating the floor as an anonymity guarantee is a mistake this project has made more than once.

## Players and Access

### Identity
Who a result belongs to — either a signed-in account or an anonymous visitor — and the key every result and in-progress attempt is stored under. A live session always wins: an anonymous ID presented alongside one is ignored and writes go to the account. A visitor with neither is not an error; endpoints return their empty shape rather than failing.

Anonymous identities are server-minted, never client-chosen. An anonymous identity's history can move into an account exactly once, through a Claim.

### Claim
The one-time transfer of an anonymous Identity's recorded history into an account at sign-in. Nothing is uploaded — the server re-keys rows it already refereed, so a Claim can never introduce a result the server did not itself record.

A Claim is resumable and idempotent: it fills only dates the account has no result for, an account's existing result always wins a collision, and the anonymous ID is consumed so it can neither be claimed again nor accrue new results. Unknown, expired, and already-claimed IDs are indistinguishable in the response — a Claim reveals nothing about whether an ID ever existed.

### Retention
How long a recorded result survives. An anonymous Identity's results are kept for a fixed window from when they are recorded; an account's are kept indefinitely. A Claim removes the expiry rather than extending it — history stops being temporary the moment it belongs to someone.

A lapsed result is treated as **absent**, not as old data, and the treatment is total: it does not satisfy the recorded-result test the Optimal rule turns on, does not anchor or extend a streak, does not reach stats or history, and cannot be claimed. Expiry deletion is best-effort, so a lapsed result may still physically exist for some time afterwards — which is why "does this Identity hold a result for this date" is never answered by the record's existence alone. Every read path asks whether it is live, not whether it is there.

### Owner
An Identity holding administrator rights over the site. The grant is a single allowlist and there is no second one: whatever is restricted to administrators is restricted to exactly this set. Today it permits reading the private operational statistics — site-wide aggregates such as daily play counts and flagged-result totals, never any individual player's data. Ownership is held per signed-in account; there is no Owner among anonymous identities.

Because no email address is ever stored, an Owner cannot be named by email. The grant is a deploy-time allowlist of the opaque provider identifiers established at sign-in, and a signed-in visitor who is not on it is told their own identifier so that being added is self-service. Adding or removing an Owner takes effect only once the API is redeployed.

### Friend
A mutual, symmetric connection between two accounts, created only by an authenticated confirmation of a personal invite link — never by following a link alone. Either side can remove it, and removal is immediate and mutual. A Friend connection grants exactly one thing: appearing on each other's Leaderboard.

There is no friend directory, no friend-of-friend discovery, and no way to learn whether an invite token was ever valid — unknown, expired, and regenerated tokens are indistinguishable.

### Leaderboard
The ranked list of **one puzzle date**'s results among the viewer and their Friends, best first. It is the answer to "how did I do against the people I play with", and it replaced the earlier friends list, which showed each friend's streak instead of a ranking.

Three properties define it:

- **Friend-scoped, not global.** A Leaderboard only ever contains the viewer and their Friends. There is no site-wide ranking.
- **One date at a time, and a past date is one of them.** A Leaderboard ranks a single puzzle date and never totals across dates. A viewer sees a date's standings when they hold a result for that date, and no sooner. Past standings are **frozen** to the people who played the date while it was live — a catch-up run recorded afterwards contributes no ranking and is listed and marked late, because a ranking over a puzzle people played on different days is not a comparison. Open Beta dates are the exception and are not offered: Beta results display everywhere by design, including late ones, so a beta date is the one date whose standings could not be frozen.
- **The viewer is on it.** The player's own row is always present and marked, because the point is the comparison, not the roster. The viewer's row carries no unfriend control, and a board holding only the viewer is not a ranking of one — it is the state where there is nobody to rank against, and it presents as onboarding.

Board fields are subject to the Optimal rule: a Leaderboard shows no one's moves, time, or optimal until the viewer holds a recorded result for that date. Before then the list still renders — names, the invite link, the ability to unfriend — because those carry nothing about the day's board. Streaks are not on the Leaderboard at all; a streak is a property of a player's history, not of one day's play.

Ordering is the server's, not the client's: moves ascending, then elapsed time, then a stable internal tiebreak, with everyone who has not played last. Two clients cannot disagree about a tie. Ranks are not numbered — the order conveys the ranking, and a numeral invites "1st of 3" read as an achievement.

## Presentation

### Lawn
The square of tiles a player mows — the playfield as rendered, distinct from the frame that reserves room for it on screen. The calendar serves only square boards, and the lawn is sized to fit its frame on both axes rather than being scaled per tile, so two lawns of the same rendered size can hold very different numbers of tiles.

That is why board legibility is a question about tile size and never about lawn size. A lawn can clear a generous size floor and still render tiles too small to read, because the floor is satisfied identically by the smallest weekday board and the largest the Sunday ramp serves. Anything asserting the board is playable has to divide by the largest board that can appear, not measure the lawn.

### Arrow pad
On-screen directional keys for touch play, shown with the lawn on the surfaces where a player is making moves. Strictly additive: swiping the lawn, tapping a neighbouring tile, and the keyboard all keep working, so a player who never reaches for it is unaffected.

Each playing surface opts in explicitly — the pad does not follow from whether the board happens to be interactive — and the Recap never carries one, being a review surface rather than a playing one. On viewports too short to stack the lawn and the pad, the pad is the fixed element the layout is solved around, because the lawn can be trimmed and still be usable while a control below the fold cannot be reached at all.

### Theme
A complete, named visual identity for the game: the board's sprites (tiles, fences, the mower) plus UI tint tokens in both light and dark variants. A theme is a *lens*, not a property of a puzzle — the filter a player sees any board through, live or archived — and nothing records which theme a puzzle was played under. Switching is fast, free and reversible, and never changes playability or difficulty. Theme art is never AI-generated. "PH" (placeholder) is the original theme, and it is the bare unscoped styling every other theme layers over; the color-inverted PH used to test switching in dev is a test theme, excluded from production builds.

A theme supplies art, not CSS: its scoped rules are generated from its sprite set when it registers.

### Sprite slot
One of the named art positions a Theme fills — a tile state, a fence edge, a facing of the mower. A slot is the theme-independent identity of a piece of art; the image that fills it is per-Theme. Naming a slot is how one part of the app declares a dependency on another's art without hard-coding an image: the slot survives a Theme change, an image URL does not.

Slots come in two kinds, and the difference decides what a partial theme means. A **position-semantic** slot carries exactly one meaning — the fence hugging the left edge, the mower facing up — so there is no second drawing of it, every theme must supply all of them, and registration is refused by name when one is missing. A **variant-bearing** slot is one of several interchangeable drawings of the same tile state, and how many exist is each theme's own declaration: a theme offering three mowed drawings where another offers four is complete, not partial. What registration enforces there is honesty rather than completeness — a declared count with no art behind it is refused.

Slots are not all the same kind of thing, and the difference decides what a Theme may vary. A *position-semantic* slot has one meaning that no other slot can serve — a fence's top half, the mower facing left — so every Theme owes exactly one of each. A *variant* slot is one of several interchangeable drawings of the same tile state, picked per cell to break up large flat areas, so how many a Theme provides is a property of that Theme's art rather than a fact about the game. Nothing is canonical about the original Theme having four mowed tiles and two rocks; that is simply what it happened to be drawn with. The count is currently a single global shared by every Theme, which is why a differently-shaped art set cannot yet be registered.

## Puzzle Supply

### Bank
The durable store of generated, solver-validated levels and their calendar assignments. Levels enter the Bank in batches from the generator and never leave; assignment marks them scheduled rather than removing them. The Bank is the source of truth for both what can be served (Pools) and what will be served (the assigned calendar).

### Grass density
The fraction of a level's finished board that is grass or tall grass — that is, mowable — with rock making up the rest. Counted after the tile the player starts on becomes mowed floor, so the start square is a cost the requested fraction absorbs rather than an extra tile on top of it. The generator takes a requested density per level and the Bank generates against a fixed set of density and tall-grass recipes, so density is a property chosen per level rather than a global setting.

A requested density is a target, not a guarantee, and the miss is structural rather than sloppy. A small board's granularity is coarse — one tile is a large fraction of it — so many requested fractions have no exact representation. Splicing a loop changes the mowable count two tiles at a time, so the counts a board can actually reach near a given request are spaced apart rather than adjacent, and roughly half the counts in that neighborhood never occur at all. Levels centre on the nearest reachable count, and correctness is judged as an unbiased spread across many levels rather than an exact hit on any one.

Density is not the same thing as difficulty, but the two are correlated: a grassier board has fewer rocks, so more tiles are reachable, more steps offer a real choice, and more edges are available to be fenced.

### Pool
A board size's reservoir of banked levels not yet assigned to a date — one Pool per square size, 6x6 through 16x16. Monday through Saturday each draw from one fixed size's Pool (6x6 smallest, growing one size per day to 11x11); Sundays draw from the 12x12–16x16 Pools by which Sunday of the month the date is (the Sunday ramp). A drained Pool means no fresh levels of that size remain. Levels leave a Pool only by being assigned to a calendar date whose size rule matches.
*Avoid:* reservoir, bucket (as user-facing terms)

### Sunday ramp
The monthly difficulty arc for Sundays: the nth Sunday of a calendar month serves an (11+n)x(11+n) board — 12x12 on first Sundays up to 16x16 on fifth Sundays — while weekdays keep the fixed weekly sizes. August 2026 transitioned mid-month (the 23rd served 12x12 and the 30th 13x13, below their formal ordinals); the formal pattern applies from September 2026. Deliberately unannounced anywhere player-facing.

### Authored board
A board drawn by hand and placed on a chosen calendar date, instead of one the generator produced. It is a deliberate picture — the shape is the point — and it plays and scores exactly like any other day, with no on-screen marking.

The board, the route that solves it, and that route's proven length are all supplied together, because nothing in the project can solve a board. Replaying a route proves it works; it cannot prove no shorter route exists, which is a search.

What can be drawn is any legal, completable shape. A silhouette whose best route retraces steps — a narrow neck between two lobes, tall grass on a dead end — is placeable, and those retraced steps are simply part of that board's Optimal. That was not always so: placement once required a route with no wasted step, which silently restricted the drawable shapes to those satisfying a mathematical property the artist could not see while drawing.

A board stays changeable until shortly before its date could first be served, and is fixed after that.

### Provenance
How a day got the board it carries: placed by the calendar from a Pool, or hand-authored. Maintenance commands act only on days they placed, judged by provenance rather than by whether the board looks wrong — so an unrecognised provenance is an error rather than something to treat as ordinary.

### Recalibration
The weekly refit of the difficulty model against recorded results, which then re-sorts future unpublished days within each size bucket so harder boards fall later. An Authored board contributes nothing to the fit and is never re-sorted. It is a named process in the system whether or not it is currently scheduled.

### Horizon
The rolling window of upcoming dates whose puzzle files are published to the CDN ahead of time. The nightly publish job tops the Horizon up and verifies it; a gap in the Horizon is a failure, not a backlog. Publishing ahead is safe because the edge date-gate keeps a date's file unfetchable until its Release instant.

A date that enters the Horizon is frozen: its published file is immutable, so the puzzle it serves can never change afterward. The freeze begins when the file is uploaded, not when the date is marked published — a publish interrupted between those two steps leaves a date effectively frozen without carrying the mark. Anything that rewrites future dates therefore treats the whole window as untouchable rather than trusting the mark.

Keeping rewrites out has a second consequence that is easy to miss: it left the publishing job as the only thing writing to dates inside the window. So the obligation runs both ways. A process that deliberately writes inside the Horizon inherits the job of checking what is already writing there, because every writer that predates it was built expecting to be alone.

### Reassignment
Rewriting the levels already assigned to future dates so they match a changed size rule — distinct from assignment, which only fills empty dates and never overwrites one. A Reassignment swaps a date's level for one drawn from the correct size's Pool and returns the displaced level to its own Pool as spare. Its sibling is Refresh, which rewrites dates for a different reason; both are Calendar rewrites and share the same safety rules.

A Reassignment never touches a frozen date (see Horizon) and is safe to interrupt and rerun: each date changes all at once or not at all, and dates already matching the rule are left untouched. A level released by one Reassignment is ordinary spare inventory again, eligible for any future date its size serves.

### Refresh
Rewriting the levels already assigned to future dates so they come from the current generator, after a generator change alters what a level looks like. The sibling of Reassignment: same rewrite, different trigger. Reassignment asks whether a date has the right *size*; Refresh asks whether it was built by the right *generator*, and draws the replacement from the date's existing Pool rather than a different one, so sizes are preserved.

Every banked level records which generator built it, and a level from a superseded generator is not assignable — Pools will not hand it to a fresh date, and it is not counted as spare inventory. That single rule is what lets a Refresh return displaced levels to their Pool as ordinary spare, the way a Reassignment does, without them being handed straight back out.

A Refresh consumes one fresh level per date it rewrites, and after a generator change that is most of the assigned calendar at once — so the top-up beforehand has to cover the whole calendar's worth of demand *plus* enough left over to keep Pools stocked afterward. Size it to demand alone and the Refresh succeeds into an empty Bank, which reads as a supply failure rather than a completed job.

### Calendar rewrite
The shared operation behind Reassignment and Refresh: walking the assigned future dates in order and swapping the level on each date that fails some test, all-or-nothing per date. The test differs by rewrite; every safety rule is common to both. Frozen dates (see Horizon) are never touched, a level never lands on two dates, a rerun over a finished stretch does nothing, and each rewrite can be run read-only first to report exactly what it would change.

The read-only pass is the operator's gate before a live run and is expected to be reviewed rather than skipped: its counts and the real run's counts are meant to match exactly, so a discrepancy is the signal that something moved underneath.

## Launch

### Official result
A result that counts: recorded on time for a puzzle date on or after launch (2026-08-17). On time means the submission arrived while the date was the current puzzle, with no grace on either side. The rule is identical for anonymous and signed-in identities. Only official results anchor or extend streaks and feed stats aggregates and history. Late results and Beta results are recorded and visible but never official.

The absence of a grace is deliberate rather than an omission. A date's Optimal route becomes public at the same instant it stops being current, so any slack on this side would be an official path to a published answer.

### Late result
A result recorded for a puzzle date after that date stopped being the current puzzle — in practice, a catch-up run played from the Archive. It stores and displays like any other result and is permanently excluded from streaks, stats, and history: the same never-counts treatment as a Beta result.

Lateness is a fact about *when* a result was recorded, not about whether it is shown, and the two must not be collapsed. A late result contributes no ranking to a past date's standings and is listed and marked instead, which is precisely what makes those standings frozen (see Leaderboard). The distinction that matters on every surface: a late result is not an absent one, and anything that cannot tell them apart will tell a player that someone did not play when they did.

### Open Beta
The pre-launch public period (2026-08-15 and 16): the site is fully live at mowkoban.com with every feature on, but results on those puzzle dates are Beta results. The boundary is the puzzle date — dates before 2026-08-17 are beta — and it flips to full launch automatically; nothing is deployed or toggled on launch day.

### Beta result
A result recorded for a puzzle date before 2026-08-17. It submits and stores through the normal pipeline, flagged server-side at record time, and is permanently excluded from streaks, stats, and history — the same never-counts treatment as a late result, surviving account claiming. There is no path by which a pre-launch puzzle date produces an official result.

## Verification

### Vacuous guard
A test that passes whether or not the thing it claims to protect still works. The usual cause is a fixture that cannot express the failure — a second case identical to the first, a boundary sampled hours from where two implementations differ — so the assertion is true for a reason unrelated to the property.

The test for one is a Mutation check. A guard nobody has tried to break is assumed vacuous until shown otherwise; discovering one is normal rather than embarrassing, and the discovery is worth recording next to the guard.

### Mutation check
Breaking the mechanism a guard protects, confirming the guard goes red, then restoring it. Run once, at the granularity a real regression occurs at — one field, one argument, one term — because deleting a whole construct proves the construct matters, which is rarely what was in doubt.

A red result proves exactly one thing went red for one reason: one site, one fixture, one term, in that working tree. It says nothing about sibling call sites, and it is only trustworthy in a tree nobody else is writing to.

### Vacuity guard
An assertion that a test reached the state it means to test — that the fixture is non-empty, that the wedge fired, that the path was taken. Distinct from a Vacuous guard despite the names: a vacuity guard is the remedy, added *inside* a test so the test cannot pass over nothing.

## Design artifacts

### Bench
A production-mode build of the app served under its own path, backed by fake data, for looking at real renders before a change ships. It is not a preview of the live site: it has its own bucket, its own content-security policy, its own end-to-end harness, and it never reaches the live backend.

Reachable only to an Owner, and the gate protects the page rather than the files — so nothing secret may be built into it. That is why an Authored board's grid and route must never reach a bench artifact.

### True to render
The standard a mockup must meet before it can inform a decision: it is produced by the real thing rather than approximated. The option is rendered by shipping code — injected into the running app, driven through the real third-party widget, or built directly on the product's own stylesheets — so the fonts, tokens, cascade and layout are the product's and not a guess at them.

The standard is about provenance, not polish. A carefully drawn picture that looks exactly right is not true to render; a rough arrangement of real components is. It earns its keep because the cascade routinely breaks options that look fine drawn, and because a mockup sharing no code with the product cannot disagree with it — which is the only way a mockup catches anything.

## Flagged ambiguities

- "par" and "optimal" had both been used for the known-minimal move count — the settled term is **Optimal**; "par" is retired from all user-facing surfaces.
- The player avatar is **the mower** in all product copy: unnamed and ungendered. "Mowrio" survives only as an internal identifier (sprite slot names, CSS classes, art filenames) and is not a term to use in anything a player reads.
- The surface is **the Leaderboard** in all product copy; the earlier name "Friends" is retired from anything a player reads. "Friend" survives as a product term for the *connection* (adding a friend, removing a friend) — it is only the destination that was renamed. `friends` survives as an internal identifier: the `#/friends` route alias, the `/friends/*` API paths, the `friends__*` CSS classes, and the `friend-item` test ids. The route alias is permanent by design — invite links live in other people's message histories indefinitely — so this is not a rename left half-finished.
- "Everyone" in the All-player average means **everyone who finished on time**, and the copy must say so. Two earlier labels were wrong in different ways: one used unqualified "today" (banned below, and false on an archive Recap), the other said "everyone who played" — which reads as all players, when late finishers play and are excluded. The population is the claim; a label that overstates it is a defect, not a wording preference.
- "Today" is ambiguous now that puzzles Release on a fixed schedule and must not be used unqualified in code or docs. **Current puzzle** is the date everyone is playing; **local calendar date** is the viewer's own date. They differ every evening west of Central. The two client helpers are named for which question they answer, and a handful of ambient surfaces (the Open Beta badge, the account claim note) genuinely want the local date.
