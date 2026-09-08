---
title: "A shared codec is not a shared error handler"
date: 2026-09-07
category: runtime-errors
module: compound-engineering plugin session-history extraction scripts (ce-compound skill, Windows)
problem_type: runtime_error
component: tooling
severity: medium
symptoms:
  - 'extract-skeleton.py --output PATH < session.jsonl dies with UnicodeEncodeError: ''charmap'' codec can''t encode character ''\udc8f'' in position 120649: character maps to <undefined>'
  - 'The traceback bottoms out inside encodings/cp1252.py, in encode, not in the script'
  - 'The output file is created but left 0 bytes, because open() truncated it before the write raised'
  - 'The identical invocation with no --output flag succeeds on the same input'
  - 'The reported position is an offset into the buffered body, so it points at nothing findable in the input'
root_cause: config_error
resolution_type: code_fix
related_components: [development_workflow, documentation]
tags: [python, windows, encoding, cp1252, utf-8, surrogateescape, unicodeencodeerror, plugin-cache, vendored-fix]
---

# A shared codec is not a shared error handler

## Problem

`ce-compound`'s session-history extractors read a Claude Code session JSONL on stdin and write the extracted skeleton to a path given by `--output`. On Windows the `--output` path died on a large real session, for a structural reason: **the script's read and its write did not agree on how to handle bytes neither side can name.**

The scripts are not in this repository. They live in the version-pinned plugin cache, so no repo-relative path exists for them:

```
~/.claude/plugins/cache/compound-engineering-plugin/compound-engineering/3.19.0/skills/ce-compound/scripts/session-history/
  extract-skeleton.py
  extract-errors.py
  extract-metadata.py
```

Three facts about this machine (Windows 11, Python 3.13.15, `python3` via the `~/bin` shim documented in `docs/solutions/developer-experience/missing-python3-reads-as-platform-limit-not-missing-dependency.md`) combine into the defect. All three were measured, not assumed:

```
sys.stdin.encoding='cp1252'   sys.stdin.errors='surrogateescape'
sys.stdout.encoding='cp1252'  sys.stdout.errors='surrogateescape'
locale.getpreferredencoding(False) == 'cp1252'
```

1. `for line in sys.stdin:` decoded with **cp1252 + surrogateescape**. Byte `0x8F` is an undefined position in cp1252; under `strict` it raises `UnicodeDecodeError`, under `surrogateescape` it becomes the lone surrogate `'\udc8f'`:

   ```
   bytes([0x8f]).decode('cp1252', 'surrogateescape')  ->  '\udc8f'
   bytes([0x8f]).decode('cp1252')                     ->  UnicodeDecodeError
   ```

2. With `--output` set, every `print()` goes to an in-memory buffer (`sys.stdout = io.StringIO()`), and a `StringIO` holds a lone surrogate without complaint.

3. The buffer is then flushed with `with open(args.output, "w") as f:`. A bare `open()` in text mode takes the locale codec (cp1252) and, unlike stdio, the **default `strict` error handler**.

That third site was the only one in the pipeline whose handler differed. The permissive read manufactures precisely the character the strict write cannot encode.

Note what this is *not*. It is not an unpinned-ambient-variable bug: pin the locale to cp1252 on every machine and the crash reproduces exactly. The locale being ambient explains why the defect never fires on a UTF-8 host, but the mechanism is the handler mismatch, not the ambience.

## Symptoms

```
UnicodeEncodeError: 'charmap' codec can't encode character '\udc8f' in position 120649:
character maps to <undefined>
  File ".../Lib/encodings/cp1252.py", line 19, in encode
    return codecs.charmap_encode(input, self.errors, encoding_table)[0]
```

- Non-zero exit, and the output file **created but left 0 bytes** — the traceback fires inside the `with`, after `open()` truncated the target.
- The position (`120649`) is an offset into the whole buffered body, so it points at nothing a reader can find in the input. It is not a line number and not a byte offset in the JSONL.
- **The same input without `--output` did not crash.** stdout is cp1252 + `surrogateescape`, the same codec *and* handler as stdin, so the bytes made a lossless round trip: a UTF-8 em dash re-emerged as the raw bytes `M-bM-^@M-^T` under `cat -v`, and the raw `0x8F` as `M-^O`. Byte-identical in, byte-identical out.

That asymmetry is why the bug hid. The script's own stdout path is structurally safe, and the `--output` path is the only one the ce-compound session-history workflow ever uses.

**Minimal reproduction:** a two-line JSONL — one Claude-shaped `user` record whose text contains a UTF-8 em dash (U+2014) and an arrow (U+2192), plus one `assistant` record containing a raw `0x8F` byte. 320 bytes. With `--output` it crashes; without it, it does not.

A side note worth keeping, because it shows the trap is ambient rather than script-specific: an inspection probe that printed the *fixed* output to a cp1252 stdout crashed the probe itself with the same error class, this time on `'→'`. The arrow is a perfectly valid character; cp1252 simply has no room for it.

**The fingerprint of this bug class**, so it is recognisable next time without re-deriving it:

- The exception is `UnicodeEncodeError` (not `Decode`), naming a codec you never chose — `charmap`, `cp1252`, `ascii` — raised inside `encodings/*.py` rather than in your own code.
- The offending character is either a lone surrogate (`\udcXX`, always the sign that something upstream read with `surrogateescape`) or an ordinary character the locale codepage cannot hold.
- The failure is data-dependent: the same command works for months and then dies on one file, at a position that corresponds to nothing you can see.

## What Didn't Work

**`export PYTHONUTF8=1 PYTHONIOENCODING=utf-8`.** This does fix the crash — the real 97MB session extracted cleanly under it. It is still the wrong answer:

- It is caller-side. Every invocation site, in every skill, in every future session, has to remember it.
- The bundled skill documentation never mentions it, so "remember it" has nothing to remember from.
- It reclassifies a script defect as an environment obligation. The script is what makes an unstated assumption about the locale; the caller is not the party that should compensate.

It also fixes only the machines where someone thinks to type it. The defect is cross-platform: *any* non-UTF-8 locale reproduces it.

## Solution

Pin both ends of the script's text I/O to UTF-8, in the script. **Six edit sites across three files** — two per stdin-reading script (the reconfigure block and the write), and two reads in the metadata script.

In `extract-skeleton.py` and `extract-errors.py`, immediately after `args = parser.parse_args()` and **before** the `io.StringIO()` swap — ordering matters, `StringIO` has no `.reconfigure`:

```python
# Session JSONL is UTF-8 by definition (RFC 8259 s8.1). On a non-UTF-8 locale
# (Windows cp1252) Python would otherwise decode stdin as the codepage with
# `surrogateescape`, which is lossless ONLY while every sink uses the same
# codec and handler -- and `open(path, "w")` does not: it defaults to the
# locale codec with errors="strict", so a surrogate manufactured by the read
# is exactly what the write cannot encode. Pin both ends to UTF-8 instead of
# relying on the caller to export PYTHONUTF8.
for _stream in (sys.stdin, sys.stdout):
    if hasattr(_stream, "reconfigure"):
        _stream.reconfigure(encoding="utf-8", errors="replace")
```

and each write site becomes:

```python
    with open(args.output, "w", encoding="utf-8") as f:
```

In `extract-metadata.py`, the two text-mode reads now name their codec:

```python
        with open(filepath, "r", encoding="utf-8", errors="replace") as f:
```

One already carried `errors="replace"` but no `encoding=`, which meant it was still decoding with the locale codepage; the other was a plain `open(filepath, "r")`. The binary tail read in the same file was already safe: `open(filepath, "rb")` followed by an explicit `.decode("utf-8", errors="ignore")`.

**Verification, with `PYTHONUTF8` and `PYTHONIOENCODING` explicitly unset:**

- The minimal repro exits 0 and writes its output.
- The real 97MB session extracts to **1,455,077 bytes from 37,633 input lines, 0 parse errors** — byte-identical to the earlier `PYTHONUTF8=1` workaround run. That equivalence is the check that the fix changed the encoding, not the extraction.
- The output decodes as **strict** UTF-8. The em dash and the arrow are preserved, the raw `0x8F` became U+FFFD, and no lone surrogates remain.
- No regressions: `extract-metadata.py` still emits correct per-session JSON, and `extract-errors.py --output` still works.

**Re-applying after a plugin update.** The files move with the version directory, so find the new one rather than assuming `3.19.0`:

```sh
ls -d "$HOME/.claude/plugins/cache/compound-engineering-plugin/compound-engineering/"*/skills/ce-compound/scripts/session-history
grep -n 'reconfigure' .../extract-skeleton.py .../extract-errors.py   # empty output means the fix is gone
```

If the grep is empty, re-apply the block above to both scripts and re-check the four `open()` calls.

## Why This Works

**Why UTF-8 is the right assumption for the input.** JSON text is UTF-8 by definition (RFC 8259 s8.1). The session JSONL is not "probably" UTF-8 on this machine; it is UTF-8 as a property of the format. Decoding it as whatever codepage the OS happens to prefer was never correct — it merely failed silently, because cp1252 maps almost every byte to *something*.

**Why `errors="replace"` on the read, not `surrogateescape`.** `surrogateescape` is the right handler when you intend to hand bytes straight back out through a sink using the identical codec and handler — the safe round trip described above. That is no longer the situation: the output is now genuine UTF-8, and UTF-8 cannot encode a lone surrogate. A byte that is not valid UTF-8 must be resolved at the point of reading, into U+FFFD, rather than smuggled downstream as a `\udcXX` time bomb that detonates at whichever sink is strictest. `replace` makes the corruption visible and local; `surrogateescape` defers it to a stack trace with an unhelpful offset.

**Why the fix belongs in the script rather than the environment.** Pinning both ends inside the script makes the pipeline's encoding a property of the code, identical on every host. The `hasattr(_stream, "reconfigure")` guard keeps it safe where stdin/stdout have been replaced by objects without that method (a pipe wrapper, a test double, or `StringIO` itself).

**Caveat, and it is a real one.** The fix lives in a version-pinned plugin cache. It is not in git, not in this repo, and **will be lost when the plugin updates.** That is why the patch above is quoted verbatim rather than described: this document is currently the only durable copy. It should also be reported upstream at `https://github.com/EveryInc/compound-engineering-plugin`, since it is a genuine cross-platform defect affecting every non-UTF-8 locale, not a local quirk of this machine.

## Prevention

**Text I/O without an explicit `encoding=` inherits the locale, and the defaults disagree about errors.** That is the whole trap in one line. `open()` defaults to `strict`; stdio defaults to `surrogateescape`. Either handler alone is survivable — mixing them in one program means the permissive end manufactures exactly what the strict end rejects. When a script reads text and writes text, name the codec at **every** site, not just the ones that have crashed so far.

**This machine has produced the same class of failure through a different tool.** Three weeks earlier a plan file was found corrupted with `â€"` where em dashes should have been, because a section had been appended with PowerShell, whose `Set-Content`/`Add-Content` default to the system ANSI codepage rather than UTF-8 (session history). Different language, different tool, same root shape: a text write that inherited the locale instead of naming a codec. Ad-hoc Python written during sessions has consistently passed `encoding='utf-8'` explicitly, which is exactly why this only surfaced in *vendored* code — code written on a machine where the default does not bite.

**The input format's own spec outranks the machine's locale.** If a file format defines its encoding — JSON is UTF-8, XML declares its own, HTTP carries a charset — read it that way and say so in the call. `locale.getpreferredencoding()` describes the operator's console, not the bytes on disk, and the two only coincide by luck.

**A safe-looking path can mask a broken one.** `extract-skeleton.py` had two output paths. The stdout path was correct by accident (same codec, same handler), which meant casual testing passed while the only path the workflow uses was broken. A script with a branch in its output handling needs both branches exercised, on the platform that stresses them.

**Prefer fixing the script to exporting an environment variable.** `PYTHONUTF8=1` works and is invisible: it lives in whichever shell someone remembered to set it in, documents nothing, and stops applying the moment a different caller runs the script. Environment variables are for overriding correct defaults, not for supplying missing ones.

**A fix to a vendored or cached dependency needs a durable home.** Anything edited under `~/.claude/plugins/cache/` is one plugin update from gone. The patch must be recorded somewhere versioned (this doc) and ideally pushed upstream, or the next update silently restores the bug and the next session rediscovers it from scratch.

**Patch vendored files surgically.** The first pass rewrote all three files from CRLF to LF, producing hundreds of lines of diff noise around a handful of real changes. That was reverted, leaving 13 / 13 / 4 changed lines. When editing a file you do not own, change only what you came to change; a whole-file rewrite destroys the reviewability that makes a cache patch re-appliable.

## Related

- `docs/solutions/best-practices/a-suite-that-does-not-pin-a-variable-is-sampling-it.md` — adjacent, and worth reading for the general discipline of pinning ambient variables. It is **not** the same defect: pinning the locale to cp1252 would leave this crash intact, because the mechanism is the handler mismatch rather than the variable's ambience. The overlap is the remedy (name the value explicitly), not the cause.
- `docs/solutions/workflow-issues/repair-rounds-narrow-attention-to-the-named-defect.md` — the reason the fix went to three scripts rather than the one that crashed. `extract-errors.py` carried a byte-identical defect pair and is invoked by the same workflow; fixing only the named file would have left the next run to hit the same crash from a different script.
- `docs/solutions/developer-experience/missing-python3-reads-as-platform-limit-not-missing-dependency.md` — the nearest sibling: same machine, same Python toolchain, same instinct to prefer a durable fix over an accommodating note. Filed under a different category because that one is a knowledge-track practice and this is a diagnosed-and-fixed crash.
- `https://github.com/EveryInc/compound-engineering-plugin` — upstream for the affected scripts (MIT, v3.19.0 at the time of writing).
