---
title: "Removing a restriction revives every branch it was hiding"
date: 2026-09-04
category: best-practices
module: leaderboard/archive (scope widening)
problem_type: best_practice
component: development_workflow
severity: high
applies_when:
  - "Widening what a feature accepts — one date to many, one tenant to all, one status to any — where the old restriction was a literal term in a condition"
  - "Deleting a term from an && because it is now always true, or a guard clause because the case it excluded is now allowed"
  - "A nullable return means two different things, and the current call sites make only one of them reachable"
  - "An existing carve-out or exception sits inside the rule you are about to loosen"
  - "Reviewing a change whose diff is small because the new behavior falls out of code that already exists"
tags: [scope-widening, unreachable-code, nullable-conflation, carve-outs, api-contract, code-review, gates]
related_components: [services/api, packages/api-contract, apps/web, vitest]
---

# Removing a restriction revives every branch it was hiding

## Context

Mowkoban's Leaderboard showed exactly one date: the current puzzle. PR #46 widened
it to any past date the viewer had played, disclosed from the Archive. The
appealing part of the design was how little new logic it needed — "frozen
standings" (a past board shows only those who played the date while it was live)
falls straight out of the existing late-result rule, with no new code at all.

That is true, and it is also the trap. Three separate pieces of logic had been
*correct* under the one-date restriction and became *wrong* the moment it lifted —
not because anyone changed them, but because the restriction had been suppressing
a branch each of them already contained. None of the three appears as a defect in
a diff, because in two of the three cases the defective code is the code that was
already there.

## Guidance

**Before deleting a restriction, enumerate what it was making unreachable.** The
restriction is not only a filter on inputs; it is a proof obligation that other
code has been quietly discharging by never running. Removing it transfers that
obligation to code that has never had to meet it.

Three shapes to look for, all of which this change hit.

### 1. An `&&` term that was always false for a class of inputs

```ts
// before — services/api/src/friends/routes.ts
const dateInWindow = isCurrentPuzzle(date, nowMs);
const showResults = dateInWindow && viewerPlayed;

// after — the same file, line 296 at the current tree
const showResults = viewerPlayed;
```

For any past date, `dateInWindow` was false, so the gate closed regardless of
`viewerPlayed`. **The behavior of `viewerPlayed` on past dates had therefore never
been exercised** — not by a test, not in production, not once. Deleting
`dateInWindow` promoted an untested term to sole guard over every friend's
history.

The general rule: in `A && B`, if `A` is always false for some input class, then
`B` is *unverified* for that class. Deleting `A` ships `B` into production as the
only thing standing between a user and the data. Write the test for `B` on the
newly-reachable inputs before you delete `A`, not after.

### 2. A nullable that conflated two states, one of which was unreachable

`displayableResult` returned `BoardResult | null`, and null meant both "did not
play" and "played late" (late results contribute no board fields). On the
current-day board those never diverged, because nothing can be late yet on the
day it is set — so a client rendering null as "Not played yet" was always right.

On an archive date, played-late is the *common* case, and that same client was
now stating a falsehood about someone who did play. The fix was to stop making
the caller guess:

```ts
// services/api/src/score/boardResult.ts:54-57
export interface BoardDisplay {
  result: BoardResult | null;
  late: boolean;
}
```

A null that cannot say *why* it is null is safe only while one of its meanings is
unreachable. Widening the scope is precisely the event that makes the second
meaning reachable — and nothing in the type system or the tests announces it.

### 3. A pre-existing carve-out that the new scope inherits

`services/api/src/score/boardResult.ts:74` reads:

```ts
if (late && !isBetaDate(date)) return { result: null, late: true };
```

Late results are withheld — **except** on an Open Beta date, where they display
and therefore rank. That carve-out is not new: it arrived with the Open Beta
go-live (PR #7) and moved into `boardResult.ts` with the Leaderboard (PR #33). It
predates this feature by two PRs and is entirely correct for what it was written
for.

But "frozen standings" is exactly the guarantee it breaks. On a beta date, a past
board would rank an archive catch-up run as though it had been contested — the
one thing the whole feature promises cannot happen. Four independent reviewers
converged on this line, which is a fair signal of how visible it is *once you are
looking at the widened scope* and how invisible it is in the diff, where it does
not appear at all.

The containment is a client-side exclusion, pinned by a test:

```ts
// apps/web/src/archive/ArchiveView.tsx:141
const disclosable = () => signedIn() && entry !== undefined && !isBetaDate(date);
```

```
apps/web/test/archive.test.tsx:426
  "offers no control on a played Open Beta date, while a played official date has one"
```

The contract states the exception rather than hiding it
(`packages/api-contract/src/leaderboard.ts:26-29`): the freeze "carries ONE
exception from the rule itself… No surface offers a board for a beta date, which
is how the exception is contained rather than a case where the rule bends."

### Corollary — absence of a gated field means UNKNOWN, never false

When a field is withheld by a gate, a client must not read its absence as a
negative. `late` is withheld with the board fields, so a gated response reports
`late: false` without reading any row
(`packages/api-contract/src/leaderboard.ts:36-38`). An older API that predates
the field also sends nothing. Both look identical on the wire, and only one of
them means "not late".

This bit during implementation. A first cut of the empty-state predicate tested
`late === false`, which silenced the "nobody ranked" note on precisely the day it
was written for. The corrected predicate treats absence as unknown and refuses to
speak:

```ts
// apps/web/src/archive/ArchiveStandings.tsx:56-60
return entries.every(
  (entry) =>
    entry.you ||
    (entry.result === null && (entry.late as boolean | undefined) !== undefined),
);
```

## Why This Matters

A widening change is reviewed as though its risk lives in the lines it adds. It
does not. The risk lives in code the diff never touches, which was correct only
because of a precondition the diff removes. Every reviewer reading the diff sees
a small, clean change; the defect is three files away in a line nobody has edited
since PR #7.

The two failure modes are asymmetric and both bad:

- **The silently-wrong client.** Rendering "Not played yet" about someone who
  played is a false statement about a real person, generated by a component that
  was correct the day before.
- **The silently-open gate.** An `&&` term deleted because it is redundant leaves
  a guard that has never been tested on the inputs it now guards.

Neither shows up as a test failure, because the tests were written against the
restricted scope too. A green suite after a widening change is evidence about the
old scope, not the new one.

## When to Apply

Apply this whenever a change removes a restriction rather than adding a feature.
The tell is a diff that *deletes* a condition, a guard clause, or a filter — or a
plan that describes new behavior as "falling out" of existing code. Falling out is
real and often the sign of a good design; it also means the behavior is being
produced by code that was never written with the new case in mind.

Concretely, before merging:

1. Grep the modules the widened value flows through for every condition that
   mentions the restriction you removed (`isCurrentPuzzle`, `isBetaDate`, a
   tenant check, a status filter). Each hit is a branch whose reachability just
   changed.
2. For every `A && B` where you deleted `A`, find or write the test that fails
   when `B` is wrong on the newly-reachable inputs.
3. For every nullable in the path, ask what the null means. If it means two
   things, check whether the widening makes the second one reachable — and widen
   the type instead of documenting the ambiguity.
4. Treat existing carve-outs as inherited requirements, not as settled law. A
   carve-out is a decision made under the old scope by someone who was not
   thinking about yours.

## Examples

The three instances above are all from the same PR, which is the point — a single
widening change reactivated three independent dormant branches in three different
packages (`services/api`, `packages/api-contract`, `apps/web`). None of them was
introduced by the change. All three would have shipped as defects.

The diff-level summary is worth internalizing:

| What the diff showed | What actually changed |
|---|---|
| Deleted `dateInWindow &&` | An untested predicate became the sole access gate |
| Return type `null` to `{result, late}` | A two-meaning null became ambiguous in production |
| No change at `boardResult.ts:74` | A beta carve-out started ranking catch-up runs |

## Related

- `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md` —
  the same family from the test side: two rules that must hold a relationship
  need an assertion on the relationship, not one test each. A restriction and the
  guard it was hiding are exactly such a pair.
- `docs/solutions/best-practices/falsifiable-verification-guards.md` — why a test
  that passes on the widened scope proves nothing unless it has been observed
  failing there.
- `docs/solutions/best-practices/a-suite-that-does-not-pin-a-variable-is-sampling-it.md`
  — the adjacent case where the unexercised branch is selected by an ambient
  variable rather than by a code condition.
- `docs/runbook.md` — section 10 and the PR #46 entries, for the promotion order
  this change followed.
