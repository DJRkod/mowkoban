---
title: "Rewriting live production data under a rule change: rerunnable pipeline command, real-client dry run, and transactional guards"
date: 2026-08-17
category: design-patterns
module: services/pipeline reassign-calendar
problem_type: design_pattern
component: database
severity: high
applies_when:
  - "Rewriting live production data after a business rule changes shape (schema, sizing, tiering) and months/years of future rows already exist under the old rule"
  - "The mutation must be safe to interrupt and rerun (idempotent) rather than a one-shot migration script, because it will likely be needed again for the next rule change"
  - "Some rows are already externally committed (e.g. published, invoiced, shipped) and must never be touched, even under a race with a concurrent writer"
  - "A CLI's existing --dry-run convention swaps in in-memory fakes, but this run's pre-flight gate needs real counts from production to be meaningful"
  - "A 'finalized' state is stamped by a step after the effect that makes it externally irreversible, so a crash mid-publish can leave a row effectively finalized with no stamp"
tags:
  - "dynamodb"
  - "transactwriteitems"
  - "idempotent-migration"
  - "dry-run"
  - "concurrency-guards"
  - "conditional-writes"
  - "production-data-migration"
  - "pipeline-cli"
---

# Rewriting live production data under a rule change

## Context

> **Where this code lives now.** The walk, the guards and the report described
> below were extracted into `services/pipeline/src/rewriteCalendar.ts` after this
> was written — `reassign.ts` is now a thin spec-builder that calls it, and
> `refresh.ts` is a second caller doing the same rewrite for a different reason
> (a superseded generator rather than a wrong size). The extraction was done
> *because* of this document, so a second command could not drift from the
> safety rules. Line anchors into `reassign.ts` have been dropped rather than
> re-pointed: the constructs are named in the prose, and the engine is the place
> to look for all of them.


Mowkoban serves one puzzle per UTC date. Board size is a pure function of the
date: weekdays get `weekday + 6`, and Sundays used to get a flat 12x12. A
product rule changed — the nth Sunday of a month now serves an `(11+n)x(11+n)`
board, ramping 12x12 through 16x16
(`packages/game-core/src/difficulty/bucket.ts:114-124`). The new rule ships with
a hard cutoff so history is never rewritten:
`if (isoDate <= '2026-08-16') return 12;` (`bucket.ts:119`).

The friction is that the future was already materialized. `assign-calendar` had
long since walked roughly three years forward and written a day item per date
into the production DynamoDB bank table, each one a copy of a specific pool
board, with that pool item marked `scheduled` to the date
(`services/pipeline/src/assign.ts:36-119`). Changing `sizeForDate` changed what
those dates *should* serve; it did not change a single stored row. Approximately
119 future Sundays sat in the table at the old size.

The deadline is not a calendar date, it is a job. `publish` maintains a rolling
seven-day horizon: for each of the next `HORIZON_DAYS = 7` dates it uploads the
client payload to S3 with `Cache-Control: public, max-age=31536000, immutable`
and then stamps `publishedAt` on the bank item under
`attribute_not_exists(publishedAt)` (`services/pipeline/src/publish.ts:19-20`,
`76-94`). Once a date is published, the file the CDN serves is frozen forever.
Every day the job runs, seven more dates cross out of reach. The resize had to
land before the wrong-size dates aged into the horizon — and it had to never
touch a date already inside it, never touch a published date, and never let one
pool board end up scheduled to two calendar dates.

The answer was `reassign-calendar`
(`services/pipeline/src/reassign.ts`), shipped in PR #24 (merged to `main`). The
transferable learning is not "we resized some rows." It is the five design
elements that made a destructive one-shot rewrite of production safe to run,
safe to rerun, and safe to review before running.

## Guidance

### 1. Make it a first-class command, not an ad-hoc script

The rewrite lives in the pipeline package alongside `assign`, `publish`,
`depth-report`, and `recalibrate`, with the same dependency-injection shape
(`runReassignCalendar(deps, opts)`, `reassign.ts`), the same report object
convention (`ReassignReport`, `reassign.ts`), and a CLI subcommand
(the `reassign-calendar` case in `cli.ts`'s `switch`). It is idempotent by construction: the
walk classifies each date by comparing stored size to `sizeForDate` and skips
matches (`reassign.ts`), so a second run is a no-op, pinned by a
byte-identical snapshot assertion (`test/reassign.test.ts`).

The walk itself is bounded and follows the existing contiguity semantics — start
at tomorrow, stop at the first gap:

```ts
for (let i = 1; i <= MAX_LOOKAHEAD_DAYS; i++) {
  const date = addDaysISO(opts.today, i);
  const day = await getDayItem(deps, date);
  if (day === undefined) break; // end of the contiguous calendar
```

(`reassign.ts`, cap at `reassign.ts`.) Treating the rewrite as a
product surface rather than a throwaway buys the properties you actually need
under deadline pressure: it can crash halfway and be rerun, it can be exercised
in tests, and the next rule change reuses it instead of re-deriving it. The
runbook documents it as the standard procedure for any size-rule change
(the runbook's `reassign-calendar` entry).

### 2. A read-only dry run over the REAL clients

The pipeline CLI has an established `--dry-run` convention: swap the injected
AWS clients for in-memory fakes and run the full pipeline against them
(the `flags.dryRun` branch of `makeDeps`). That is exactly right for `generate -> assign -> publish ->
verify`, where the point is to exercise the pipeline end to end without touching
anything.

For this command that convention is actively harmful. The pre-flight gate exists
so an operator can count real production rows before authorizing writes. Over an
empty fake table it reports zero of everything — the operator dutifully
"reviews the counts" and reviews noise. So `reassign-calendar --dry-run` is a
documented exception: real injected clients, same walk, same classification,
zero writes.

```ts
// reassign-calendar's --dry-run is the command's own read-only mode over
// the real clients (KTD4 pre-flight gate) — never the fake swap.
const deps =
  command === 'reassign-calendar'
    ? await makeDeps({ ...flags, dryRun: false })
    : await makeDeps(flags);
```

(The `REAL_CLIENT_DRY_RUN` set, consulted by `makeDeps`.) The exception is
written into the CLI header doc and, critically, into the `USAGE` string the
operator sees on a mistake: *"for reassign-calendar, --dry-run is a read-only
pass over the REAL table (zero writes), not the in-memory-fake swap the other
commands use."* The command also warns rather than silently ignoring flags its
neighbors accept but it does not consume (the `REWRITE_FLAGS` check).

> **Both constants moved.** `REAL_CLIENT_DRY_RUN`, `REWRITE_FLAGS` and `USAGE`
> now live in `services/pipeline/src/commands.ts`, extracted so they can be
> tested — `cli.ts` calls `main()` at import time, which puts anything defined
> there out of a test's reach. One set drives the dependency choice, the
> unknown-flag warning and the `USAGE` note, so those three cannot drift
> apart.

Inside the command, read-only is achieved by wrapping only the write in
`if (!dryRun)` (`reassign.ts`) and leaving classification, candidate
selection, and bookkeeping on a single shared path
(`reassign.ts`). The dry run even simulates pool consumption via the
`consumed` set (`reassign.ts`, `reassign.ts`) so its picks match what a
real run would take.

### 3. Guard on row identity, not just the obvious fence

Each reassignment is ONE `TransactWriteItems` with three condition-checked legs
(`reassign.ts`). The leg structure mirrors the sibling `assign.ts`
transaction (`assign.ts:74-96`) but adds a third leg, because reassignment both
claims a new board and releases an old one.

**Leg 1 — Put the rewritten day item.** The first implementation guarded this
with `attribute_not_exists(publishedAt)` alone. That stops a *published* row
from being touched. It does not stop a concurrent writer — a second run of the
same command, or `recalibrate` via the CLI — from having changed the row since
this run read it, in which case the Put silently clobbers their work. Note the
asymmetry with `assign.ts`: assign creates, so it can guard with
`attribute_not_exists(date)` (`assign.ts:80-81`) and get identity for free.
Reassign *overwrites*, so the existence guard is unavailable and must be
replaced by an explicit identity guard, not merely a policy guard:

```ts
Put: {
  TableName: deps.tableName,
  Item: dayItem as unknown as Record<string, unknown>,
  ConditionExpression: 'attribute_not_exists(publishedAt) AND #sig = :oldSig',
  ExpressionAttributeNames: { '#sig': 'signature' },
  ExpressionAttributeValues: { ':oldSig': day.signature },
},
```

(`reassign.ts`.) `:oldSig` is the signature this run actually read at
`reassign.ts`. Anything that changed the board in between cancels the whole
transaction instead of losing.

**Leg 2 — claim the replacement board**, guarded on it still being unscheduled,
identical to assign's second leg:

```ts
UpdateExpression: 'SET #s = :d',
ConditionExpression: 'attribute_not_exists(#s)',
```

(`reassign.ts`.)

**Leg 3 — free the displaced board**, and this is the second place identity
matters. A naive `REMOVE scheduled` would unschedule the old pool item
unconditionally. If a concurrent writer had already freed it and some other date
had legitimately claimed it, the REMOVE would rip a board out from under that
date. So the release is guarded on the board still being scheduled to *this*
date:

```ts
// Freeing the displaced board is guarded on it still being
// scheduled to THIS date, so a raced REMOVE can never
// unschedule a board another date now legitimately holds.
Update: {
  TableName: deps.tableName,
  Key: { date: poolKey(day.bucket, day.signature) },
  UpdateExpression: 'REMOVE #s',
  ConditionExpression: '#s = :d',
  ExpressionAttributeNames: { '#s': 'scheduled' },
  ExpressionAttributeValues: { ':d': date },
},
```

(`reassign.ts`.)

On cancellation the command does not blindly retry. It re-reads the date and
re-classifies: published now means abandon and report; already-correct now means
count it as already correct (the concurrent writer's board survives); otherwise
try the next candidate board (`reassign.ts`).

### 4. Treat the flag as an incomplete fence; fence on the window

`publish` uploads the immutable S3 object first and stamps `publishedAt` second —
two separate calls with no transaction between them.

> **The stamp has since changed shape, and in the opposite direction from §3.**
> When this was written it was a full-item `Put` of the whole snapshot it had
> read, guarded only by `attribute_not_exists(publishedAt)` — which meant a
> concurrent change was reverted with no cancellation, the same lost-update class
> §3 found on the day-item write. §3's remedy was to **widen the condition** so
> the write is pinned to the row it read. Publish took the other one: it now sets
> a single attribute with an `UpdateExpression`, so there is nothing to lose.
> Choose by what the write is *for* — replacing a row needs an identity guard;
> setting one field needs only to stop touching the rest. See
> `docs/solutions/best-practices/adding-a-writer-to-a-fenced-window-revokes-the-incumbents-guard.md`,
> which is the inward half of this doc's fence argument.

The ordering below is unchanged by that, and is the point of this section. A crash, throttle, or timeout in the gap leaves a
date **effectively published** — a file the CDN will serve forever under
`max-age=31536000, immutable` — carrying no `publishedAt` stamp. A resize
command that trusts the flag would happily rewrite that date, and the bank would
then disagree with the frozen file.

The real fence is the publish-horizon *window*, checked before the flag and
independent of it:

```ts
// First date safely beyond the publish horizon (see skippedHorizon).
const horizonEnd = addDaysISO(opts.today, HORIZON_DAYS);
...
if (date < horizonEnd) {
  // Inside the publish horizon the S3 file may already exist even
  // when publishedAt is absent (publish crashed between upload and
  // stamp) — never rewrite what the CDN may already serve.
  report.skippedHorizon.push(date);
```

(`reassign.ts`, `reassign.ts`; `HORIZON_DAYS` is imported from the
publish module itself at `reassign.ts`, so the fence cannot drift from the
job it is fencing against.) The `publishedAt` check remains, but as the second,
narrower gate (`reassign.ts`). Both are reported as distinct
buckets — `skippedHorizon` and `skippedPublished` — and both log a `VIOLATION`
line naming the date, the wrong size, and the correct size, because a wrong-size
date the command refuses to fix is an operator problem, not a silent success.

### 5. Pin dry-run/real parity with a test

A gate that can drift from the thing it gates is worse than no gate. Parity is
first structural — the `if (!dryRun)` block wraps only the transaction, and
counting happens on the shared path below it:

```ts
// Shared bookkeeping for dry-run and real writes — one path, so the
// dry-run counts can never drift from what a real run reports.
consumed.add(signature);
report.reassignedBySize[String(size)] = (report.reassignedBySize[String(size)] ?? 0) + 1;
```

(`reassign.ts`.) Then it is pinned by a test that snapshots the table,
runs the dry run, asserts the snapshot is byte-identical, runs the real pass,
and asserts the two reports' classification results match field by field —
`reassignedBySize`, `alreadyCorrect`, `skippedPublished`, `skippedHorizon`, and
`shortages`. Note the residual gap as first written: the walk's `scanned` count
was not among the compared fields, so a divergence in walk length alone would not
trip the pin. **That gap has since closed** — the parity test now asserts the two
reports are equal outright, walk length included, with a non-vacuity pin so the
comparison cannot pass over an empty report. Build it that way from the start:
compare every field of the report, not every field you happened to think of.

Supporting this, the in-memory DynamoDB fake had to learn real condition
semantics before the new guards could be tested at all: it now evaluates
AND-conjunctions of `attribute_not_exists(<attr>)` and `<attr> = :value` clauses
(`test/fakes/dynamo.ts:33-57`, split at line 40) and applies transactions
all-or-nothing by checking every leg's condition before applying any of them
(`test/fakes/dynamo.ts:169-197`). Guards you cannot express in your fake are
guards you cannot test.

## Why This Matters

Each guard has a specific failure it prevents. Naming them is the point —
"add a condition expression" is not a lesson, "this condition stops *that*
corruption" is.

- **`AND signature = :oldSig` on the day item** prevents a leaked board: a pool
  board still marked `scheduled` to a date that no longer serves it. Without it,
  two concurrent writers both read the same day item, both pick replacements,
  and the loser's replacement stays flagged `scheduled` forever while its date
  serves the winner's board. Silent inventory loss, discoverable only when the
  pool runs dry and `depth-report` fires.
- **`ConditionExpression: '#s = :d'` on the release leg** prevents unscheduling
  a board another date legitimately holds — which would eventually surface as
  two dates serving the same puzzle, the exact invariant `assign.ts` was built
  to protect.
- **The horizon window fence** prevents rewriting a date whose old file is
  already immutable at the CDN. `publishedAt` is a stamp written *after* the
  irreversible act; treating it as the boundary means the boundary is wrong for
  exactly as long as a crashed publish run leaves it wrong. Users would see a
  board that no longer matches what the bank believes it served, permanently.
- **Real-client dry run** prevents a pre-flight gate that reviews noise. A gate
  reporting zeros over an empty fake does not merely fail to help; it
  manufactures false confidence right before the destructive step.
- **The parity test** prevents the gate silently diverging from the run it
  authorizes — the one failure mode that makes every future use of the gate
  worthless without any visible symptom.

The provenance matters as much as the guards. The implementation passed its own
test suite first — nine tests, all green, covering resize, freeing, idempotency,
the published-skip case, shortages, and the contiguous walk. Neither of the two
holes above was found by the implementer or by those tests. Both came from an
adversarial code review that constructed the scenarios explicitly: *what if a
second run interleaves here*, and *what if publish crashed between the upload
and the stamp*. Both were fixed before merge in PR #24. The lesson generalizes:
for a destructive production rewrite, a passing self-authored test suite is
evidence that the happy path works, not evidence that the concurrency and crash
paths are safe. Those require someone whose job is to construct the interleaving
you did not imagine. The four tests added in response
(`test/reassign.test.ts`, `269-299`, `301-326`, `328-374`) bring the file
to 13 tests, and the pipeline suite to 44.

The shipped result: dry run and real run both reported
`scanned=1093 alreadyCorrect=974 reassigned{13x13=37 14x14=35 15x15=35 16x16=12}
skippedPublished=0 skippedHorizon=0 shortages=0` — the parity the test asserts,
observed in production.

## When to Apply

Apply this when **a rule change lands over already-materialized future rows**.
The tell is that your rule is a pure function of some key (a date, a tier, a
region) and you have already written the function's old output into storage. The
code change is trivial; the data is the work.

Apply it especially when **the store has an immutable publish or freeze step**.
Anything that stamps rows as final, uploads to a CDN, emits to a ledger, or
notifies downstream creates a moving deadline and an untouchable region. Ask
where the flag is written relative to the irreversible act — if the flag comes
second, the flag is not the fence.

Apply it when the rewrite is **a "one-off" you will in fact run more than once**.
Almost every one-off is run at least twice: once as a dry run, once for real,
and often again after a crash or a follow-on rule tweak. The runbook now names
`reassign-calendar --dry-run` then `reassign-calendar` as the standing procedure
for any future size-rule change (the runbook's `reassign-calendar` entry), which is only
possible because it was built as a command.

**What this replaces.** The default is a throwaway script — a scan, a loop, an
unconditional `PutItem`, run once from a laptop, then deleted. That script has
no dry run worth reviewing, no guard beyond whatever the author remembered, no
crash story, and no test. It also cannot be reviewed adversarially in a
meaningful way, because there is nothing durable to review.

**Honest trade-offs.**

- The horizon fence is deliberately conservative. It refuses to fix dates that
  are inside the window but genuinely unpublished with no S3 file. Those dates
  are logged as `VIOLATION` and left for manual handling. You are trading a
  small amount of automated coverage for the guarantee that you never fight the
  CDN.
- Atomicity is per-date, not per-run. Each date flips all-or-nothing, but a
  crash mid-run leaves a partially-migrated calendar. That is acceptable only
  because rerunning is a no-op over the completed portion; the invariant is
  pinned at `test/reassign.test.ts`.
- The pool index is read once, up front (`reassign.ts`). Boards generated
  concurrently are invisible to the run. Fine for a bounded operation, and the
  runbook already forbids concurrent `generate` runs for a related reason
  (the runbook's `reassign-calendar` entry).
- The read pattern is per-date `GetItem` plus per-candidate `GetItem`, not a
  scan. Simple and correct, but linear in calendar length — 1093 dates walked
  here. At a much larger scale you would need batching, at which point the
  guards still apply but the walk shape changes.
- Signature-guarding means a busy table produces cancellations rather than
  clobbering. That is the correct trade, but it means the command can do less
  work than expected under contention. The runbook therefore instructs operators
  not to run it in a window overlapping the 03:00 UTC DailyPublish run, or to
  disable that EventBridge rule for the duration (`docs/runbook.md:104-108`).
  Guards make races safe; they do not make races productive.

## Examples

**The command and its five elements** — `services/pipeline/src/reassign.ts`:

- Design contract, all three legs and their jobs, stated in the file header —
  `reassign.ts`
- `dryRun` option and the report shape, including the comment explaining why
  `skippedHorizon` exists at all — `reassign.ts`
- Bounded contiguous walk from tomorrow — `reassign.ts`, `reassign.ts`
- Already-correct classification (the idempotency mechanism) —
  `reassign.ts`
- Horizon fence, computed from `HORIZON_DAYS` imported from `publish.js` —
  `reassign.ts`, `reassign.ts`, `reassign.ts`
- `publishedAt` fence as the second, narrower gate — `reassign.ts`
- Leg 1, day item Put with `attribute_not_exists(publishedAt) AND #sig = :oldSig`
  — `reassign.ts`
- Leg 2, claim the new pool board with `attribute_not_exists(#s)` —
  `reassign.ts`
- Leg 3, release the old board with `#s = :d` — `reassign.ts`
- Cancellation handling that re-reads and re-classifies rather than retrying
  blindly — `reassign.ts`
- Single shared bookkeeping path guaranteeing dry-run/real parity —
  `reassign.ts`, `reassign.ts`
- Shortage reporting and the per-size summary line — `reassign.ts`

**The dry-run exception** — `services/pipeline/src/cli.ts`:

Line anchors here have been replaced with names, for the reason
[[a-line-number-citation-rots-into-a-plausible-lie]] gives: every one of them
had drifted by 2026-10-11, and two pointed at the wrong FILE after the
constants were extracted for testability.

- Convention documented, exception documented — the `cli.ts` header comment
- The normal fake-swap the exception opts out of — the `flags.dryRun` branch of
  `makeDeps`, which injects `FakeBankTable` / `FakePuzzleBucket`
- The exception itself — the `REAL_CLIENT_DRY_RUN` set — `commands.ts`
- Operator-facing note in `USAGE` — `commands.ts`
- Unknown-flag warning for a command with a different flag surface — the
  `REWRITE_FLAGS` check — `commands.ts` for the list, `cli.ts` for the warning
- Subcommand wiring, nonzero exit on shortages — the `reassign-calendar` case
  in `main`'s `switch`

**The publish ordering that makes the flag incomplete** —
`services/pipeline/src/publish.ts`:

- `HORIZON_DAYS` and the immutable `CACHE_CONTROL` — `publish.ts`
- Upload first — the `PutObjectCommand` send in `runPublish`'s date loop
- Stamp `publishedAt` second, under `attribute_not_exists(publishedAt)` — the
  `UpdateCommand` that follows it (a full-item `Put` when this was written)

**The sibling two-leg transaction this pattern echoes** —
`services/pipeline/src/assign.ts:1-14` (contract) and `assign.ts:74-96` (legs);
note `attribute_not_exists(#pk)` at `assign.ts:80-81`, the create-time guard
reassign cannot use.

**The tests that pin each element** —
`services/pipeline/test/reassign.test.ts` (13 tests):

- Fixture that demotes every ramped Sunday across two month boundaries so all
  four ramp steps are exercised — `reassign.test.ts:59-105`
- Resize plus release of the displaced board — `reassign.test.ts:115-143`
- Freed boards return to spare inventory and are assignable again —
  `reassign.test.ts:145-163`
- Published date skipped, byte-identical, others still fixed —
  `reassign.test.ts:165-179`
- Idempotency via table snapshot — `reassign.test.ts:181-189`
- Non-target dates untouched — `reassign.test.ts:191-204`
- Shortage reported, rest of the run continues — `reassign.test.ts:206-226`
- **Dry-run/real parity** — `reassign.test.ts:228-239`
- **Horizon date never rewritten even when unpublished** (the crashed-publish
  window) — `reassign.test.ts:241-267`
- **Race: date published mid-run is abandoned, not rewritten** —
  `reassign.test.ts:269-299`
- **Race: chosen board stolen mid-run, falls through to the next candidate** —
  `reassign.test.ts:301-326`
- **Race: date corrected by a concurrent run counts as already correct, the
  concurrent writer's board survives** — `reassign.test.ts:328-374`
- Crash mid-run leaves every date all-or-nothing; rerun completes —
  `reassign.test.ts:376-400`
- Walk stops at the first calendar gap — `reassign.test.ts:402-412`

**The fake that had to learn the new condition semantics** —
`services/pipeline/test/fakes/dynamo.ts`:

- Documented supported condition surface — `fakes/dynamo.ts:1-11`
- AND-conjunction evaluation, `attribute_not_exists` and `<attr> = :value`
  clauses — `fakes/dynamo.ts:33-57`
- All-or-nothing transaction semantics with realistic
  `TransactionCanceledException` and `CancellationReasons` —
  `fakes/dynamo.ts:169-197`
- `failBeforeTransact` crash injection used by the crash test —
  `fakes/dynamo.ts:88-89`, `fakes/dynamo.ts:170-172`

**The rule and the operational procedure**:

- `sizeForDate` with the Sunday ordinal ramp and the history cutoff —
  `packages/game-core/src/difficulty/bucket.ts:114-124`
- Runbook entry: dry run, review per-size counts, then run for real; do not
  overlap the DailyPublish window — the runbook's `reassign-calendar` entry

## Related

- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the
  general form of elements 2 and 5 here. Its question ("can this guard go green
  while the real thing is red?") is exactly why the dry run must hit real
  clients and why parity is pinned by a test. This doc is the applied case: a
  gate over production data whose fake-backed version would have gone green
  against an empty table.
- `docs/solutions/integration-issues/cloudwatch-alarms-no-actions-and-unemitted-metric.md`
  — same rollout (PR #24) and the same methodology from the other direction:
  each independent failure leg needs its own proof, because any one of them
  fails silently on its own.
