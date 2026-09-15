---
title: Prove verification guards are falsifiable
date: 2026-08-15
last_updated: 2026-09-15
category: best-practices
module: test-verification
problem_type: best_practice
component: testing_framework
severity: medium
applies_when:
  - "Writing an e2e or unit test that asserts an invariant is upheld (e.g. zero network requests, a cache hit, no re-render)"
  - "Writing a completeness or coverage test that scrapes a registry, module graph, or manifest built at runtime"
  - "Reviewing a PR that adds a new regression guard for a previously-fixed bug"
  - "Committing a generated golden fixture, or relying on one to prove a rule is correct"
  - "A guard asserts on a joined or concatenated argument string — a projection, a CSP, a policy, a header — using toContain or another substring match"
  - "A test suite reads an ambient variable it never pins — timezone, locale, platform, or the wall clock — whether the difference shows up between runners or between the hours of a single day"
tags: [falsifiability, code-review, mutation-testing, test-quality, verification-guards, e2e-tests, vitest, silent-pass, generated-fixtures, environment-fidelity, working-tree-isolation, dependency-fidelity, mutation-granularity, assertion-shape]
---

# Prove verification guards are falsifiable

## Context

PR #6 (DJRkod/mowkoban) shipped the theme-system feature that protects the repo's preload-before-timer invariant — the attempt clock must never start ticking while board art is still loading (see `docs/solutions/ui-bugs/attempt-timer-starts-before-css-tile-art-loads.md`). Two automated guards exist specifically to keep that invariant from regressing: an e2e spec asserting the preload union works across theme switches, and a vitest completeness test asserting every theme's CSS-referenced sprites are covered by the preload manifest.

During the PR's multi-persona code review, an adversarial reviewer asked "can this guard go green while the thing it claims to verify is broken?" for both guards — and for both, the answer was yes.

**Guard 1 (`apps/web/e2e/theme.spec.ts`)**: the spec's original claim was "zero `/tiles/` requests after a mid-attempt theme switch," meant to prove `preloadAllThemeArt()` had already warmed both themes' sprites. But the repo's only second theme, the dev-only `theme-inverted.dev.ts`, sets `sprites: PH_SPRITES` verbatim — it is a pure CSS `filter: invert(1)` reskin with no new sprite URLs. Since PH's 16 sprites were already fetched rendering the board itself, "zero new `/tiles/` requests after switching" held true with `preloadAllThemeArt()` deleted entirely.

**Guard 2 (`apps/web/test/tiles.test.tsx`)**: the manifest-completeness test — the one AGENTS.md cites as enforcing the sprite-manifest invariant — scraped `allThemeSpriteUrls()` / `themeCssBlocks()` from the theme registry. Registration is an import side effect, and the test file's only import was `themes.ts` (which registers PH), so any theme module the test didn't explicitly import stayed invisible to the registry the test inspected — its CSS could reference sprites missing from the preload union and the guard would never see it.

## Guidance

When writing or reviewing a guard for an invariant, do three things:

1. **Ask "what change would make this fail?" and run that mutation once.** Disable the protected mechanism, watch the guard turn red, then restore it.

   Then bound what the red result proved: one site, one mechanism, one fixture, one term, in that tree. A mutation at one call site says nothing about its siblings, and a red test says something in the region matters — not that the thing you had in mind is what fired. See `docs/solutions/workflow-issues/verification-claims-must-match-what-was-falsified.md`.

   **Mutate at the granularity a regression actually occurs at** — one field, one argument, one flag, one term — not the whole construct. Deleting a whole construct proves the construct matters, which is rarely the thing in doubt; regressions drop *one* item out of a list. PR #48 shipped a guard on exactly this gap. A DynamoDB projection sweep pinned each reader with an assertion on its projection string, and the mutation was run line-wise: delete `ProjectionExpression: 'moves, optimalMoves, timeMs, late, expiresAt'`, watch red, record as checked. Deleting only the term `moves` stayed **green**, because the assertion was `expect(projection).toContain('moves')` and `optimalMoves` contains that substring — so the guard was satisfied by a different attribute than the one it named, and dropping the field a caller actually reads would have shipped silently.

   Two defects stack there, and both are worth separating. The *mutation* was too coarse. The *assertion* was too loose: a substring match over a comma-joined string cannot distinguish a term from a sibling that contains it. The fix addresses the second, which is what makes the first reproducible — parse the projection and compare the sorted attribute set for exact equality (`services/api/test/leaderboard.test.ts`, whose `attrsOf` helper splits on commas, trims and sorts). With that in place the same term-level mutation fails 13 tests. Before trusting any `toContain` over a joined string, ask whether any term in the list is a substring of another.

   This is the single move that catches vacuous guards before they ship. For Guard 1, the fix was verified by commenting out `preloadAllThemeArt()` in `AttemptFlow.tsx`, confirming the strengthened spec failed on both Playwright projects, then reverting.

   **Run it in a tree only you are writing to.** The cycle is edit → run → restore: three writes against shared state, with no lock and no announcement. A second agent doing the same thing in the same checkout, a watch-mode formatter, or a human saving a file mid-suite can corrupt the result in either direction, and nothing in the output distinguishes a corrupted run from a clean one (see `docs/solutions/workflow-issues/parallel-mutation-testing-needs-one-tree-per-agent.md`).

   The move works as a **discovery** tool, not only a confirmation one, and it is worth running against a guard nobody suspects. Flipping `date <= endsOn` to `date < endsOn` in the release DST rule — a plausible one-character slip that shifts every autumn transition by an hour — produced **zero** failures across two suites that both claimed to pin that rule. The mutation is what revealed the fixture sampled hours away from the only window where the two variants differ. Fixing the fixture and re-running the same mutation turned it red in both suites, which is the proof the original green was worth nothing there.

2. **Audit the guard's fixtures for a case that could actually trip it.** A guard is only as strong as the data it runs against:
   - For network/behavior assertions: does the fixture include a case with a *distinct* signature (e.g., a second theme with URLs that differ from the first), not just a duplicate of the first case?
   - For completeness/manifest tests: is every module that could violate the invariant actually inside the test's import graph, or could a same-shaped-but-separate file bypass it silently?

3. **In code review, ask "silent-pass verification fidelity" questions explicitly**: "Can this go green while the real thing is red?" Apply it to any CI gate, coverage gate, test harness/mock, or completeness/manifest check — not just to new feature tests.

### Recipe: strengthening a vacuous e2e assertion (Guard 1)

Before: only asserted absence of new requests post-switch — silent given URL-identical themes.

After (`apps/web/e2e/theme.spec.ts`): capture requests from page load, and before pressing Start, `expect.poll` that all 16 sprite URLs were each independently requested — proving the preload itself ran — then *keep* the original zero-after-switch assertion as the second half of the proof:

```ts
const allRequests: string[] = [];
page.on('request', (request: Request) => allRequests.push(request.url()));
await page.goto('/');

await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
await expect
  .poll(
    () => SPRITE_PATHS.filter((path) => allRequests.some((url) => url.includes(path))).length,
    { timeout: 10_000, message: 'Ready-screen preload must fetch all 16 sprites before Start' },
  )
  .toBe(SPRITE_PATHS.length);
```

### Recipe: closing a module-graph blind spot in a completeness test (Guard 2)

Before: the test imported only `themes.ts`; any theme registered from a separate file was invisible to the scrape.

After (`apps/web/test/tiles.test.tsx`): eagerly glob-import every theme module into the test's own import graph, assert the glob actually matched something (so a future zero-match doesn't silently reopen the blind spot), and force-register the theme so the check is order-independent:

```ts
const themeModules = import.meta.glob('../src/styles/theme-*.ts', { eager: true });
// ...
expect(Object.keys(themeModules).length).toBeGreaterThanOrEqual(1);
registerInvertedTheme();
expect(themeCssBlocks().length).toBeGreaterThanOrEqual(1);
```

## Why This Matters

A guard that cannot fail certifies nothing — it is worse than no guard, because it produces the same green checkmark whether the invariant holds or was silently deleted, and the team believes it is protected. Both guards here passed with the protected mechanism entirely missing: Guard 1 passed with `preloadAllThemeArt()` deleted from `AttemptFlow.tsx`; Guard 2 passed (and would keep passing) for any theme module outside its accidental import graph. Neither guard was testing what its comment or AGENTS.md citation claimed it tested.

## When to Apply

Apply this whenever writing or reviewing anything whose job is to fail when an invariant breaks:

- e2e specs that assert on network activity, absence of side effects, or "nothing changed" outcomes
- completeness/manifest tests that scrape a registry, a glob, or a generated list and assert coverage
- CI gates and coverage gates (does the gate actually run on the changed code path, or can changed code silently sit outside its scope?)
- test harnesses and mocks that could mask a production code path failing (does the mock's behavior track a real invariant, or could it return success unconditionally?)
- deployed operational monitors — alarms, health checks, watchdogs — that can exist without ever being able to fire: an alarm with no wired action chain, or one watching a metric nothing emits, is the runtime form of a vacuous guard (see `docs/solutions/integration-issues/cloudwatch-alarms-no-actions-and-unemitted-metric.md` for the CloudWatch instance and its three-leg existence proof)
- verification runs whose *environment* cannot reproduce the failure — a guard executed only where the bug physically cannot occur is vacuous even with sound assertion logic. Timing thresholds are the sharp case: a 2.5s give-up timer raced a ~3s iframe swap that only headed real Chrome exhibits, so every headless verification passed while every real-browser load failed (see `docs/solutions/integration-issues/google-gis-signin-button-strict-csp-embed.md`, root cause 5 — caught only by per-animation-frame sampling in headed Chrome). The **ambient timezone** is the everyday form and needs no exotic setup to bite: a rollover test that built local `Date` objects passed on a US Central developer machine and failed on a UTC CI runner, so a whole branch reported green locally while being red on the only runner that counts. The fix is the same as for any environment axis — make the run deterministic rather than lucky. Pinning `TZ` in the test config is the cheap version, and pinning it to a zone where the values under test genuinely *differ* (rather than to UTC, where two date concepts happen to coincide) is what keeps the assertions meaningful. Note that "passes locally, fails on CI" is only the axis's most visible shape: the same variable bites inside one environment when it *moves*, and a suite that never pins the clock samples whichever state the hour it ran happened to serve — green on the same runner that would have gone red five minutes later (see `docs/solutions/best-practices/a-suite-that-does-not-pin-a-variable-is-sampling-it.md`). That instance also carries the axis's most uncomfortable finding: this repo pinned `TZ` for the unit suite in the very change that introduced the time-gated UI, and never carried the pin to the e2e harness, where the same class of failure shipped a defect twelve days later. Fixing an ambient-variable bug in the harness that surfaced it leaves every other harness reading the same variable
- verification runs whose *command* is not the gate's command — the assertion logic and the environment can both be perfect and the run still certify nothing, because what executed was a different check wearing the gate's name. A workspace fan-out substituted for a root-level tool invocation is the sharp case: `pnpm -r --if-present run lint` exits 0 having linted zero files, while the gate it stood in for covers 169 (see `docs/solutions/best-practices/local-rehearsal-of-a-ci-gate-is-not-the-gate.md`)
- guards whose *corpus is enumerated by hand* — the same blind spot as Guard 2 below, on a different axis, and Guard 2's own file still has it. `apps/web/test/tiles.test.tsx` closed its module-graph hole with an eager glob, but its CSS corpus is still three named sources read by `readFileSync` (`:20`, `:120-121`): `tiles.css`, `board.css`, and the registered themes' contributed blocks. A fourth stylesheet is invisible to it, so AGENTS.md's "every sprite referenced in CSS" is enforced only over the files someone remembered to list. A guard can be strengthened along one axis and stay vacuous along its twin; when you fix an enumeration blind spot, ask what *else* that test enumerates. The complementary move is a negative assertion in the new file — "this stylesheet declares no `background-image`" — which keeps a hand-enumerated corpus complete without extending it (see `docs/solutions/design-patterns/theme-pass-through-reuse-class-names-for-new-surfaces.md`)
- guards whose *assertion operator is looser than the thing it names* — the axis that sits closest to the guard itself, and the only one on this list where the defect is a single method call. A substring match over a joined string cannot distinguish a term from a sibling that contains it: `expect(projection).toContain('moves')` passes against `'#date, moves, optimalMoves, late, expiresAt'` with `moves` deleted, because `optimalMoves` supplies the substring. The test is mechanical — does any term in the list appear inside another? — and the fix is to stop matching substrings: split, trim, sort and compare sets. Three instances of the loose form survive in this repo today (`services/api/test/score.test.ts`, which is the live collision, and two in `services/api/test/stats.test.ts`, one of which pins the same `moves`/`optimalMoves` pair and never asserts `moves` at all). The CSP assertions in `infra/test/synth.test.ts` are the same family on a joined policy string. Note what makes the score.test.ts case instructive rather than merely broken: the field is still covered, by body assertions elsewhere in the file that would redden — so the assertion written *specifically to pin the projection* is the vacuous one, while the thing it guards is protected by accident
- guards that are *individually* falsifiable but leave the **relationship between them** untested — the axis where every check on this list can pass and the requirement still be unprotected. Two predicates that must hold an ordering ("X is never true while Y is true") are frequently given one correct, falsifiable, well-grounded test each, and no test that evaluates both at one instant. Coverage of the parts is not coverage of the composition, and nothing on a coverage report distinguishes the two. Splitting one concept into two predicates is what creates the risk: what was an internal consistency becomes an invariant somebody now maintains by hand (see `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md` — a route went public 120 seconds before official submissions stopped, while a test for each boundary passed and still passes)
- fixtures **generated from the implementation they are used to check** — a golden file produced by running the code under test can pin *drift* but cannot establish *correctness*, because a bug present at generation time is baked into the expectations. This is not a reason to avoid generated fixtures; it is a reason to be exact about what they prove. The shared release vectors in this repo are generated from `packages/api-contract/src/release.ts`, so their value is not that they validate that module — it is that a second, independently written implementation (`infra/lib/date-gate.js`, which cannot import the first) is enumerated against the same file. The generated half is an anti-drift mechanism; correctness rests on the hand-written literal assertions elsewhere. When a fixture is generated, say in the doc or the test which of the two jobs it is doing
- operator-facing pre-flight gates whose *data source* is a fixture — the assertion logic can be perfect and the gate still certify nothing, because it is reading the wrong world. A pre-flight count wired to an in-memory fake reports zeros, and zeros read as "nothing to worry about" at exactly the moment an operator is authorizing destructive writes (see `docs/solutions/design-patterns/rerunnable-production-data-resize-pipeline-command.md`, element 2 — a CLI convention that swapped in fakes for every other command had to be deliberately broken so this command's gate counted real rows)
- verification runs whose *tree* was not exclusively yours — assertion logic, environment, and command can all be correct and the result still be manufactured by another process editing files mid-run. Mutation testing is a **write** to the working tree, so two agents doing it at once in one checkout are two threads mutating one variable. A ten-reviewer round on PR #35 produced a phantom P1 exactly this way: a reviewer reported a race guard's test passing with the guard deleted, which is structurally impossible in a clean run, since deleting that guard can only make the test redder. The corruption runs both directions and neither is distinguishable from a real result — a concurrent *restore* fabricates the green-with-guard-deleted signature, while a concurrent *mutation* reddens a suite for its own reasons and certifies a vacuous guard as sound. Note the detector is not the pre-flight `git status` everyone reaches for but the post-suite `git diff`, which shows your own mutation went missing (see `docs/solutions/workflow-issues/parallel-mutation-testing-needs-one-tree-per-agent.md`)
- verification steps whose *tool was never present* — the axis one level earlier than every entry above, where the check did not execute at all and its non-execution was narrated as a property of the platform. A guard testing `[ -f script.py ]` before invoking `python3 script.py` has checked the payload and not the runtime; it fails **open**, taking the branch that appears to work, and the fallback message blames the environment rather than naming the dependency. Distinct from the monitors bullet above: there the guard exists and is structurally incapable of firing, so the defect is visible in the guard itself; here the guard was perfectly capable and the thing that would have run it was absent, so the defect is visible only in the environment. The tell is a message naming a platform rather than a dependency — "not supported here" is a conclusion the tool inferred, not a fact it observed (see `docs/solutions/developer-experience/missing-python3-reads-as-platform-limit-not-missing-dependency.md`)

## Examples

**Guard 1 — before/after**

- Before: `expect(tileRequests).toEqual([])` after a switch to a theme whose sprite URLs are byte-identical to the already-loaded theme. Green with the preload call deleted.
- After: `expect.poll` before Start that all 16 `SPRITE_PATHS` were independently requested (proves preload ran), *plus* the original zero-after-switch check (proves the switch itself doesn't re-fetch). Verified by mutation: commenting out `preloadAllThemeArt()` turns this red on both Playwright projects.

**Guard 2 — before/after**

- Before: `import { allThemeSpriteUrls, themeCssBlocks } from '../src/styles/themes'` only — any theme file not explicitly imported here (`theme-inverted.dev.ts`, any future `theme-<name>.ts`) never registers, so its CSS is never scraped and can reference missing sprites undetected.
- After: `import.meta.glob('../src/styles/theme-*.ts', { eager: true })` pulls every theme module into the graph; asserting the glob matched at least one file guards the glob itself from silently matching zero; `registerInvertedTheme()` plus a `themeCssBlocks()` count assertion proves the inverted theme's CSS actually entered the scrape (its sprite URLs alone wouldn't show a difference, since it reuses PH's).

## Related

- `docs/solutions/ui-bugs/attempt-timer-starts-before-css-tile-art-loads.md` — the invariant both guards protect; its Prevention section describes the original (pre-PR #6) shape of Guard 2.
- `docs/solutions/developer-experience/playwright-e2e-prod-build-cannot-exercise-dev-only-features.md` — same PR, orthogonal lesson about which harness can run Guard 1 at all.
- PR #6, `github.com/DJRkod/mowkoban` — both guard fixes and the mutation verification.
- `docs/solutions/integration-issues/cloudwatch-alarms-no-actions-and-unemitted-metric.md` — same principle applied to operational monitoring: CloudWatch alarms deployed with no actions and an unemitted metric, fixed via a wired action chain, a real emitter, and deliberate missing-data semantics (each with its own existence proof).
- `docs/solutions/integration-issues/google-gis-signin-button-strict-csp-embed.md` — the environment-fidelity instance: headless verification of a headed-Chrome-only timing bug passed for three fix rounds while users kept seeing the failure; the falsifiable version was per-frame rAF sampling in the reproducing environment.
- `docs/solutions/best-practices/local-rehearsal-of-a-ci-gate-is-not-the-gate.md` — the command-fidelity instance, and the one where nothing in the repository was defective: the gate, the workflow, and the stated bar were all correct, and the verification still certified nothing because the operator ran a different command. Two pnpm behaviours combine to make the substitute silently empty — `-r` never addresses the root project where the script lives, and `--if-present` converts the resulting misses into exit 0.
- `docs/solutions/design-patterns/theme-pass-through-reuse-class-names-for-new-surfaces.md` — the negative-assertion form: rather than widening a hand-enumerated corpus to cover a new file, the new file asserts it contributes nothing to enumerate. Also the doc that surfaced the remaining `readFileSync` blind spot in Guard 2's own test file.
- `docs/solutions/workflow-issues/verification-claims-must-match-what-was-falsified.md` — the scope bound on step 1's move. This doc asks whether a guard *can* fail; that one asks what it proved *given that it did*, and covers two axes no guard-level question reaches: prose (comments, PR bodies, review reports — nothing you can mutate turns a false comment red) and tree (a fix reported as applied is not a fix applied). Its "site" axis has a live instance here: the `preloadAllThemeArt()` recipe below names one call site, and there are two. Its "site" axis also has a bound of its own that PR #48 found one level finer: a mutation names one line, and a line built from a list of terms does not license a claim about any term inside it.
- `docs/solutions/best-practices/every-argument-needs-a-test-that-fails-when-ignored.md` — the same defect approached from the other end, and the pair is worth reading together. That doc's rule is to name the assertion that fails when an argument is ignored; the granularity paragraph above is the case where an assertion *was* named, was specific to the right argument, and still could not fail for one term of it. Naming the assertion is the first check. Mutating the term is the one that settles it.
- `docs/solutions/best-practices/proxy-holds-while-the-property-fails.md` — the complementary blindness, and the reason "it survived a mutation test" is not a closing argument. There the guard measured the wrong quantity; here it measured the right quantity too loosely. Both survive the question this document asks, because both *can* fail — just not for the change anyone is worried about.
- `docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md` — the composition instance, and the one this doc's own central question does not reach. Every axis listed here asks whether a single guard can fail; there, two guards were each fully falsifiable, each correct, and each still passing today, while the requirement they jointly encoded was violated in production-bound code. "Can this go green while the real thing is red?" answers yes when the real thing is a *relationship* and no single guard evaluates one.
- `docs/solutions/design-patterns/rerunnable-production-data-resize-pipeline-command.md` — the data-source-fidelity instance, and the applied form of this principle at the moment of a destructive production rewrite: the pre-flight gate had to be re-pointed from in-memory fakes to the real table, and dry-run/real parity is itself pinned by a test so the gate cannot silently drift from the run it authorizes.
- `docs/solutions/workflow-issues/parallel-mutation-testing-needs-one-tree-per-agent.md` — the tree-exclusivity instance, and the operational precondition for step 1 above. Every other axis here assumes the experiment ran cleanly and asks whether it proved anything; this one is about the experiment's result being fabricated by a concurrent writer. It is the only axis that attacks the *datum* rather than the inference drawn from it, which is why scope discipline does not help: a perfectly bounded claim about a phantom is still wrong.
- `docs/solutions/best-practices/a-suite-that-does-not-pin-a-variable-is-sampling-it.md` — the ambient-time instance, and the one that generalises this doc's central question by a step. Every axis here asks whether a guard *can* fail; that one asks the prior question of whether the suite, rather than the schedule, decided which state it measured at all. A guard can be fully falsifiable in the state it happens to run in and never once evaluate the state where the defect lives.
- `docs/solutions/developer-experience/missing-python3-reads-as-platform-limit-not-missing-dependency.md` — the dependency-fidelity instance, and the earliest point on this list at which a verification can fail: the check never ran. Its wider lesson is about how that failure gets *reported* — a tool's "not supported on this platform" is an unverified claim about your machine, and believing it converts a five-minute install into a documented permanent constraint that nobody will retest.
