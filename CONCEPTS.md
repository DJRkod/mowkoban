# Concepts

Shared domain vocabulary for this project — entities, named processes, and status concepts with project-specific meaning. Seeded with core domain vocabulary, then accretes as ce-compound and ce-compound-refresh process learnings; direct edits are fine. Glossary only, not a spec or catch-all.

## Daily Attempt

### Attempt
The one scored run a player gets per puzzle date: timed, no undo, no restart. The clock starts when the player presses Start (board reveal), never earlier; every move persists locally so a closed browser resumes mid-run. Completing the lawn submits the run to the server referee, which replays the moves before recording a result.

### Ready Screen
The pre-attempt gate for an unplayed date. The board is deliberately hidden here — no previewing the lawn before the clock — and reading the how-to-play instructions never starts the timer. Idle work that must not be charged to the clock (such as warming board art) belongs in this phase.

### Optimal
The known-minimal move count for a level, guaranteed by construction at generation time — never estimated. A player's score is their move count relative to it.
*Avoid:* par

The optimal count is hidden until a recorded result exists for that identity and date: no pre-result payload or UI may reveal it. Once a date has rolled past the player's local midnight and they hold a result, the optimal route itself (not just the count) may be revealed on the completed board.

### Replay
Unscored practice on a date's board after the scored outcome is settled. Undo and restart are allowed, nothing persists, nothing submits, and the board carries no annotations of any kind — route hints stay out even when the archived optimal route is available elsewhere.

### Recap
The finished-day view for a date that already has a recorded result: the completed lawn stays on screen with the score as an overlay. Revisiting a recap never resurrects an attempt — a recorded result permanently settles that date for that identity.

## Presentation

### Theme
A complete, named visual identity for the game: all 16 board sprite slots (tiles, fences, Mowrio) plus UI tint tokens in both light and dark variants. A theme is all-or-nothing — partial sprite sets are not registrable. Theme art is never AI-generated. "PH" (placeholder) is the original theme; the color-inverted PH used to test switching in dev is a test theme, excluded from production builds.

## Flagged ambiguities

- "par" and "optimal" had both been used for the known-minimal move count — the settled term is **Optimal**; "par" is retired from all user-facing surfaces.
