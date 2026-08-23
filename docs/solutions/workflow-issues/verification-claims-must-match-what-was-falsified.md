---
title: A falsification proves one guard, one defect, one fixture
date: 2026-08-22
category: workflow-issues
module: pr-review-workflow
problem_type: workflow_issue
component: development_workflow
severity: medium
applies_when:
  - "Falsifying one guard among several structurally similar call sites and generalizing the result to all of them without testing each"
  - "A test goes red after a mutation and the reason it went red has not been confirmed to be the mechanism you intended to guard"
  - "A fixture pairs two counters, ids, or fields that happen to be numerically or referentially identical, so swapping the wrong one still passes"
  - "Reporting a fix as applied in a commit message, PR body, or review response before confirming the diff actually contains it"
  - "Writing a comment or docblock that asserts a behavior, log field, runbook step, or precedent that was not independently checked against the current code"
symptoms:
  - "A falsified single call site generalized in the commit message to claim coverage of all similar sites"
  - "A review report's Applied table listed a fix that was never made in the diff"
  - "A race-guard test stayed green after its target assertion was deleted, because a different mechanism produced the same failure"
  - "A fixture's two independent counters were seeded numerically equal, hiding a wrong-pair regression"
  - "A docblock's claim directly contradicted the first line of the function body it described"
related_components:
  - testing_framework
  - documentation
tags: [verification-discipline, falsification, overgeneralization, claim-scope, code-review, mutation-testing, pr-review-rounds, false-claims]
---

# A falsification proves one guard, one defect, one fixture

## Context

`docs/solutions/best-practices/falsifiable-verification-guards.md` already establishes the move: before trusting a guard, break the thing it protects and watch it go red. PR #35 (the all-player move average) ran that move harder than any prior change in this repo — a deliberate mutation pass over nearly every guard the feature added, break/observe/restore, throughout implementation and both review rounds.

It worked, within its reach. Every defect found in PR #35's **executable code** was found by mutating something and watching a test, not by reading and reasoning. The qualifier is load-bearing and this document is the reason: items 4 and 5 below are structurally unreachable by mutation — no edit you can make turns a false comment or an unapplied fix red — so those were necessarily found by reading. An earlier draft of this sentence said "every real defect… and none was found by reading," which the list three paragraphs down contradicts. That is this document's own failure mode, committed in its opening paragraph, and it is left recorded rather than quietly corrected. And it still took two full ten-reviewer review rounds to land the change — 526 insertions of production code, 1,465 across the whole diff including tests and docs (`git show --stat` on the merge commit gives the 1,465; the 526 needs `--numstat` and a production/test split, and one binary-detected test fixture contributes 0 to both) — because the falsification pass was run correctly and then **read for more than it said**. Five defects reached review in a change whose guards had all been falsified:

1. One of three sibling call sites was mutated; all three were reported as covered.
2. A test believed to cover a new `ConditionExpression` went red — for a different reason entirely.
3. A fixture set two independent counter pairs to numerically identical values, so pointing production code at the wrong pair changed nothing observable.
4. A round-1 report listed a comment fix in its Applied table that was never made; the false comment was still in the tree in round 2.
5. Five comments asserted properties the code did not have — including one whose own doc comment claimed a field was "logged" while `log.ts` was silently dropping it.

The falsification pass has no coverage of items 4 and 5 at all, and items 1–3 are each a case of a true, verified result being generalised one step past its evidence. That gap is what this document is about. It is a refinement of the falsifiability doc, not a replacement: that doc asks *can this guard fail?*; this one asks *given that it did fail, what exactly did I learn?*

## Guidance

**A falsification licenses exactly one sentence:**

> *This test failed when this exact edit was made to this exact line, against this exact fixture, in this exact tree.*

Every clause you add beyond that sentence is inference, not evidence. Five kinds of clause get added by reflex, and each maps to one of the defects above.

### 1. Site — a mutation names one line, not a pattern

Mutating one call site tells you nothing about its siblings, even when the siblings are copy-paste identical. That identity is what makes the generalisation feel safe and what makes it wrong: an identical mapping that *forgot* the field looks exactly like an identical mapping that has it.

`apps/web/src/attempt/AttemptFlow.tsx` builds its view model at three literal object mappings — `:251` (recap on load), `:473` (already-played fallback), `:498` (fresh submit) — each ending in `...averageOf(result)` at `:258`, `:480`, and `:505`. A literal mapping silently drops any field it does not name, so each site fails independently and identically. The author deleted the first spread, saw four tests fail, and wrote it up as evidence the mapping was covered. A later reviewer deleted the fresh-submit spread instead and the whole web suite stayed green (`apps/web/test/attempt.test.tsx:1060-1061` records this in the tree: "left all 231 web tests green").

The rule: **count the sites before you mutate, then mutate each one.** Where the count is the load-bearing fact, write it into the code so the next reader inherits it — `AttemptFlow.tsx:316-321` now names all three sites in `averageOf`'s docblock and ends "All three call this."

### 2. Mechanism — red tells you *that* something matters, not *which* thing

When a test goes red after you delete a region, you have learned that the region contains something the test depends on. You have not learned that it is the mechanism you had in mind. When two mechanisms defend the same failure, the outer one masks the inner one and the test cannot tell you which fired.

In PR #35's round 2 the author added a race-guard test for the TTL-replacement path, believing it exercised the new `ConditionExpression` on the replacement `PutCommand` (`services/api/src/score/routes.ts:576-582`). Falsifying it — deleting the `ConditionExpression` — left the suite green: the strongly consistent recovery read at `routes.ts:539` produced the 409 on its own, so the condition was never reached. The root cause is environmental: `FakeDdb` is a synchronous `Map`, always strongly consistent, structurally unable to interleave two submits. Neither half of the race fix can be observed behaviourally in that harness.

The fix is to **assert the mechanism directly on the real call, and say in the test why a behavioural assertion is impossible.** `services/api/test/score.test.ts:942-976` spies the recovery `GetCommand` and asserts `ConsistentRead === true`; `:978-1013` drives a genuinely expired anonymous row so the replacement `PutCommand` actually runs, then asserts its `ConditionExpression` is exactly `'attribute_not_exists(identityId) OR expiresAt <= :nowSec'`. The behavioural test that *looks* like it covers this now carries its own scope note (`score.test.ts:921-927`): "deleting either leaves this test green. Verified, not assumed."

### 3. Fixture — a green mutation is a finding, not a null result

A mutation can only go red if the fixture makes the mutant produce a different observable value. When the fixture's inputs coincide, the correct branch and the wrong branch compute the same answer, and the mutation is not a weak signal — it is no signal at all.

`seedAgg` in `services/api/test/score.test.ts:1090` originally set `resultCount = onTimeCount` and `deviationSum = onTimeDeviationSum`, so every response test ran against an aggregate whose all-inclusive and on-time pairs were numerically identical. A reviewer repointed the fresh-submit extraction at the wrong pair and the entire API suite stayed green. The same shape had already shipped once: PR #33's tie-break fixture gave one player both the faster time and the lower id, so deleting `am.timeMs - bm.timeMs` from the three-key comparator at `services/api/src/friends/routes.ts:345` left the ordering unchanged.

Two moves close it. **Make the fixture divergent by construction** — `seedAgg` now adds four late results at +9 deviation each (`score.test.ts:1091-1103`) so the pairs cannot coincide, and its docblock at `:1082-1089` records the original defect and how it was proven. And **read a green mutation as a claim about the fixture**: it says either the mutated thing is dead code, or nothing in your data can tell the two behaviours apart. Both are findings worth chasing.

### 4. Prose — nothing you can mutate makes a false comment go red

This is the axis the falsification pass cannot reach in principle. Comments, docblocks, commit messages, PR bodies and runbook cross-references are invisible to every mutation you will ever run. A session that mutation-tested throughout shipped five false prose claims for exactly this reason.

The surface is wider than human-authored text. **A tool's own status output is prose too** — and it is believed harder, because a machine appears to be reporting rather than asserting. "Bundled validator not resolvable on this platform" is a claim about your environment, written by an author who never saw it, and no mutation will ever turn it red. In this repo it was wrong: the validator was absent because `python3` was not installed, and the message sent the reader looking for a platform limitation instead of a missing dependency (`docs/solutions/developer-experience/missing-python3-reads-as-platform-limit-not-missing-dependency.md`). The rule below applies unchanged — open the definition and read it — but the definition to open is the guard's condition, not a docblock.

The sharpest: a warn-level log call in `readAllPlayersAverage` originally passed `{ date, err }`. Neither name is in `ALLOWED_FIELDS` (`services/api/src/lib/log.ts:10-23`), and `log.ts:51` drops unlisted keys silently — so the line shipped with no context whatsoever while the doc comment above it said the failure was "logged". The full set, enumerated so the count can be checked rather than taken:

1. That log call, claiming a field was "logged" while the logger silently dropped it.
2. A comment saying the post-deploy check was in the runbook, when the runbook had zero mentions of the feature.
3. Drafts claiming the three-finisher floor delivers k-anonymity — three of them, counted here as one recurring claim rather than three defects.
4. A `Promise.all` comment citing a precedent its own handler does not have (see below — this one is still live).
5. A stale test count in a comment.

A sixth, from PR #33 rather than #35 and so outside this count: a docblock in `apps/web/src/leaderboard/LeaderboardView.tsx` reading "NOT `entries.length === 0`" directly above a body beginning `entries.length === 0 ||`. Introduced and corrected within that PR, so the merged tree carries only the corrected wording.

One of the five is **still in the tree as of this writing**, and its survival is the sharpest evidence for this axis. `services/api/src/score/routes.ts:688-689` says the `GET /result` handler "already uses the same `Promise.all` shape for its other independent reads" — it has no other independent reads; the precedent is in `POST /score/submit`. Review caught it in round 2, rated it low-confidence, and triage routed it to a soft bucket where it was never applied. A false statement about the code sat through two ten-reviewer rounds because nothing in the process treats prose as load-bearing. That is the axis, demonstrated live rather than in the past tense.

The rule: **a prose claim about code behaviour is verified by opening the definition and reading it, not by running anything.** Cite the line you read. The corrected artifacts do exactly that — `routes.ts:353-370` names `log.ts`'s allowlist and records both wrong versions; `docs/runbook.md:494-497` now genuinely contains the post-deploy check the comment points at; `services/api/src/score/allPlayersAverage.ts:36-37` ends "Do not add a comment here claiming this design delivers k-anonymity; three drafts have now done so and all three were wrong."

### 5. Tree — a fix reported as applied is not a fix applied

A falsification result is evidence about the tree it ran against, and so is a review report. PR #35's round-1 report listed "#12 — k-anonymity comment reworded" in its Applied table. The edit was never made; the false claim was still in `score.test.ts` when a round-2 reviewer found it at confidence 100. The report was the only thing anyone checked.

**Verify applied fixes by reading the tree, not the report** — and end any verification session by confirming `git status --porcelain` shows only what you intended to leave behind, so a mutation left behind cannot be mistaken for the code under review. Stated as the rule rather than as a claim about this session: an earlier draft asserted the tree "ends empty", which was a report about a state the draft could not yet observe — axis 5 applied to itself.

**This rule has a hole, and it is worth knowing precisely where.** The clean-status check catches residue left *after* a run. It does not catch another writer active *during* one. The same session that produced these five defects also produced a phantom P1 from ten reviewers sharing a checkout: an interfering agent restored its own mutation mid-suite, so `git status --porcelain` was clean at the end of every session involved while a false result had already been recorded. A clean status is evidence that you tidied up; it is not evidence that the tree held still while you were reading it. That failure needs its own control — a `git diff` *after* the suite, confirming your mutation is still there — and it is documented separately in `docs/solutions/workflow-issues/parallel-mutation-testing-needs-one-tree-per-agent.md`. Note the interaction with axis 3 below: contamination manufactures exactly the green-mutation signature that axis tells you to trust as a finding.

### Write the scope into the test

The scope of a falsification is knowledge that decays the moment the session ends. The durable form is a comment in the guard itself recording what was mutated and what happened — `attempt.test.tsx:1058-1061` ("Deleting `...averageOf(result)` from the fresh-submit handler previously left all 231 web tests green; this is the test that now fails for it"), `score.test.ts:921-927`, `seedAgg`'s docblock. Each tells the next reader precisely what the guard does and does not cover, which is the thing the review rounds had to rediscover by hand.

## Why This Matters

An overstated falsification is more dangerous than no falsification, because it converts a genuine experimental result into a licence to stop looking. "I broke it and the test went red" ends the conversation in review; nobody re-derives a claim that already carries evidence. Every one of the five defects above was shielded by that halo — the mutation was real, the result was real, and the conclusion drawn from it was wider than the result.

The cost is measurable in this session. A change of roughly five hundred production lines took two complete review rounds, and the round-2 findings were not new territory — they were the unexamined margins of round-1's own mutations: the two sibling sites the first mutation did not touch, the second mechanism the first deletion did not reach, the counter pair the fixture could not distinguish, the comment the report said was fixed.

The three axes that produce *false confidence* (site, mechanism, fixture) all share one signature: a green result treated as a non-event. Reading green as "nothing to report" is the single most expensive habit here. A green mutation is the strongest available evidence that a guard does not exist, and it costs nothing to run.

The two remaining axes (prose, tree) matter because they are structurally outside the method. No amount of mutation discipline touches them, so a team that trusts mutation testing as its verification story will ship false comments and unapplied fixes at a steady rate and never see them in a test report. Prose is the interface the next engineer reads first; a comment that lies is a defect with an unusually long half-life.

## When to Apply

Apply the scoping discipline any time you are about to report, commit, or rely on a falsification result — in a commit message, a PR body, a review reply, or your own head. Concretely:

- **A field, flag, or property is threaded through more than one construction site.** Literal object mappings, DTO builders, serializers, reducer branches, adapter layers. Count the sites first; the count is the number of mutations owed.
- **Two or more mechanisms defend the same failure mode.** A consistent read plus a conditional write; a validator plus a database constraint; a guard clause plus a type narrowing. Delete them one at a time, and expect the outer one to mask the inner one.
- **The test environment cannot structurally reproduce the failure.** In-memory fakes that are synchronous (no interleaving), single-process harnesses (no partition), fixed clocks (no expiry). Assert the call shape on the real command and state in the test why the behavioural route is closed.
- **A fixture supplies two or more independent values that a correct implementation must keep distinct.** Two counter pairs, two sort keys, two timestamps, two ids. Ask whether the fixture would produce a different observable value if the code read the wrong one; if not, the fixture is decorative.
- **A mutation comes back green.** Treat it as a finding and open a question, never as confirmation. First question: was anyone else writing to this tree while it ran? Concurrent contamination manufactures this exact signature, so the rule is a standing invitation to file a phantom unless the run was isolated.
- **A tool reports that a check could not run.** Read what it names. A message blaming a platform or an environment is an inference; a message naming a missing dependency is an observation. Confusing the two turns an install into a documented constraint.
- **A comment, docblock, PR body, or runbook line makes a factual claim about code behaviour** — that a field is logged, that a check exists elsewhere, that a property is guaranteed. Open the definition and cite the line. This applies especially to claims about *security or privacy* properties, which are the easiest to assert and the hardest to falsify by test.
- **A review report says a fix was applied.** Read the file.

## Examples

**Site — one mutation, three claims**

- Before: deleted `...averageOf(result)` from the recap-on-load mapping, saw four failures, and reported "recap mapping site dropped -> 4 tests fail" as evidence the mapping was covered. Deleting the fresh-submit spread instead left the full web suite green (`attempt.test.tsx:1060-1061`).
- After: one test per site — `attempt.test.tsx:979` drives the field through `fetchResult` to the recap, `:1057` (`F1`) through a fresh submit to the result screen, `:1074` through the 409 already-played fallback. Re-verified against the current tree: with all three spreads present the web suite is 241/241 green; deleting `...averageOf(result)` at `AttemptFlow.tsx:505` produces **exactly one** failure — `attempt.test.tsx:1070`, "the fresh-submit mapping site dropped the field" — and 240 still pass. (Both the line numbers and the counts moved once already, when an unrelated copy change landed between this doc being written and merged; the mutation was re-run rather than the numbers re-derived by arithmetic.) That single-failure result is itself the rule in miniature: this mutation proves this one guard catches this one defect, and says nothing about the other two sites.

**Mechanism — red for the wrong reason**

- Before: a behavioural race-guard test on the TTL-replacement path, believed to cover the new `ConditionExpression`. Deleting the condition left the API suite green; the `ConsistentRead` at `routes.ts:539` was producing the 409 alone.
- After: the behavioural test keeps its outcome assertion and gains a scope warning (`score.test.ts:917-940`, comment at `:921-927`), and two mechanism tests assert the real calls — `ConsistentRead === true` on the recovery `GetCommand` (`:942-976`) and the exact `ConditionExpression` string on the replacement `PutCommand`, reached by driving a genuinely expired anonymous row (`:978-1013`). The test names carry the distinction ("the recovery read is consistent and the replacement Put is guarded"), so the pair reads as mechanism assertions rather than behavioural coverage.

**Fixture — two keys that agreed**

- Before: `seedAgg` set `resultCount = onTimeCount` and `deviationSum = onTimeDeviationSum`. Repointing the fresh-submit extraction at the all-inclusive pair changed no observable value; the whole API suite stayed green.
- After: `seedAgg` (`score.test.ts:1090-1104`) adds four late results at +9 deviation, so the pairs diverge by construction, and its docblock records both the original defect and the mutation that exposed it. The end-to-end cross-path test at `:1397` goes further — no `seedAgg` at all, four real submits with per-player deviations plus one deliberately late result, so the `ALL_NEW` write path and the `ConsistentRead` read path are compared as two independent retrieval mechanisms rather than one helper against itself (`:1408-1410` explains why the older resubmission-equals-`GET /result` test is not that invariant).
- Same shape, earlier PR: PR #33's tie-break fixture gave one player both the faster time and the lower id, so deleting the middle key of `am.moves - bm.moves || am.timeMs - bm.timeMs || byId(a, b)` (`services/api/src/friends/routes.ts:345`) left the ordering unchanged. `apps/web/test/hidden-optimal.test.tsx:133-139` now states the corrective as a fixture rule: the viewer's own row is always present and its numbers are "deliberately DIFFERENT" from the other player's, so a leak cannot be mistaken for a legitimate value.

  *That line number has now been wrong three times in one week* — `:382`, then `:327`, then `:345` — without the comparator itself ever changing. Once when an endpoint above it was deleted, once when a comment block above it was added, and once before that. Each correction was made carefully and was obsolete within hours. The lesson is not "check line numbers harder": it is that a line number is a fact about everything ABOVE the thing you are citing, so it decays on edits that have nothing to do with your claim. Anchor on the name (`the three-key comparator in the leaderboard route`) and treat the number as a convenience that is expected to rot.

**Prose — a comment no mutation can falsify**

- Before: `ctx.log.warn('all-players-average-read-failed', { date, err })`, under a doc comment stating the failure was logged. Neither key is in `ALLOWED_FIELDS` (`log.ts:10-23`) and `log.ts:51` drops unlisted keys silently, so the event shipped with no context. A second draft used `{ table, error }` — real output, but no way to correlate it to a request.
- After: `routes.ts:365-370` logs `{ table, identityHash, count, error }`, all four allowlisted, and the comment at `:353-364` names the allowlist, records both wrong versions, explains why `count: 1` is needed (a failed read and a below-the-floor suppression are indistinguishable on the wire), and points at the runbook section — which now actually exists at `docs/runbook.md:494-497`.
- Same axis, the claim that survived three drafts: `allPlayersAverage.ts:20-38` now documents why `MIN_ON_TIME_FINISHERS = 3` (`:41`) is a bound on *accidental* exposure only — `POST /score/submit` accepts any client-supplied 32-hex `anonId` on pattern match alone, so one actor can manufacture finishers 2 and 3 and solve for the first genuine score — and closes with an explicit instruction not to reintroduce the k-anonymity claim.

**Tree — a fix reported but not applied**

- Before: round 1's Applied table listed "#12 — k-anonymity comment reworded". The edit did not exist; the false comment was still in `score.test.ts` when round 2 found it.
- After: the comment now states the negative directly (`score.test.ts:1031-1036`: "NOT a k-anonymity guarantee, and NOT the only route to the floor — an earlier version of this comment claimed both") and defers to the header in `allPlayersAverage.ts`. Applied-fix claims are verified by reading the file, and the session ends with `git status --porcelain` empty.

## Related

- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the parent practice. That doc establishes *run the mutation*; this one bounds what the mutation's result licenses. Its "silent-pass" question ("can this go green while the real thing is red?") is the input to this doc's question ("it went red — red for what, where, and against which data?").
- `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md` — the composition axis: two individually falsifiable guards leaving the relationship between them untested. Cited by name in `services/api/src/score/allPlayersAverage.ts` and the reason the cross-path invariant test at `score.test.ts:1397` exists.
- `docs/solutions/best-practices/user-facing-copy-is-a-tested-contract.md` — the counterpart for prose that *can* be tested: user-facing copy is pinned by assertions on the commitment rather than the phrasing (`attempt.test.tsx:1009-1029`). The prose axis in this doc is the residue — comments and reports, which no assertion reaches.
- `docs/solutions/workflow-issues/parallel-mutation-testing-needs-one-tree-per-agent.md` — the layer beneath this one. This doc takes the falsification result as a true observation and bounds what may be inferred from it; that one attacks the observation itself, where a concurrent agent corrupted the datum so that even a perfectly scoped inference is wrong. The two failures compose — you can scope a phantom perfectly. It also marks the limit of axis 5's prevention rule: a clean `git status` at session end cannot detect an interfering agent that restored cleanly.
- `docs/solutions/developer-experience/missing-python3-reads-as-platform-limit-not-missing-dependency.md` — axis 4 (prose) instantiated in machine-generated text. A fallback branch claiming "not resolvable on this platform" is an unfalsifiable claim about the environment with higher default credibility than any comment, and it was wrong: the real cause was an uninstalled interpreter behind a guard that tested for the script file instead.
- PR #32, PR #33, PR #35 (DJRkod/mowkoban) — #35's two review rounds are the primary evidence; #33 supplies the tie-break fixture instance and the `aloneOnBoard` docblock; #32 is the adjacent leak fix from the same session.
