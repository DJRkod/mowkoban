---
title: "A tool's \"not supported on this platform\" is a claim to verify, not a constraint to document"
date: 2026-08-22
category: developer-experience
module: local dev toolchain (Windows interpreter resolution)
problem_type: developer_experience
component: tooling
severity: medium
root_cause: incomplete_setup
resolution_type: environment_setup
applies_when:
  - "A tool, script, or skill reports that something is unavailable, unsupported, or not resolvable in this environment"
  - "About to write documentation explaining why a capability does not work here"
  - "A guarded invocation falls through to a manual checklist for the second or third time in a session"
  - "An interpreter or CLI on PATH answers, but answers with a refusal instead of a version"
  - "A shell guard tests that a script file exists before invoking it through an interpreter it never checks"
  - "On Windows, a bundled script is invoked as `python3 ...`"
symptoms:
  - "`python3` exits non-zero with a 'Python was not found' stub message while `python.exe` runs fine"
  - "A bundled validator script is skipped with a message blaming platform support rather than a missing interpreter"
  - "Verification tooling silently degrades to manual checklists across several independent code paths"
  - "`command -v python3` resolves to `AppInstallerPythonRedirector.exe` under `WindowsApps` instead of a real interpreter"
  - "A fixable environment gap was about to be written up as a permanent platform constraint"
related_components: [development_workflow, documentation]
tags: [python3, windows, toolchain, graceful-degradation, verification-fidelity, shim, dependency-vs-platform, path-resolution, missing-dependency, winget]
---

# A tool's "not supported on this platform" is a claim to verify, not a constraint to document

## Context

**A note on citations.** Most docs in `docs/solutions/` anchor their root cause to a repo path or `file:line`. This one largely cannot: the failing guards and the `python3 <script>` call sites live in bundled agent tooling outside this repository, and the fix lands in `~/bin` and the user's PATH. When this was written, nothing in Mowkoban's tracked source mentioned Python at all — `git grep -ilE 'python'` returned empty. That is no longer true, and the change is this doc's best outcome rather than drift against it: `AGENTS.md` now carries the negative statement *and* the lesson, noting that nothing in the project needs Python, that some environments keep `node`, `gh`, `aws` or `python3` off the default PATH or behind shims, and that a tool looking unavailable should be established as *absent* or merely *unresolved* before the limitation is worked around or written down. What can be pinned is pinned: the exact invocation, the exact message text, the winget package id, and the exec-not-copy requirement.

The compound-engineering plugin's skills invoke bundled helper scripts as `python3 <script>`: frontmatter validation, doc-claims checking, session-history extraction, code-review findings mechanics. Thirty-three such invocations live in fourteen files under the plugin's `skills/` tree (41 files mention `python3` in some form). None of them could run in this environment, and the reason took a redirect from the user to find.

The markdown-embedded invocations come in two shapes, and both misattribute the failure.

**Guarded** (`ce-compound/SKILL.md:319-323`):

```bash
if [ -n "${CLAUDE_SKILL_DIR}" ] && [ -f "${CLAUDE_SKILL_DIR}/scripts/validate-frontmatter.py" ]; then
  python3 "${CLAUDE_SKILL_DIR}/scripts/validate-frontmatter.py" <output-path>;
else
  echo "Bundled validate-frontmatter.py not resolvable on this platform; applying the parser-safety checklist manually.";
fi
```

The guard tests two things: that `${CLAUDE_SKILL_DIR}` is non-empty, and that the *script file* exists. It tests nothing about the *interpreter*.

`${CLAUDE_SKILL_DIR}` is worth being precise about, because it is not a shell variable — it is a Claude Code content substitution, replaced with the skill's absolute path by the loader before the block is ever executed. (The plugin's own learning on bundled-script path resolution says so explicitly, and warns against relying on it since it is empty on every other host.) So the `-n` test is trivially true here, the `-f` test found the script on disk, the guard passed, and the `python3` call inside it failed. The fallback branch never ran — but its wording had already framed the failure class: `not resolvable on this platform`.

The cleanest exhibits for the same defect are `ce-compound/SKILL.md:260` and `:271`, which use a model-filled `$SKILL_DIR` anchor with a plain `[ -f … ]` and no substitution subtlety at all: file present, guard passes, interpreter absent, call dies.

**Unguarded** (`ce-compound/SKILL.md:368`) — `python3 "$SKILL_DIR/scripts/validate-doc-claims.py" <doc-path>` with no existence check at all, followed at `:371` by "If the script cannot be resolved on this platform, apply the reference's manual checklist and say so in the output — never silently skip."

Across the plugin, eight such fallback branches exist, in three files. Five blame *the platform*; three blame the *skill directory* ("not found in this skill's directory"), and all three of those are in `ce-compound/SKILL.md`. (Counting fallback *branches* only — two further lines, `SKILL.md:330` and `per-action-flows.md:81`, instruct the agent to report the substitution afterwards rather than choosing it. Count those and it is ten.) Not one of the ten names the interpreter — the actual missing piece.

**The plugin's shell scripts get this right, which is the useful half.** Five of them gate on `command -v python3` rather than on a file test, and `ce-optimize/scripts/parallel-probe.sh:37-38` emits a structured `"type":"missing_dependency"` error saying `python3 is required` and `Install python3…`. So the correct pattern already exists a few directories away from the broken one. The defect is specific to invocations embedded in markdown instructions, where the guard was written to protect against a missing *bundle* and quietly inherited responsibility for a missing *runtime*.

### Why the misdiagnosis stuck

If `python3` had simply been absent, the shell would have said `command not found` and the diagnosis would have been immediate. It did not. On Windows, `~/AppData/Local/Microsoft/WindowsApps/python3.exe` is a symlink to `AppInstallerPythonRedirector.exe` inside the DesktopAppInstaller package, and WindowsApps sits on the inherited PATH by default. Invoking it directly:

```
$ /c/Users/User/AppData/Local/Microsoft/WindowsApps/python3.exe -V
Python was not found; run without arguments to install from the Microsoft Store, or disable this shortcut from Settings > Apps > Advanced app settings > App execution aliases.
EXIT=49
```

An executable that resolves, runs, prints a sentence, and exits 49 does not read as *missing*. It reads as *present and refusing* — a blocked or broken interpreter, the kind of thing an environment policy imposes and a session cannot fix. Combined with fallback prose that already said "this platform," the conclusion assembled itself: Python tooling does not run here.

The assistant was, at that point, about to write documentation stating exactly that — prose explaining that these validators cannot run in this environment and that manual checklists are the standing substitute. The user redirected instead: *"Rather than writing things explaining a Python gap, can we fix it? Could we install the needed dependencies locally?"* The gap closed in minutes.

## Guidance

**Treat a degradation message as an unverified claim about the environment.** "Not available here," "not supported on this platform," "not resolvable" — these are the tool's *hypothesis* about why it stopped, written by an author who could not see your machine. The tool knows its call failed. It does not know why. Two causes produce similar output and differ by orders of magnitude in cost to fix:

| Cause | Cost | Correct response |
|---|---|---|
| Genuine platform limit | Unfixable in-session | Document it, use the fallback |
| Uninstalled dependency | Minutes | Install it, delete nothing |

Before writing a single sentence explaining why something cannot work here, spend one command finding out which of the two you have.

**1. Probe the dependency itself, not the wrapper.** The wrapper's error is downstream of the real question. Ask directly:

```sh
command -v python3; python3 -V; echo "exit=$?"
```

Then read the *shape* of the failure, not just the fact of it. `command not found` (exit 127) means absent — install it. A version string means present and the problem is elsewhere. A prose refusal with a non-zero, non-127 exit code (49, in this case) means something is *shadowing* the name, and the fix is a PATH or shim problem rather than an install problem — or, as here, both.

**2. When a name is shadowed, put the real binary earlier on PATH rather than fighting the stub.** Disabling the Store alias in Windows Settings works but is not reproducible and not scriptable. A shim in a directory already ahead of `WindowsApps` is — and it carries its own explanation, per point 4 below:

```sh
winget install --id Python.Python.3.13 --scope user
mkdir -p "$HOME/bin"
cat > "$HOME/bin/python3" <<'SH'
#!/usr/bin/env bash
# python.org's Windows installer ships python.exe but NOT python3.exe, while
# bundled tool scripts are invoked as `python3 ...`. Without this, `python3`
# resolves to the Microsoft Store redirector stub in WindowsApps, which prints
# "Python was not found" and exits 49 — so the scripts appear unsupported
# rather than unrunnable. $HOME/bin is ahead of WindowsApps on PATH.
# exec, not a copy: the interpreter resolves python313.dll and its stdlib
# relative to its own executable location.
exec "$HOME/AppData/Local/Programs/Python/Python313/python.exe" "$@"
SH
chmod +x "$HOME/bin/python3"
```

`$HOME/bin` was already first on this shell's PATH, ahead of `WindowsApps`, so no PATH edit was required.

**3. Make the shim `exec` the real interpreter — do not copy or hardlink it.** python.org's Windows layout keeps the interpreter's DLLs and stdlib beside `python.exe`, resolved relative to the executable's own path. `~/AppData/Local/Programs/Python/Python313/` holds `python.exe`, `python313.dll`, `python3.dll`, `vcruntime140.dll`, `vcruntime140_1.dll`, and `Lib/`. Copy `python.exe` alone into `~/bin` and it dies before reaching Python at all:

```
$ cp .../Python313/python.exe /tmp/python3copy.exe && /tmp/python3copy.exe -V
python3copy.exe: error while loading shared libraries: api-ms-win-crt-heap-l1-1-0.dll: cannot open shared object file: No such file or directory
COPY_EXIT=127
```

A shim that `exec`s the binary in place keeps the interpreter's idea of its own location intact. Copying the whole install directory would work too, at the cost of a second copy to keep updated.

**4. Shim both names, and say why in the file.** python.org's Windows installer ships `python.exe` but no `python3.exe`, which is the root of the whole problem — the scripts ask for a name the installer never creates. The installer does prepend its directory to the persisted registry PATH (`HKCU:\Environment` `Path` begins `Python313\Scripts\`, `Python313\`, `Launcher\`, *then* `WindowsApps`), so `python` resolves correctly in *newly started* shells; a shell started before the install keeps the old PATH and still hits the stub. `~/bin/python` exists as a companion shim for exactly that reason. A two-line `exec` wrapper with no explanation is indistinguishable from cruft six months later, so both files carry the rationale as comments.

**5. Count your fallbacks.** Graceful degradation is good design and these particular manual checklists genuinely work — the parser-safety checks at `ce-compound/SKILL.md:327-330` are a real substitute for `validate-frontmatter.py`, covering the same delimiter, unquoted-` #`, and unquoted-`: ` cases at the same scope. The failure is not that fallbacks exist. It is that a fallback taken silently and repeatedly stops registering as a loss. The first time you type "applying the checklist manually," it is a note. By the third time in one session, it is a standing tax you have stopped pricing. Make the second occurrence the trigger: two fallbacks for the same missing dependency is enough evidence to spend five minutes on the dependency.

## Why This Matters

Documenting a gap and closing a gap look similar from inside the session — both produce output, both feel like progress, both end with the problem "handled." They are not similar in what they leave behind. The doc that was nearly written would have been *wrong*, and wrong in the durable way: a future session reading "Python validators do not run on this platform" has no reason to re-test it, so the false constraint outlives every chance to notice it. **Writing down a limitation freezes it.**

The specific cost here was verification fidelity. `validate-frontmatter.py` catches silent-corruption cases the prose rules miss — an unquoted `: ` that turns a scalar into a mapping, a ` #` that truncates a value into a comment. `validate-doc-claims.py` checks paths, SHAs, and links in a finished doc. Both are mechanical checks whose entire value is that they do not depend on an agent remembering to look.

Substituting a manual checklist for a mechanical check is the same substitution `local-rehearsal-of-a-ci-gate-is-not-the-gate.md` documents in the CI register — with the polarity inverted, which is worth being precise about. There, a substituted command exited 0 having linted almost nothing, and the gate was reported green; the emptiness *was* legible in the output (`Scope: 6 of 7 workspace projects`, followed by nothing), but nobody read past the exit code. Here the right command ran and failed loudly; what was wrong was the reason it gave. One is a vacuous success that had to be read carefully to catch. The other is a real failure wearing a false cause, where reading carefully is exactly what exposes it — the exit code and the message disagree about what kind of problem you have.

The generalization is what makes this worth a doc. A tool that degrades politely trains its user to accept the degraded path, and the politeness is what makes it invisible — nothing errors, nothing goes red, a reasonable-sounding sentence explains itself and the run continues. A message like "not supported here" carries an implicit *and there is nothing you can do about it* that the tool has no standing to assert. It is a claim about your machine written by someone who never saw it.

`python3 -V` now returns `Python 3.13.15`. The validators and session-history scripts this run needed import only stdlib modules, so no `pip install` was required — the interpreter was the entire dependency for what was actually blocked. (Not for the whole plugin: two other bundled scripts import `fcntl`, which is POSIX-only and still unavailable here. Their authors knew — one carries the comment `# POSIX advisory locks (macOS, Linux — this repo's Unix targets)`.)

## When to Apply

- **Before writing prose that explains why a capability is unavailable.** This is the trigger. If the deliverable of an investigation is a paragraph explaining a limitation, first establish that the limitation is real.
- **When a guard's condition is not the condition that matters.** `[ -f script.py ]` tests the script; `python3 script.py` needs the interpreter. Any existence guard that checks one artifact and then uses a second is a candidate for this failure — and it fails *open*, taking the branch that appears to work. When writing such a guard yourself, test the thing you are about to invoke: `command -v python3 >/dev/null && [ -f "$SCRIPT" ]`.
- **When an error message names an environment rather than a dependency.** "Not supported on this platform," "unavailable in this environment," "not resolvable here." Platform is a conclusion the tool inferred; the dependency is the fact it observed.
- **When a command on PATH answers with a refusal instead of doing its job.** Windows Store execution aliases are the common instance (`python`, `python3` both live in `WindowsApps`), but stub binaries, wrapper scripts that exit early, and version managers with no version selected all present the same way: resolvable, non-functional, exit code that is not 127.
- **Not** when the probe confirms a genuine platform limit. Then the doc is the right output, and it should name what was probed and what the probe returned, so the next reader knows what would have to change for the constraint to lift.
- **Not** as an argument against fallbacks. Keep them. The move is to notice when you are standing on one.

## Examples

**The redirect that closed it**

- Nearly written: prose documenting that the bundled Python validators do not run on this platform, with manual checklists as the standing substitute.
- Actually asked: *"Rather than writing things explaining a Python gap, can we fix it? Could we install the needed dependencies locally?"*
- Elapsed to green: minutes. One `winget install`, two shim files, no `pip install`.

**Diagnostic sequence, in order of cost**

```sh
command -v python3             # .../WindowsApps/python3.exe — resolves
python3 -V                     # "Python was not found; ..." exit 49 — resolves but refuses
ls -la "$(command -v python3)" # symlink -> AppInstallerPythonRedirector.exe — a stub, not an interpreter
ls "$HOME/AppData/Local/Programs/Python/Python313/"   # python.exe present, python3.exe absent
```

Four read-only commands turn "this platform does not support it" into "the name `python3` is shadowed by a stub and the real interpreter is under a different name."

**Repo prerequisites, deliberately unchanged**

`README.md:7` states one prerequisite: "Requires Node 24+ (pnpm comes via corepack)." That is accurate for building and running Mowkoban — nothing in `packages/`, `apps/`, `services/`, or `infra/` needs Python, and the four-check bar at `AGENTS.md`'s `## Checks` section is Node-only. Python is an *agent-toolchain* dependency, not a project one, so neither file should grow a Python *prerequisite*. `AGENTS.md` has since taken the other available option — a negative statement plus the diagnostic rule — which honours that boundary without adding a dependency. This doc is the right home for it, and `AGENTS.md:7` already points at `docs/solutions/` as the knowledge store.

## Related

- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the family hub. Nearly all of its axes describe a guard that executed and certified nothing; this is the axis one level earlier, where the guard never executed at all. The closest existing entry is its deployed-monitors axis — monitors that can exist without ever being able to fire — an alarm with no wired action chain, a metric nothing emits. That is adjacent but distinct: there the guard exists and is structurally incapable of firing, and the defect is visible in the guard itself. Here the guard was perfectly capable and the runtime that would have executed it was absent, so the defect is visible only in the environment. Its environment-fidelity axis is about an environment that cannot *reproduce* a failure; this is an environment *missing the tool*.
- `docs/solutions/best-practices/local-rehearsal-of-a-ci-gate-is-not-the-gate.md` — the inverted-polarity sibling, and the doc in this tree likeliest to be mistaken for a duplicate of this one. There the substituted command exited 0 having done almost no work; here the right command ran and failed, and only its explanation was wrong. That doc's remedy — run the gate's own command verbatim — is already satisfied by this failure and does not touch it. What does transfer is its reading discipline at `:79` and `:100`: a result that cost suspiciously little has usually done suspiciously little. Applied here, the same discipline reads an error string rather than a green, and asks whether the stated cause is the observed one.
- `docs/solutions/workflow-issues/verification-claims-must-match-what-was-falsified.md` — axis 4 (prose, `:75`) extended from human-written comments to tool-emitted status text. That doc's instance is a doc comment saying a failure was "logged" while the log call passed fields that were not in `ALLOWED_FIELDS`, so the line shipped with no context at all. This one is a fallback path claiming a platform limitation while the real cause was an uninstalled dependency. Both are assertions no mutation can turn red, and a machine-generated one is believed harder than a hand-written one.
- `docs/solutions/workflow-issues/parallel-mutation-testing-needs-one-tree-per-agent.md` — the precedent for a verification precondition that lives outside the repo. Its reproducible-mutation recipe must begin by putting portable Node on PATH, sourced from agent memory rather than any committed file, and it names the same `AGENTS.md` silence. Node was merely off the default PATH; `python3` was absent entirely — the same class of fact one step further along.
- `docs/solutions/developer-experience/vite-config-cannot-import-source-only-workspace-ts.md` — the same genus one layer down: there a specifier resolved differently depending on which loader executed it, making correct code look broken; here a command name resolved differently depending on which PATH entry answered, making an absent interpreter look like an unsupported platform. In both, the error describes the artifact rather than the resolver.
