---
title: Reviewer agreement is not evidence about an external system
date: 2026-09-15
category: workflow-issues
module: pr-review-workflow
problem_type: workflow_issue
component: development_workflow
severity: high
applies_when:
  - "Reviewers disagree about how a third-party service responds and the tiebreak is which side has more reviewers on it"
  - "A review panel splits evenly on an external API's semantics and the tie is broken by escalating to another reasoner"
  - "A consensus forms about the behaviour of a service no test in the repo actually exercises"
  - "Writing a code comment that explains WHY an external system behaves the way it does"
  - "About to write verified, cannot, or never about an API nobody in the loop has called"
  - "A one-command probe against the live system exists and has not been run"
symptoms:
  - "A reviewer majority asserted an external API's semantics and neither side had called the API"
  - "A panel split evenly, the tie was broken by a validation pass, and the tiebreak went to the wrong side"
  - "A commit message correctly disclosed NOT VERIFIED AGAINST AWS while its code comment asserted the same mechanism as settled fact"
  - "A fix shipped on a stated mechanism whose own falsifiable prediction, once finally run, came out backwards"
  - "A verification command handed over with a literal placeholder still in it was run verbatim, and the empty result read as confirmation"
related_components:
  - documentation
  - testing_framework
tags: [code-review, multi-agent-review, verification-discipline, external-systems, aws, cloudwatch, dynamodb, false-consensus]
---

# Counting reviewers is not observing AWS

## Context

PR [#48](https://github.com/DJRkod/mowkoban/pull/48) went through three rounds of
multi-reviewer code review. Two of its findings turned on how an AWS service
behaves. Neither was settled by observing AWS until well after the code shipped,
and in the meantime both were adjudicated by counting reviewers — once
correctly, once not.

**Case A, DynamoDB.** Round two. I had written that a `GetItem` whose
`ProjectionExpression` matches none of an existing row's attributes returns no
`Item` key at all. Four of six reviewers said it returns an `Item` that is
present but empty. Nobody on either side had called the API, and the round-two
commit (`cf7b422`) recorded the standoff honestly — "nobody has checked either
claim against a real table" — then did the one defensible thing with it: it
declined to encode either belief. The disclosure gate stayed unprojected, and
the DynamoDB test fake was made to *throw* on that case rather than pick a side.

What ended the argument was going outside the panel. First AWS's own GetItem
reference, read rather than recalled (`5fa17ae`: "settled by reading AWS's
documentation rather than by argument"), and later a live
`aws dynamodb get-item` during the production deploy, which returned:

```
{ "Item": {} }
```

Present, and empty. Only a non-matching KEY omits `Item`. The four were right
and I was wrong, and `docs/runbook.md` banks the result: "Six reviewers had split
4-2 on it; one `aws dynamodb get-item` ended the argument." The gate is now
projected (`holdsLiveResult`, `services/api/src/score/holdsLiveResult.ts`), the
behaviour — now both documented and observed — is encoded in the fake's `doGet`
(`services/api/test/fakes/ddb.ts`), and a test names it so it cannot be
re-argued (`services/api/test/fakes-ddb.test.ts`).

**Case B, CloudWatch.** Round three, and not a consensus at all: the panel split
**3-3**. Three reviewers flagged the new alarm's filter pattern
`{ $.event = "routes-uploaded" }` as unable to ever match; three others cleared
it. A validation pass broke the tie toward the flaggers, and so did I.

The mechanism the flaggers offered was specific and plausible: a JSON filter
pattern applies only when the *stored* log event is itself valid JSON, and under
the Node runtime's default Text format CloudWatch stores the runtime's own
`<timestamp>\t<requestId>\tINFO\t` prefix wrapped around the application's JSON,
so `$.event` never resolves. The fix (`2bf93bd`) switched to a quoted term
pattern.

That commit message was scrupulous about what it had *not* done. It carried a
heading reading `NOT VERIFIED AGAINST AWS`, said the fix "rests on the documented
mechanism plus the runtime's logging behaviour, not on an observation," and
supplied the exact command to settle it. It also made a falsifiable prediction:
running that command against the *old* pattern "should return an empty" matches
array.

It came back non-empty. `aws logs test-metric-filter`, given a realistically
prefixed line, matched the original JSON pattern — with a second, control line
proving the pattern still discriminated rather than matching everything. The
three reviewers who cleared the pattern had been right all along, and the tie
was broken against them.

That probe was run in session on 2026-09-15 and, unlike the DynamoDB result, was
never written down anywhere in the tree. **This document is where it is banked.**
Which is the thesis of the document arriving a round early, and at its own
expense.

## Guidance

### Count observations, not reviewers

Reviewers drawn from one model family are one prior sampled N times. They read
the same documentation and inherit the same folklore, so their agreement
measures how *obvious* a belief is, not how *true* it is. A majority among them
about an external system is a single data point wearing a crowd's clothing.
Independence is what makes a second opinion worth anything, and reviewers who
cannot call the API are not independent of each other on that question — they
are all reading from the same text.

This cuts both ways, which is why the rule is not "distrust the majority." In
Case A the majority was right; in Case B the losing half of an even split was
right. Neither outcome was predictable from the count, and that is what "not
evidence" means.

**An even split is the loudest possible signal that nobody knows.** Case B's 3-3
was information, and the response to it was to escalate to another reasoner — a
validation pass — which is more of the same input, not new input. A tie among
people who cannot see the system is not broken by adding one more person who
cannot see the system.

### Documentation settles stated semantics; only a probe settles behaviour

The two cases divide cleanly on this, and the distinction is the practical one.

Case A was a question of **stated semantics** — what does `GetItem` return in
this situation — and reading AWS's own reference answered it completely. Nobody
had to call anything; they had to stop arguing and go read.

Case B was a question of **what this system does with this input**, and everybody
*had* read the documentation. The flaggers' mechanism was assembled from real,
correctly-quoted facts about JSON filter patterns and Lambda log formats, and the
conclusion drawn from them was still wrong. Documentation cannot answer "does
this pattern match that line," because the answer depends on details no document
enumerates. Only feeding the line to the matcher answers it.

So: reach outside the panel always. Reach for the reference when the question is
"what is this API defined to do," and for the probe when the question is "what
does it do with this."

### One probe, and the probe gets a control

For a behavioural claim about an external system, one observation ends the
argument, and almost every such claim has a cheap one:

```bash
# CloudWatch filter patterns: does this pattern match a REAL stored line?
aws logs test-metric-filter \
  --filter-pattern '{ $.event = "routes-uploaded" }' \
  --log-event-messages \
    '2026-09-15T03:28:01Z	abc-123	INFO	{"level":"info","event":"routes-uploaded","n":3}' \
    '2026-09-15T03:28:01Z	abc-123	INFO	{"level":"info","event":"something-else"}'

# DynamoDB response shapes: seed one row, then ask the real service
aws dynamodb get-item --table-name <results-table> \
  --key '{"identityId":{"S":"..."},"date":{"S":"2026-09-10"}}' \
  --projection-expression 'expiresAt'
```

The control is not decoration. A pattern that matches *everything* and a pattern
that matches *correctly* are indistinguishable when you feed them one input. The
second `--log-event-messages` entry is what turns "it matched" into "it matched
this and not that" — the same move as asking whether a test can go red, applied
to a live probe instead of a guard. The deploy notes in `docs/runbook.md` use the
identical discipline on the HTTP surface: `POST /api/v1/routes` returning 401
means the route exists only because a made-up endpoint alongside it returned 404.

### Probe a real input, not one you invented

A related trap fired here. `2bf93bd` wrote the verification command with the
placeholder `'<a real prefixed line from the API log group>'`. It was handed over
with the placeholder still in it, run verbatim, and the resulting empty `matches`
array read as confirmation of the bug — which is precisely backwards, since the
empty result came from the placeholder text not being a log line at all.

The word "prefixed" in that placeholder is load-bearing: the instruction had
correctly identified that the disputed mechanism turns on what the runtime
prepends, and that is exactly the part an invented string gets wrong. A probe
against a string you constructed tests your model of the input, not the system.
Pull a real line out of the real log group first, then probe it.

### A disclaimer in the commit message does not license certainty in the code

`2bf93bd` disclosed the gap precisely, and then wrote the unverified mechanism
into the tree as settled fact anyway: a twenty-eight-line comment above
`filterPattern` in `infra/lib/jobs-stack.ts` whose opening sentence ends "and this
is the whole reason the first version of this alarm could never fire," plus a
matching explanation in the `derives the route-upload metric from the API log
group` case in `infra/test/synth.test.ts`. The disclaimer scoped the *fix*; the
prose about the *cause* went out unhedged.

Commit messages are read once. Comments are read by everyone who touches the file
afterwards, and a confident mechanism in a comment buys itself immunity — nobody
budgets time to re-derive something that reads as settled. If a claim is labelled
unverified, it has to read as unverified everywhere it appears, or the label is
only in the place nobody rereads.

The comment's final paragraph is the part worth preserving: *"Verify before
trusting, rather than reasoning about it twice"*, followed by the
`test-metric-filter` command and "A non-empty `matches` array is the proof; an
empty one is the bug." It gave the instrument that later disproved it, and the
instrument sat unused while the reasoning above it hardened into fact. (It also
gave it slightly wrong: the command as written in the tree has the comment
block's `*` collapsed into the middle of it, so copying it verbatim will not
run.)

### When you cannot probe, ship the form that survives either answer

Both fixes here were fine on their own terms, and deliberately so. A quoted term
pattern matches under both readings of the JSON-filter question, is prefix-proof,
and catches both emission sites. `'createdAt, expiresAt'` is safe whether
`GetItem` returns an empty `Item` or none, because `createdAt` is a field every
result row carries. Choosing the shape that holds under every candidate answer is
the correct move when the observation is out of reach.

What went wrong was not the fix. It was writing the *losing* answer into the tree
as the explanation for the fix.

## Why This Matters

Half the value of a review panel is that it disagrees with you. It cannot
disagree with you about something none of its members can see. On any question
that terminates in "what does this service actually do with this input," a
ten-reviewer panel and a coin have the same standing — and the panel is more
expensive, and far more convincing.

This repo had already learned the lesson and did not apply it. (session history)
The go-live checks of 2026-08-16 found two defects no code review had caught —
three deployed CloudWatch alarms with no notification actions, and an alarm
watching a metric nothing emitted — and found them by running
`aws cloudwatch describe-alarms` against the live control plane rather than
reading the CDK source. That is the origin of
`docs/solutions/integration-issues/cloudwatch-alarms-no-actions-and-unemitted-metric.md`
and its three-leg model. `2bf93bd`'s own message notes that the route-upload alarm
was "the go-live failure this repo already banked ... rebuilt by me in a commit
whose comment cites that very document." The review round that caught the rebuild
then produced a *second* false belief about the same alarm. The original defect
and its phantom lived in the same gap: between what the code says and what AWS
does, with nobody looking.

The three-leg model needs the extension this incident supplies. Leg (b) asks
whether a metric has an emitter. For a log metric filter the emitter always
exists, so leg (b) is satisfied for free and proves nothing — the question moves
to whether the *pattern* matches what the emitter writes, and that is answerable
only by `test-metric-filter`, never by reading either side.

**This document's own first draft got a fact wrong in the same way.** It asserted
that `2bf93bd` had claimed the CloudWatch fix was "verified." It had not; it said
`NOT VERIFIED AGAINST AWS` in capitals and gave the command. It also claimed six
reviewers had agreed, when the tree records a 4-2 split and a 3-3 split and no
question on which six agreed about anything. Both errors were written from memory
of the episode rather than from `git log` — this document's thesis applied to the
tree instead of to AWS. They are recorded here rather than quietly corrected.

## When to Apply

- Reviewers disagree about a third-party API's response shape or matching semantics
- A panel splits evenly, and the reflex is to break the tie with another reasoner
- A consensus forms about a service no test in the repo exercises
- You are writing a comment that explains *why* an external system behaves as it does
- You are about to write "verified", "cannot", or "never" about an API you have not called
- A one-command probe exists and has not been run, which for AWS is nearly always
- You are handing a verification command to someone else — check it has no placeholders left in it, and that it survives being copied out of the comment it lives in

## Examples

**Before** — the tiebreak that settled Case A, quoted from `cf7b422`:

> I had written that a GetItem projection matching none of a row's attributes
> returns no Item; four of six reviewers said it returns an empty one, and
> nobody has checked either claim against a real table.

Six opinions, zero observations. The commit's response — encode neither, make the
fake throw — was the right holding pattern. But it is a holding pattern, and it
held until someone opened the API reference in the *following* commit.

**After** — the same question, observed and then pinned so it cannot be re-argued
(`services/api/test/fakes-ddb.test.ts`):

```ts
it('returns an empty Item for an existing row that matches no projected attribute', async () => {
  const res = await get(seeded(), { ProjectionExpression: 'expiresAt' });
  expect(res.Item).toBeDefined();
  expect(res.Item).toEqual({});
});
```

**Left standing, then repaired — by the doc.** That comment shipped with an explanation nobody had tested. It has since been corrected in place, and the correction cites this document by path. `infra/lib/jobs-stack.ts` now opens the block with "A TERM match, not a JSON one -- and the reason is not the one this comment used to give", and states plainly that the original mechanism "was never observed, only reasoned about. When it finally was, against a realistically prefixed line with a control line that had to NOT match, the JSON pattern matched fine. The explanation this comment carried for three weeks was false." `infra/test/synth.test.ts` carries the matching correction, and the term-based `filterPattern` stayed — for the reasons that actually hold rather than the ones first given.

  Two smaller claims elsewhere in this doc closed with it. The probe is no longer banked only here; it is banked beside the code it describes. And the verification command that could not be copy-pasted (a comment block's `*` had been collapsed into it) is now a single unwrapped line, with a note explaining why it must stay one line — naming the exact failure this doc named.

  The worked example is kept rather than deleted because the loop closing is the point: a wrong explanation survived three weeks of review, was written down here, and was then corrected in the tree by someone following the write-up. That is the strongest evidence in this document that the practice works.

## Related

- `docs/solutions/workflow-issues/verification-claims-must-match-what-was-falsified.md` — the closest sibling, and the seam between them is worth stating so a later refresh does not re-litigate it. That document bounds a claim that *has* evidence: a falsification happened, and the question is how far it reaches across sites, mechanisms, fixtures, prose and the tree. This one covers a claim with *no* evidence, where the thing mistaken for evidence was agreement. Its fourth axis — a prose claim is verified by opening the definition and reading it — is this rule one domain over; here the definition lives outside the repo, so "open it and read it" splits into reading the reference and calling the API, which Cases A and B show are not the same instrument.
- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the parent practice. Its When-to-Apply section is this repo's running list of verification-fidelity axes, and this incident adds one it does not yet carry: *the check never touched the system it makes a claim about, and its only input was agreement*. The control line in the probe above is that document's central question ("can this go green while the thing it claims is broken?") transposed onto a live command.
- `docs/solutions/integration-issues/cloudwatch-alarms-no-actions-and-unemitted-metric.md` — the three-leg model this alarm was built inside, and the doc most in need of the extension above: leg (b) checks that an emitter exists, which a log metric filter satisfies by construction and which therefore says nothing about whether the filter matches.
- `docs/solutions/developer-experience/missing-python3-reads-as-platform-limit-not-missing-dependency.md` — the same rule with a different claimant. There an authoritative-sounding claim about an external system came from a tool's own output rather than a reviewer panel, and one cheap command falsified it. A machine reporting its own state is believed even harder than a reviewer majority.
- `docs/solutions/workflow-issues/parallel-mutation-testing-needs-one-tree-per-agent.md` — the other way a multi-reviewer fan-out produces a confident wrong answer. There the shared datum was corrupted; here there was no datum at all. Either way the headcount carries no weight, for unrelated reasons.
- `docs/solutions/design-patterns/a-mockup-that-cannot-be-wrong-cannot-catch-anything.md` — the control discipline in its native form. An artifact that cannot come out wrong proves nothing, whether it is a mockup or a one-line probe.
