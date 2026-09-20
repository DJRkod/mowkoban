---
title: Deleting a code path can delete a survivor's only guard
date: 2026-08-23
category: best-practices
module: services/api (shared score gate + endpoint retirement)
problem_type: best_practice
component: testing_framework
severity: high
related_components: [services/api, authentication, vitest, development_workflow]
applies_when:
  - "Retiring, superseding, or deleting an endpoint, route, or other caller, and deleting its test files along with it"
  - "A shared helper is covered only indirectly, through whichever caller's test file happened to exercise it"
  - "The deleted path enforced a security or per-identity gate that other surfaces still call"
  - "A hand-enumerated list inside a test (routes, cases, fixtures) shrinks because one of its entries was removed"
  - "Reviewing a deletion-only diff, where nothing new is added for a coverage tool to flag"
symptoms:
  - "A helper's branch survives a deletion with zero remaining coverage, and no test fails to say so"
  - "Mutating `liveItem(...)` to `res.Item !== undefined` in `services/api/src/score/holdsLiveResult.ts:34` left the API suite green at 212/212"
  - "`FANS_OUT_TO_FRIENDS` in `services/api/test/hidden-optimal.test.ts` shrank to one entry, with no assertion stopping it from emptying into a silent no-op"
  - "Deletion diff reads as clean — every removed test named the removed endpoint"
root_cause: missing_workflow_step
resolution_type: test_fix
tags: [test-coverage, code-deletion, shared-helpers, mutation-testing, endpoint-retirement, coverage-attribution, security-gate, silent-pass]
---

## Context

PR #39 executed unit U4 of `docs/plans/2026-08-20-002-feat-leaderboard-replaces-friends-plan.md`: retire `GET /friends/today`, superseded by `GET /leaderboard` (shipped in PR #33). The retirement was routine and correct — delete the handler, delete the three today-list contract types in `packages/api-contract/src/friends.ts`, delete the last friend-streak derivation (issue #30), and delete the endpoint's own test suites, including a 154-line `describe('GET /friends/today per-identity gate')` block in `services/api/test/friends.test.ts`.

Deleting an endpoint's tests with the endpoint is the right move. Tests that assert a route's status codes, payload shape, and error handling are worthless once the route 404s, and keeping them is worse than worthless — they become a maintenance tax on a thing that no longer exists.

The defect was that two of the ten tests in that block were not testing the endpoint. They were testing a *shared* helper, `holdsLiveResult` (`services/api/src/score/holdsLiveResult.ts:24-35`), which asks "does this identity hold a recorded, non-expired result for this date?" and which is the one per-identity gate behind two surviving surfaces:

- `GET /leaderboard`, at `services/api/src/friends/routes.ts:271-277`, computing `viewerPlayed`
- `GET /solution`, at `services/api/src/solution/routes.ts:61`, before revealing a stored route

The helper has no test file of its own. Its coverage was *attributed* to whichever caller's test file happened to exercise the branch — and for the TTL branch, the only caller that did was the one being deleted. Nothing in the tree connected the helper to the tests guarding it: no naming convention, no import from the test into the helper, no comment on either side. The block's `describe` title named the route (`39a8c09:services/api/test/friends.test.ts:405`) and its docblock (`:398-404`) spoke only of the leak it was written to close — neither mentioned the shared helper, so nothing on the page told a future deleter that some of these tests belonged to something else.

Two tests were casualties. They are cited below at `39a8c09:<path>` — a `git show` reference to the commit *before* this change, because the file they lived in no longer contains them. That commit is an ancestor of `main`, so the citations resolve; a claims validator will flag them as paths that do not exist in the working tree, and that flag is the correct answer to the wrong question.


- **"a TTL-expired viewer row does not open the gate"** (`39a8c09:services/api/test/friends.test.ts:492`) — the only coverage anywhere in the repo of the helper's TTL branch. `solution.test.ts` never seeds an `expiresAt`.
- **"a result for a different date does not open the gate"** (`39a8c09:services/api/test/friends.test.ts:503`) — the only coverage of date-discrimination *at the fan-out call site*. The helper-level version of this property does survive, via `services/api/test/solution.test.ts:244-249`, but that call site threads the date differently.

The proof that the first one mattered is a mutation. Replace the `liveItem(...)` return in `holdsLiveResult.ts` — name it rather than numbering it; the file has since grown a docblock above that line and a line-number recipe now edits a comment:

```ts
return liveItem(res.Item as { expiresAt?: number } | undefined, nowMs) !== undefined;
```

with

```ts
return res.Item !== undefined;
```

and the entire API suite stayed green — 212 of 212 at the time of review. The gate would then accept an expired row, meaning a lapsed anonymous identity keeps a reveal it should have lost, and no test anywhere would say so.

## Guidance

**When you delete code and its tests together, classify each deleted test by the source line it protects — not by the file it lives in or the `describe` it sits under.**

The question to ask of every test in a block you are about to delete is: *if this assertion failed, which line of production code would be at fault?* If the answer is a line that survives the deletion, the test must survive too — re-homed onto a surviving call site, with a comment saying why it moved.

Three specific practices follow:

1. **Treat a shared helper with no test file of its own as having borrowed coverage.** `holdsLiveResult.ts` and `ttl.ts` have no test file of their own; the docblock at `holdsLiveResult.ts:10-13` explains that the former exists as one function specifically so two callers cannot drift. Contrast `boardResult.ts` — the same class of extracted-on-purpose single-rule module, but it *does* have `board-result.test.ts`, which is exactly why its TTL branch survived this deletion and the gate's did not. Owning a test file is the difference. That same consolidation is what makes its coverage fragile: the rule is in one place, but the tests for it are scattered across whichever callers happened to exercise each branch. Before deleting a caller, grep the helper's name and ask which branches only that caller reached.

2. **Prove the hole with a mutation, not by reading.** Reading a diff and saying "this test looked like it was about the TTL rule" is a plausible claim. Breaking the source line and watching the suite stay green is a demonstrated one. The two are not the same kind of statement, and only the second survives an argument. In this case one line changed in one file, one test-suite run, and the claim went from arguable to settled.

3. **Give hand-enumerated lists counter-pressure, especially when a deletion shortens one.** See the sub-finding below.

**Re-home, don't just restore.** The two tests were rewritten against `GET /leaderboard` (`services/api/test/leaderboard.test.ts:184` and `:205`), not resurrected verbatim. That means new harness setup, new assertions on the leaderboard's `entries` shape, and — critically — a vacuity guard: `expect(res.body.entries.length).toBe(2)` at `leaderboard.test.ts:194`, so an empty-list bug cannot make the `every(... result === null)` assertion pass for the wrong reason.

**Leave the mutation in the docblock.** The TTL test carries the mutation that kills it (`leaderboard.test.ts:180-183`); its sibling, the date-discrimination case at `:205`, does not — an inconsistency worth naming rather than smoothing over, since the sibling is the one whose property is also covered elsewhere and therefore the one most likely to be deleted as redundant later. That is what makes the test's existence auditable by the next person considering a deletion: they do not have to reconstruct the reasoning, they can run it.

### The sub-finding: a shortened list with no counter-pressure

The same deletion shortened `FANS_OUT_TO_FRIENDS` in `services/api/test/hidden-optimal.test.ts` from two entries to one — it is now `['GET /leaderboard']` (`:118`). That list is consumed by a bare `for` loop at `:336-342`, which is the *only* assertion in the file tying the hidden-optimal sweep to a *friend's* row rather than the viewer's own. An empty list makes that loop a no-op and the suite stays green while continuing to report the route as covered.

Every sibling list in the same file already had counter-pressure:

- `SWEPT` and `EXEMPT` are diffed against the live router via `appRouteKeys()` in both directions — unclassified routes fail (`:221-228`) and stale entries fail (`:240-242`).
- `REVEALS_WHEN_PLAYED` is asserted with `toEqual` against the routes that actually revealed (`:329`).

`FANS_OUT_TO_FRIENDS` had neither. A guard was added at `:259-270`: the list must be non-empty, *and* every entry must also appear in `REVEALS_WHEN_PLAYED`. Both halves are needed — a non-empty list of routes that never reveal would assert on bodies nothing proved were revealing.

Note the file's own header (`:16-22`) already names this failure mode and even distinguishes non-empty from complete. Knowing the pattern in the abstract did not prevent the concrete instance; the deletion is what surfaced it.

## Why This Matters

**The test suite could not have caught this, structurally.** Not "did not" — could not. The suite was green before U4, green after U4, and green with the security helper's TTL check deleted outright. A test suite measures the code it exercises; it has no way to notice that the *reason* a branch was exercised has been deleted. Typecheck was green: `holdsLiveResult` still compiles and still returns `boolean` with the mutation applied (verified — `tsc --noEmit` emits nothing).

Lint is the one signal that does fire, and the reason it fires is worth being precise about, because it is an accident. This particular mutation happens to strip the last reference to `liveItem` and to `nowMs`, so `@typescript-eslint/no-unused-vars` reports two errors. That is lint noticing an unused import, not lint noticing a missing security check. Write the mutation so both symbols stay referenced and lint goes quiet. Passing `Math.min(nowMs, 0)` instead of `nowMs` does it: epoch second 0 is before every stored expiry, so nothing is ever expired and the TTL check is defeated just as thoroughly, while `liveItem` and `nowMs` both stay live. Verified on this tree — `pnpm lint` and `pnpm typecheck` are both clean with that applied. Do not take the lint failure as a backstop: it was testing the shape of the edit, not the invariant.

Coverage tooling would not have flagged it either, if it were run — the mutated line is still executed by every remaining caller, just with the branch that matters removed.

**What caught it was adversarial review.** Six reviewers on the U4 diff; three of them independently flagged the same deletion from different lenses, and one of the three supplied the mutation. That convergence is the argument for multi-reviewer passes on deletion-heavy diffs specifically: a deletion has no positive artifact to inspect. Nobody reads a `-110 lines` hunk with the care they give a `+110` one, and the tooling that would normally back you up is silent by construction.

**And be precise about what the mutation contributed.** Three reviewers said "this looks like it deleted real coverage." That is a hypothesis, and it is the kind of hypothesis a defensive author dismisses in one sentence ("those were route tests"). The mutation is what converted it into a fact that could not be argued with: here is the line, here is the change, here is the suite still green. The finding and the proof of the finding are separate work products, and on a security gate the second one is what makes the first actionable.

**The blast radius was a security property.** `holdsLiveResult` is the gate on the hidden-optimal invariant (CONCEPTS.md "Optimal"): a date's optimal move count appears only in responses to an identity that already holds a recorded result for that date. A silently-unguarded TTL branch means an expired identity retains a reveal — small in impact, but it is exactly the class of bug that plan 2026-08-20-001 existed to fix in the first place, reintroduced through the back door of a cleanup.

## When to Apply

Run this check when any of these are true:

- **You are retiring an endpoint, a component, or a module and deleting its test file or `describe` block.** This is the primary trigger. The larger the deleted test block, the more likely something in it is mis-filed.
- **The deleted caller used a shared helper that has no test file named after it.** Grep the helper across `src/` and `test/`. If the helper appears in `src/` at several call sites but in `test/` only inside the block you are deleting, you are about to orphan its coverage.
- **A deletion shortens a hand-maintained list, table, or fixture corpus.** Ask what happens when that list reaches zero. If the answer is "a loop does nothing and the suite passes", add the guard now while you have the context.
- **The diff is mostly deletions and the suite is green.** Green tells you nothing about a deletion diff. It is the expected result whether the deletion was correct or catastrophic.
- **You are reviewing someone else's retirement PR.** Read the deleted test names, not the deleted test bodies, and for each one ask which surviving source line it was about.

Do not apply the heavy version of this to every deletion. A test that asserts `GET /friends/today` returns 400 for a malformed date really is dead with the route. The check is cheap in proportion to the block: scan names, flag the ones that could be about something shared, mutate only those.

## Examples

### The mis-filed test, before and after

Before, in the deleted block (`39a8c09:services/api/test/friends.test.ts:492-501`, reflowed here — the source spreads the call across four lines) — filed under the route, phrased in the route's vocabulary:

```ts
it('a TTL-expired viewer row does not open the gate', async () => {
  const { h, alice } = await gated();
  seedResult(h.ddb, 'sub-a', TODAY, { expiresAt: Math.floor(NOW / 1000) - 1 });
  const res = await call(h.app, 'GET', '/friends/today', { cookie: alice, query: { date: TODAY } });
  expect(res.body.viewerPlayed).toBe(false);
  expect(res.body.friends[0].result).toBeNull();
});
```

After, at `services/api/test/leaderboard.test.ts:184-199` — same property, surviving call site, plus the vacuity guard and the raw-body checks (two further `not.toContain` lines elided below):

```ts
it('a TTL-expired viewer row does not open the gate', async () => {
  const h = makeHarness();
  const c = await friends(h, ['sub-b', 'Bo']);
  seedResult(h.ddb, 'sub-b', TODAY, { moves: 139, optimalMoves: 137, timeMs: 44_000 });
  // Lapsed one second ago: present in the table, but not a live result.
  seedResult(h.ddb, 'sub-a', TODAY, { expiresAt: Math.floor(NOW / 1000) - 1 });

  const res = await board(h, c['sub-a']!);
  expect(res.body.viewerPlayed).toBe(false);
  // Non-empty with names, so the assertion below cannot pass vacuously.
  expect(res.body.entries.length).toBe(2);
  expect(res.body.entries.every((e: { result: unknown }) => e.result === null)).toBe(true);
  expect(res.rawBody).not.toContain('137');
  // ...and '139' and '44000'
});
```

The docblock above it (`:171-183`) records the three things a future deleter needs: that the case moved here from a retired route, that the property outlived the route because the helper gates two surfaces, and the mutation that kills it.

### The mutation, as run

```sh
# in services/api, change the `liveItem(...)` return in src/score/holdsLiveResult.ts to:
#   return res.Item !== undefined;
pnpm vitest run
```

At review time, before the re-homing: **212 passed (212)** — the security check deleted, nothing failed.

Re-run today against `main` with the re-homed tests in place, same one-line mutation:

```
Test Files  1 failed | 10 passed (11)
     Tests  1 failed | 215 passed (216)
```

Exactly one test fails, and it is `leaderboard.test.ts:184`. That difference — 0 failures versus 1 — is the entire value of the fix, and it is not visible in any other signal the project has.

### The list that could go silently empty

`services/api/test/hidden-optimal.test.ts:118`, after U4 shortened it:

```ts
const FANS_OUT_TO_FRIENDS = ['GET /leaderboard'] as const;
```

Its only consumer, `:336-342`:

```ts
for (const route of FANS_OUT_TO_FRIENDS) {
  const raw = bodies[route] ?? '';
  expect(raw, `${route} revealed the optimal but never reached the friend's row`)
    .toContain(String(MOVES));
  expect(raw, `${route} did not carry the friend's time`).toContain(String(TIME_MS));
}
```

The guard added at `:259-270`:

```ts
it('the fan-out proof cannot be emptied, and every fan-out route is a reveal control', () => {
  expect(
    FANS_OUT_TO_FRIENDS.length,
    'the fan-out loop is the only assertion tying this sweep to a friend row; ' +
      'an empty list makes it a silent no-op',
  ).toBeGreaterThan(0);
  expect(
    REVEALS_WHEN_PLAYED,
    'a fan-out route must also be a reveal control, or its loop asserts on a body ' +
      'nothing proved was revealing in the first place',
  ).toEqual(expect.arrayContaining([...FANS_OUT_TO_FRIENDS]));
});
```

A one-element list is not itself a reason to collapse the list into a bare assertion on `/leaderboard`. Keeping the list is only worth anything if something notices when it is wrong — and until U4, nothing did.

## Related

- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the parent practice, and the source of the mutation move that proved this. Nearly all its axes concern a guard that exists but cannot fail — the exception is its tree-exclusivity axis, which attacks the datum rather than the inference, and which is listed separately below; this one concerns a guard that existed, could fail, was correct, and was deleted as collateral. Its hand-enumerated-corpus bullet describes the sub-finding here from the other direction: it warns about a corpus that was never complete, where `FANS_OUT_TO_FRIENDS` was complete and got *shortened*.
- `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md` — `hidden-optimal.test.ts` cites it by name as the reason that file exists. Its question ("what else was defined against the boundary you just moved?") is the same shape as this one's ("what else were these tests testing?"), but its When-to-Apply covers boundaries being split or moved, not deleted.
- `docs/solutions/best-practices/user-facing-copy-is-a-tested-contract.md` — the closest existing prevention rule, on a different trigger: it asks what an assertion was protecting when a change *breaks* it. Here nothing breaks. The test does not fail; it stops existing, which is strictly harder to notice.
- `docs/solutions/workflow-issues/verification-claims-must-match-what-was-falsified.md` — supplies the discipline applied to the re-homed tests: record which mutation was run and what it proved, in the guard itself.
- `docs/solutions/workflow-issues/parallel-mutation-testing-needs-one-tree-per-agent.md` — the precondition on the evidence. A "suite stayed green with the check removed" datum is only trustworthy if no other writer touched the tree during that run.
