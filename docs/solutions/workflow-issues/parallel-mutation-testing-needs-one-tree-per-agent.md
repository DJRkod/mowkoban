---
title: "Parallel mutation testing needs one working tree per agent"
date: 2026-08-22
category: workflow-issues
module: pr-review-workflow
problem_type: workflow_issue
component: development_workflow
severity: high
root_cause: test_isolation
resolution_type: workflow_improvement
applies_when:
  - "Dispatching multiple review or verification agents concurrently against a single shared git checkout"
  - "A reviewer edits a source line to break a guard, runs the suite, then restores the line"
  - "Any agent in a parallel fan-out writes to the working tree rather than only reading it"
  - "A review round reports a vacuous-guard finding that nobody has yet reproduced serially"
  - "Choosing between a git worktree per agent and serializing the step that mutates files"
symptoms:
  - "A reviewer reported that a test still passed with its guard deleted, and the same mutation failed correctly every time when rerun serially"
  - "Ten review subagents ran concurrently in one checkout while three of them independently mutated source files"
  - "One agent's restore wiped another agent's live mutation mid-suite, so the suite loaded an intact guard"
  - "A phantom P1 vacuous-guard finding survived triage because its output was indistinguishable from a real result"
  - "Cross-contamination can equally certify a vacuous guard as sound, so the same harness produces both false alarms and false confidence"
related_components: [testing_framework, tooling]
tags: [mutation-testing, parallel-agents, git-worktree, working-tree-isolation, code-review, false-positive, verification-harness, test-isolation]
---

# Mutation testing writes to the tree — isolate it or serialize it

## Context

`docs/solutions/best-practices/falsifiable-verification-guards.md` establishes the move at its step 1: break the protected mechanism, watch the guard turn red, restore it. `docs/solutions/workflow-issues/verification-claims-must-match-what-was-falsified.md` bounds what such a result licenses — one site, one mechanism, one fixture, one tree. Both docs assume the tree was exclusively yours for the duration of the run. This one is about the case where it was not, and where nothing in the output said so.

The instance is a `/ce-code-review` round on PR #35 (`b9b4c40`, "feat: show the all-player move average on the result screen", reachable from `main`). Per this session's account, that round dispatched ten review subagents **concurrently against a single shared working tree**, and three of them independently reached for mutation testing: edit a source line to break a guard, run `vitest`, read the result, restore the line.

The output was a **P1 finding that did not exist**: a reviewer reported that a race-guard test still passed with the guard deleted — the textbook signature of a vacuous guard, and precisely the signature the falsifiability doc exists to hunt. It was an artifact of the harness. The same mutation, replayed serially many times over (this session's count was 85), failed correctly every time.

The guard in question is real and is in the tree. `services/api/src/score/routes.ts:574-582` issues the TTL-replacement `PutCommand` under `ConditionExpression: 'attribute_not_exists(identityId) OR expiresAt <= :nowSec'` (`:579`), because the strongly consistent recovery read at `:539` closes the common race but read-then-write is still not atomic. Its mechanism test is `services/api/test/score.test.ts:978-1013`: it drives a genuinely expired anonymous row so the replacement branch actually runs, filters the captured ops for a `results` `put` whose `ConditionExpression` mentions `expiresAt` (`:1000-1005`), asserts exactly one (`:1006-1009`, message "the TTL-replacement Put lost its guard — a stale read can now re-bump"), and pins the string verbatim at `:1010-1012`.

That coupling is what makes the phantom diagnosable in hindsight and undiagnosable in the moment: the assertion is tied to the production line by **string identity**. Delete `:579` and the filter matches zero ops, so `toHaveLength(1)` fails. Deleting the guard can only make that test redder — it cannot produce a pass. A clean run could not have produced the reported result, and that fact is what pins down the mechanism in *Why This Matters* below.

> **A miscount, recorded — three times.** The draft of this section claimed the condition string appears in "exactly two" places. The first correction said three and named the wrong three. The second called all of them verbatim, which they are not.
>
> Counted properly: a verbatim search of the tracked tree finds **three** occurrences outside this doc — `routes.ts:579`, `score.test.ts:1011`, and a prose quotation in the sibling doc at `verification-claims-must-match-what-was-falsified.md:65`. Only the first two are executable. A **fourth** mention exists that no verbatim search will ever match: `services/api/test/fakes/ddb.ts:157-159` wraps the string across three comment lines.
>
> Every one of those errors came from tooling rather than carelessness. `ddb.ts` carries NUL bytes, so plain `grep` reports `Binary file … matches` and skips its contents; a `--include=*.ts` filter hides the sibling doc's prose copy; and a substring search that happens to end before a line break silently reclassifies a wrapped mention as a whole one. `git grep --text` across all file types, with the full string, is what resolves it. The forensic argument is unaffected — comments and prose quotations are not executable, so the two-site coupling stands — but a count offered as evidence was wrong three times, in a doc about verification evidence, twice while correcting itself. Two of the four mentions are prose, which is the sibling doc's own "prose" axis surfacing inside the evidence for this one. All counts here are over the **tracked** tree; `.claude/worktrees/` holds further copies and is gitignored.

**The distinction from the sibling doc is worth stating precisely.** `verification-claims-must-match-what-was-falsified.md` is about a *sound result read too widely*: where a mutation result existed at all, it was validly obtained, and the write-up then claimed more territory than the experiment covered. (Only two of its five axes are about mutation results; its prose and tree axes are reachable only by reading.) This doc is the layer beneath — the *result itself was manufactured by the harness*. Scope discipline does not help here. Bounding a corrupted result to exactly one site, one mechanism, and one fixture still leaves a wrong answer about that one site. The two failures compose: you can scope a phantom perfectly.

`AGENTS.md` says nothing about subagent dispatch, parallelism, or worktrees. It documents the knowledge store, the invariants that trip newcomers, and the four checks that constitute the bar (`:21`) — `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm --filter @mowkoban/web e2e`. Nothing tells a dispatching agent that one of those commands is unsafe to run concurrently with another agent's edits. The isolation mechanism, meanwhile, already exists and has been used: `.claude/worktrees/` holds 21 `agent-*` directories, each a full checkout with its own `node_modules`. None carries a `.git` link file and `git worktree list --porcelain` registers only the main checkout, so these are pruned remnants rather than live worktrees — but they are evidence the per-agent-checkout path is available and has been taken before. `.claude/` is gitignored (`.gitignore:2`).

## Guidance

**Classify every verification step as a read or a write against the working tree, and let that classification — not the step's label — decide whether it may run concurrently.**

Mutation testing is a write. It reads as verification, it is filed under review, and it is described in prose as "checking" something, but mechanically it is:

```
edit routes.ts:579                  # write
pnpm --filter @mowkoban/api test    # read, of a tree another agent may also be writing
restore routes.ts:579               # write
```

Three writes and a read, all against shared state, with no lock and no announcement. Two agents doing this at once are two threads mutating one variable.

The rule has three parts.

### 1. Read-only review parallelizes; do not over-correct

The corrective here is not "stop parallelizing review." Most of what a reviewer does — reading files, grepping, tracing call paths, diffing, reasoning about whether a `ConditionExpression` covers the race its comment claims — touches nothing on disk and is safe to fan out ten ways. That fan-out is the reason a ten-reviewer round is affordable at all. Narrowing it because of this incident would cost far more than the incident did.

The boundary sits at **writes to the tree**. What crosses it is not always obvious, which is the difficulty: beyond mutation testing itself, all of these do —

- running a formatter or an autofixer (`--fix` on a linter)
- a codegen or schema-generation step
- `pnpm install` (touches `node_modules/`, and can touch `pnpm-lock.yaml`)
- anything that writes build output, coverage reports, or generated fixtures
- applying a suggested fix "just to see if it typechecks"

The fourth entry is the one that spreads: if the runner emits coverage or build artifacts, then even an *unmutated* test run is a write, and the safe-looking baseline command is a hazard too. Check what a runner emits before calling it inert rather than assuming.

### 2. Falsification requires isolation or serialization — pick one explicitly

Two mechanisms work, and the choice is a cost decision, not a correctness one.

**Isolation.** Give each agent its own checkout. `git worktree add` is the cheap form and the one this repo already has plumbing for under `.claude/worktrees/`. Cost is disk and, in a pnpm monorepo, an `install` per worktree — the 21 remnant directories each carry their own `node_modules`. Isolation is the right default when the mutating work is substantial or when several agents need to mutate at once.

**Serialization.** Let exactly one agent hold the mutation privilege for the round, or run the mutation pass after the read-only fan-out has finished and reported. Cost is wall-clock. This is the right choice for the common shape: nine reviewers reading, one falsifying.

What does *not* work is the implicit third option — hoping the windows do not overlap. The overlap window for a mutation cycle is the full duration of a suite run, which for a workspace `vitest` pass is seconds to minutes. With three concurrent mutators, a collision is not a remote possibility to be waved off.

### 3. Treat a *surprising* mutation result as a harness question before a code question

A mutation that comes back green when you expected red is exactly the signal the falsifiability doc tells you to chase — and it is also the signature of contamination. Before writing it up as a P1, establish that the experiment was clean at both ends:

```sh
git status --porcelain    # BEFORE: is anything on disk that you did not put there?
# ... make the mutation, run the suite ...
git diff --stat           # AFTER: is your mutation still there?
```

The **after** check is the one that catches the shape seen here. Contamination that fabricates a green happens *during* the run: your pre-flight status was clean, and stays clean, because the interfering agent restored the file — including your edit. The only local evidence is that your mutation is gone when the suite finishes. The **before** check catches the other direction, where a foreign mutation is already live when you start.

Then re-run it serially, in isolation, more than once. The 85-run replay this session performed is more repetition than the situation needed — a handful of clean serial runs would have settled it — but the principle holds: a claim that a guard is vacuous is a strong claim, and it costs a minute to run the mutation again with nobody else in the tree.

## Why This Matters

**The corruption is bidirectional, and the dangerous direction is the silent one.**

*False alarm — what happened here.* Agent B deletes a real guard and runs the suite. Agent A, mid-cycle on its own mutation, restores the file — a broad `git checkout --` or `git stash` that wipes B's edit along with A's. B's suite loads the **intact** guard and goes green. B reads "I deleted the guard and the test still passed," which is the textbook vacuous-guard signature, and files a P1. This is the expensive-but-survivable direction: a P1 announces itself, somebody investigates, a chunk of a review round burns, and eventually nothing is found wrong with the code.

*False confidence — the other direction.* Agent B deletes a guard that is **genuinely vacuous**. Agent A's unrelated mutation is live on disk and reddens the suite for reasons of its own. B sees red, concludes the guard is live and load-bearing, and certifies it as falsifiable with a mutation result attached as evidence. Nothing prompts anyone to look again, because the finding is a confirmation rather than an alarm. This direction produces no investigation and leaves no trace in the review report.

Note the asymmetry in what causes each. The false alarm needs another agent to **restore**; the false confidence needs another agent to **mutate**. Both are ordinary steps of the same cycle, which is why neither is avoidable by being careful about only one of them.

The two directions are not distinguishable from their output. A pass/fail line reports what the runner observed; it carries no provenance about which bytes were on disk when the module was loaded, and it cannot, because the runner has no notion that a second writer exists. So the trustworthiness of the result is not a property of the result — it is a property of the harness, established before the run or not at all.

That is what makes this worse than an ordinary flaky test. Flakiness is usually visible as inconsistency across runs. Here, a single reviewer performing a single mutation gets a single clean-looking answer, in either direction, with no local evidence that anything is wrong.

There is a second-order cost specific to this repo's practice. PR #35 leaned heavily on mutation testing — the sibling doc records that the defects in its *executable* code were found by breaking something and watching a test, while two of its five axes were reachable only by reading. A method carrying that much weight has to be trusted, and trust in it is exactly what a contaminated run spends. A phantom P1 in a mutation-heavy culture does not just waste a review round; it teaches the next reviewer to discount the method's alarms.

## When to Apply

Apply the read/write classification whenever more than one agent, process, or person will touch a checkout in an overlapping window.

**Full force — isolate or serialize:**

- Any mutation-testing pass, whether framed as verification, review, or "just checking whether this test is real."
- Multi-agent review rounds where the agents' instructions permit editing, even if editing is not the point. The three mutators here were not asked to mutate; they reached for it because it is the repo's documented practice.
- A verification step that runs a formatter, a codegen step, `pnpm install`, or anything that writes build output — the classification is about what the command does, not what it is for.
- Any concurrent run where one participant is a human editing in an IDE. A human saving a file mid-suite is the same hazard with a slower clock and no audit trail.

**Less force — the concern is real but the cost usually isn't worth isolation:**

- A single agent doing mutation work alone in a checkout. Serial by construction; the discipline that matters there is `git status --porcelain` at the end, so a mutation left behind is not mistaken for the code under review (the sibling doc's tree axis).
- Read-only fan-out with no mutating participant at all — ten agents grepping and reasoning. Safe, and the case not to over-correct.
- Suites with genuinely isolated per-run temp state and no source reads from disk at assert time. Rare enough that it is worth verifying rather than assuming, and in a monorepo where the runner resolves modules from the shared tree, it does not apply.

**Not the concern here:**

- Test-level parallelism *inside* one suite run (`vitest`'s own workers). That is one process's concurrency model, and it does not involve two independent writers editing sources.

## Examples

**The phantom P1 — before and after**

- Before: ten reviewers dispatched concurrently into one checkout. Three ran mutation cycles on overlapping schedules. One reported that the TTL-replacement race guard's test passed with the `ConditionExpression` deleted — a vacuous-guard finding at P1. The tree shows this is structurally impossible in a clean run: the filter and assertion at `score.test.ts:1000-1012` select ops carrying an `expiresAt` condition, assert exactly one, and pin the string, and that string has only one executable home besides the assertion — `routes.ts:579`. Delete the production line and the filter matches zero ops, so the test fails.
- After: the same mutation, replayed serially, failed every time. The finding was withdrawn. The guard at `routes.ts:579` is unchanged and the test at `score.test.ts:978-1013` is unchanged, because there was never anything to fix in either.

**The mutation, made reproducible**

The cycle a reviewer actually runs, in a form that leaves an audit trail:

```sh
# portable Node first — this repo's toolchain (auto memory [claude])
export PATH="$HOME/AppData/Local/node-portable/node-v24.19.0-win-x64:$PATH"

git status --porcelain            # MUST be empty before you start
# delete the ConditionExpression at services/api/src/score/routes.ts:579
pnpm --filter @mowkoban/api test
git diff --stat                   # your mutation, still there and nothing else
git checkout -- services/api/src/score/routes.ts
git status --porcelain            # empty again
```

Both `git` checks are the cheap part and the part that gets skipped. The post-suite `git diff --stat` is the one that would have caught this incident: it shows your mutation missing, because someone else restored the file while your suite was reading it.

**Isolation, when more than one agent must mutate**

```sh
git worktree add ../mowkoban-review-a HEAD
git worktree add ../mowkoban-review-b HEAD
# each agent installs and runs entirely inside its own path
```

This repo already does something equivalent under `.claude/worktrees/` — 21 `agent-*` full checkouts, gitignored via `.gitignore:2`, none currently registered with git. The mechanism is present; what was missing on PR #35 was the rule that says falsification work has to use it.

**Serialization, the cheaper common case**

Nine reviewers read-only, one mutation pass afterwards, run by a single agent holding the privilege for the round. No worktrees, no extra `node_modules`, and the fan-out keeps its speed advantage where the work is genuinely read-only.

**Where the classification is not obvious**

- Reading `routes.ts` and reasoning about whether `:579`'s condition covers the race its surrounding comment claims — read. Parallelizes.
- Running `pnpm --filter @mowkoban/api test` unmutated to see the current state — a read of sources, but a write if the runner emits coverage or build artifacts. Check before treating it as safe.
- Deleting `:579` and running the same command — write. Does not parallelize.

All three look like the same activity in a review report. The third is unambiguously the hazard; the second is a hazard or not depending on a property of the runner that the review report does not record.

## Related

- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the family hub, and the doc that makes mutation testing this repo's default verification move. Its step 1 (`:35`) prescribes the break/observe/restore cycle with no precondition about who else can write to the tree; this doc is the operational precondition for running that cycle in a multi-agent setting. That doc's "When to Apply" enumerates axes on which a run can certify nothing despite sound assertions — wrong environment (`:94`), wrong command (`:95`), wrong data source (`:99`). This adds the missing one: wrong tree, because it was not exclusively yours. Those existing axes cover a harness that *cannot reproduce* a failure; this is a harness that *fabricates* one.
- `docs/solutions/workflow-issues/verification-claims-must-match-what-was-falsified.md` — the closest sibling, from the same PR #35 cycle (merged as PR #36). That doc asks what a result licensed, assuming the result was real; this one asks whether the result was real. Its licensed sentence (`:47`) ends "in this exact tree" — under concurrent agents the tree is not a single state for the duration of a run. Its tree-axis prevention (`:97`, `git status --porcelain` clean at session end) does not detect this failure **when the interfering agent restores cleanly**, which is the case here: the status was clean afterwards while the phantom was already recorded. A crashed or abandoned mutator would leave a dirty tree the session-end check does catch. Sharper still: that doc's rule (`:121`) to treat a green mutation as a finding rather than confirmation is exactly the rule contamination exploits, because contamination manufactures the green-mutation signature.
- `docs/solutions/best-practices/local-rehearsal-of-a-ci-gate-is-not-the-gate.md` — the same shape on a different variable: a verification whose output looked exactly like a real result while the thing that actually executed was not the thing claimed. There the substituted variable was the command; here it is the tree state during the run. In both cases the output cannot reveal its own invalidity, which is what makes the failure survive review.
- `docs/solutions/design-patterns/rerunnable-production-data-resize-pipeline-command.md` — the same hazard in the data plane, and the precedent for the remedy: that command guards every write conditionally because a concurrent writer can invalidate a read, and `docs/runbook.md:136` simply forbids concurrent `generate` runs. A read-modify-write over a shared git tree is the same pattern with no conditional-write primitive available, which is why the remedy has to be isolation or serialization.
- PR #35 (`b9b4c40`) — the all-player average feature and the review rounds that produced both this learning and its sibling. The race guard is `services/api/src/score/routes.ts:539` and `:574-582`; its mechanism tests are `services/api/test/score.test.ts:942-1013`.
- `AGENTS.md` — currently silent on subagent dispatch, worktrees, and which of its four checks (`:21`) are safe to run concurrently. That silence is the gap this doc names.
