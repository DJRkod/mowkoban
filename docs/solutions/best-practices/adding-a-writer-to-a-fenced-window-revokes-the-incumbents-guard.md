---
title: "Adding a writer to a fenced window revokes the incumbent's guard: audit the writers already inside before you join them"
date: 2026-09-18
category: best-practices
module: services/pipeline publish
problem_type: best_practice
component: database
severity: high
applies_when:
  - "A window of rows (a date range, a status, a tenant) is deliberately fenced off so most writers stay out of it, and a new feature needs to write inside that window"
  - "A conditional write reads a row, then writes the whole row back, guarded by a condition about only one attribute"
  - "A guard has never failed in production and the reason is that no second party has ever existed, rather than that the guard is strong"
  - "Reviewing a change that adds the first concurrent writer to any code path that was previously single-writer by construction"
  - "A 'this is safe because nothing else does X' comment exists, and the change under review is something else doing X"
tags: [lost-update, conditional-write, dynamodb, concurrency, latent-defect, single-writer-assumption, safety-by-absence, pipeline]
related_components: [dynamodb, services_pipeline, publish, authored_calendar]
---

# Adding a writer to a fenced window revokes the incumbent's guard

## Context

`publish` maintains a rolling seven-day horizon of puzzle files. For each date it reads the bank's day item, uploads the stripped client payload to S3, then stamps `publishedAt` on the row. Before 2026-09-18 that stamp wrote the whole row back:

```ts
// services/pipeline/src/publish.ts, before the fix
await send(
  deps.bank,
  new PutCommand({
    TableName: deps.tableName,
    Item: { ...day, publishedAt: new Date().toISOString() },
    ConditionExpression: 'attribute_not_exists(publishedAt)',
  }),
);
```

`day` is the snapshot read at the top of that iteration, several network calls earlier. Anything that changed the row in between was silently reverted — and because the condition asks only about `publishedAt`, it still held, so there was no cancellation, no error, and nothing for the caller to react to.

That write had never lost anything, and the reason was not the condition's strength: **nothing had ever mutated an existing day item inside the horizon.** Three separate facts held that up, and only one of them is a fence.

- `rewriteCalendar` — the engine behind both `reassign` and `refresh` — fences the window off explicitly: `horizonEnd` at `services/pipeline/src/rewriteCalendar.ts:128`, the skip at `:164-172`, with `HORIZON_DAYS` imported from `publish.js` at `:42` so the fence cannot drift from the job it fences against. This is the only real fence.
- `assign` writes inside the horizon freely — `services/pipeline/src/assign.ts:126-144`, walking from `startDate` with no window check at all — but guards on `attribute_not_exists(#pk)`. It only ever *creates*. In-window, yet structurally incapable of reverting anyone, so never a second party to a lost update.
- `recalibrate` is held out by nothing but its own absence, and it is the one worth reading closely.

`recalibrate`'s walk starts at `today+1` and skips only days that are already *published* (`services/pipeline/src/recalibrate/run.ts:237-241`). Dates `today+1` through `today+6` that publish has not yet reached are squarely in scope, and it writes them as whole-item `Put`s guarded by `attribute_not_exists(publishedAt)` — at `:307` standalone and `:360` inside its transaction. That is this defect, in this window, under this exact condition. The comment above each one used to read "The fence again at write time" — precisely the conflation this doc is about, since the `publishedAt` flag is a *publication* policy and was being read as though it were the *window*. Both comments were rewritten when this doc landed and now say so explicitly, and cite this file: the flag "is not the same fence, and calling it one invites the confusion that this walk stays out of the window. It does not: it starts at today+1." The code was corrected; the defect it guards against was not, and remains issue #55.

So the honest version of the claim is narrower than the one the codebase tells itself. No **deployed** writer mutated an in-horizon day item, because `recalibrate`'s cron fires a 501 stub and has never run (issue #51). But `recalibrate` is a live CLI command (`services/pipeline/src/cli.ts:227`), and the repo knows it — `rewriteCalendar.ts:210-212` names "recalibrate via the CLI" as a concurrent writer it must guard against. An operator running it by hand against a horizon date is the same lost update, still armed.

Then a feature needed to place a hand-drawn board on a calendar date, changeable until that date goes live. That made placement the first writer inside the horizon, and the fence — which everyone had reasoned about as an obligation on *outside* commands — turned out to have been holding up the incumbent's write too.

## Guidance

**When a change makes you the first writer inside a window others were fenced out of, audit every writer already in there.** Their conditions were authored under an assumption of solitude. Nobody wrote that assumption down, because while it held there was nothing to write down.

Three specific things to check on each incumbent:

**Does its condition cover the fields it writes, or only the field it sets?** A condition naming one attribute protects that attribute's policy and nothing else. `attribute_not_exists(publishedAt)` correctly stops a published row being re-published; it says nothing about the twelve other attributes the `Put` was also rewriting. A guard's scope is the set of attributes it *mentions*, never the set it *writes*.

**Can the failure announce itself?** This is the property that makes the class dangerous. A lost update under a self-referential condition produces no cancellation and no error — the condition is satisfied, the write succeeds, and the other party's work is gone. Compare a guard that fails loudly: you get a `TransactionCanceledException` and a code path that already knows how to re-read and re-classify. Silence is the tell that the guard is defending the wrong thing.

**Why has it never failed?** If the honest answer is "nothing else writes here," that is not a guarantee, it is a precondition — and the change under review is the thing that removes it. Push the question one step further than feels necessary: *nothing else writes here* and *nothing else is currently scheduled to write here* are different sentences, and the audit that produced this doc first returned the first while the tree only supported the second. `recalibrate` was the miss — in-window, same guard, same defect, invisible because it had never been observed to run.

**Two remedies, and they are not interchangeable.** The sibling doc on rewriting live production data (`docs/solutions/design-patterns/rerunnable-production-data-resize-pipeline-command.md` §3) found this same lost-update class on `reassign`'s day-item `Put` and fixed it by **widening the condition** — adding `AND #sig = :oldSig` to pin the write to the exact row it read. That was right there, because reassign genuinely replaces the whole item and needs an identity guard.

`publish` took the other one: **narrow the write.** It only ever needed to set one attribute, so it stopped writing the others.

```ts
// services/pipeline/src/publish.ts, the stamp after the fix
new UpdateCommand({
  TableName: deps.tableName,
  Key: { date },
  UpdateExpression: 'SET #p = :at',
  ConditionExpression: 'attribute_not_exists(#p)',
  ExpressionAttributeNames: { '#p': 'publishedAt' },
  ExpressionAttributeValues: { ':at': new Date().toISOString() },
});
```

Choose by what the write is *for*. If it replaces the row, you need an identity guard and cannot avoid one. If it sets one field, not touching the rest is strictly cheaper than proving you may touch them — no snapshot to pin, no version attribute to maintain, and concurrent writes to unrelated fields stop being a conflict at all.

**Ship the incumbent's fix in the same change as the new writer.** Splitting them leaves a window where the hazard is armed and undefended, and the two commits will not obviously belong together to whoever reviews them apart.

## Why This Matters

The cost lands at the worst moment. A board placed during the daily publish window would have been silently reverted to the generated puzzle, with the placement command reporting success. Nobody would find out until the date went live — and for a feature whose whole purpose is a deliberate picture on one specific day, "it quietly didn't happen" is the entire failure.

The general shape is worth more than this instance. **A safety property held by the absence of other actors is invisible in code review**, because nothing in the incumbent's file is wrong. The condition looks deliberate. The comment above it is accurate. The tests pass, and they passed for years, because the test suite never had a second writer either. The only place the assumption is recorded is in a *different* file — the fence — and the person adding the new writer is reading that fence as a rule about themselves, not as a load-bearing guarantee for someone else.

## When to Apply

- Adding the first concurrent writer to any row, table, window, or file that was previously single-writer by construction. Most often this is a new feature reaching into a range something scheduled already owns.
- Reviewing a conditional write that reads-then-writes-whole. Ask which attributes the condition names versus which the write touches.
- Removing, narrowing, or routing around a fence, gate, or filter. The fence may be discharging a proof obligation for code that has never had to meet it — the same move as `docs/solutions/best-practices/removing-a-restriction-revives-the-branches-it-hid.md`, applied to a write window rather than a request path.
- Auditing any "this is safe because nothing else does X" comment. It is a precondition with no enforcement, and it will not fail loudly when it stops being true.

## Examples

**Testing it — wedge a real competing write into the actual gap.** The regression pin lives at `services/pipeline/test/publish-stamp-race.test.ts`, beside the feature that made the defect reachable rather than beside `publish`. It hooks the S3 upload — the call `publish` makes *between* its read and its stamp — and writes a competing row from inside that hook:

```ts
made.s3.send = async (command: unknown) => {
  const result = await realSend(command);
  if (
    command instanceof PutObjectCommand &&
    command.input.Key === `puzzles/${RACED_DATE}.json` &&
    !wedged
  ) {
    // A hand-placed board claims the date mid-publish.
    made.bank.items.set(
      RACED_DATE,
      authoredDay(RACED_DATE) as unknown as Record<string, unknown>,
    );
    wedged = true;
  }
  return result;
};
```

A weaker test would assert that an `UpdateCommand` was issued. That passes against an `Update` that still clobbers the row, and against a refactor that reintroduces the snapshot write in a different shape. Asserting the *outcome* through a real interleaving is what makes the guard falsifiable — the mutation confirms it: reverting the stamp to the full-item `Put` reddens this test with `expected undefined to be 'authored'`, the placed board reverted and its provenance gone.

**The fake had to learn the new command first.** The in-memory bank modelled `Update` only inside transactions, so the fix did not run until the fake understood a standalone conditional `UpdateCommand`, raising a real `ConditionalCheckFailedException`. Guards you cannot express in your fake are guards you cannot test.

## Related

- `docs/solutions/design-patterns/rerunnable-production-data-resize-pipeline-command.md` — the sibling, and the reason this doc is not a duplicate. Its §3 diagnosed the identical lost-update class on `reassign`'s `Put`, and its §4 built the horizon fence. Both reason **outward**: commands outside the window must not reach in. This doc is the inward half — the sole writer *inside* the window was relying on the fence to hold everyone out, and nobody had named that second role. Note that doc now describes `publish`'s stamp as a `Put` at `publish.ts:87-94`, which this change superseded.
- `docs/solutions/best-practices/removing-a-restriction-revives-the-branches-it-hid.md` — the same epistemic move on a request path: a restriction is a proof obligation other code has been quietly discharging by never running. Adding the first in-window writer *is* removing a restriction.
- `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md` — "no writer other than `publish` operates inside the horizon" was a two-sided property stated only in prose, in two files, with no single assertion evaluating both sides.
- `docs/solutions/best-practices/falsifiable-verification-guards.md` — why asserting the command's shape rather than the interleaved outcome would have certified nothing.
- `services/pipeline/src/authoredCalendar.ts` — the new in-window writer, and the same audit done in the other direction. Its place leg pins on `assignedAt` (`:324-326`) because the authored variant carries no signature to pin on; its withdraw leg pins on the authored marker itself (`:261-263`), since what that write must not lose is a concurrent *replace*. Same reasoning, different row identity, because the two legs are defending against different neighbours.
- Issue #51 — the weekly recalibration cron fires a stub and has never run. That is the evidence for *deployed* absence only; it says nothing about the CLI path, which is why the Context section treats `recalibrate` as a surviving instance rather than a closed one.
