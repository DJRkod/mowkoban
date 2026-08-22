---
title: "Two boundaries that must stay ordered need a test on the ordering, not one test each"
date: 2026-08-19
category: best-practices
module: verification (cross-predicate invariants)
problem_type: best_practice
component: testing_framework
severity: high
applies_when:
  - "Two rules must hold a fixed relationship to each other — one must fire before, after, or never during the other"
  - "A safety property is stated in prose ('X can never happen while Y') but no single assertion evaluates both sides"
  - "Splitting one concept into two predicates, or moving a boundary that another boundary was defined against"
  - "A constant is added to one side of a relationship the other side does not know about"
tags: [invariants, test-design, boundaries, property-testing, security-invariants, verification, coupled-predicates]
related_components: [services/api, packages/api-contract, vitest]
---

# Two boundaries that must stay ordered need a test on the ordering, not one test each

## Context

A puzzle date's optimal route becomes public when its successor is released. Submissions for that date stop counting as official at the same moment. The relationship between those two facts is the entire point of the design: **a route must never be public while an official result is still recordable for it**, or a player can pull the answer and submit it.

Implementing that, a 120-second clock-skew grace was added to the lateness side and only to the lateness side:

```ts
// the reveal
isRouteRevealed(date, now)  =>  now >= releaseInstantMs(nextPuzzleDate(date))
// the lateness check, with a grace the reveal knew nothing about
isLateSubmission(date, now) =>  now >= windowClosesAt(date) + SUBMISSION_GRACE_MS
```

For 120 seconds after every boundary, both `isRouteRevealed` and "still official" were true. Nine code reviewers ran over the change; three found it (security, correctness, adversarial), each by evaluating the two predicates at one instant — which nothing in the suite did. The other six, including the two whose whole remit is test quality, did not.

The suite was not weak. It contained an assertion for each boundary, and both were correct:

- `services/api/test/solution.test.ts:191` — *"reveals exactly at the successor's release instant, not a millisecond before"*
- `services/api/test/score.test.ts:231` — official until the boundary, late after it

Both tests passed. Both still pass today. They pinned opposite halves of a contradiction and neither could see it, because **neither test evaluated the other predicate.** Test-per-boundary gives complete coverage of the parts and zero coverage of the relationship, and the relationship was the requirement.

This is a different failure from a vacuous guard. A vacuous guard cannot fail. These guards could fail and were falsifiable and well-grounded; they were simply pointed at the wrong thing. Full coverage of two boundaries is not coverage of the invariant between them.

## Guidance

### 1. When the requirement is a relationship, write the relationship as one assertion

If you can state a safety property in the form "X can never be true while Y is true," that sentence is the test. Write it directly rather than trusting two boundary tests to imply it:

```ts
// services/api/test/score.test.ts:214
it('never reveals a route while an official submission is still possible', () => {
  for (const date of ['2026-09-13', '2026-03-08', '2026-11-01', '2026-08-25']) {
    const closes = windowClosesAt(date);
    for (const offset of [-3_600_000, -1000, -1, 0, 1, 1000, 60_000, 119_999, 120_000, 300_000]) {
      const now = closes + offset;
      if (isRouteRevealed(date, now)) {
        expect(
          isLateSubmission(date, now),
          `${date}: route revealed at close${offset >= 0 ? '+' : ''}${offset}ms but an official submission is still accepted`,
        ).toBe(true);
      }
    }
  }
});
```

Three properties make this work and are worth copying:

- **It calls both predicates at the same instant.** That is the whole mechanism. Everything else is detail.
- **It sweeps offsets around the boundary rather than testing the boundary value alone.** The offsets deliberately include `119_999` and `120_000`, the exact width of the grace that caused the bug, so the specific historical failure is inside the sample.
- **It runs across several dates including both DST transitions**, because the boundary is not a fixed duration and a one-date test would have missed the irregular days.

Written before the fix, this test failed on the first offset and named the instant. It is now the only artifact that would catch the grace being reintroduced.

### 2. Prefer making the relationship structural over testing it

The test is the safety net. The better fix is arranging things so the relationship cannot be violated. Both sides now derive from one comparison:

```ts
// packages/api-contract/src/release.ts:141
isRouteRevealed(date, now)  =>  now >= releaseInstantMs(nextPuzzleDate(date))
// services/api/src/score/window.ts:75
isLateSubmission(date, now) =>  !isCurrentPuzzle(date, now)
```

`isCurrentPuzzle` (`packages/api-contract/src/release.ts:128`) is false at exactly the instant the successor releases, so the two flip together by construction. There is no second constant that has to be kept in order with a first one, and no offset for a future change to add to one side.

The signal to watch for: **any constant added to one side of a relationship.** The grace was a reasonable idea for clock skew considered on its own; it became a security bug the moment it was applied to only one of two coupled predicates. If you find yourself adding `+ SOME_MS` to a boundary, ask what else is defined against that boundary.

### 3. A relationship-level test is the cheapest place to encode a spec sentence

The requirement had been written down. The route module's own header said the route is revealed when "no identity anywhere can still record an official result." That sentence was true of the design and false of the code, and prose cannot fail a build. Turning a stated invariant into a single executable assertion is usually a few lines and is the only form of it that has teeth.

Where a spec sentence contains "never," "only when," "at the same time as," or "before," treat it as a test that has not been written yet.

### 4. Sample the neighbourhood of a boundary, not the boundary

The boundary values themselves were already covered. The bug lived at `boundary + 1ms` through `boundary + 119999ms`, a region neither test sampled because neither had a reason to look past its own edge. A relationship test with a spread of offsets covers that region for free, and the offsets cost nothing to add.

## Why This Matters

**Coverage of parts is not coverage of a composition, and a review that counts tests will not notice.** Both boundaries here had dedicated, correct, falsifiable tests. Any coverage metric, any "is this tested?" checklist, and any reviewer reading either file alone would have said yes. The defect was invisible from inside either file, which is exactly why it survived to production-adjacent review — and it was a security invariant, not a cosmetic one.

**Two green tests asserting opposite halves of a contradiction is a stable state.** Nothing degrades, nothing flakes, nothing prompts a second look. Without a relationship test, the only thing standing between the codebase and this class of bug is someone happening to hold both predicates in mind at once.

**Splitting a concept into two predicates creates this risk where none existed.** Before the change, one window function answered both questions and could not disagree with itself. Splitting responsibilities across modules is often right, and it silently converts an internal consistency into an invariant somebody now has to maintain. The moment you split, write the test that says they still agree.

## When to Apply

- **Any safety property stated as a relationship between two conditions.** Auth checks that must precede data reads, caches that must expire before their backing token, feature flags that must flip together, a rate limiter whose window must not outlive the counter it reads, a lock whose TTL must exceed the operation it guards.
- **Whenever a constant is added to one side of a coupled pair.** Graces, buffers, jitter, retry padding, skew allowances. Ask what else is defined against the boundary you just moved.
- **When one concept is split into two predicates, or one predicate is redefined against a moved boundary.** The split is the moment the invariant becomes maintainable-by-hand rather than structural.
- **When reviewing a diff that changes a boundary.** The question is not "is the new boundary correct?" but "what else was defined against the old one?"

**Where this applies with less force:** two conditions that are genuinely independent need no relationship test, and inventing one adds noise. The trigger is a *stated* dependency — if you cannot write the "X never while Y" sentence, there is probably no invariant to encode.

**A limitation worth stating.** The relationship test samples offsets; it does not prove the property for all instants. A sampled sweep is enough here because both predicates are monotone step functions and the samples straddle every step, but that reasoning is specific to this shape. For a relationship over a richer input space, property-based generation is the honest tool.

## Examples

**The two tests that each pinned one half.** `services/api/test/solution.test.ts:191` asserted the reveal fires at the successor's release and not a millisecond earlier. `services/api/test/score.test.ts:231` asserted a submission is official until the boundary and late after it. Both were true statements about their own predicate. Neither mentioned the other.

**A related instance from the same change, in prose rather than code.** "Show the solutions 24 hours after the puzzle" is the natural way to describe this product, and on 363 days a year `release + 24h` and "the successor's release" are the same instant. On the fall-back DST date the puzzle day is 25 hours, so `+24h` lands an hour *before* the date stops being current — the same overlap, reintroduced by an intuitive simplification. Recorded in `docs/runbook.md:515-521` rather than only as a code comment, because the wrong version is invisible for 363 days a year and someone will reach for it.

**The structural fix, stated as a diff in shape rather than lines.** Before: two boundaries, one carrying a constant the other did not know about. After: one comparison, read from two places. The test survives as the guard against the shape regressing, not as the mechanism keeping it correct.

## Related

- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the adjacent failure and its complement. That doc covers guards that *cannot fail*; this one covers guards that can fail, do fail correctly, and are aimed at the wrong target. A test can be perfectly falsifiable along every axis in that doc and still miss an invariant that lives between it and another test. Its central question ("can this go green while the real thing is red?") answers yes here, for a reason none of its listed axes name: the real thing is a relationship, and no single guard evaluates one.
- `docs/solutions/best-practices/user-facing-copy-is-a-tested-contract.md` — the same discipline applied per-assertion rather than across a pair: when a test breaks, ask what it was protecting. Here the question is asked of a test that never breaks.
- `docs/solutions/design-patterns/rerunnable-production-data-resize-pipeline-command.md` — the transactional analogue in data: making a multi-step change all-or-nothing rather than trusting two steps to stay consistent.
