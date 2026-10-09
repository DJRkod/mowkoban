/* U18 bundle guard — run after a build:
 *
 *   node scripts/bundle-guard.mjs            # the live app, dist/
 *   node scripts/bundle-guard.mjs dist-bench # the admin bench
 *
 *   (a) Performance budget: the total gzipped size of the INITIAL JS the shell
 *       loads (every script src / modulepreload in dist/index.html) must stay
 *       under 50 KB (plan: "shell < 50KB gzipped JS").
 *   (b) KTD1 bundle-analysis assertion: no generator or signature code ships
 *       to the client. Checked two ways:
 *         - the dist JS contains none of the generator/signature identifiers
 *           ('generateLevel', 'attachLoops', 'splitmix32', 'levelSignature'),
 *         - no source map's `sources` reaches into game-core's generate/,
 *           difficulty/, solve/, or signature module (robust against
 *           minification renaming the identifiers away).
 *
 *       solve/ is the exact solver. Shipping it would hand every player the
 *       optimal count the product withholds until a result is recorded --
 *       the same reason generate/ is on this list, reached from the other
 *       direction.
 *
 * Check (b) applies to EVERY shipped bundle, the admin bench included: the
 * bench's files are publicly fetchable, so it is a client and the
 * no-solution-data rule holds there too. The forbidden lists are shared rather
 * than duplicated, so they cannot drift between the two targets.
 *
 * Check (a) applies only to the live app. The bench has no performance
 * contract — it is read by one person a few times a day — and a budget with no
 * meaning behind it either blocks nothing or blocks the wrong thing.
 *
 * Exit code 0 when every applicable assertion holds; 1 with a report otherwise.
 */
/* global console, process */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Build target: the live app unless another output directory is named. */
const LIVE_DIR = 'dist';
const targetDir = process.argv[2] ?? LIVE_DIR;
const isLiveBundle = targetDir === LIVE_DIR;
const dist = path.resolve(here, '..', targetDir);

const GZIP_BUDGET_BYTES = 50 * 1024;

/** Identifiers exported by game-core's generator/signature source (KTD1). */
const FORBIDDEN_IDENTIFIERS = ['generateLevel', 'attachLoops', 'splitmix32', 'levelSignature'];

/** Source-map paths that must never appear in client bundles. */
const FORBIDDEN_SOURCE_PATTERNS = [
  /game-core\/src\/generate\//,
  /game-core\/src\/difficulty\//,
  /game-core\/src\/signature\.ts$/,
  /game-core\/src\/validate\.ts$/,
  /game-core\/src\/solve\//,
];

/* Source-map paths that must never reach the LIVE bundle. The bench build
 * legitimately contains these, so they cannot join the shared list above --
 * the separation between the two builds is a module-graph property, and
 * nothing checked it from the artifact side until now. */
const LIVE_ONLY_FORBIDDEN_SOURCE_PATTERNS = [/apps\/web\/src\/bench\//];

/* Deliberately NOT checked here: whether asset URLs honour the build's base.
 * The emitted form is a template literal (`${base}tiles/x.png`), not a quoted
 * path, so no text pattern over minified output can tell a correct build from
 * a broken one -- a guard written that way passes on both and guards nothing.
 * The property is "what URLs does the page actually request", so it is
 * asserted by observing requests in e2e/bench.spec.ts instead. */

const failures = [];

if (!existsSync(dist)) {
  console.error(`bundle-guard: ${targetDir}/ not found — run the build first.`);
  process.exit(1);
}

// ---- (a) initial-entry gzip budget (live bundle only) ----------------------
if (isLiveBundle) {
  const indexPath = path.join(dist, 'index.html');
  if (!existsSync(indexPath)) {
    console.error(`bundle-guard: ${targetDir}/index.html not found — run the build first.`);
    process.exit(1);
  }
  const html = readFileSync(indexPath, 'utf8');
  const initialJs = [
    ...html.matchAll(/<script[^>]+src="\/?([^"]+\.js)"/g),
    ...html.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="\/?([^"]+\.js)"/g),
  ].map((m) => m[1]);

  if (initialJs.length === 0) failures.push(`no initial JS entries found in ${targetDir}/index.html`);

  let totalGzip = 0;
  for (const rel of new Set(initialJs)) {
    const bytes = readFileSync(path.join(dist, rel));
    const gz = gzipSync(bytes, { level: 9 }).length;
    totalGzip += gz;
    console.log(`bundle-guard: ${rel}  ${bytes.length} B raw, ${gz} B gzip`);
  }
  console.log(
    `bundle-guard: initial JS total ${totalGzip} B gzip (budget ${GZIP_BUDGET_BYTES} B)`,
  );
  if (totalGzip >= GZIP_BUDGET_BYTES) {
    failures.push(
      `initial JS gzip total ${totalGzip} B is not under the ${GZIP_BUDGET_BYTES} B budget`,
    );
  }
} else {
  console.log(`bundle-guard: ${targetDir}/ has no performance budget; checking shipped code only`);
}

// ---- (b) generator/signature code must not ship ---------------------------
const allJs = [];
for (const entry of readdirSync(dist, { recursive: true })) {
  const rel = String(entry);
  if (rel.endsWith('.js')) allJs.push(rel);
}

if (allJs.length === 0) {
  // A guard that scanned nothing would pass silently and prove nothing.
  failures.push(`no JS files found under ${targetDir}/ — the build produced nothing to check`);
}

const sourcePatterns = isLiveBundle
  ? [...FORBIDDEN_SOURCE_PATTERNS, ...LIVE_ONLY_FORBIDDEN_SOURCE_PATTERNS]
  : FORBIDDEN_SOURCE_PATTERNS;

for (const rel of allJs) {
  const code = readFileSync(path.join(dist, rel), 'utf8');
  for (const identifier of FORBIDDEN_IDENTIFIERS) {
    if (code.includes(identifier)) {
      failures.push(`forbidden identifier '${identifier}' found in ${targetDir}/${rel}`);
    }
  }
  const mapPath = path.join(dist, `${rel}.map`);
  if (existsSync(mapPath)) {
    const map = JSON.parse(readFileSync(mapPath, 'utf8'));
    for (const source of map.sources ?? []) {
      const normalized = String(source).replace(/\\/g, '/');
      for (const pattern of sourcePatterns) {
        if (pattern.test(normalized)) {
          failures.push(`forbidden source '${source}' bundled into ${targetDir}/${rel}`);
        }
      }
    }
  }
}
console.log(
  `bundle-guard: scanned ${allJs.length} JS file(s) in ${targetDir}/ for generator/signature code`,
);

// ---- verdict ---------------------------------------------------------------
if (failures.length > 0) {
  console.error('\nbundle-guard FAILED:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log('bundle-guard: OK');
