---
title: "Changing user-facing copy: verify against the built bundle, and ask what each broken assertion was protecting"
date: 2026-08-18
category: best-practices
module: apps/web (user-facing copy)
problem_type: best_practice
component: development_workflow
severity: medium
applies_when:
  - "Doing a sweep across user-facing copy — a tone pass, a terminology change, removing a punctuation habit, renaming something in the product voice"
  - "Verifying that a word or character is gone from a product, where a source grep would also match code comments"
  - "A copy edit breaks a test assertion, and the quick fix is to paste the new string into the test"
  - "Bulk-editing strings with sed or a similar tool, where the replacement text lands inside a regex literal"
tags: [copy, product-voice, test-assertions, jsx, verification-surface, regex-escaping, bundle-verification, sed]
related_components: [apps/web, vitest, playwright]
---

# User-facing copy is a tested contract, and the source is not where you verify it

## Context

Two copy changes went out together: dropping the mower avatar's name and gendered pronoun from the tutorial, and removing every em-dash from the product's rendered text (replacing the constructions with shorter sentences rather than swapping the punctuation).

Neither is a code change in any interesting sense. Both turned out to be coordinated changes across four surfaces: the source strings, the unit tests, the e2e specs, and the artifact a browser actually receives. Twelve assertions across six test files pinned the old wording and had to move with it. Two of the three failures that followed were not about wording at all.

The verification problem showed up first. "Is the em-dash gone?" looks like a `grep` question, and the obvious grep gives the wrong answer in both directions.

## Guidance

### 1. Verify removal against the built artifact, not the source

A source grep answers a question nobody asked. Right now, after the change shipped:

```
$ grep -rl "—" apps/web/src --include=*.tsx --include=*.ts | wc -l
27

$ grep -c "—" apps/web/dist/assets/main-*.js
0
```

Twenty-seven source files contained an em-dash at the time of this change; zero reached a user. (Re-measured during a later refresh: thirty-four files, and still zero enforced. The integer is not the argument — the ratio is, and the integer will keep moving.) Every remaining instance is in a code comment or a JSDoc block — text that is stripped at build time and that no player will ever see. Grepping the source would have reported a large, alarming, entirely fictitious number, and "fixing" those files would have meant editing comments for a product-voice reason.

The inverse error is equally available: a string assembled at runtime, or one living in a JSON fixture the source grep does not cover, is invisible to a source scan but perfectly visible on screen.

So build, then grep `dist/`:

```sh
VITE_GOOGLE_CLIENT_ID=... pnpm --filter @mowkoban/web build
grep -c "—"      apps/web/dist/assets/main-*.js   # want 0
grep -c "Mowrio" apps/web/dist/assets/main-*.js   # want 0
```

The bundle is the honest surface because it contains exactly what ships: comments stripped, dead code eliminated, every literal that survived. This is the same move as reading a deploy back off the served bundle rather than trusting `dist/` — one step earlier in the chain, and for the same reason.

### 2. When a copy change breaks an assertion, ask what the assertion was protecting

The reflex is to paste the new string in. That is right for most of them and wrong for some, and the distinction is worth making every time.

Most of the twelve assertions here pinned *wording*. `Open Beta — results before…` became `Open Beta. Results before…`; the test's job is to prove the beta note renders on the right dates, and the exact phrasing is incidental. Update and move on.

One was different. `apps/web/test/privacy.test.tsx:23` asserted the privacy page contains `'no email address'` — and it broke because the new copy starts a sentence with it: "That is all. **No** email address, no profile picture, no contacts." Nothing about the commitment changed. Only the capitalisation did, and only because a sentence boundary moved.

Pasting in `'No email address'` would have worked and would have quietly made the guard weaker in a way nobody would notice: it would then fail the next time a copy edit moved that phrase mid-sentence, for a reason that has nothing to do with whether the promise still holds. Contorting the copy to keep the lowercase would have been worse — letting a test dictate prose.

The fix is to loosen the assertion along the axis that is *not* the commitment:

```ts
// Case-insensitive: the commitment is what matters, not whether the copy
// happens to start a sentence with it.
expect(text).toMatch(/no email address/i);
```

This matters here because that particular string is not decoration. The API stores no email addresses, and the account screen states so as a user-facing promise. That assertion is the regression guard on a privacy commitment, and it should fail if and only if the commitment disappears from the page.

**The general rule: for each broken assertion, decide whether it pins wording or a commitment.** Wording gets updated to the new text. A commitment gets an assertion loosened along the incidental axis (case, punctuation, surrounding phrasing) and tightened nowhere — never deleted, never worked around by adjusting the prose.

### 3. Two mechanical traps specific to copy edits

**JSX line breaks split asserted phrases.** Reflowing a paragraph to keep lines under the print width can break a `toContain` on text that renders perfectly:

```jsx
{/* textContent is "…share-link taps. No\n      identifiers are attached." */}
<p>
  We count a few daily totals ourselves: visits, returns, and share-link taps. No
  identifiers are attached. There are no third-party trackers and no ads at launch.
</p>
```

`toContain('No identifiers are attached')` fails: `textContent` preserves the newline and indentation the source had. The rendered page is fine — the browser collapses that whitespace — so the test is red while the product is correct. Either keep an asserted phrase on one source line, or match with a whitespace-tolerant regex. Here the paragraph was reflowed so the phrase sits on a single line, which also reads better.

**Bulk edits land replacement text inside regex literals.** A `sed` pass rewriting `Replay — not scored` to `Replay (not scored)` across the tree hit an assertion written as a regex:

```ts
expect(modeSlot.textContent).toMatch(/replay (not scored)/i);   // ✗ capture group
expect(modeSlot.textContent).toMatch(/replay \(not scored\)/i); // ✓ literal parens
```

The first form is valid JavaScript and quietly wrong: `(not scored)` is a group matching the literal `not scored`, so the pattern requires `replay not scored` — which the string `Replay (not scored)` does not contain. It fails, so it is caught; but a bulk edit that happened to *loosen* a pattern instead would pass and silently degrade the guard. After any scripted string replacement, read the diff for characters that mean something inside a regex: `( ) [ ] . * + ? | \ ^ $`.

### 4. Do the whole sweep in one pass, and grep the artifact for the thing you removed

Copy sweeps are naturally incomplete. Track the removal target itself rather than a file list: build and grep for the character or word until the count is zero. That converts "did I get them all?" from a memory exercise into a check. The same grep run against the *served* bundle after deploying closes the loop.

## Why This Matters

**The verification surface for user-facing text is not the surface you edit.** You edit `.tsx` files; users receive a bundle. Between the two sit comment stripping, dead-code elimination, minification, and any runtime string assembly. For questions of the form "does this text still appear in the product," the only surface that answers correctly is the one that ships. Twenty-seven files versus zero is not a rounding difference; a source grep would have made a finished job look badly unfinished.

**Copy is a contract, and the tests are where the contract is written down.** Twelve assertions across six files pinned this wording. That is a feature: it means nobody can silently drop the beta warning, the late-result notice, or the no-email promise. But it also means a copy edit is a change to tested behaviour, and the moment of updating those assertions is the one moment anybody looks at what they were guarding. Sweep through pasting new strings in and the guards survive as *string equality checks against whatever the copy currently says*, which is a tautology, not a guard. The privacy assertion here is the case that earns the discipline: `no email address` is a promise the whole no-PII design exists to keep.

**A test that fails for the wrong reason trains you to stop reading failures.** The JSX line-break failure had nothing to do with correctness — the page rendered exactly right. If a copy sweep produces several of those, the natural response is to stop reading the assertion and start pattern-matching the fix, which is precisely when the one substantive failure gets papered over with the others.

**Scripted edits deserve a diff read.** `sed` across a repo is the right tool for a mechanical sweep and a bad tool for anything whose output is itself code. It cannot tell a string literal from a regex literal. The cost of reading the resulting diff is small; the failure mode of not reading it is a weakened assertion that still passes.

## When to Apply

- **Any sweep across user-facing text**: a tone or voice pass, removing a punctuation habit, a terminology rename, degendering or de-naming a character, localisation prep.
- **Any claim that a word, character, or phrase is gone from the product.** Build and grep the artifact. Source counts are evidence about the codebase, not about the product.
- **Whenever a copy change turns a test red.** Before updating the string, read what the assertion was there to catch. Most pin wording; a few pin commitments.
- **After any scripted or bulk string replacement**, read the diff specifically for regex metacharacters and for phrases that assertions match against.
- **When reflowing JSX prose**, check whether any asserted phrase now straddles a line break.

**Where this applies with less force:** a single-string change with an obvious owning test needs none of this ceremony. A product with no assertions on copy has no contract to coordinate — though that is usually worth noticing rather than enjoying, since it means nothing stops a privacy promise or a legal notice from silently disappearing.

**A limitation worth stating.** Nothing here prevents the *next* copy sweep from reintroducing an em-dash; the check is a procedure, not a guard. A lint rule banning the character in JSX text, or a test asserting the built bundle contains none, would make it enforced rather than remembered. Neither was added, and until one is, this doc is the only thing standing behind the claim. A later refresh sharpened the case: the source-side count has since grown from twenty-seven files to thirty-four, every one of them *presumed* to be a comment, with nothing in the repo proving it. That is this doc's own falsifiability standard turned on itself.

## Examples

**The two verification surfaces disagreeing, after a completed change:**

```
$ grep -rl "—" apps/web/src --include=*.tsx --include=*.ts | wc -l
27                                    # all in code comments

$ grep -c "—" apps/web/dist/assets/main-*.js
0                                     # what a user receives
```

Confirmed again against production after deploying, by fetching the served bundle and grepping that.

**Wording assertion — update it.** The mode badge changed from `Replay — not scored` to `Replay (not scored)`, so the assertion follows (the `replay \(not scored\)` match in `apps/web/test/attempt.test.tsx`). The test proves Replay announces itself as unscored; the phrasing is incidental.

**Commitment assertion — loosen the incidental axis.** `apps/web/test/privacy.test.tsx:23` guards the no-email promise. Sentence-splitting the copy capitalised the phrase, so the check became case-insensitive rather than being re-pinned to the new capitalisation. The neighbouring assertion at `:33` was a plain wording update in the same file, on the same run: ten lines apart, in the same `it` block, needing opposite treatments.

**The same page, a later run, the same call made twice.** A subsequent copy pass deleted "at launch" from "There are no third-party trackers and no ads at launch." The assertion that pinned that whole sentence was not re-pinned to the shorter one; it split into `/no third-party trackers/i` and `/no ads/i` (`apps/web/test/privacy.test.tsx:37-38`), because *whether the page still disclaims trackers and ads* is the commitment and *whether it time-qualifies the disclaimer* is wording. Worth noting that the loosening cuts the other way from the no-email case: dropping "at launch" turns a bounded statement into an unqualified promise, and R23 is config-gated rather than permanent — so the guard now holds a claim the product intends to change. That is a copy decision the test cannot make; what the test can do is fail the day the disclaimer disappears entirely.

**The tutorial change, for completeness.** The legend row's `name` went from `Mowrio` to `The mower` and its `rule` from "He turns to face…" to "It turns to face…". The name survives in sprite slot ids, CSS class names, and PNG filenames, none of which a user sees — a deliberate split between the internal easter egg and the product voice, and the reason the bundle grep for `Mowrio` is the check that matters rather than a repo-wide one. The file has since moved to `apps/web/src/board/legend.ts` and dropped `rule` altogether: the tutorial stopped rendering a legend, and the rows now back the Ready screen's How-to-play pictures, where the adjacent rule already supplies the words.

**A count I got wrong.** The commit message for this change says eleven assertions moved; the diff shows twelve. Trivial in itself, and a reminder that a number written from memory at commit time is worth deriving from the diff instead.

## Related

- `docs/solutions/best-practices/static-site-deploy-gate-recover-build-env-from-served-bundle.md` — the same "check the artifact, not the source" move one stage later: there the served bundle is where a build-time env value is verified, here the built bundle is where copy removal is verified. Both exist because the thing you edit and the thing users receive are different objects.
- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the discipline these assertions are subject to. The privacy case is a small worked example of its central question applied to a test you are *editing*: after this change, can the guard still fail for the reason it exists?
- `docs/solutions/best-practices/local-rehearsal-of-a-ci-gate-is-not-the-gate.md` — the sibling verification-surface error: there, running a different command than the gate; here, grepping a different artifact than the product.
- `docs/solutions/design-patterns/theme-pass-through-reuse-class-names-for-new-surfaces.md` — the tutorial legend is data (`LEGEND_ROWS`), which is why a copy change to it is a two-field edit rather than a markup hunt.
