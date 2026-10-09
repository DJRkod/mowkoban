---
title: "Porting half an algorithm passes every test: port the fallback too, or you have ported nothing"
date: 2026-10-09
category: best-practices
module: packages/game-core/src/solve, services/pipeline/src/solve
problem_type: best_practice
component: solver
severity: high
applies_when:
  - "Porting an algorithm from a prototype that offers more than one method for the same problem"
  - "A reference implementation tries method A first and falls back to method B"
  - "Deciding whether a dependency a prototype relies on is really load-bearing"
  - "Validating a solver, optimiser, or anything whose output is a claim about a minimum"
tags: [porting, solver, optimisation, oracles, validation, dependencies, wolfram, compounding]
---

## The problem

`Algorithm/Mowkoban 2.0.nb` solves a board two ways. `MowSolveLevel` runs an
integer program (`mowSolveILP`) first with three quarters of its time budget,
then falls back to a depth-first search (`mowSolveCore`). `Method -> "Search"`
skips the integer program entirely.

Reading that, the search looked like the real solver and the ILP like an
optimisation. The search is self-contained — iterative deepening over a waste
budget, four admissible lower bounds, a transposition table, pure integer
arithmetic — while the ILP needs a mixed-integer solver, which the TypeScript
stack did not have. So the search was ported alone, and the conclusion drawn
was that the solver dependency "was never load-bearing."

The port was correct. It proved 24 of 24 generated boards to exactly the floor,
matched a closed-form comb family at every size up to fifteen wasted moves, and
agreed with both perfect authored boards. Every test passed.

Then it met the one board the feature existed for: a 12x12 jack-o'-lantern,
117 walkable tiles, eight wasted moves. It ran for **fifteen minutes and 974
million nodes and did not settle it.** The integer program proved the same
board optimal in **1.9 seconds**.

## Why the half that was ported looked like the whole

The search's bounds all read board *structure*:

| Bound | What it needs to bite |
| --- | --- |
| Checkerboard parity | lopsided colour counts |
| Patch count | grass in separated clumps |
| Cornered tiles | tiles with few uncut neighbours |
| Patch distance | patches far apart |

A filled silhouette has none of that. The grass is one patch, parity is near
balanced, nothing is cornered — so three of four bounds return zero and almost
no branch is pruned. The LP relaxation is strong exactly there, because it works
on per-edge traversal counts and barely cares about shape.

**The two methods are not primary and backup. They are complements, each strong
where the other is blind.** The prototype carried both for that reason, and the
ordering — ILP first — was the author telling us which case is the common one.

The test suite could not reveal this, and no amount of adding tests in the same
style would have. Combs, corridors and generated boards are all *structured*;
they are the search's good case. The gap was a whole class of board, not an edge
case, and the only thing that exposed it was running the real artefact.

## What to do

**Port every method a reference implementation offers for the same problem,
before concluding any of them is redundant.** A fallback in working code is
evidence that the primary method has a known failure mode. If you cannot see
what that mode is, that is a reason to port the fallback, not to skip it.

**Read the ordering as a claim.** "Try A first with 75% of the budget, then B"
says A usually wins. Porting B and calling A an accelerator inverts the author's
own measurement.

**Test against an oracle that is not your own implementation.** What made the
port trustworthy was never its own report:
- generated levels are perfect by construction, so the generator's move count is
  an independent answer for every board it makes;
- a comb's optimum has a closed form, `floor + (teeth - 1) * depth`, so the
  oracle scales past what anyone can check by eye;
- every returned route is replayed with the *engine*, so legality and completion
  are judged by the code that judges players.

Two hand-derived expectations in that work were wrong and the solver was right.
Intuition is the weakest oracle available; prefer a closed form.

**Before believing a dependency is unnecessary, check whether the package
exists.** The claim that nothing in the TypeScript stack could solve a MIP was
simply false — `highs` is HiGHS compiled to WebAssembly, installs clean, and
solves this model in milliseconds. "No such library" deserves a lookup, not an
inference.

## Two bugs worth naming

Both were in the search, both were found by running it rather than by review.

**A shared BFS predecessor array.** A frame reconstructs its walk *after* a
deeper frame has run its own BFS over the same `prev` array, so the second
candidate at any frame read predecessors belonging to someone else. It crashed
loudly — a stale chain never reaches the frame's position, so the walk grew
without bound. Per-depth slices fix it, as the candidate lists already were. It
was hidden at first because a zero-waste budget never expands through cut tiles,
so a perfect board never reconstructs a path at all.

**A transposition table poisoned by the clock.** With time-sliced attempts, an
attempt cut short still fell through to the table write and recorded "this state
failed at this budget" — an *unproven* failure. Stored, it prunes live branches
in every later attempt and returns a non-optimal route **wearing a proof**. This
is the dangerous shape: the slicing was introduced to manage time and silently
acquired the power to corrupt the answer. Any memo written during a search that
can be abandoned must be gated on the search having actually finished.

## Related

- [[a-mockup-that-cannot-be-wrong-cannot-catch-anything]] — the same lesson about
  evidence: a check built from your own assumptions confirms them.
- [[a-suite-that-does-not-pin-a-variable-is-sampling-it]] — why the closed-form
  comb oracle is worth more than more fixtures.
