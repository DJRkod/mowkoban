---
title: Every argument needs a test that fails when it is ignored
date: 2026-08-25
category: best-practices
module: packages/game-core (level generator)
problem_type: best_practice
component: testing_framework
severity: high
related_components: [testing_framework, development_workflow]
applies_when:
  - "Writing or reviewing the test suite for a function that takes tuning parameters (density, ratio, count, threshold, weight, limit)"
  - "A property-based or seeded-random suite asserts structural invariants (validity, connectivity, determinism, dedup) over many generated cases"
  - "A function's parameters are covered asymmetrically — one has an exactness test and its sibling has none"
  - "A defect was found by a human looking at the product rather than by any automated check"
  - "Deciding whether a large sample count in a property suite constitutes thorough coverage"
symptoms:
  - "A deterministic, every-case error survives a suite that passes at 100%"
  - "Mutating the line that honors a parameter leaves the whole repo green"
  - "The bug is visible in the output at a glance but invisible to every test"
tags: [test-coverage, property-based-testing, parameter-coverage, orthogonal-assertions, mutation-testing, generator, silent-pass, seeded-random]
---

# Every argument needs a test that fails when it is ignored

## Context

`generateLevel(rows, cols, d, t, options)` builds a Mowkoban puzzle, where `d` is the fraction of the finished board that should be mowable grass. Its property suite (`packages/game-core/test/generate.property.test.ts`) ran **eight tests over 500 seeded levels** and asserted nothing whatsoever about `d`.

The suite was not a neglected corner. It checked that every generated level validates and replays at its optimal bound, that the playable region is fully connected with fences honored, that a seed reproduces a byte-identical level and signature, that 200 distinct seeds produce no duplicate signatures, and that both error paths reject their inputs. It was written thoughtfully, and each of those tests can genuinely fail.

Meanwhile the generator was producing about 1.4 tiles less grass than requested — on every board, at every size, deterministically. Realized density averaged 78.65% where the caller's recipes asked for 80.00%. The cause was an off-by-one: the correction loop aimed at *route* tiles, the reported density counted *grass* tiles, and the tile the player starts on was converted to mowed floor in between (`packages/game-core/src/generate/generate.ts:147`, now `Math.round(d * area) + 1`).

Two details matter more than the bug:

**The suite and the bug shipped in the same commit.** Both arrived in `68c9324` on 2026-08-14. This was not drift or rot — the blind spot existed from the first minute, in a suite written by the same author, at the same time, for the same function.

**It was found by a person looking at the puzzles.** Not by a test, a type, a lint rule, or a review. The owner noticed the boards looked rockier than intended and asked what the generator was aiming for. Ten days elapsed, which sounds mild until you count what shipped in them: generation had already run ahead and banked **1,096 scheduled dates** — a three-year calendar — every one of them wrong.

## Guidance

**For each argument a function accepts, name the assertion that fails if the function ignores that argument.** Where you cannot name one, that parameter has no coverage, regardless of how healthy the suite looks.

This is a reading exercise, not an analysis. Put the signature beside the list of test titles and pair them off. It costs about a minute and needs no tooling. Two rules make the pass honest rather than reassuring: name a *specific* assertion rather than gesturing at a test that seems related, and check that its expected value comes from the **input** side — see the worked table in Examples, where the first draft marked a parameter covered and was wrong.

The reason it works is that a test suite can be rich, sample-heavy, and *entirely orthogonal to a parameter*. Every assertion above holds no matter what `d` is. A board at 78% grass is exactly as solvable, as connected, as deterministic, and as unique-by-signature as one at 80%. So no value of `d` — correct or wrong — distinguishes a pass from a failure.

The consequence is worth stating plainly, because it is counter-intuitive:

> **Raising the sample count of a test that is orthogonal to a parameter never converges on detecting that parameter.** Five hundred seeded levels prove exactly as much about `d` as five would: nothing.

"Property-based, 500 cases" reads as thoroughness and is easily mistaken for it. Sample count only buys coverage along the axes the assertions actually measure.

### The tell: sibling asymmetry

The clearest signal was visible in the file the whole time. `generateLevel` takes two tuning parameters, `d` and `t`. The suite contained:

```
it('hits the requested tall-grass count exactly in comfortable cases (9x9 d=0.8 t=4)')
```

`t` had an exactness test. `d` had none — despite both being the same question ("did the generator honour what it was asked for?"). When two sibling parameters get asymmetric treatment, the untested one is usually untested by oversight rather than by decision. Scan the `it(...)` titles against the parameter list; the asymmetry stands out without reading a single assertion body.

### Writing the missing assertion is its own problem

Expect the missing test to be harder to write than the ones already there, and treat that difficulty as information rather than friction. Two traps showed up here:

**The obvious assertion is wrong.** Per-board exactness is unsatisfiable: on a 6x6, one tile is 2.8% of the board, so 85% of 36 tiles is 30.6 and simply does not exist. Worse, loop splicing adds tiles in pairs, so the reachable counts near that request are 29 / 31 / 33 — **30 and 32 never occur at all**. A first draft asserting a 30-31 window failed against correct code. The assertion that actually holds is distributional: the requested count is where boards centre (measured 31 in 178 of 200 seeds, mean 30.82), with misses one spliced loop either side.

Nobody had characterized the parameter's achievable range, which is the same reason nobody had tested it. The absence of the test and the difficulty of writing it share a cause.

**Do not reuse the suite's existing generator for the new assertion.** This file's `paramStream` draws `d` across 0.4-1.0, and the top of that range is unsatisfiable by construction — the player must stand somewhere, and that tile is mowed, so a board can never be 100% mowable. A density guard driven from `paramStream` would fail for a reason unrelated to the defect. Use a named case set matching the caller's real inputs, the way the `t` test does.

### Prove the new guard with a mutation, and check what else it catches

Reverting only the `+ 1` moved the mean signed error to **-1.542 tiles over 528 boards** and turned exactly three tests red — all of them the new ones. Everything else in the repository stayed green: pipeline 44/44, api 216/216, web 243/243, and the other 43 tests in the same package. That measurement is what converts "these tests probably matter" into "these are the only guards in the repo standing between the generator and a silent density drift."

## Why This Matters

An orthogonal suite fails in the worst available way: **loudly green.** A missing test file is visible; a coverage report shows the gap. Here `generate.ts` was covered — heavily, by 500 seeded cases — and coverage tooling would have reported the mutated line as executed, because it *was* executed on every call. The line ran. It just ran wrong, and nothing looked at the result.

The blast radius came from generation running ahead of detection. Ten days of wrong puzzles is recoverable; 1,096 wrong dates already written to a production table is a migration. Anything that materializes future work in bulk — a scheduler, a pre-render, a backfill, a bank — converts a short detection delay into a large correction job. Parameters feeding those pipelines deserve the check first.

And a human found it. That is the cheapest possible signal that a class of defect has no automated owner: if the way a bug surfaced was somebody looking at the product, ask what would have caught it, and expect the answer to be "nothing" more often than feels comfortable.

## When to Apply

- **Reviewing any test suite for a function with tuning parameters** — density, ratio, threshold, weight, count, limit, probability. These are exactly the arguments whose wrongness produces plausible output rather than an exception.
- **When a suite is property-based or seeded-random.** The style invites orthogonality: structural invariants are the natural thing to assert over generated cases, and they are frequently invariant with respect to the generator's own tuning inputs.
- **When two sibling parameters are covered asymmetrically.** The gap is usually oversight.
- **When a defect was found by a person looking at the output.** Treat that provenance as a coverage finding in its own right.
- **Before a bulk-generation step runs.** Materializing many future rows from a parameterized generator turns a small error into a large migration.

Do **not** read this as "assert every argument in every suite." Arguments whose wrongness throws, or which are already pinned by an existing structural assertion, are covered — the rule is to *name* the assertion, and being able to name an existing one is a pass. The failure mode is being unable to name one and not noticing.

## Examples

**The pairing exercise, on the suite as it stood.** Signature: `generateLevel(rows, cols, d, t, options)`.

| Argument | Assertion that fails if it is ignored | Status |
|---|---|---|
| `rows`, `cols` | — (see below) | **gap** |
| `d` | — | **gap** |
| `t` | `hits the requested tall-grass count exactly` | covered |
| `options.seed` | `same seed and args give a byte-identical level and signature` | covered |

Two rows without an entry, findable in a minute, worth 1,096 wrong puzzles.

The `rows`/`cols` row is the more instructive one, and the first draft of this table got it wrong — it was recorded as covered on the reasoning that the validity and connectivity tests obviously involve board dimensions. They do, but look at where the dimensions come from (`generate.property.test.ts:58`):

```ts
const { rows, cols } = gl.level.size;
```

The test asks the **output** what size it is, then checks the output is self-consistent with itself. A generator that ignored its `rows`/`cols` arguments and always emitted 8x8 would pass every test in the file. Nothing compares `p.rows` to `gl.level.size.rows`.

That is the mechanism behind the orthogonality, stated exactly:

> **An assertion that derives its expected value from the function's own output cannot detect a wrong argument.** It proves internal consistency, which is a different property and an easier one.

It is also why the pairing exercise has to be done by reading, not by eye. "Connectivity obviously depends on board size" feels like coverage and is not. When you name the assertion for a parameter, check that the expectation comes from the *input* — a literal, a fixture, or a value computed from the argument. If both sides of the comparison came out of the function, the row is a gap.

(`rows`/`cols` are not globally untested: `services/pipeline/test/pipeline.test.ts` asserts `expect(item.level.size).toEqual({ rows: 14, cols: 14 })` while testing the bank's `--size` flag. But that is two packages away, incidental to a test about something else, and it is not what a reader auditing the generator's own suite would find.)

**A false green while writing the fix.** The follow-on work added a `GENERATOR_VERSION` stamp, and its first test run went 3-of-4 green before the constant existed — because the import resolved to `undefined` and `expect(item.generatorVersion).toBe(GENERATOR_VERSION)` was comparing `undefined` to `undefined`. A test that compares an import against itself passes whatever the code does. The guard is a vacuity assertion at the top of the block:

```ts
it('the version constant is a real value, so the assertions below cannot pass vacuously', () => {
  expect(typeof GENERATOR_VERSION).toBe('string');
  expect(GENERATOR_VERSION.length).toBeGreaterThan(0);
});
```

Writing the missing assertion is itself error-prone; the new guard deserves the same scrutiny as the code it guards.

## Related

- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the complement, and the reason this needed its own doc. That doc's central question is "can this guard go green while the thing it verifies is broken?", asked of a guard you already have. Applied to all eight tests here it returns *no* for every one: each was correct, falsifiable, and would catch real regressions. Its question cannot reach this defect, because there was no guard to interrogate. Its axes start from a guard; this one starts from the **parameter list**, which is why the two find different holes.
- `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md` — the same shape one level up: there, two guards were each individually falsifiable and the untested thing was the *relationship* between them. Here the untested thing is an *argument*. Both are gaps that no per-guard audit surfaces.
- `docs/solutions/best-practices/deleting-a-code-path-orphans-shared-helper-coverage.md` — coverage that exists but is attributed somewhere you would not look; this doc is coverage that was never written. Same family, opposite mechanism.
- `docs/solutions/workflow-issues/verification-claims-must-match-what-was-falsified.md` — the discipline applied to the mutation record above: state which mutation was run, what turned red, and what stayed green.
- `docs/solutions/design-patterns/rerunnable-production-data-resize-pipeline-command.md` — how the 1,096 already-banked dates were corrected once the defect was fixed.
- PR [#40](https://github.com/DJRkod/mowkoban/pull/40) — the fix, the new density guards, and the calendar refresh.
