---
title: "A line-number citation rots into a plausible lie: anchor on the name"
date: 2026-09-20
category: best-practices
module: docs/solutions (knowledge store maintenance)
problem_type: best_practice
component: documentation
severity: medium
applies_when:
  - "Writing a doc, comment, or plan that cites source with `file:line`"
  - "Reviewing a citation that resolves cleanly — the file exists and the line is in range"
  - "Running a maintenance pass over a body of docs and deciding what counts as drift"
  - "Building a checker for citation health"
tags: [documentation, citations, knowledge-store, drift, maintenance, compounding, refresh]
related_components: [docs_solutions, concepts, runbook]
---

# A line-number citation rots into a plausible lie

## Context

A refresh over this repo's 28 learnings checked 419 source citations. **Zero were broken.** Every cited file existed; no line number ran past end-of-file. A link checker would have reported the corpus healthy.

Roughly two hundred were wrong.

They were wrong the way citations are usually wrong: the cited construct had moved a few lines, or a few hundred, and the anchor now landed on something else in the same file. The something else was rarely a blank line. It was `skippedHorizon: []` where the doc claimed a wrong-size predicate. It was a spec hook where the doc claimed a bounded walk. It was a `constructor(` where the doc claimed an SSM parameter read.

That is the failure mode worth naming. **A dead link announces itself. A drifted line number does not** — it resolves, it lands on real code in the right file, and it reads as though the document is describing what you are looking at. A reader who follows it does not get an error; they get a wrong idea, with a citation vouching for it.

## Guidance

**Anchor on the name, not the number.** Cite the function, the constant, the `describe` block, the CSS selector, the heading. Those move with the thing they name. A line number is a fact about *everything above* the construct you are citing, so it decays on edits that have nothing to do with your claim — a docblock added two hundred lines earlier moves your anchor and tells you nothing.

This repo already said so once, in `docs/solutions/workflow-issues/verification-claims-must-match-what-was-falsified.md`, which prescribes naming the construct and treating the number as "a convenience that is expected to rot." That refresh was the rule's third independent confirmation. It is banked here on its own so it stops being a footnote inside a doc about something else.

**Keep the number where it is load-bearing, and only there.** Three cases earn one:

- A **range you quote verbatim** — the number bounds the quote, and a reader can check the quote against it.
- A **runnable recipe** — but see below, because this is also where drift does the most damage.
- A **file with no stable names** — generated code, a config blob, a data file.

**A recipe that cites a line number is a trap.** The sharpest instance in this corpus: a doc's Examples section read *"change line 34 of `holdsLiveResult.ts`"*. That file later grew a 24-line docblock, so line 34 became prose. Following the recipe edits a comment, the mutation does nothing, the guard stays green, and the reader concludes the guard is sound. A recipe is executed rather than read, so it fails silently in a way prose does not. Name the construct: *"change the `liveItem(...)` return."*

**For code you do not control, quote instead of anchoring.** One doc here documents a patch to a vendored file in a version-pinned plugin cache. It gives no line numbers at all — it quotes the patched lines and supplies a grep that returns empty when the patch is gone. Nothing about that doc can rot from an edit it cannot see, and the grep is a check a reader can actually run.

**When a whole subsystem moves, strip the numbers rather than re-pointing them.** One doc here carried 37 citations into a file whose engine had been extracted wholesale into a new module; 33 pointed at unrelated code. Re-anchoring all 33 would have been hours of work producing citations that were accurate for about a month. The honest repair was a note at the top saying where the code went, and removing the false precision from the rest.

## Why This Matters

The cost is not the broken reference. It is that **a resolving citation is treated as verified.** Reviewers, agents, and future readers all treat `file.ts:76` as a claim someone checked, because at some point someone did. Nothing in the citation records when.

That makes drift compound in a specific way: the doc gets cited by another doc, the claim gets repeated in a plan, the plan gets implemented — and the original anchor has been pointing at the wrong thing for months. Two documents in this corpus had already re-cited a runbook entry that had moved twice, each copying a number that was wrong when they copied it.

**Mechanical checkers do not catch this, and will tell you the corpus is fine.** File-exists and line-in-range are the two properties that survive a refactor. If you build a checker, check the *content*: does the anchored line look like scaffolding — a closing brace, a blank line, a comment continuation? That heuristic found nine of the worst cases here in one pass. It is crude and it has false positives on cited ranges, but it beats the two checks that always pass.

And check what your checker actually matches. The first sweep in this refresh reported zero drift across all 28 docs. Its pattern required a repo-relative prefix; most citations in these docs are bare filenames, which is the convention after a full path has been given once. The checker was measuring a subset and reporting it as the whole. **A clean result from a checker you have not tried to break is the same class of thing as a guard nobody has mutated** — see `docs/solutions/best-practices/falsifiable-verification-guards.md`.

## When to Apply

- Writing any citation in a doc, a plan, or a source comment. Reach for the name first; add a number only for the three cases above.
- Reviewing a doc whose citations resolve. Resolving is not evidence. Spot-check two anchors against what the prose claims they show.
- Maintaining a body of docs. Budget for content accuracy over anchor accuracy — a doc making a false claim in prose is worse than one whose line numbers are stale, and the prose errors are the ones a checker will never find.
- Writing a recipe, a runbook step, or a mutation instruction. Never cite a line number in something meant to be executed.

## Examples

**The heuristic that worked.** For every citation with a line spec, read the anchored line and flag it when it is a bare brace, a blank line, or comment scaffolding — the shapes code lands on when the real construct has moved away. Across 175 line-anchored citations this surfaced 14, of which about half were genuine misses and the rest were range-starts where a brace is expected. A signal-to-noise ratio worth having, from a check that takes seconds.

**What a stale anchor looks like when it is working against you.** A doc described three maintenance walks and cited a predicate in each. All three anchors resolved. All three landed on a field in a report literal a few lines away — `skippedHorizon: []`, `skippedPublished: []` — in exactly the file the prose named. Nothing about following those citations feels like an error.

## Related

- `docs/solutions/workflow-issues/verification-claims-must-match-what-was-falsified.md` — states this rule first, as one bound among several on what a red test proved. This doc is that paragraph promoted, because the rule kept re-confirming itself and was hard to find where it was.
- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the checker that reports a clean corpus is a guard nobody has tried to break. The same question applies: what change would make this report a problem?
- `docs/solutions/workflow-issues/repair-rounds-narrow-attention-to-the-named-defect.md` — an enumeration frozen into prose is the same decay in a different shape: it was a measurement, it reads as a property, and nobody re-runs it. That doc's own worked example had gone stale for exactly this reason.
- `docs/solutions/runtime-errors/a-shared-codec-is-not-a-shared-error-handler.md` — the counter-example done right: a vendored file, quoted rather than anchored, with a grep that detects the patch's absence.
