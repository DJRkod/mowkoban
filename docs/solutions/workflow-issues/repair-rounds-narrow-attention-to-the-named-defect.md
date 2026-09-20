---
title: A repair round narrows attention to the named defect
date: 2026-08-31
category: workflow-issues
module: pr-review-workflow
problem_type: workflow_issue
component: development_workflow
severity: medium
applies_when:
  - "Fixing a guard, test, or predicate that a review round flagged by name as vacuous or dead-on-arrival"
  - "A repair round follows directly on a review that identified one specific defect rather than a class of defect"
  - "A newly-sampled predicate, memoized value, or synchronization point has more than one read site or consumer"
  - "Reviewing the fix commit for a previously-flagged vacuous-guard finding, not only the original change it repairs"
  - "The same author who wrote the flawed guard is also repairing it, with no independent review of the repair"
symptoms:
  - "A round-2 fix for a named vacuous guard ships a new vacuous guard of the same class, caught only by round 3"
  - "A newly-added suite exercises three of four read sites of a sampled predicate and never the fourth"
  - "A test synchronizes on a barrier that was already satisfied before the assertion ran"
  - "A copy change deletes a test commitment instead of loosening it, leaving a comment where an assertion used to be"
resolution_type: workflow_improvement
related_components:
  - testing_framework
  - development_workflow
tags: [repair-rounds, review-workflow, vacuous-guards, mutation-testing, absence-assertions, pr-review, sibling-defects]
---

# A repair round narrows to the named defect, and a sibling of the same class ships

## Context

A review names one dead guard. The repair fixes exactly that guard. The repair itself introduces another dead guard of the same class — which ships, because the round that would have caught it is the round that just declared itself done.

This happened twice in a row on one PR.

**Round 1** (PR [#41](https://github.com/DJRkod/mowkoban/pull/41), `feat: make the archived result board readable`) found two guards that passed while proving nothing:

- A reveal-gate test captured a "before" snapshot of the board tiles *after* `await findByTestId(...)` had already yielded to the microtask queue, letting the `/solution` fetch land. Its "before" was not before anything; only the trivial second half asserted anything real, and the test above it already asserted that.
- An all-player-average label had two commitment assertions — `/everyone/i` and `/on time/i` — deleted rather than loosened when the copy was shortened. The enforcement moved into a code comment, which cannot fail CI.

**Round 2** (the repair, same PR) fixed both and shipped two more:

- The reveal test was correctly split into a no-route-served case and a held-fetch case. But the new reveal-instant suite exercised only **three** of the **four** read sites of the newly-sampled predicate `finishedRevealed()` (`apps/web/src/attempt/AttemptFlow.tsx:205`): the tiles (`:258`), the overlay block (`:863`), and the route controls (`:922`). The fourth is the `ownRoute` memo's gate (`:285`), and the fixture never seeded a stored route for its date, so reverting that gate to the live predicate left the whole suite green.
- Two newly-added disposal tests borrowed a stale barrier as their completion signal (see Examples). Both passed regardless of the implementation.

**Round 3** (PR [#42](https://github.com/DJRkod/mowkoban/pull/42)) caught the second one by mutation — and specifically by *counting* the tests that turned red rather than observing that some did.

**A second postscript, found by a later refresh, and it is this doc's own thesis firing against this doc.** The enumeration above says four read sites. There are now **five** — `ownRouteHint` joined the others after this was written, and nobody re-ran the count. The rule this document exists to state is *grep for it, count them, and confirm your suite reaches each one*; the enumeration it performed has itself gone stale for exactly the reason it warns about. An enumeration is a measurement with a timestamp, not a property of the code. If a doc records one, it inherits the obligation to re-run it — which is an argument for naming the predicate and the grep rather than freezing the tally in prose.

One postscript that matters for calibration: the fourth `finishedRevealed()` read site was later judged **not** a defect. Every consumer of `ownRoute()` already sits inside a `<Show>` on the same sampled gate, so the memo's own gate is unobservable belt-and-braces. Nobody knew that until a review went and checked. The enumeration produced the question; the answer being "harmless here" is a result, not a reason to skip asking.

## Guidance

### Enumerate the class before declaring a repair done

A repair round is finished when you have written down and checked the sibling set, not when the named defect is fixed. Three enumerations cover almost every instance:

- **Read sites of a predicate you just introduced.** Sampling a live value into a fixed one creates a new thing with a countable number of consumers. Grep for it, count them, and confirm your new suite reaches each one *via a fixture that makes that site observable* — a stronger condition than the site merely executing. Three of four here, and the miss was the site whose fixture precondition nobody had set up.
- **Assertions deleted in the same sitting.** A loosened assertion and a deleted one look identical in a diff that also changes the string being asserted. For each assertion removed during a copy or shape change, state what it protected and where that protection now lives. If the answer is "a comment", it does not live anywhere.
- **Tests written in the same sitting as the one you repaired.** They share an author, a mental model, and usually a synchronization idiom. The idiom is what propagates.

### Count the delta; do not just watch it go red

Running the mutation and seeing red is where most verification stops, and it is the weakest useful result. Red says *something* in the region cares. It cannot distinguish a suite where all four relevant tests fired from one where two fired and two were dead.

The number is the proof. Hoisting a durable write above the outcome check that gates it turned **2** tests red before the repair and **4** after. The delta of exactly two identifies the repaired pair as newly load-bearing. Had it gone 2 → 3, the repair would have been half-done and the run would still have read as "red, therefore fine".

Record the count before the repair, record it after, and expect the difference to equal the number of guards you claim to have revived. A mutation that reddens the same number of tests before and after your repair has told you your repair changed nothing.

### In async tests, synchronize on the signal, not on a barrier that fires earlier

A stub that logs a call at the top of its handler has logged it long before the handler resolves. A `waitFor` on that log is therefore not a wait at all — it is satisfied at request time, while the behavior under test happens at response time.

The rule: wait on the thing whose occurrence is the precondition for your assertion being meaningful. Then check that signal's *timing* relative to the code under test, not just its meaning. `fetchCalls.length > 0` genuinely means "the request happened" and is still worthless as a post-release barrier, because the request happening is upstream of the branch being asserted.

**Absence assertions are where this bites hardest, and the reason is structural.** A test asserting something *is* there can wait for that thing to arrive — it is self-timing. A test asserting something is *not* there has nothing to wait for, so it must borrow a separate completion signal, and the nearest available one is usually too early. Both dead guards here were absence assertions; the positive disposal test in the same block, which waits for the route to appear, was never broken.

### Who authors the repair matters

The author of the repair is the author of the defect, one round later, with the defect's shape freshly loaded and the sibling's shape invisible for the same reason it was invisible the first time. Rounds 1 and 2 were the same hands. Round 3 was an independent pass with an explicit mandate to mutate and count. Not letting the round that writes the repair be the round that certifies it is the cheapest available structural fix.

## Why This Matters

A dead guard is worse than no guard. It occupies the slot where a real guard would go, it reports green, and it makes the coverage report and the PR body both truthful and both misleading. Nobody writes a second test for a case that already has one.

The compounding is specific. Round 1's dead guards existed because the feature was new. Round 2's existed because round 1 had *narrowed everyone's attention to two named lines* — precisely the frame in which a sibling is invisible. Each repair round is a fresh opportunity to ship the same class of defect while confidence rises, because a repair round reads as convergence. Two rounds of that, and the suite has four tests where two are real, and the difference is invisible in any artifact a reviewer normally looks at.

## When to Apply

- **You are repairing a guard that was found dead.** This is the trigger — not code review generally. The repair round is when class-blindness is at its worst.
- **The repair introduces new tests, fixtures, or a new predicate.** New sibling surface, created inside a round whose attention is pinned elsewhere.
- **The repair is authored by whoever authored the defect.** The normal case, and the reason for an explicit count rather than a judgment call.
- **Any test asserting absence** in an async harness. Ask what it synchronizes on and where that signal fires relative to the branch under test.
- **A predicate is introduced by sampling or memoizing an existing one.** Sampling multiplies the read sites of a value that previously had one derivation; the gate at each site is a separate guard needing its own fixture to be observable.
- **An assertion is deleted during a copy or shape change.** Name what it protected and where the protection went.

## Examples

### The barrier that fired before the branch

The stub logs every call at the top of the handler, then holds:

```ts
fetchCalls.push({ url, ...(init ? { init } : {}) });   // logged here
...
if (url.includes('/score/submit')) {
  if (holdSubmit) await holdSubmit.promise;            // held here
```

Both negative disposal tests then did this (`ab40527`, `apps/web/test/attempt.test.tsx:1413-1419`):

```ts
await vi.waitFor(() => expect(submitCalls()).toHaveLength(1));   // correct: submit issued

cleanup();
holdSubmit.release();
await vi.waitFor(() => expect(fetchCalls.length).toBeGreaterThan(0));   // DEAD: already true

expect(localStorage.getItem(ROUTE_KEY)).toBeNull();
```

The first barrier is right and necessary — it waits for the submit to be issued before disposing. The second is the dead one: `fetchCalls` was populated back at request time, so this `waitFor` returned immediately and the assertion ran with the response still unprocessed. Nothing had branched.

Note what makes this hard to see in review: the broken line is not obviously wrong, it is a *reused idiom* that was legitimate three lines earlier. The fix keeps the correct barrier and adds a real signal after the release (`apps/web/test/attempt.test.tsx:1425-1432`):

```ts
cleanup();
holdSubmit.release();
// Wait for the response to exist, then yield one macrotask so the whole
// submitScore -> trySubmit microtask chain drains and a branch is taken.
await vi.waitFor(() => expect(submitAnswered).toBe(true));
await new Promise((resolve) => setTimeout(resolve, 0));

expect(localStorage.getItem(ROUTE_KEY)).toBeNull();
```

`submitAnswered` (`:92`) is set inside the stub immediately after the hold releases (`:122`) and reset per test (`:150`). Its comment ends: "Two guards shipped green that way."

### The mutation delta

The mutation: hoist `saveOwnRoute(props.date, [...moves])` (`apps/web/src/attempt/AttemptFlow.tsx:555`) above the `if (outcome.kind === 'recorded')` check at `:553`, so the route is written on every outcome including rejections.

| Suite state | Tests red under the mutation |
| --- | --- |
| Before the repair | **2** — the two non-disposal rejection tests |
| After the repair | **4** — those two, plus the two repaired disposal tests |

Four is the complete set of tests asserting `ROUTE_KEY` is null after a submit outcome: the non-disposal pair at `:1364` and `:1381`, and the repaired disposal pair at `:1432` and `:1457`. `'a run still in progress stores nothing'` (`:1491`) correctly stays green — it fires one move and never submits — and `'a recorded submission writes the route exactly once'` stays green because the hoist relocates the single write rather than duplicating it.

The delta of exactly two, matching exactly the two guards claimed to be repaired, is the proof. Red on its own was available before the repair too, and meant nothing.

### Assertions deleted instead of loosened

Before: `/everyone/i` and `/on time/i` removed when the label changed from "Everyone who finished on time" to "Average above optimal", with the rationale recorded only in a comment.

After: the commitment is re-expressed as what the label must *not* say, which the settled copy allows, alongside a literal pin:

```ts
expect(line.textContent).toContain('Average above optimal');
expect(
  line.textContent,
  'the label reintroduced a population claim the figure does not support',
).not.toMatch(/everyone|all players|who played/i);
```

Proving the negative guard fires took its own mutation, and the first attempt did not prove it: changing the label to `"Everyone's average above optimal"` tripped the *literal* assertion, which short-circuits first. Only a label that keeps the settled wording and smuggles the claim back in — `"Average above optimal, across everyone who played"` — reddens the population guard on its own. When two assertions guard one line, the mutation has to isolate the one you are trying to verify.

## Related

- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the parent question ("can this go green while the thing it verifies is broken?") and the mutation move itself. This doc is about the round *after* that question has been answered yes once: the repair round is where the same class reproduces, and where counting reddened tests rather than observing red separates a real repair from a second dead guard.
- `docs/solutions/workflow-issues/verification-claims-must-match-what-was-falsified.md` — the closest sibling. Its Site axis says one mutation says nothing about untested siblings *elsewhere in the code*; this doc moves the same claim across time, to siblings produced by the repair itself.
- `docs/solutions/best-practices/every-argument-needs-a-test-that-fails-when-ignored.md` — the same enumeration failure on the parameter axis, and the source of the sibling-asymmetry tell: two similar things covered unequally means oversight, not decision.
- `docs/solutions/best-practices/user-facing-copy-is-a-tested-contract.md` — the wording-versus-commitment rule the deleted label assertions violated. What this doc adds: loosening and deleting are different acts, and only one leaves a guard behind.
- `docs/solutions/workflow-issues/parallel-mutation-testing-needs-one-tree-per-agent.md` — the precondition for the counting move. A delta measured in a tree another process is writing to is not a delta.
- `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md` — the edit-time analogue: when a constant is added to one side of a coupled pair, ask what else was defined against that boundary.
