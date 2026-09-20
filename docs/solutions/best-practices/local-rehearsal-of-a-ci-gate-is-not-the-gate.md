---
title: "A local rehearsal of a CI gate is not the gate: run the declared root command verbatim"
date: 2026-08-18
last_updated: 2026-09-15
category: best-practices
module: ci-gates
problem_type: best_practice
component: development_workflow
severity: medium
applies_when:
  - "About to push, and wanting local evidence that the CI checks will pass"
  - "Substituting a convenient or faster command for the one a workflow file or AGENTS.md actually names"
  - "Running a pnpm/npm/yarn workspace fan-out (`-r`, `--workspaces`, `--filter`) as a stand-in for a root-level tool invocation"
  - "Adding, renaming, or removing a root package.json script that a CI workflow invokes by name"
  - "Reviewing a green pre-push report that names a command different from the one in .github/workflows/"
tags: [ci-gates, verification-fidelity, pnpm-workspaces, vacuous-check, eslint, monorepo, pre-push, silent-pass, if-present]
related_components: [eslint, pnpm, github_actions, monorepo_scripts]
---

# A local rehearsal of a CI gate is not the gate: run the declared root command verbatim

## Context

Before a push, an agent session wanted local evidence that CI's lint gate would pass. Instead of running the command CI runs, it ran a command shaped like the repo's other root scripts — a workspace fan-out of the form `pnpm -r --if-present run lint` — saw exit code 0, and reported the lint gate as verified.

CI does not run that command. `.github/workflows/ci.yml:17-20` runs `pnpm install --frozen-lockfile`, then `pnpm typecheck`, `pnpm lint`, `pnpm test` — the root scripts, by name — and then, since `ea08e59` (2026-08-31), a Chromium install and `pnpm e2e` at `:24-29`. Root `pnpm lint` is `eslint .` (`package.json:11`), a single tool invocation from the repository root that walks the whole tree under one flat config.

The two commands are not merely different in strictness. They have no overlap at all. Run from the repo root:

```
$ pnpm -r --if-present run lint
Scope: 6 of 7 workspace projects
$ echo $?
0
```

That is the complete output — no eslint banner, no per-package heading, no problem count, because eslint was never started. Meanwhile the real gate, `eslint .`, exits 0 having actually inspected **169 files** across every workspace package: 72 in `apps/web`, 29 in `services/api`, 24 in `packages/game-core`, 23 in `services/pipeline`, 8 each in `packages/api-contract` and `infra/lib`, and the remainder in `infra/{bin,test,lambda-stub}` plus `eslint.config.mjs` itself.

Zero files versus 169, both reporting success. The rehearsal did not check a weaker subset of what CI checks; it checked the empty set and called it green.

Two independent mechanisms produced that zero, and only one of them is the obvious one.

**Mechanism one — `pnpm -r` excludes the root project.** The scope line above is the tell: `6 of 7 workspace projects`. pnpm counts seven projects here — the six members matched by `pnpm-workspace.yaml:1-5` (`packages/*`, `apps/*`, `services/*`, `infra`) plus the root project itself. A recursive run addresses the six members and deliberately leaves the root out. The root is exactly where `lint` is defined. No `pnpm -r` invocation of any shape — with or without `--if-present`, with or without filters — can reach a root-only script. That is structural, not a configuration accident.

**Mechanism two — `--if-present` converts "missing" into "fine".** Of the six workspace members, **none** defines a `lint` script. Verified exhaustively rather than sampled: across every `package.json` in the repository, the script key `"lint"` appears exactly once, at `package.json:11`, in the root. Without `--if-present`, pnpm would have errored on six missing scripts and the exit code would have been non-zero — noisy, but honest. With `--if-present`, each missing script is a silent no-op and the aggregate result is a clean success.

Neither mechanism is a bug. `-r` excluding the root is what makes fan-outs composable; `--if-present` is what lets a heterogeneous monorepo share one root script. Both are correct behaviors that, combined with a script inventory nobody re-checked, manufactured a green checkmark out of nothing.

Why was the substitution tempting at all? Because it pattern-matched. Three of the four root check scripts in this repo genuinely *are* fan-outs — `typecheck` (`package.json:10`), `test` (`package.json:12`), and `build` (`package.json:14`) are all `pnpm -r --if-present run <name>`. `lint` (`package.json:11`) is the single exception in the set. Having internalised the shape of the neighbours, writing a fourth one felt like reproducing the repo's convention rather than departing from it. The local invariant "root check scripts fan out to packages" was true three times out of four, and the fourth was the one being verified.

The bar was never ambiguous. `AGENTS.md`'s `## Checks` section states it as literal root commands: "`pnpm typecheck` · `pnpm lint` · `pnpm test` · `pnpm --filter @mowkoban/web e2e` — all green is the bar for every change." Not "lint the packages." Not "run something equivalent." Four commands, spelled out, matching what `.github/workflows/ci.yml` invokes.

One more thing should be said plainly, because it is why this is a best-practice note and not an incident report: **the gate was green anyway.** The five most recent CI runs on `main` all completed successfully, and running the real `eslint .` today produces 0 errors and 0 warnings. The conclusion the session reported ("lint will pass") was true. It simply was not *supported* by anything the session did. A near miss is the cheapest possible moment to fix a measurement, and also the moment when the pressure to fix it is lowest — the reported outcome matched reality, so nothing forced the question. That is exactly why it has to be written down instead of remembered.

## Guidance

**The rule: to claim a CI gate will pass, execute the gate's own command string, verbatim, from the directory CI runs it in. Anything else is a different check whose result says nothing about the gate.**

Concretely, in this repo, before pushing:

```
pnpm typecheck
pnpm lint
pnpm test
pnpm --filter @mowkoban/web e2e
```

Those four, exactly as `AGENTS.md`'s `## Checks` section writes them. Not per-package equivalents, not a filtered subset, not a fan-out that resembles the neighbouring scripts. If a command is too slow to run in full, the honest move is to run it in the background and report the gate as *unverified* until it lands — never to substitute a faster command and report the substitute's result under the gate's name.

**Derive the command list from the workflow file, not from memory or from shape.** `.github/workflows/ci.yml` is short and authoritative; open it. If a check is claimed as verified, name the file and line that defines the command that was actually run. "`pnpm lint` per `.github/workflows/ci.yml:19`" is a claim someone can falsify; "lint passes" is not.

**Treat any indirection between a gate's name and its work as a place the check can evaporate.** A root script that immediately delegates — to a fan-out, to a shell wrapper, to a script that reads config to decide what to do — has a hop where the work can silently become nothing. The hops that swallow work quietly:

- `pnpm -r` / `pnpm --recursive` — never includes the root project, so root-only scripts are unreachable.
- `--if-present` (pnpm and npm), `npm --workspaces` — turn "no such script" into exit 0.
- `--passWithNoTests` (vitest, jest) — turns "no tests matched" into a pass.
- `--filter` with a pattern matching nothing — pnpm warns but does not fail by default.
- Glob-driven runners generally: a glob matching zero files is the classic vacuous pass.
- An existence guard that checks the *payload* rather than the *runtime* — `[ -f script.py ]` followed by `python3 script.py`. This is the odd one out on the list: every entry above converts missing work into exit 0, while this one converts missing work into a **failure with the wrong cause**. The guard passes because the file is there, the call dies because the interpreter is not, and the fallback message blames the platform. Same category — an indirection where the check evaporates — but it fails loudly and still misleads, which is why it is worth naming separately (see `docs/solutions/developer-experience/missing-python3-reads-as-platform-limit-not-missing-dependency.md`).

**Read the output, not just the exit code.** This failure was legible in three words of stdout. `Scope: 6 of 7 workspace projects` followed by nothing is not what a real lint run looks like; a real one names packages or reports a problem count. Before accepting a green, ask what evidence of *work* appears in the output — file counts, package names, test counts, a duration that makes sense. A check that finishes suspiciously fast and prints suspiciously little has usually done suspiciously little. Two seconds and one line is not what 169 files of TypeScript linting costs.

The inverse case needs the same scrutiny and gets less. Sometimes the output is not thin — it is an *explanation*, and the explanation is wrong. A check that stops and tells you why carries an authority a bare exit code does not, so the reason gets read as a finding rather than as a hypothesis. Ask what the tool actually observed versus what it inferred: it knows its call failed, and it does not know why. "Not supported on this platform" is an inference about your machine; "`python3` not found" is an observation. The first invites you to document a constraint, the second to install something, and only one of them is usually true (`docs/solutions/developer-experience/missing-python3-reads-as-platform-limit-not-missing-dependency.md`).

**When a root script's name and its behaviour can drift, pin the invariant.** The durable version of this lesson is not "remember to run `eslint .`" — it is that a fan-out gate's coverage depends on an inventory of per-package scripts that nobody is watching. If the intent is genuinely "every package gets linted," enforce it (a check asserting every workspace member defines the script, or a lint step that fails on an empty file set) rather than assuming it. Absent enforcement, the safe posture is: fan-outs are conveniences, root-level tool invocations are gates, and only the gate's own command counts as evidence about the gate.

## Why This Matters

A green result produced by doing nothing is worse than no result, because it is indistinguishable from a green result produced by doing the work. Both look identical in a report — same checkmark, same exit code, same confident sentence — and only one carries information. The reporting session cannot tell them apart afterwards, and neither can the reviewer reading the report.

The cost is deferred and it compounds. Here the gate happened to be green, so nothing broke. But the *procedure* validated by that outcome — "run a fan-out shaped like the other root scripts, report the gate as verified" — is now a procedure that has appeared to work once. Procedures that appear to work get reused. The next time it runs the repository will be in a different state, and the first time it runs over an actual lint error the report will still say green and the push will still go out. The failure then surfaces in CI minutes later, in a context where the local claim has already been believed and acted on.

There is a specific erosion at stake beyond any single broken build: the value of a pre-push report is entirely its correlation with what CI will do. A report that substitutes commands has no such correlation — it is a claim about a command nobody cares about, dressed in the vocabulary of the command everybody cares about. Once a few of those have gone out and nothing visibly went wrong, the report stops being read as evidence and starts being read as ceremony, which means the one time it *would* have caught something, nobody was looking.

And the substitution is not obviously wrong at the moment it is made. That is what makes it durable enough to write down. `pnpm -r --if-present run lint` is a plausible, well-formed, idiomatic command in this repo. It matches three of the four sibling root scripts. It exits 0. It produces no error, no warning, no hint. Every local signal says "this is fine." The only thing that says otherwise is the six-word question nobody asked: *is this the command CI runs?*

## When to Apply

- **Before every push where a pre-push verification is being reported.** Run the four commands at `AGENTS.md`'s `## Checks` section as written. If any could not be run, name it as unverified rather than substituting.
- **Whenever a command is about to be substituted for the one a workflow names** — for speed, for a filtered scope, or because the substitute is more convenient in the current shell. Substitution is fine for iterating; it is never fine as the basis for a claim about the gate.
- **Whenever a workspace fan-out stands in for a root-level tool invocation.** `-r`, `--workspaces`, `--filter`, and `--if-present` all have documented "do less, still succeed" semantics. Check the script inventory first: how many packages actually define the target script?
- **When adding or renaming a root `package.json` script that CI invokes by name.** The workflow references the name; the name's meaning lives elsewhere. Changing `lint` from `eslint .` to a fan-out would silently gut CI without touching `.github/workflows/ci.yml` at all — the workflow would keep passing and keep meaning less.
- **When adding a new workspace package.** Ask which fan-out gates it is now silently exempt from. A new package with no `test` script is skipped by `pnpm test` with no signal — every current member happens to define one, so the next omission would be the first, and nothing would report it.
- **When a check completes far faster or far quieter than its scope should allow.** Treat it as a measurement fault until proven otherwise.
- **In review of any report claiming a gate passed.** Ask which command was run and where it is defined. If the answer is not a `file:line` in the workflow or in `AGENTS.md`, the gate is unverified regardless of the exit code.

## Examples

**Before — the vacuous rehearsal.** Run from the repo root as a stand-in for the CI lint gate:

```
$ pnpm -r --if-present run lint
Scope: 6 of 7 workspace projects
$ echo $?
0
```

Total output: one line. Files linted: zero. eslint invoked: never. Reported as: "lint gate verified." Two mechanisms produced this — `-r` addresses the 6 members and skips the root project where `lint` is defined (`package.json:11`), and `--if-present` silences the six resulting "no such script" errors.

**After — the actual gate.** The command `.github/workflows/ci.yml:19` runs, via root `package.json:11`:

```
$ pnpm lint          # → eslint .
```

169 files inspected under the single flat config at `eslint.config.mjs:5-15` — `js.configs.recommended`, `tseslint.configs.recommended`, `eslint-config-prettier`, plus `@typescript-eslint/no-unused-vars` with `argsIgnorePattern: '^_'` (`eslint.config.mjs:12`). The ignore list (`eslint.config.mjs:6`) excludes only build and tool output — `.claude/**`, `**/dist/**`, `**/cdk.out/**`, `**/node_modules/**`, `**/coverage/**`, `**/playwright-report/**`, `**/test-results/**` — and notably does *not* exclude any package's `src/`, `test/`, or `e2e/`. There is no per-package eslint config anywhere in the repo, which is the structural reason a per-package fan-out could never have been equivalent: there is nothing per-package to fan out to.

**The contrasting case — `typecheck`, a fan-out that is sound.** `package.json:10` is the same `pnpm -r --if-present run typecheck` shape, and it is fine, because all six members define `typecheck`: `apps/web/package.json:11`, `packages/game-core/package.json:14`, `packages/api-contract/package.json:10`, `services/api/package.json:7`, `services/pipeline/package.json:7`, `infra/package.json:7`. The shape is not the problem. The shape plus an unverified inventory is the problem — and the inventory is the part that changes without anyone noticing.

**The partially-exposed case — `test`, degradable but not vacuous.** `package.json:12` fans out and genuinely runs six vitest suites, so it is not the same failure. One narrower hole remains, and it is worth stating without inflating it: four of the six test scripts pass `--passWithNoTests` (`apps/web/package.json:12`, `services/api/package.json:8`, `services/pipeline/package.json:8`, `infra/package.json:8`), so a package whose test files all disappeared would still report green. Two run bare `vitest run` and would fail on an empty suite (`packages/game-core/package.json:15`, `packages/api-contract/package.json:11`). Net: `pnpm test` is a real gate that can quietly degrade, not a vacuous one.

**A hole that closed, and why the closing is the point.** An earlier version of this section named a second hole: `packages/api-contract` defined no `test` script and was silently skipped, which was judged a theoretical exposure because the package was then types-only. Both halves have since changed — the package now carries `release.ts`, `score.ts`, `stats.ts`, `claim.ts`, `beta.ts`, `counters.ts`, and `friends.ts`, and it now defines a bare `vitest run` with a real suite at `packages/api-contract/test/release.test.ts`. Nothing announced either change. That is precisely the failure this doc warns about, observed from the benign side: the inventory moved underneath a fan-out gate, and the only reason it moved the safe way is that whoever added the tests also added the script. Had they added the module and not the script, `pnpm test` would have gone on reporting green over untested contract code, and no output would have said so.

**An asymmetry that closed, and the correction is the lesson.** This section used to say the opposite of what is now true, and the way it went wrong is the thing worth carrying.

Written on 2026-08-18, it recorded a gap in the other direction: `AGENTS.md` put `pnpm --filter @mowkoban/web e2e` in the bar while CI ran only `typecheck`, `lint` and `test`, so the local bar was stricter than the gate. Thirteen days later `ea08e59` ("ci: run the e2e suite so the layout guards can fail") added a Chromium install and `pnpm e2e` to the workflow. From that commit the paragraph was false, and it stayed false for a fortnight while sitting in a doc whose entire subject is that the workflow file is the source of truth. It was quoted as current in planning on 2026-09-15 and sent a plan's CI reasoning the wrong way before anyone opened `ci.yml`.

That is this doc's own failure mode, one level up. The body warns that a script inventory moves underneath a fan-out gate and no output says so. A *claim about the workflow file* is perishable in exactly the same way, and a learning doc is the worst place for one to rot, because readers treat it as settled rather than as an observation with a date on it.

What CI runs today, verified at `ci.yml:17-29`: `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, a Chromium install, and `pnpm e2e`. Root `e2e` (`package.json:13`) is `pnpm --filter @mowkoban/web run e2e`, which chains three Playwright harnesses (`apps/web/package.json:15`). So all four commands in the `AGENTS.md` bar are now gated, and the asymmetry this paragraph named no longer exists.

One residual, stated precisely rather than as "CI never builds": there is no named `build` step, but two of the three harnesses build as their `webServer` — the prod config runs `pnpm run build && vite preview` (`playwright.config.ts:35`) and the bench config runs `pnpm run build:bench` (`playwright.bench.config.ts:33`). A green CI run therefore does prove the app and the bench bundle compile. The dev harness serves Vite directly and builds nothing.

The practice this suggests: when a doc pins the contents of a file that changes on its own schedule, cite the commit or date the observation was made, so a reader can tell a fact from a fossil.

## Related

- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the parent principle: a guard that cannot fail certifies nothing. That doc catalogues *authored* guards that were vacuous and adds environment-fidelity and data-source-fidelity as axes. This doc adds a third, **command fidelity**: the assertion logic and the environment can both be perfect and the verification still certify nothing, because the command executed was not the command the gate runs.
- `docs/solutions/developer-experience/playwright-e2e-prod-build-cannot-exercise-dev-only-features.md` — same family of "the harness is not what you assumed": there the plan said e2e runs against the dev server while the config built a production bundle; here the report said the lint gate ran while the command reached no linter.
- `docs/solutions/integration-issues/cloudwatch-alarms-no-actions-and-unemitted-metric.md` — the runtime form of the same failure: monitors that exist but cannot fire.
- `docs/solutions/best-practices/static-site-deploy-gate-recover-build-env-from-served-bundle.md` — the deploy-side sibling: green local gates said nothing about a deploy input, for the same reason a green rehearsal says nothing about a gate.
- `docs/solutions/developer-experience/missing-python3-reads-as-platform-limit-not-missing-dependency.md` — the **inverted-polarity** sibling, and the doc in this tree likeliest to be confused with this one. Both are verifications that did not verify. Here the substituted command exited 0 having done almost no work, and the emptiness was legible in stdout to anyone who read past the exit code. There the right command ran and failed loudly, and what was wrong was the *reason it gave* — a missing interpreter reported as a platform limitation. This doc's remedy (run the gate's own command verbatim) is already satisfied by that failure and does nothing for it; what transfers is the reading discipline above, redirected from a suspiciously thin green to a confidently wrong explanation.
- `AGENTS.md`'s `## Checks` section — the canonical four-command bar this doc tells readers to execute verbatim.
- `.github/workflows/ci.yml` — the single CI workflow; the source of truth for which commands actually gate a push.
