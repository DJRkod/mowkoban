/* U6: the two builds do not reach into each other.
 *
 * Three properties, all asserted against source rather than behavior, because
 * all three are properties of the module graph:
 *
 *   1. Opening the bench registers no service worker. The live worker takes
 *      root scope and its navigation strategy falls back to the cached live
 *      shell, so a bench that installed it could be served a stale live build
 *      at the test URL -- and a bench that shows the old build returns a
 *      confident wrong answer, which is worse than having no bench (R9).
 *   2. Opening the bench fires no visit beacon. Unsuppressed, every look at
 *      the bench would inflate the daily play and visit counts on the
 *      owner-stats page -- the same numbers the Owner reads to judge whether a
 *      change helped (R10).
 *   3. Nothing on the live site links to the bench (R3).
 *
 * The first two hold because the bench has its own entry points and never
 * imports main.tsx, not because of a runtime flag. A `!__BENCH__` guard on
 * main.tsx's registration would be unreachable in the current graph -- and
 * unreachable code cannot be tested, so it would be an untested defense
 * against a hypothetical. Asserting the graph property directly is what makes
 * the invariant falsifiable: import main.tsx from a bench entry and these go
 * red.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (rel: string): string => readFileSync(resolve(process.cwd(), rel), 'utf8');

/** Every source file under src/, repo-relative, POSIX separators. */
const sourceFiles = (): string[] =>
  readdirSync(resolve(process.cwd(), 'src'), { recursive: true, withFileTypes: false })
    .map((entry) => `src/${String(entry).replace(/\\/g, '/')}`)
    .filter((rel) => /\.(ts|tsx|css)$/.test(rel));

const BENCH_ENTRIES = ['src/bench/entry-shell.tsx', 'src/bench/entry-app.tsx'];
/** Bench modules, reachable only from the two entries above. */
const isBenchFile = (rel: string): boolean => rel.startsWith('src/bench/');

describe('the bench installs no service worker', () => {
  it('never reaches main.tsx, which is the only module that registers one', () => {
    // Transitively: the entries are the only roots of the bench graph, and no
    // bench module may pull in the live entry.
    const benchFiles = sourceFiles().filter(isBenchFile);
    // A scan of nothing passes silently and guards nothing.
    expect(benchFiles.length).toBeGreaterThan(4);
    for (const rel of benchFiles) {
      expect(read(rel), `${rel} must not import the live entry`).not.toMatch(/from '\.\.\/main'/);
    }
  });

  it('registers nothing itself either', () => {
    const benchFiles = sourceFiles().filter(isBenchFile);
    expect(benchFiles.length).toBeGreaterThan(4);
    for (const rel of benchFiles) {
      expect(read(rel), `${rel} must not register a service worker`).not.toContain(
        'serviceWorker.register',
      );
    }
  });

  it('leaves the live registration alone', () => {
    // The live app must keep its worker; this test exists so a future change
    // that "fixes" the bench by disabling registration everywhere goes red.
    expect(read('src/main.tsx')).toContain("navigator.serviceWorker.register('/sw.js')");
  });
});

describe('the bench fires no visit beacon', () => {
  it('never calls reportBoot', () => {
    for (const entry of BENCH_ENTRIES) {
      expect(read(entry), `${entry} must not report a boot`).not.toContain('reportBoot');
    }
  });

  it('leaves the live boot report alone', () => {
    expect(read('src/main.tsx')).toContain('reportBoot()');
  });
});

describe('nothing on the live site links to the bench', () => {
  it('has no /test navigation target outside the bench itself', () => {
    // R3. The bench is reachable by typing the URL and by nothing else. This
    // is true today because no link exists; it stays true because adding one
    // turns this red.
    /* Files that mention /test for a reason that is not a link. Kept as an
     * explicit allowlist rather than by narrowing the pattern to href= and
     * location=, because the broad string match is the useful part: any new
     * mention of the bench path in live code should have to be justified here,
     * where the justification is visible. */
    const NOT_A_LINK: Record<string, string> = {
      'src/sw-paths.ts': 'declines to serve /test; the opposite of linking to it',
    };

    /* index.html is a live navigation surface too -- a bench link added there
     * would be just as reachable and was previously unscanned. */
    const scanned = [
      ...sourceFiles().filter((f) => !isBenchFile(f) && !(f in NOT_A_LINK)),
      'index.html',
    ];
    /* A scan that walked nothing would pass silently and guard nothing. The
     * app has dozens of source files; a number this low means the walk broke. */
    expect(scanned.length).toBeGreaterThan(20);

    const offenders: string[] = [];
    for (const rel of scanned) {
      const source = read(rel);
      // href="/test", href="/test/...", or a location assignment to the same.
      // Terminators include ? and # so href="/test?x" and href="/test#y" count.
      if (/["'`]\/test($|[/?#"'`])/.test(source)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it('finds a link when one exists', () => {
    // Proves the pattern above matches what it claims to, rather than being a
    // regex that can never fire.
    const pattern = /["'`]\/test($|[/?#"'`])/;
    expect(pattern.test('<a href="/test">bench</a>')).toBe(true);
    expect(pattern.test("window.location.href = '/test/'")).toBe(true);
    expect(pattern.test('<a href="/test?size=16">bench</a>')).toBe(true);
    expect(pattern.test('<a href="/test#frame">bench</a>')).toBe(true);
    expect(pattern.test('viewHref("/testing-page")')).toBe(false);
    expect(pattern.test('"/tests"')).toBe(false);
  });
});
